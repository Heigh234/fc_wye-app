import React, {memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowDown, ArrowUp, Plus, Search, ShoppingBag, Store} from 'lucide-react';
import {
  calcUnitBaseBsCents,
  calcUnitSaleBsCents,
  formatBs,
  formatPercentFromBps,
  formatUsd,
} from '../../../shared/money.ts';
import {normalizeForSearch} from '../../../shared/normalize.ts';
import type {
  CatalogItem,
  DistributorId,
  FcCatalogItem,
  PriceComparison,
  WyeCatalogItem,
  WyeVariantData,
} from '../../../shared/types.ts';
import {ApiError, apiRequest, apiRequestWithEtag} from '../../lib/api.ts';
import {
  getCachedCatalog,
  getOrBuildCatalogSearchTexts,
  markCatalogItemInShop,
  setCachedCatalog,
  type CatalogLoadInfo,
} from '../../lib/catalogCache.ts';
import type {ProductForPurchase} from '../lists/AddPurchaseSheet.tsx';

interface CatalogViewProps {
  distributorId: DistributorId;
  onOpenUpload: () => void;
  onAddToList: (product: ProductForPurchase) => void;
  onAddedToShop: (msg: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

const ComparisonBadge = memo<{cmp: PriceComparison}>(({cmp}) => {
  if (cmp.status === 'none' || cmp.status === 'same') return null;
  if (cmp.status === 'presentation_changed') {
    return (
      <div className="mt-1 text-xs font-medium text-amber-800">
        Cambió la presentación · Antes: {cmp.prevQuantity} / Ahora: {cmp.currQuantity}
      </div>
    );
  }
  if (cmp.status === 'up') {
    return (
      <div className="mt-0.5 inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--danger)]">
        <span className="inline-flex items-center gap-0.5">
          <ArrowUp className="w-3.5 h-3.5" />
          Subió
        </span>
        {cmp.prevBsCents !== null && (
          <span className="font-normal text-[var(--muted-fg)] font-mono-num">
            Antes: {formatBs(cmp.prevBsCents)}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="mt-0.5 inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--down)]">
      <span className="inline-flex items-center gap-0.5">
        <ArrowDown className="w-3.5 h-3.5" />
        Bajó
      </span>
      {cmp.prevBsCents !== null && (
        <span className="font-normal text-[var(--muted-fg)] font-mono-num">
          Antes: {formatBs(cmp.prevBsCents)}
        </span>
      )}
    </div>
  );
});
ComparisonBadge.displayName = 'ComparisonBadge';

const WyeVariantBlock = memo<{label: string; data: WyeVariantData}>(({label, data}) => {
  const hasUnits = data.shopUnits !== null && data.shopUnits > 0;
  return (
    <div className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[var(--fg)]">
          {label}
          {data.quantity !== null && (
            <span className="ml-1 font-normal text-[var(--muted-fg)]">
              ({data.quantity} {data.sourceUnit})
            </span>
          )}
        </span>
      </div>
      <div className="font-mono-num">
        <div className="text-sm font-bold text-[var(--fg)]">{formatBs(data.bsCents)}</div>
        <div className="text-xs text-[var(--muted-fg)]">({formatUsd(data.usdCents)})</div>
      </div>
      <ComparisonBadge cmp={data.comparison} />
      {hasUnits ? (
        <div className="pt-1 border-t border-[var(--border)] text-[11px] text-[var(--muted-fg)] font-mono-num space-y-0.5">
          <div>Base: {formatBs(calcUnitBaseBsCents(data.bsCents, data.shopUnits!))}</div>
          <div className="font-semibold text-[var(--fg)]">
            Venta ({formatPercentFromBps(data.shopPctBps)}):{' '}
            {formatBs(calcUnitSaleBsCents(data.bsCents, data.shopPctBps, data.shopUnits!))}
          </div>
        </div>
      ) : null}
    </div>
  );
});
WyeVariantBlock.displayName = 'WyeVariantBlock';

interface FcCardProps {
  item: FcCatalogItem;
  isAdding: boolean;
  onAddToShop: (identityId: string) => void;
  onAddToList: (product: ProductForPurchase) => void;
}

const FcCatalogCard = memo<FcCardProps>(({item, isAdding, onAddToShop, onAddToList}) => (
  <article className="catalog-card-fc rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 flex flex-col justify-between gap-3">
    <div>
      <h3 className="text-sm font-bold text-[var(--fg)] leading-snug break-words">
        {item.pdfName}
      </h3>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="text-xs text-[var(--muted-fg)]">Por caja · </span>
          <span className="text-lg font-bold font-mono-num text-[var(--fg)]">
            {formatBs(item.boxPriceBsCents)}
          </span>
        </div>
        {item.inShop && (
          <span className="text-xs font-semibold" style={{color: 'var(--primary)'}}>
            En Mi Tienda
          </span>
        )}
      </div>
      <ComparisonBadge cmp={item.comparison} />
    </div>

    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
      <button
        type="button"
        disabled={item.inShop || isAdding}
        onClick={() => onAddToShop(item.identityId)}
        className="flex-1 min-h-[44px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
      >
        <Store className="w-4 h-4 shrink-0" />
        {item.inShop ? 'En Mi Tienda' : 'Agregar a mi tienda'}
      </button>
      <button
        type="button"
        onClick={() =>
          onAddToList({
            identityId: item.identityId,
            documentName: item.pdfName,
            fcBoxPriceBsCents: item.boxPriceBsCents,
          })
        }
        className="flex-1 min-h-[44px] px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
        style={{backgroundColor: 'var(--primary)'}}
      >
        <Plus className="w-4 h-4 shrink-0" />
        Agregar a lista
      </button>
    </div>
  </article>
));
FcCatalogCard.displayName = 'FcCatalogCard';

interface WyeCardProps {
  item: WyeCatalogItem;
  isAdding: boolean;
  onAddToShop: (identityId: string) => void;
  onAddToList: (product: ProductForPurchase) => void;
}

const WyeCatalogCard = memo<WyeCardProps>(({item, isAdding, onAddToShop, onAddToList}) => (
  <article className="catalog-card-wye rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 space-y-3">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-[var(--fg)] leading-snug break-words">
          {item.sourceName}
        </h3>
        <p className="mt-0.5 text-xs text-[var(--muted-fg)]">
          {item.category} · Descto. ref. {formatPercentFromBps(item.discountBps)}
          {item.inShop ? ' · En Mi Tienda' : ''}
        </p>
      </div>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <WyeVariantBlock label="DETAL" data={item.retail} />
      <WyeVariantBlock label="Precio 2" data={item.price2} />
      <WyeVariantBlock label="Precio 3" data={item.price3} />
    </div>

    {(!item.inShop || (!item.retail.shopUnits && !item.price2.shopUnits && !item.price3.shopUnits)) && (
      <p className="text-[11px] text-[var(--muted-fg)]">
        Configura las unidades para calcular el precio unitario y de venta.
      </p>
    )}

    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
      <button
        type="button"
        disabled={item.inShop || isAdding}
        onClick={() => onAddToShop(item.identityId)}
        className="flex-1 min-h-[44px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
      >
        <Store className="w-4 h-4 shrink-0" />
        {item.inShop ? 'En Mi Tienda' : 'Agregar a mi tienda'}
      </button>
      <button
        type="button"
        onClick={() =>
          onAddToList({
            identityId: item.identityId,
            documentName: item.sourceName,
            wye: {
              retail: item.retail,
              price2: item.price2,
              price3: item.price3,
            },
          })
        }
        className="flex-1 min-h-[44px] px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
        style={{backgroundColor: 'var(--primary)'}}
      >
        <Plus className="w-4 h-4 shrink-0" />
        Agregar a lista
      </button>
    </div>
  </article>
));
WyeCatalogCard.displayName = 'WyeCatalogCard';

const PAGE_SIZE = 60;

export const CatalogView: React.FC<CatalogViewProps> = ({
  distributorId,
  onOpenUpload,
  onAddToList,
  onAddedToShop,
  onNotify,
}) => {
  const initialCache = getCachedCatalog(distributorId);
  const [load, setLoad] = useState<CatalogLoadInfo | null>(initialCache?.load ?? null);
  const [allItems, setAllItems] = useState<CatalogItem[]>(initialCache?.items ?? []);
  const [categories, setCategories] = useState<string[]>(initialCache?.categories ?? []);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const deferredQuery = useDeferredValue(query);
  const deferredCategory = useDeferredValue(category);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<string | null>(null);
  const [addingShopId, setAddingShopId] = useState<string | null>(null);
  const reqIdRef = useRef(0);
  const searchInputId = `catalog-search-${distributorId}`;
  const categorySelectId = `catalog-category-${distributorId}`;

  const fetchCatalog = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    const cached = getCachedCatalog(distributorId);
    if (!cached) {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await apiRequestWithEtag<{
        load: CatalogLoadInfo | null;
        categories: string[];
        items: CatalogItem[];
      }>(`/api/d/${distributorId}/catalog`, {etag: cached?.etag});
      if (reqId !== reqIdRef.current) return;
      if (!res.notModified) {
        const nextItems = res.data.items || [];
        const nextCategories = res.data.categories || [];
        setCachedCatalog(distributorId, {
          etag: res.etag,
          load: res.data.load,
          categories: nextCategories,
          items: nextItems,
          searchTexts: null,
        });
        setLoad(res.data.load);
        setCategories(nextCategories);
        setAllItems(nextItems);
      }
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      if (!cached) {
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar el catálogo.');
      }
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, [distributorId]);

  useEffect(() => {
    const controller = new AbortController();
    const cached = getCachedCatalog(distributorId);
    let active = true;

    apiRequestWithEtag<{
      load: CatalogLoadInfo | null;
      categories: string[];
      items: CatalogItem[];
    }>(`/api/d/${distributorId}/catalog`, {etag: cached?.etag, signal: controller.signal})
      .then((res) => {
        if (!active) return;
        if (!res.notModified) {
          const nextItems = res.data.items || [];
          const nextCategories = res.data.categories || [];
          setCachedCatalog(distributorId, {
            etag: res.etag,
            load: res.data.load,
            categories: nextCategories,
            items: nextItems,
            searchTexts: null,
          });
          setLoad(res.data.load);
          setCategories(nextCategories);
          setAllItems(nextItems);
        }
        setError(null);
      })
      .catch((err) => {
        if (!active || (err instanceof ApiError && err.code === 'ABORTED')) return;
        if (!cached) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar el catálogo.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [distributorId]);

  // Construye el índice normalizado de búsqueda en tiempo ocioso tras pintar las primeras 60 tarjetas
  useEffect(() => {
    if (allItems.length === 0) return;

    const runIndex = () => {
      getOrBuildCatalogSearchTexts(distributorId, allItems);
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(runIndex, {timeout: 1200});
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(runIndex, 80);
    return () => window.clearTimeout(timer);
  }, [allItems, distributorId]);

  const filtered = useMemo(() => {
    const normQuery = normalizeForSearch(deferredQuery);
    const tokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];
    if (tokens.length === 0 && !deferredCategory) return allItems;

    const searchMap = tokens.length > 0 ? getOrBuildCatalogSearchTexts(distributorId, allItems) : null;

    return allItems.filter((item) => {
      if (item.distributorId === 'wye' && deferredCategory && item.category !== deferredCategory) {
        return false;
      }
      if (tokens.length === 0) return true;
      const haystack = searchMap?.get(item.identityId) ?? '';
      return tokens.every((t) => haystack.includes(t));
    });
  }, [allItems, distributorId, deferredQuery, deferredCategory]);

  const handleAddToShop = useCallback(
    async (identityId: string) => {
      setAddingShopId((curr) => (curr === identityId ? curr : identityId));
      try {
        const res = await apiRequest<{restored: boolean; alreadyExists: boolean}>(
          `/api/d/${distributorId}/shop`,
          {
            method: 'POST',
            body: JSON.stringify({identityId}),
          }
        );
        markCatalogItemInShop(distributorId, identityId);
        setAllItems((prev) =>
          prev.map((it) => (it.identityId === identityId ? {...it, inShop: true} : it))
        );
        onAddedToShop(
          res.restored
            ? 'Producto restaurado en Mi Tienda con su configuración previa.'
            : res.alreadyExists
            ? 'Este producto ya está en Mi Tienda.'
            : 'Producto agregado a Mi Tienda.'
        );
      } catch (err) {
        onNotify(err instanceof ApiError ? err.message : 'No se pudo agregar a Mi Tienda.', 'error');
      } finally {
        setAddingShopId(null);
      }
    },
    [distributorId, onAddedToShop, onNotify]
  );

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-12 rounded-2xl bg-[var(--muted)] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-[var(--muted)] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center space-y-3">
        <p className="text-sm text-[var(--danger)] font-medium">{error}</p>
        <button
          type="button"
          onClick={fetchCatalog}
          className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (!load) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center space-y-4">
        <ShoppingBag className="w-10 h-10 mx-auto text-[var(--muted-fg)]" />
        <p className="text-sm text-[var(--muted-fg)] max-w-md mx-auto leading-relaxed">
          {distributorId === 'fc'
            ? 'Aún no has cargado ninguna lista de precios. Carga el PDF de tu distribuidor para ver los productos.'
            : 'Aún no has cargado ninguna lista de precios de La Mano de Dios - W&E. Carga el PDF de La Mano de Dios - W&E para ver los productos.'}
        </p>
        <button
          type="button"
          onClick={onOpenUpload}
          className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white"
          style={{backgroundColor: 'var(--primary)'}}
        >
          Cargar PDF
        </button>
      </div>
    );
  }

  const visibleItems = filtered.slice(0, visibleCount);

  return (
    <div className="space-y-4">
      {/* Franja informativa del catálogo vigente + buscador fijo sin desenfoque costoso */}
      <div className="sticky top-[57px] z-20 -mx-4 px-4 sm:mx-0 sm:px-0 py-2 bg-[var(--bg)] space-y-2.5">
        <div
          className="rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{backgroundColor: 'var(--primary-soft)', color: 'var(--fg)'}}
        >
          <span className="font-semibold">
            {distributorId === 'fc' ? 'Bodega FC' : 'La Mano de Dios - W&E'}
            <span className="font-normal font-mono-num">
              {' · '}Tasa {formatBs(load.rateCents)}
              {distributorId === 'fc' && load.documentDateDisplay ? ` · Fecha ${load.documentDateDisplay}` : ''}
              {' · '}{filtered.length} de {load.productCount}
            </span>
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--muted-fg)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={searchInputId}
              name="catalogSearch"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Buscar en el catálogo"
              placeholder="Buscar en el catálogo"
              className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-sm text-[var(--fg)]"
            />
          </div>
          {distributorId === 'wye' && categories.length > 0 && (
            <select
              id={categorySelectId}
              name="catalogCategory"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setVisibleCount(PAGE_SIZE);
              }}
              aria-label="Filtrar por categoría"
              className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 text-sm text-[var(--fg)] sm:w-56"
            >
              <option value="">Todas las categorías</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center">
          <p className="text-sm text-[var(--muted-fg)]">No se encontraron productos para esta búsqueda.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visibleItems.map((item) =>
            item.distributorId === 'fc' ? (
              <FcCatalogCard
                key={item.identityId}
                item={item as FcCatalogItem}
                isAdding={addingShopId === item.identityId}
                onAddToShop={handleAddToShop}
                onAddToList={onAddToList}
              />
            ) : (
              <WyeCatalogCard
                key={item.identityId}
                item={item as WyeCatalogItem}
                isAdding={addingShopId === item.identityId}
                onAddToShop={handleAddToShop}
                onAddToList={onAddToList}
              />
            )
          )}
        </div>
      )}

      {visibleItems.length < filtered.length && (
        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            className="min-h-[44px] px-6 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-sm font-semibold text-[var(--fg)]"
          >
            Mostrar más ({filtered.length - visibleItems.length} restantes)
          </button>
        </div>
      )}
    </div>
  );
};
