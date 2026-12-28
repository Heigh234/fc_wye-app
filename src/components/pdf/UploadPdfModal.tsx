import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, CheckCircle2, FileUp, Loader2, X} from 'lucide-react';
import {formatBs} from '../../../shared/money.ts';
import {DISTRIBUTOR_LABELS, type DistributorId, type PdfLoadRecord} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';

interface UploadPdfModalProps {
  open: boolean;
  distributorId: DistributorId;
  onUploadingChange: (busy: boolean) => void;
  onApplied: (message: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

export const UploadPdfModal: React.FC<UploadPdfModalProps> = (props) => {
  if (!props.open) return null;
  return <UploadPdfModalInner key={props.distributorId} {...props} />;
};

const UploadPdfModalInner: React.FC<UploadPdfModalProps> = ({
  open,
  distributorId,
  onUploadingChange,
  onApplied,
  onNotify,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [activeLoad, setActiveLoad] = useState<PdfLoadRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Al abrir, verificar si ya hay una carga pendiente o esperando confirmación
  useEffect(() => {
    let cancelled = false;
    apiRequest<{activeJob: PdfLoadRecord | null; awaitingConfirmation: PdfLoadRecord | null}>(
      `/api/d/${distributorId}/loads`
    )
      .then((res) => {
        if (cancelled) return;
        if (res.activeJob) setActiveLoad(res.activeJob);
        else if (res.awaitingConfirmation) setActiveLoad(res.awaitingConfirmation);
        else setActiveLoad(null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [distributorId]);

  // Polling real mientras esté pendiente en el servidor (sin solapamiento en redes lentas)
  useEffect(() => {
    if (!open || !activeLoad || activeLoad.status !== 'pending') return;
    let inFlight = false;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await apiRequest<{load: PdfLoadRecord}>(
          `/api/d/${distributorId}/loads/${activeLoad.id}`,
          {timeoutMs: 10_000}
        );
        if (cancelled) return;
        setActiveLoad(res.load);
        if (res.load.status === 'applied') {
          onApplied(res.load.resultMessage || 'Catálogo actualizado correctamente.');
          onClose();
        } else if (res.load.status === 'not_applied') {
          onNotify(res.load.resultMessage || 'No se aplicó el PDF.', 'info');
          setActiveLoad(null);
        } else if (res.load.status === 'failed') {
          setError(res.load.resultMessage || 'No se pudo procesar el PDF.');
          setActiveLoad(null);
        }
      } catch {
        // continuar esperando sin solapar solicitudes
      } finally {
        inFlight = false;
      }
    }, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, activeLoad, distributorId, onApplied, onNotify, onClose]);

  if (!open) return null;

  const distName = DISTRIBUTOR_LABELS[distributorId].name;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setError('Solo se permiten archivos PDF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('El archivo supera el límite máximo de 10 MB.');
      return;
    }
    setSelectedFile(file);
  };

  const handleUpload = async () => {
    if (!selectedFile || uploading) return;
    setError(null);
    setUploading(true);
    onUploadingChange(true);
    try {
      const form = new FormData();
      form.append('pdf', selectedFile);
      const res = await apiRequest<{
        identical?: boolean;
        loadId?: string;
        message: string;
      }>(`/api/d/${distributorId}/loads`, {
        method: 'POST',
        body: form,
      });

      if (res.identical) {
        onNotify(res.message || 'Este PDF ya es el catálogo vigente.', 'info');
        setSelectedFile(null);
        onClose();
        return;
      }

      if (res.loadId) {
        try {
          const detail = await apiRequest<{load: PdfLoadRecord}>(
            `/api/d/${distributorId}/loads/${res.loadId}`
          );
          setActiveLoad(detail.load);
          if (detail.load.status === 'applied') {
            onApplied(detail.load.resultMessage || 'Catálogo actualizado.');
            onClose();
          }
        } catch {
          // El archivo ya quedó encolado en el servidor; mantener polling activo
          setActiveLoad({
            id: res.loadId,
            distributorId,
            originalFilename: selectedFile.name,
            sha256: '',
            uploadedAt: new Date().toISOString(),
            uploadedByEmail: '',
            documentDateIso: null,
            documentDateDisplay: null,
            rateCents: null,
            productCount: 0,
            status: 'pending',
            isActive: false,
            confirmationReason: null,
            resultMessage: res.message || 'Validando archivo en el servidor...',
          });
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo subir el archivo PDF.');
    } finally {
      setUploading(false);
      onUploadingChange(false);
    }
  };

  const handleDecision = async (accept: boolean) => {
    if (!activeLoad || confirming) return;
    setConfirming(true);
    setError(null);
    try {
      const res = await apiRequest<{status: 'applied' | 'not_applied'; message: string}>(
        `/api/d/${distributorId}/loads/${activeLoad.id}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({accept}),
        }
      );
      if (res.status === 'applied') {
        onApplied(res.message);
      } else {
        onNotify(res.message, 'info');
      }
      setActiveLoad(null);
      onClose();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Error confirmando la operación.';
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        onNotify(msg, 'info');
        try {
          const refreshed = await apiRequest<{
            activeJob: PdfLoadRecord | null;
            awaitingConfirmation: PdfLoadRecord | null;
          }>(`/api/d/${distributorId}/loads`);
          setActiveLoad(refreshed.activeJob ?? refreshed.awaitingConfirmation ?? null);
        } catch {
          setActiveLoad(null);
        }
      } else {
        setError(msg);
      }
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!uploading) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--border)] sm:hidden" />
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-[var(--border)]">
          <div>
            <h3 className="text-lg font-bold text-[var(--fg)]">Cargar PDF</h3>
            <p className="text-xs text-[var(--muted-fg)] mt-0.5">{distName} · Máximo 10 MB</p>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)] hover:bg-[var(--muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {activeLoad?.status === 'pending' ? (
            <div className="rounded-2xl bg-[var(--muted)] p-5 text-center space-y-2">
              <Loader2 className="w-7 h-7 animate-spin mx-auto" style={{color: 'var(--primary)'}} />
              <p className="text-sm font-semibold text-[var(--fg)]">Procesando {activeLoad.originalFilename}</p>
              <p className="text-xs text-[var(--muted-fg)]">
                El servidor ya recibió el archivo y lo está validando. Puedes cerrar esta ventana; el proceso continuará en segundo plano.
              </p>
            </div>
          ) : activeLoad?.status === 'awaiting_confirmation' ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-sm text-amber-950 space-y-1">
                  <p className="font-bold">
                    {activeLoad.confirmationReason === 'older_date'
                      ? 'Confirmar reemplazo por fecha anterior'
                      : 'Confirmar reemplazo de igual fecha'}
                  </p>
                  <p className="text-xs leading-relaxed">{activeLoad.resultMessage}</p>
                  <p className="text-xs font-mono-num pt-1">
                    {activeLoad.productCount} productos
                    {activeLoad.rateCents ? ` · Tasa ${formatBs(activeLoad.rateCents)}` : ''}
                    {activeLoad.documentDateDisplay ? ` · Fecha ${activeLoad.documentDateDisplay}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => handleDecision(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--fg)] hover:bg-[var(--muted)]"
                >
                  Cancelar reemplazo
                </button>
                <button
                  type="button"
                  disabled={confirming}
                  onClick={() => handleDecision(true)}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white"
                  style={{backgroundColor: 'var(--primary)'}}
                >
                  {confirming ? 'Aplicando...' : 'Reemplazar catálogo'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <input
                ref={inputRef}
                id={`upload-pdf-file-${distributorId}`}
                name="pdfFile"
                type="file"
                accept="application/pdf,.pdf"
                aria-label="Seleccionar archivo PDF"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="w-full min-h-[120px] rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--muted)]/50 transition-colors p-5 flex flex-col items-center justify-center gap-2 text-center"
              >
                <FileUp className="w-7 h-7" style={{color: 'var(--primary)'}} />
                {selectedFile ? (
                  <>
                    <span className="text-sm font-semibold text-[var(--fg)] break-all">{selectedFile.name}</span>
                    <span className="text-xs text-[var(--muted-fg)] font-mono-num">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-sm font-semibold text-[var(--fg)]">Seleccionar lista PDF</span>
                    <span className="text-xs text-[var(--muted-fg)]">
                      {distributorId === 'fc'
                        ? 'Se validarán encabezado FC, fecha documental, tasa BCV y todos los productos.'
                        : 'Se validarán encabezado W&E, tasa BCV, DETAL, Precio 2, Precio 3 y duplicados.'}
                    </span>
                  </>
                )}
              </button>

              {activeLoad?.status === 'applied' && (
                <div className="flex items-center gap-2 text-xs text-[var(--down)] font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{activeLoad.resultMessage}</span>
                </div>
              )}

              {error && (
                <p className="text-sm text-[var(--danger)] font-medium" role="alert">
                  {error}
                </p>
              )}

              <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--fg)] hover:bg-[var(--muted)]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!selectedFile || uploading}
                  onClick={handleUpload}
                  className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
                  style={{backgroundColor: 'var(--primary)'}}
                >
                  {uploading ? 'Subiendo archivo...' : 'Subir y validar'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
