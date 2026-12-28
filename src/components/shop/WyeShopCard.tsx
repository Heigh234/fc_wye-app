import React from 'react';
import {GripVertical, Pencil, ShoppingCart, Trash2} from 'lucide-react';
import type {ShopItemDTO, WyeVariantKey} from '../../../shared/types.ts';
import type {ProductForPurchase} from '../lists/AddPurchaseSheet.tsx';
import {WyeVariantRow} from './WyeVariantRow.tsx';

interface WyeShopCardProps {
  item: ShopItemDTO;
  canDrag: boolean;
  dragHandlers: React.HTMLAttributes<HTMLElement>;
  onEdit: (item: ShopItemDTO) => void;
  onAddToList: (product: ProductForPurchase) => void;
  onRemove: (item: ShopItemDTO) => void;
}

const VARIANT_KEYS: WyeVariantKey[] = ['retail', 'price2', 'price3'];

export const WyeShopCard: React.FC<WyeShopCardProps> = ({
  item,
  canDrag,
  dragHandlers,
  onEdit,
  onAddToList,
  onRemove,
}) => {
  const wv = item.wyeVariants;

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
        <div className="flex-1 min-w-0 space-y-1.5">
          <h3
            className="text-sm font-bold text-[var(--fg)] leading-snug line-clamp-2 sm:truncate"
            title={item.customName}
          >
            {item.customName}
          </h3>

          {item.hasPrice && wv ? (
            <div className="space-y-3">
              {VARIANT_KEYS.map((vk) => (
                <WyeVariantRow
                  key={vk}
                  variantKey={vk}
                  bsCents={wv[vk].bsCents}
                  docQuantity={wv[vk].docQuantity}
                  docUnit={wv[vk].docUnit}
                  units={wv[vk].units}
                  pctBps={wv[vk].pctBps}
                />
              ))}
            </div>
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

          {item.hasPrice && wv && (
            <button
              type="button"
              onClick={() =>
                onAddToList({
                  identityId: item.identityId,
                  documentName: item.documentName || item.lastKnownName,
                  wye: {
                    retail: {
                      usdCents: wv.retail.usdCents ?? 0,
                      bsCents: wv.retail.bsCents ?? 0,
                      quantity: null,
                      sourceUnit: null,
                      comparison: {status: 'none', prevBsCents: null},
                      shopUnits: wv.retail.units,
                      shopPctBps: wv.retail.pctBps,
                    },
                    price2: {
                      usdCents: wv.price2.usdCents ?? 0,
                      bsCents: wv.price2.bsCents ?? 0,
                      quantity: wv.price2.docQuantity ?? 1,
                      sourceUnit: wv.price2.docUnit ?? 'Und.',
                      comparison: {status: 'none', prevBsCents: null},
                      shopUnits: wv.price2.units,
                      shopPctBps: wv.price2.pctBps,
                    },
                    price3: {
                      usdCents: wv.price3.usdCents ?? 0,
                      bsCents: wv.price3.bsCents ?? 0,
                      quantity: wv.price3.docQuantity ?? 1,
                      sourceUnit: wv.price3.docUnit ?? 'Und.',
                      comparison: {status: 'none', prevBsCents: null},
                      shopUnits: wv.price3.units,
                      shopPctBps: wv.price3.pctBps,
                    },
                  },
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
