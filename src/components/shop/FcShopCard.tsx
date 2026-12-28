import React from 'react';
import {GripVertical, Pencil, ShoppingCart, Trash2} from 'lucide-react';
import {formatBs} from '../../../shared/money.ts';
import type {ShopItemDTO} from '../../../shared/types.ts';
import type {ProductForPurchase} from '../lists/AddPurchaseSheet.tsx';
import {FcTierRow} from './FcTierRow.tsx';

interface FcShopCardProps {
  item: ShopItemDTO;
  canDrag: boolean;
  dragHandlers: React.HTMLAttributes<HTMLElement>;
  onEdit: (item: ShopItemDTO) => void;
  onAddToList: (product: ProductForPurchase) => void;
  onRemove: (item: ShopItemDTO) => void;
}

export const FcShopCard: React.FC<FcShopCardProps> = ({
  item,
  canDrag,
  dragHandlers,
  onEdit,
  onAddToList,
  onRemove,
}) => {
  const priceBs = item.fcBoxPriceBsCents;
  const units = item.fcUnits;
  const hasValidCalc = item.hasPrice && priceBs !== null && units !== null && units > 0;
  const tiers = item.fcTiers.length > 0 ? item.fcTiers : [{id: 'default', pctBps: 0, position: 0}];

  return (
    <article
      {...dragHandlers}
      className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 sm:px-4 sm:py-3 flex items-center gap-2 transition-colors hover:border-[var(--primary)]/40"
    >
      {canDrag && (
        <div
          className="min-h-[44px] w-5 flex items-center justify-center text-[var(--muted-fg)] cursor-grab active:cursor-grabbing shrink-0"
          title="Arrastrar para reordenar"
          aria-hidden="true"
        >
          <GripVertical className="w-4 h-4" />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        <div className="flex-1 min-w-0 space-y-1">
          <h3 className="text-sm font-bold text-[var(--fg)] leading-snug line-clamp-2 sm:truncate" title={item.customName}>
            {item.customName}
          </h3>

          {item.hasPrice && priceBs !== null ? (
            <>
              <p className="text-xs text-[var(--muted-fg)] font-mono-num">
                <span>PDF {formatBs(priceBs)}</span>
                {units !== null && units > 0 && (
                  <>
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span className="font-sans">{units} und</span>
                  </>
                )}
              </p>

              {hasValidCalc ? (
                <div className="space-y-0.5">
                  {tiers.map((tier) => (
                    <FcTierRow
                      key={tier.id}
                      boxPriceBsCents={priceBs}
                      units={units!}
                      pctBps={tier.pctBps}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--muted-fg)]">
                  Configura unidades para ver venta
                </p>
              )}
            </>
          ) : (
            <p className="text-xs font-semibold text-[var(--danger)]">
              Sin precio en el catálogo vigente
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onEdit(item)}
            title="Editar producto"
            aria-label={`Editar ${item.customName}`}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--muted)] transition-colors"
          >
            <Pencil className="w-4 h-4" />
          </button>

          {item.hasPrice && priceBs !== null && (
            <button
              type="button"
              onClick={() =>
                onAddToList({
                  identityId: item.identityId,
                  documentName: item.documentName || item.lastKnownName,
                  fcBoxPriceBsCents: priceBs,
                })
              }
              title="Agregar a lista de compra"
              aria-label={`Comprar ${item.customName}`}
              className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] flex items-center justify-center text-[var(--primary)] hover:bg-[var(--muted)] transition-colors"
            >
              <ShoppingCart className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => onRemove(item)}
            title="Quitar de Mi Tienda"
            aria-label={`Quitar ${item.customName}`}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] flex items-center justify-center text-[var(--danger)] hover:bg-red-50 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </article>
  );
};
