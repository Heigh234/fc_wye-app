import React, {useState} from 'react';
import {ArrowLeft, Download, Printer} from 'lucide-react';
import {formatBs, formatUsd} from '../../../shared/money.ts';
import {formatCaracasDateTime} from '../../../shared/normalize.ts';
import {VARIANT_LABELS, type FinalDocumentDTO} from '../../../shared/types.ts';
import {ApiError, downloadAuthenticatedFile} from '../../lib/api.ts';

interface DocumentViewerProps {
  doc: FinalDocumentDTO;
  onBack: () => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export const DocumentViewer: React.FC<DocumentViewerProps> = ({doc, onBack, onNotify}) => {
  const [downloading, setDownloading] = useState(false);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadAuthenticatedFile(
        `/api/d/${doc.distributorId}/documents/${doc.id}/pdf`,
        `${doc.code}.pdf`
      );
      onNotify('PDF descargado.', 'success');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo descargar el PDF.', 'error');
    } finally {
      setDownloading(false);
    }
  };

  const isFc = doc.distributorId === 'fc';
  const usdCount = doc.invoiceLines.filter((l) => l.currencyTag === 'USD').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-sm font-semibold text-[var(--fg)] inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          Volver
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            Imprimir
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPdf}
            className="min-h-[44px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            style={{backgroundColor: 'var(--primary)'}}
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Generando...' : 'Descargar PDF'}
          </button>
        </div>
      </div>

      {/* === FACTURA INTERNA === */}
      {doc.hasInvoice && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 print-card space-y-4">
          <div
            className="rounded-xl p-4 text-white flex flex-wrap items-start justify-between gap-2"
            style={{backgroundColor: 'var(--primary)'}}
          >
            <div>
              <h2 className="text-lg font-bold tracking-tight">Factura interna de compra</h2>
              <p className="text-xs opacity-90">{doc.distributorName} · Documento interno (no fiscal)</p>
            </div>
            <div className="text-right font-mono-num">
              <div className="text-sm font-bold">{doc.code}</div>
              <div className="text-[11px] opacity-90">Finalizada</div>
            </div>
          </div>

          <div className="text-xs text-[var(--muted-fg)] flex flex-wrap gap-x-3 gap-y-1">
            <span>
              Lista: <strong className="text-[var(--fg)]">{doc.listName}</strong>
            </span>
            <span>·</span>
            <span className="font-mono-num">Cerrada: {formatCaracasDateTime(doc.finalizedAt)}</span>
            {doc.rateCents !== null && (
              <>
                <span>·</span>
                <span className="font-mono-num">Tasa BCV: {formatBs(doc.rateCents)}</span>
              </>
            )}
            {/* §11 Fecha documental solo en FC */}
            {isFc && doc.documentDateDisplay && (
              <>
                <span>·</span>
                <span className="font-mono-num">Fecha lista FC: {doc.documentDateDisplay}</span>
              </>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-[var(--muted-fg)]">
                  <th className="py-2 pr-2 font-semibold">Producto</th>
                  {!isFc && <th className="py-2 px-2 font-semibold">Variante</th>}
                  <th className="py-2 px-2 font-semibold text-right">Cant.</th>
                  <th className="py-2 px-2 font-semibold">Etiq.</th>
                  {!isFc && <th className="py-2 px-2 font-semibold text-right">USD ref.</th>}
                  <th className="py-2 px-2 font-semibold text-right">Precio Bs</th>
                  <th className="py-2 pl-2 font-semibold text-right">Importe Bs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {doc.invoiceLines.map((line) => (
                  <tr key={`${line.order}-${line.name}`}>
                    <td className="py-2.5 pr-2 font-medium text-[var(--fg)]">{line.name}</td>
                    {!isFc && (
                      <td className="py-2.5 px-2 text-[var(--muted-fg)] whitespace-nowrap">
                        {line.variant ? VARIANT_LABELS[line.variant] : 'Precio 2'}
                        {line.docQuantity ? ` (${line.docQuantity})` : ''}
                      </td>
                    )}
                    <td className="py-2.5 px-2 text-right font-mono-num">{line.quantity}</td>
                    <td className="py-2.5 px-2 font-semibold">{line.currencyTag}</td>
                    {!isFc && (
                      <td className="py-2.5 px-2 text-right font-mono-num text-[var(--muted-fg)] whitespace-nowrap">
                        {line.unitPriceUsdCents !== null && line.unitPriceUsdCents !== undefined
                          ? formatUsd(line.unitPriceUsdCents)
                          : ''}
                      </td>
                    )}
                    <td className="py-2.5 px-2 text-right font-mono-num whitespace-nowrap">
                      {formatBs(line.unitPriceBsCents ?? 0)}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono-num font-bold whitespace-nowrap">
                      {formatBs(line.lineAmountBsCents ?? 0)}
                      {line.currencyTag === 'USD' ? '*' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl bg-[var(--muted)] p-4 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[var(--muted-fg)]">
              Líneas: <strong className="text-[var(--fg)] font-mono-num">{doc.invoiceLines.length}</strong>
              {' · '}En USD (excluidas): <strong className="text-[var(--fg)] font-mono-num">{usdCount}</strong>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold text-[var(--muted-fg)]">Total Bs</div>
              <div className="text-xl font-bold font-mono-num text-[var(--fg)]">
                {formatBs(doc.totalBsCents ?? 0)}
              </div>
            </div>
          </div>
          {usdCount > 0 && (
            <p className="text-[11px] text-[var(--muted-fg)]">
              * Las líneas marcadas USD conservan su importe de referencia Bs sin conversión y no suman al total Bs.
            </p>
          )}
        </section>
      )}

      {/* === CONSTANCIA DE CONSULTA (página nueva al imprimir si hubo factura) === */}
      {doc.hasConstancia && (
        <section
          className={`rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5 sm:p-6 print-card space-y-4 ${
            doc.hasInvoice ? 'print-page-break' : ''
          }`}
        >
          <div
            className="rounded-xl p-4 text-white flex flex-wrap items-start justify-between gap-2"
            style={{backgroundColor: 'var(--primary)'}}
          >
            <div>
              <h2 className="text-lg font-bold tracking-tight">Constancia de consulta</h2>
              <p className="text-xs opacity-90">{doc.distributorName} · Sin total monetario</p>
            </div>
            <div className="text-right font-mono-num">
              <div className="text-sm font-bold">{doc.code}</div>
              <div className="text-[11px] opacity-90">Finalizada</div>
            </div>
          </div>

          <div className="text-xs text-[var(--muted-fg)] flex flex-wrap gap-x-3 gap-y-1">
            <span>
              Lista: <strong className="text-[var(--fg)]">{doc.listName}</strong>
            </span>
            <span>·</span>
            <span className="font-mono-num">Cerrada: {formatCaracasDateTime(doc.finalizedAt)}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-[var(--muted-fg)]">
                  <th className="py-2 pr-2 font-semibold">Producto consultado</th>
                  <th className="py-2 pl-2 font-semibold text-right">Cantidad ref.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {doc.constanciaLines.map((line) => (
                  <tr key={`${line.order}-${line.name}`}>
                    <td className="py-2.5 pr-2 font-medium text-[var(--fg)]">{line.name}</td>
                    <td className="py-2.5 pl-2 text-right font-mono-num font-bold">{line.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-[var(--muted-fg)]">
            Total de líneas consultadas: <strong className="text-[var(--fg)] font-mono-num">{doc.constanciaLines.length}</strong>
          </p>
        </section>
      )}
    </div>
  );
};
