import React, {useEffect} from 'react';
import {Check, X} from 'lucide-react';
import {formatBs} from '../../../shared/money.ts';
import type {DistributorId, DistributorInfo} from '../../../shared/types.ts';

interface DistributorSheetProps {
  open: boolean;
  active: DistributorId;
  distributors: DistributorInfo[];
  locked: boolean;
  onSelect: (dist: DistributorId) => void;
  onClose: () => void;
}

export const DistributorSheet: React.FC<DistributorSheetProps> = ({
  open,
  active,
  distributors,
  locked,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const list: Array<{id: DistributorId; title: string; primary: string; soft: string}> = [
    {id: 'fc', title: 'Bodega FC', primary: '#2D6A4F', soft: '#D8F3E3'},
    {id: 'wye', title: 'La Mano de Dios - W&E', primary: '#111111', soft: '#F5F5F4'},
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dist-sheet-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--border)] sm:hidden" />
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 id="dist-sheet-title" className="text-lg font-bold text-[var(--fg)]">
            Cambiar de distribuidora
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)] hover:bg-[var(--muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {locked && (
          <p className="mb-3 text-xs text-[var(--danger)] font-medium">
            Hay una subida de PDF iniciada en este contexto. Espera a que termine para cambiar.
          </p>
        )}

        <div className="space-y-3">
          {list.map((opt) => {
            const info = distributors.find((d) => d.id === opt.id);
            const isSelected = active === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={locked && !isSelected}
                onClick={() => {
                  if (!isSelected) onSelect(opt.id);
                  onClose();
                }}
                className="w-full min-h-[76px] p-4 rounded-2xl border text-left flex items-center justify-between gap-3 transition-colors disabled:opacity-50"
                style={{
                  borderColor: isSelected ? opt.primary : 'var(--border)',
                  backgroundColor: isSelected ? opt.soft : 'var(--card)',
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-start gap-2">
                    <span
                      className="inline-block w-3 h-3 rounded-sm shrink-0 mt-1"
                      style={{backgroundColor: opt.primary}}
                      aria-hidden="true"
                    />
                    <span className="text-base font-bold text-[var(--fg)] leading-snug">{opt.title}</span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted-fg)] font-mono-num">
                    {info && info.activeProductCount > 0 ? (
                      <>
                        {info.activeProductCount} productos
                        {info.activeRateCents ? ` · Tasa ${formatBs(info.activeRateCents)}` : ''}
                        {opt.id === 'fc' && info.activeLoadDateDisplay ? ` · ${info.activeLoadDateDisplay}` : ''}
                      </>
                    ) : (
                      'Sin catálogo cargado'
                    )}
                  </p>
                </div>
                {isSelected && (
                  <span
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0"
                    style={{backgroundColor: opt.primary}}
                    aria-label="Activa"
                  >
                    <Check className="w-4 h-4" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
