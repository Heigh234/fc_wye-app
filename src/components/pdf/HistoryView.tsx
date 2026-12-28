import React, {useEffect, useState} from 'react';
import {CheckCircle2, Clock, Download, FileText, XCircle} from 'lucide-react';
import {formatBs} from '../../../shared/money.ts';
import {formatCaracasDateTime} from '../../../shared/normalize.ts';
import {DISTRIBUTOR_LABELS, type DistributorId, type PdfLoadRecord} from '../../../shared/types.ts';
import {apiRequest, ApiError, downloadAuthenticatedFile} from '../../lib/api.ts';

interface HistoryViewProps {
  distributorId: DistributorId;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
  onOpenUpload: () => void;
}

const STATUS_META: Record<PdfLoadRecord['status'], {label: string; color: string}> = {
  applied: {label: 'Aplicada', color: 'var(--down)'},
  pending: {label: 'Pendiente', color: '#B45309'},
  awaiting_confirmation: {label: 'Por confirmar', color: '#B45309'},
  not_applied: {label: 'No aplicada', color: 'var(--muted-fg)'},
  failed: {label: 'Fallida', color: 'var(--danger)'},
};

export const HistoryView: React.FC<HistoryViewProps> = ({
  distributorId,
  onNotify,
  onOpenUpload,
}) => {
  const [loads, setLoads] = useState<PdfLoadRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLoads = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{loads: PdfLoadRecord[]}>(`/api/d/${distributorId}/loads`);
      setLoads(data.loads);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el historial.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    apiRequest<{loads: PdfLoadRecord[]}>(`/api/d/${distributorId}/loads`)
      .then((data) => {
        if (cancelled) return;
        setLoads(data.loads);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar el historial.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [distributorId]);

  const handleDownload = async (load: PdfLoadRecord) => {
    try {
      await downloadAuthenticatedFile(`/api/d/${distributorId}/loads/${load.id}/file`, load.originalFilename);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo descargar el PDF original.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[var(--fg)]">Historial de cargas</h2>
          <p className="text-sm text-[var(--muted-fg)]">
            {DISTRIBUTOR_LABELS[distributorId].name} · Archivos originales privados y resultados de importación.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenUpload}
          className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white whitespace-nowrap"
          style={{backgroundColor: 'var(--primary)'}}
        >
          Cargar PDF
        </button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-2xl bg-[var(--muted)] animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center space-y-3">
          <p className="text-sm text-[var(--danger)] font-medium">{error}</p>
          <button
            type="button"
            onClick={fetchLoads}
            className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold"
          >
            Reintentar
          </button>
        </div>
      ) : loads.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center">
          <FileText className="w-8 h-8 mx-auto text-[var(--muted-fg)] mb-2" />
          <p className="text-sm text-[var(--muted-fg)]">Aún no hay cargas registradas para esta distribuidora.</p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
          {loads.map((load) => {
            const st = STATUS_META[load.status];
            const Icon =
              load.status === 'applied'
                ? CheckCircle2
                : load.status === 'failed'
                ? XCircle
                : Clock;
            return (
              <div key={load.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-semibold text-sm text-[var(--fg)] break-all">{load.originalFilename}</span>
                    {load.isActive && (
                      <span
                        className="text-xs font-bold"
                        style={{color: 'var(--primary)'}}
                      >
                        · Vigente
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted-fg)]">
                    <span className="inline-flex items-center gap-1 font-semibold" style={{color: st.color}}>
                      <Icon className="w-3.5 h-3.5" />
                      {st.label}
                    </span>
                    <span>·</span>
                    <span className="font-mono-num">{formatCaracasDateTime(load.uploadedAt)}</span>
                    <span>·</span>
                    <span>{load.uploadedByEmail}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted-fg)] font-mono-num">
                    {load.productCount > 0 && <span>{load.productCount} productos</span>}
                    {load.rateCents !== null && (
                      <>
                        {load.productCount > 0 && <span>·</span>}
                        <span>Tasa {formatBs(load.rateCents)}</span>
                      </>
                    )}
                    {/* §11 Fecha documental solo en FC; W&E nunca muestra fecha ni marcador */}
                    {distributorId === 'fc' && load.documentDateDisplay && (
                      <>
                        <span>·</span>
                        <span>Lista {load.documentDateDisplay}</span>
                      </>
                    )}
                  </div>
                  {load.resultMessage && (
                    <p className="text-xs text-[var(--muted-fg)] pt-0.5">{load.resultMessage}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleDownload(load)}
                  className="min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Descargar original
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
