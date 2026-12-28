import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {LayoutGrid, Search} from 'lucide-react';
import {matchesMultiWordSearch} from '../../../shared/normalize.ts';
import type {DistributorId, ShopItemDTO} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import type {ProductForPurchase} from '../lists/AddPurchaseSheet.tsx';
import {ConfirmDialog} from '../ui/ConfirmDialog.tsx';
import {CompactReorderGrid} from './CompactReorderGrid.tsx';
import {FcShopCard} from './FcShopCard.tsx';
import {FcShopEditor} from './FcShopEditor.tsx';
import {WyeShopCard} from './WyeShopCard.tsx';
import {WyeShopEditor} from './WyeShopEditor.tsx';

interface MyShopViewProps {
  distributorId: DistributorId;
  refreshRef: React.RefObject<(() => void) | null>;
  onGoToCatalog: () => void;
  onAddToList: (product: ProductForPurchase) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export const MyShopView: React.FC<MyShopViewProps> = ({
  distributorId,
  refreshRef,
  onGoToCatalog,
  onAddToList,
  onNotify,
}) => {
  const [items, setItems] = useState<ShopItemDTO[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ShopItemDTO | null>(null);
  const [removing, setRemoving] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [compactReorder, setCompactReorder] = useState(false);
  const loadedDistRef = useRef<DistributorId | null>(null);

  const fetchShop = useCallback(
    async (opts?: {silent?: boolean}) => {
      const showSkeleton = !opts?.silent && loadedDistRef.current !== distributorId;
      if (showSkeleton) {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await apiRequest<{items: ShopItemDTO[]}>(`/api/d/${distributorId}/shop`);
        setItems(data.items);
        loadedDistRef.current = distributorId;
      } catch (err) {
        if (showSkeleton) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar Mi Tienda.');
        } else {
          onNotify(err instanceof ApiError ? err.message : 'No se pudo actualizar Mi Tienda.', 'error');
        }
      } finally {
        if (showSkeleton) {
          setLoading(false);
        }
      }
    },
    [distributorId, onNotify]
  );

  // Registrar refresco externo silencioso (preserva scroll y búsqueda)
  useEffect(() => {
    refreshRef.current = () => {
      fetchShop({silent: true});
    };
    return () => {
      refreshRef.current = null;
    };
  }, [refreshRef, fetchShop]);

  // Carga inicial al montar o cambiar de distribuidora (keyed)
  useEffect(() => {
    let cancelled = false;
    const isInitial = loadedDistRef.current !== distributorId;
    apiRequest<{items: ShopItemDTO[]}>(`/api/d/${distributorId}/shop`)
      .then((data) => {
        if (cancelled) return;
        setItems(data.items);
        setError(null);
        loadedDistRef.current = distributorId;
      })
      .catch((err) => {
        if (cancelled) return;
        if (isInitial) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar Mi Tienda.');
        } else {
          onNotify(err instanceof ApiError ? err.message : 'No se pudo actualizar Mi Tienda.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled && isInitial) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [distributorId, onNotify]);

  // Actualización puntual en memoria: cero parpadeos y posición de scroll intacta
  const handleItemUpdated = useCallback((updated: ShopItemDTO) => {
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  const filtered = useMemo(() => {
    if (!query.trim()) return items;
    return items.filter((it) =>
      matchesMultiWordSearch(
        `${it.customName} ${it.documentName ?? ''} ${it.lastKnownName} ${it.normalizedName}`,
        query
      )
    );
  }, [items, query]);

  const persistOrder = async (next: ShopItemDTO[]) => {
    const prevItems = items;
    setItems(next);
    try {
      await apiRequest(`/api/d/${distributorId}/shop/reorder`, {
        method: 'PUT',
        body: JSON.stringify({orderedIds: next.map((i) => i.id)}),
      });
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo guardar el orden.', 'error');
      const payloadItems = err instanceof ApiError ? (err.data?.items as ShopItemDTO[] | undefined) : undefined;
      if (payloadItems) {
        setItems(payloadItems);
      } else if (err instanceof ApiError && err.isNetwork) {
        setItems(prevItems);
      } else {
        fetchShop({silent: true});
      }
    }
  };

  const handleMove = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    persistOrder(copy);
  };

  const handleRemoveConfirm = async () => {
    if (!removeTarget || removing) return;
    const removedId = removeTarget.id;
    setRemoving(true);
    try {
      await apiRequest(`/api/d/${distributorId}/shop/${removedId}`, {method: 'DELETE'});
      setItems((prev) => prev.filter((it) => it.id !== removedId));
      if (editingId === removedId) setEditingId(null);
      setRemoveTarget(null);
      onNotify('Producto retirado de Mi Tienda. Su configuración se conserva para recuperarla luego.', 'info');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo retirar.', 'error');
    } finally {
      setRemoving(false);
    }
  };

  const editingIndex = editingId ? items.findIndex((it) => it.id === editingId) : -1;
  const editingItem = editingIndex >= 0 ? items[editingIndex] : null;
  const canDrag = !query.trim();

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-12 rounded-2xl bg-[var(--muted)] animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-[88px] rounded-2xl bg-[var(--muted)] animate-pulse" />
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
          onClick={() => fetchShop()}
          className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold"
        >
          Reintentar
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center space-y-4">
        <p className="text-sm text-[var(--muted-fg)]">Aún no tienes productos en tu tienda.</p>
        <button
          type="button"
          onClick={onGoToCatalog}
          className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white"
          style={{backgroundColor: 'var(--primary)'}}
        >
          Ver todos los productos
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {compactReorder && (
        <CompactReorderGrid
          items={items}
          onPersistOrder={persistOrder}
          onExit={() => setCompactReorder(false)}
        />
      )}

      <div className={compactReorder ? 'lg:hidden space-y-3' : 'space-y-3'}>
        <div className="sticky top-[57px] z-20 -mx-4 px-4 sm:mx-0 sm:px-0 py-2 bg-[var(--bg)] flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--muted-fg)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={`myshop-search-${distributorId}`}
              name="myshop-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar en Mi Tienda"
              placeholder="Buscar en Mi Tienda"
              className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-sm text-[var(--fg)]"
            />
          </div>
          {items.length > 1 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setEditingId(null);
                setCompactReorder(true);
              }}
              className="hidden lg:inline-flex min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <LayoutGrid className="w-4 h-4 text-[var(--primary)]" />
              Reordenar (PC)
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center text-sm text-[var(--muted-fg)]">
            Sin coincidencias en Mi Tienda para “{query.trim()}”.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            {filtered.map((item, idx) => {
              const dragHandlers: React.HTMLAttributes<HTMLElement> = {
                draggable: canDrag,
                onDragStart: () => setDragIndex(idx),
                onDragOver: (e) => {
                  if (canDrag) e.preventDefault();
                },
                onDrop: () => {
                  if (!canDrag || dragIndex === null || dragIndex === idx) return;
                  const copy = [...items];
                  const [moved] = copy.splice(dragIndex, 1);
                  copy.splice(idx, 0, moved);
                  setDragIndex(null);
                  persistOrder(copy);
                },
              };

              if (distributorId === 'fc') {
                return (
                  <FcShopCard
                    key={item.id}
                    item={item}
                    canDrag={canDrag}
                    dragHandlers={dragHandlers}
                    onEdit={(it) => setEditingId(it.id)}
                    onAddToList={onAddToList}
                    onRemove={setRemoveTarget}
                  />
                );
              }
              return (
                <WyeShopCard
                  key={item.id}
                  item={item}
                  canDrag={canDrag}
                  dragHandlers={dragHandlers}
                  onEdit={(it) => setEditingId(it.id)}
                  onAddToList={onAddToList}
                  onRemove={setRemoveTarget}
                />
              );
            })}
          </div>
        )}
      </div>

      {distributorId === 'fc' ? (
        <FcShopEditor
          item={editingItem}
          index={editingIndex}
          total={items.length}
          onClose={() => setEditingId(null)}
          onMove={handleMove}
          onItemUpdated={handleItemUpdated}
          onItemRemoved={(removedId) => setItems((prev) => prev.filter((it) => it.id !== removedId))}
          onNotify={onNotify}
        />
      ) : (
        <WyeShopEditor
          item={editingItem}
          index={editingIndex}
          total={items.length}
          onClose={() => setEditingId(null)}
          onMove={handleMove}
          onItemUpdated={handleItemUpdated}
          onItemRemoved={(removedId) => setItems((prev) => prev.filter((it) => it.id !== removedId))}
          onNotify={onNotify}
        />
      )}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Quitar de Mi Tienda"
        description={
          removeTarget
            ? `Se quitará “${removeTarget.customName}” de Mi Tienda. No se borran líneas de listas existentes y su configuración (nombre, unidades y porcentajes) se conserva si decides volver a agregarlo.`
            : ''
        }
        confirmLabel="Quitar"
        destructive
        loading={removing}
        onConfirm={handleRemoveConfirm}
        onCancel={() => {
          if (!removing) setRemoveTarget(null);
        }}
      />
    </div>
  );
};
