import React from 'react';
import {
  calcUnitSaleBsCents,
  formatBs,
  formatPercentFromBps,
} from '../../../shared/money.ts';

interface FcTierRowProps {
  boxPriceBsCents: number;
  units: number;
  pctBps: number;
}

export const FcTierRow: React.FC<FcTierRowProps> = ({
  boxPriceBsCents,
  units,
  pctBps,
}) => {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 text-xs font-mono-num leading-snug">
      <span className="font-bold text-[var(--fg)] whitespace-nowrap">
        Venta {formatBs(calcUnitSaleBsCents(boxPriceBsCents, pctBps, units))}
      </span>
      <span aria-hidden="true" className="text-[var(--muted-fg)]">·</span>
      <span className="text-[var(--muted-fg)] whitespace-nowrap">
        {formatPercentFromBps(pctBps)}
      </span>
    </div>
  );
};
