import React from 'react';
import {
  calcUnitSaleBsCents,
  formatBs,
  formatPercentFromBps,
} from '../../../shared/money.ts';
import {VARIANT_LABELS, type WyeVariantKey} from '../../../shared/types.ts';

interface WyeVariantRowProps {
  variantKey: WyeVariantKey;
  bsCents: number | null;
  docQuantity?: number | null;
  docUnit?: string | null;
  units: number | null;
  pctBps: number;
}

export const WyeVariantRow: React.FC<WyeVariantRowProps> = ({
  variantKey,
  bsCents,
  docQuantity = null,
  docUnit = null,
  units,
  pctBps,
}) => {
  if (bsCents === null) return null;
  const hasDocQty = docQuantity !== null && docQuantity !== undefined && docQuantity > 0;
  const cleanDocUnit = docUnit ? docUnit.trim() : '';
  const hasSale = units !== null && units > 0;
  const saleBs = hasSale ? calcUnitSaleBsCents(bsCents, pctBps, units!) : null;

  return (
    <div className="flex flex-col items-start gap-0.5 text-xs leading-snug">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0 min-w-0">
        <span className="w-[54px] shrink-0 text-[11px] font-semibold text-[var(--muted-fg)]">
          {VARIANT_LABELS[variantKey]}
        </span>
        <span className="font-mono-num text-[var(--muted-fg)] whitespace-nowrap">
          {formatBs(bsCents)}
        </span>
        {hasDocQty && (
          <span className="text-[11px] text-[var(--muted-fg)] whitespace-nowrap">
            · ({cleanDocUnit ? `${docQuantity} ${cleanDocUnit}` : `${docQuantity}`})
          </span>
        )}
      </div>

      {hasSale && saleBs !== null && (
        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0 font-mono-num">
          <span className="text-[11px] font-sans font-semibold text-[var(--muted-fg)]">Venta</span>
          <span className="font-bold text-[var(--fg)] whitespace-nowrap">{formatBs(saleBs)}</span>
          <span className="text-[11px] text-[var(--muted-fg)] whitespace-nowrap">
            ({units}u · {formatPercentFromBps(pctBps)})
          </span>
        </div>
      )}
    </div>
  );
};
