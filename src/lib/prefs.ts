import type {DistributorId} from '../../shared/types.ts';

const KEY_DISTRIBUTOR = 'bodega_last_distributor';
const KEY_STICKY_SEARCH = 'bodega_sticky_purchase_search';
const KEY_STICKY_SUMMARY = 'bodega_sticky_purchase_summary';

export function getSavedDistributor(): DistributorId {
  try {
    const v = localStorage.getItem(KEY_DISTRIBUTOR);
    return v === 'wye' ? 'wye' : 'fc';
  } catch {
    return 'fc';
  }
}

export function saveDistributor(dist: DistributorId): void {
  try {
    localStorage.setItem(KEY_DISTRIBUTOR, dist);
  } catch {
    // ignore storage quota
  }
}

// §17.3 Preferencias locales independientes de fijación, comunes a FC y W&E.
// Ambas comienzan activadas (true).
export function getStickyPurchasePrefs(): {searchFixed: boolean; summaryFixed: boolean} {
  try {
    const s = localStorage.getItem(KEY_STICKY_SEARCH);
    const r = localStorage.getItem(KEY_STICKY_SUMMARY);
    return {
      searchFixed: s === null ? true : s === '1',
      summaryFixed: r === null ? true : r === '1',
    };
  } catch {
    return {searchFixed: true, summaryFixed: true};
  }
}

export function setStickyPurchaseSearch(val: boolean): void {
  try {
    localStorage.setItem(KEY_STICKY_SEARCH, val ? '1' : '0');
  } catch {
    // ignore
  }
}

export function setStickyPurchaseSummary(val: boolean): void {
  try {
    localStorage.setItem(KEY_STICKY_SUMMARY, val ? '1' : '0');
  } catch {
    // ignore
  }
}
