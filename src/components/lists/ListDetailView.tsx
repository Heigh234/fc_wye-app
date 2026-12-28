import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUp,
  Check,
  FileText,
  GripVertical,
  Link2,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {formatBs, formatUsd} from '../../../shared/money.ts';
import {matchesMultiWordSearch} from '../../../shared/normalize.ts';
import {
  VARIANT_LABELS,
  type CatalogItem,
  type CurrencyTag,
  type DistributorId,
  type FcCatalogItem,
  type FinalDocumentDTO,
  type ListDetailDTO,
  type ListItemDTO,
  type ListSummaryDTO,
  type PurchaseVariantKey,
  type ShopItemDTO,
  type WyeCatalogItem,
} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {
  getStickyPurchasePrefs,
  setStickyPurchaseSearch,
  setStickyPurchaseSummary,
} from '../../lib/prefs.ts';
import {ConfirmDialog} from '../ui/ConfirmDialog.tsx';
import {AddPurchaseSheet, type ProductForPurchase} from './AddPurchaseSheet.tsx';

interface ListDetailViewProps {
  distributorId: DistributorId;
  listId: string;
  onBack: () => void;
  onOpenDocument: (doc: FinalDocumentDTO) => void;
  onSelectList: (listId: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export const ListDetailView: React.FC<ListDetailViewProps> = ({
  distributorId,
  listId,
  onBack,
  onOpenDocument,
  onSelectList,
  onNotify,
}) => {
  const [list, setList] = useState<ListDetailDTO | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [shopItems, setShopItems] = useState<ShopItemDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // §17.3 Preferencias locales independientes de fijación (comunes a FC y W&E)
  const [stickySearch, setStickySearch] = useState(() => getStickyPurchasePrefs().searchFixed);
  const [stickySummary, setStickySummary] = useState(() => getStickyPurchasePrefs().summaryFixed);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);

  // Renombrar lista abierta
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  // Buscador de compra
  const [purchaseQuery, setPurchaseQuery] = useState('');
  const [addProduct, setAddProduct] = useState<ProductForPurchase | null>(null);

  // Buscador/agregador de consulta
  const [consultQuery, setConsultQuery] = useState('');

  // Modal de vinculación
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [compatibleLists, setCompatibleLists] = useState<ListSummaryDTO[]>([]);
  const [selectedLinkId, setSelectedLinkId] = useState<string>('');
  const [confirmLink, setConfirmLink] = useState(false);

  // Finalización
  const [showFinalizeConfirm, setShowFinalizeConfirm] = useState(false);
  const [finalizing, setFinalizing] = useState(false);

  // Confirmación al eliminar una línea (compra o consulta, FC y W&E)
  const [deleteItemTarget, setDeleteItemTarget] = useState<{
    id: string;
    name: string;
    section: 'purchase' | 'consultation';
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);
  const [movingItemId, setMovingItemId] = useState<string | null>(null);
  const [restoreTick, setRestoreTick] = useState(0);

  // Drag & Drop
  const [dragState, setDragState] = useState<{section: 'purchase' | 'consultation'; idx: number} | null>(null);

  // Control monotónico de versión y cola secuencial local (evita auto-conflictos al tocar varios botones rápido)
  const listVersionRef = useRef<number | null>(null);
  const activeListIdRef = useRef<string>(listId);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  const applyServerList = useCallback((nextList: ListDetailDTO, opts?: {force?: boolean}) => {
    const force = Boolean(opts?.force);
    if (!force && activeListIdRef.current === nextList.id && listVersionRef.current !== null && nextList.version < listVersionRef.current) {
      return;
    }
    if (activeListIdRef.current !== nextList.id) {
      if (!force) return;
      activeListIdRef.current = nextList.id;
    }
    listVersionRef.current = nextList.version;
    setList((prev) => {
      if (!force && prev && prev.id === nextList.id && nextList.version < prev.version) {
        return prev;
      }
      return nextList;
    });
    setNameDraft(nextList.name);
  }, []);

  const loadData = useCallback(
    async (opts?: {silent?: boolean}) => {
      const silent = Boolean(opts?.silent);
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const detailRes = await apiRequest<{list: ListDetailDTO}>(`/api/d/${distributorId}/lists/${listId}`);
        applyServerList(detailRes.list, {force: true});

        if (detailRes.list.status === 'open') {
          const promises: Promise<void>[] = [];
          if (detailRes.list.type === 'purchase' || detailRes.list.type === 'linked') {
            promises.push(
              apiRequest<{items: CatalogItem[]}>(`/api/d/${distributorId}/catalog`)
                .then((c) => setCatalog(c.items))
                .catch(() => setCatalog([]))
            );
          }
          if (detailRes.list.type === 'consultation' || detailRes.list.type === 'linked') {
            promises.push(
              apiRequest<{items: ShopItemDTO[]}>(`/api/d/${distributorId}/shop`)
                .then((s) => setShopItems(s.items))
                .catch(() => setShopItems([]))
            );
          }
          await Promise.all(promises);
        }
      } catch (err) {
        if (!silent) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [distributorId, listId, applyServerList]
  );

  const handleListMutationError = useCallback(
    async (err: unknown, fallback: string) => {
      const msg = err instanceof ApiError ? err.message : fallback;
      onNotify(msg, 'error');
      if (!(err instanceof ApiError)) return;
      if (err.isNetwork) {
        // Restaurar de inmediato las entradas visuales al último valor real confirmado por el servidor
        setRestoreTick((t) => t + 1);
        setList((prev) => {
          if (prev) setNameDraft(prev.name);
          return prev;
        });
        return;
      }
      if (err.code === 'LIST_NOT_FOUND') {
        onBack();
        return;
      }
      const payloadList = err.data?.list as ListDetailDTO | undefined;
      if (payloadList) {
        applyServerList(payloadList, {force: true});
        if (err.code === 'CATALOG_CHANGED') {
          await loadData({silent: true});
        }
        return;
      }
      if (err.status === 409 || err.status === 404) {
        await loadData({silent: true});
      }
    },
    [onNotify, onBack, applyServerList, loadData]
  );

  const enqueueMutation = useCallback((task: () => Promise<void>) => {
    const next = mutationQueueRef.current.then(task, task);
    mutationQueueRef.current = next.catch(() => {});
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    activeListIdRef.current = listId;
    listVersionRef.current = null;
    (async () => {
      try {
        const detailRes = await apiRequest<{list: ListDetailDTO}>(
          `/api/d/${distributorId}/lists/${listId}`
        );
        if (cancelled) return;
        applyServerList(detailRes.list, {force: true});
        setError(null);

        if (detailRes.list.status === 'open') {
          const promises: Promise<void>[] = [];
          if (detailRes.list.type === 'purchase' || detailRes.list.type === 'linked') {
            promises.push(
              apiRequest<{items: CatalogItem[]}>(`/api/d/${distributorId}/catalog`)
                .then((c) => {
                  if (!cancelled) setCatalog(c.items);
                })
                .catch(() => {
                  if (!cancelled) setCatalog([]);
                })
            );
          }
          if (detailRes.list.type === 'consultation' || detailRes.list.type === 'linked') {
            promises.push(
              apiRequest<{items: ShopItemDTO[]}>(`/api/d/${distributorId}/shop`)
                .then((s) => {
                  if (!cancelled) setShopItems(s.items);
                })
                .catch(() => {
                  if (!cancelled) setShopItems([]);
                })
            );
          }
          await Promise.all(promises);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [distributorId, listId, applyServerList]);

  const toggleStickySearch = () => {
    const next = !stickySearch;
    setStickySearch(next);
    setStickyPurchaseSearch(next);
  };

  const toggleStickySummary = () => {
    const next = !stickySummary;
    setStickySummary(next);
    setStickyPurchaseSummary(next);
  };

  const purchaseResults = useMemo(() => {
    if (!purchaseQuery.trim()) return [];
    return catalog
      .filter((it) => {
        if (it.distributorId === 'fc') {
          return matchesMultiWordSearch(`${it.pdfName} ${it.normalizedName}`, purchaseQuery);
        }
        return matchesMultiWordSearch(`${it.sourceName} ${it.normalizedName} ${it.category}`, purchaseQuery);
      })
      .slice(0, 12);
  }, [catalog, purchaseQuery]);

  const consultResults = useMemo(() => {
    if (!consultQuery.trim()) return [];
    return shopItems
      .filter((it) =>
        matchesMultiWordSearch(`${it.customName} ${it.documentName ?? ''} ${it.lastKnownName}`, consultQuery)
      )
      .slice(0, 8);
  }, [shopItems, consultQuery]);

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!list) return;
    await enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list.version;
        const res = await apiRequest<{list: ListDetailDTO}>(`/api/d/${distributorId}/lists/${list.id}`, {
          method: 'PATCH',
          body: JSON.stringify({name: nameDraft, version: expectedVersion}),
        });
        applyServerList(res.list);
        setEditingName(false);
        onNotify('Nombre de lista actualizado.', 'success');
      } catch (err) {
        await handleListMutationError(err, 'No se pudo renombrar.');
      }
    });
  };

  const handleDismissNotice = async () => {
    if (!list) return;
    await apiRequest(`/api/d/${distributorId}/lists/${list.id}`, {
      method: 'PATCH',
      body: JSON.stringify({dismissCatalogNotice: true}),
    }).catch(() => {});
    setList((prev) => (prev ? {...prev, catalogChangedNotice: false} : prev));
  };

  const handleUpdatePurchaseItem = (
    itemId: string,
    patch: {quantity?: number; currencyTag?: CurrencyTag; variant?: PurchaseVariantKey}
  ) =>
    enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list?.version;
        const res = await apiRequest<{list: ListDetailDTO}>(
          `/api/d/${distributorId}/lists/${listId}/purchase-items/${itemId}`,
          {method: 'PATCH', body: JSON.stringify({...patch, expectedVersion})}
        );
        applyServerList(res.list);
      } catch (err) {
        await handleListMutationError(err, 'No se pudo actualizar la línea.');
      }
    });

  const handleAddConsultShop = async (shopItemId: string) => {
    await enqueueMutation(async () => {
      try {
        const res = await apiRequest<{list: ListDetailDTO; message: string}>(
          `/api/d/${distributorId}/lists/${listId}/consultation-items`,
          {method: 'POST', body: JSON.stringify({shopItemId, quantity: 1})}
        );
        applyServerList(res.list);
        setConsultQuery('');
        onNotify(res.message || 'Producto agregado a la consulta.', 'success');
      } catch (err) {
        await handleListMutationError(err, 'No se pudo agregar.');
      }
    });
  };

  const handleAddConsultManual = async () => {
    const text = consultQuery.trim();
    if (!text) return;
    await enqueueMutation(async () => {
      try {
        const res = await apiRequest<{list: ListDetailDTO; message: string}>(
          `/api/d/${distributorId}/lists/${listId}/consultation-items`,
          {method: 'POST', body: JSON.stringify({manualName: text, quantity: 1})}
        );
        applyServerList(res.list);
        setConsultQuery('');
        onNotify(res.message || 'Producto agregado a la consulta.', 'success');
      } catch (err) {
        await handleListMutationError(err, 'No se pudo agregar.');
      }
    });
  };

  const handleUpdateConsultItem = (
    itemId: string,
    patch: {quantity?: number; manualName?: string}
  ) =>
    enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list?.version;
        const res = await apiRequest<{list: ListDetailDTO}>(
          `/api/d/${distributorId}/lists/${listId}/consultation-items/${itemId}`,
          {method: 'PATCH', body: JSON.stringify({...patch, expectedVersion})}
        );
        applyServerList(res.list);
      } catch (err) {
        await handleListMutationError(err, 'No se pudo actualizar.');
      }
    });

  const handleConfirmDeleteItem = async () => {
    if (!deleteItemTarget || deletingItem) return;
    const target = deleteItemTarget;
    setDeletingItem(true);
    await enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list?.version;
        const res = await apiRequest<{list: ListDetailDTO}>(
          `/api/d/${distributorId}/lists/${listId}/items/${target.id}`,
          {method: 'DELETE', body: JSON.stringify({expectedVersion})}
        );
        applyServerList(res.list);
        onNotify(
          target.section === 'purchase'
            ? 'Producto eliminado de la compra.'
            : 'Producto eliminado de la consulta.',
          'info'
        );
        setDeleteItemTarget(null);
      } catch (err) {
        setDeleteItemTarget(null);
        await handleListMutationError(err, 'No se pudo quitar la línea.');
      } finally {
        setDeletingItem(false);
      }
    });
  };

  const handleMoveToConsultation = async (itemId: string) => {
    if (movingItemId === itemId) return;
    setMovingItemId(itemId);
    await enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list?.version;
        const res = await apiRequest<{list: ListDetailDTO; message: string}>(
          `/api/d/${distributorId}/lists/${listId}/items/${itemId}/move-to-consultation`,
          {method: 'POST', body: JSON.stringify({expectedVersion})}
        );
        applyServerList(res.list);
        onNotify(res.message || 'Producto movido a la consulta.', 'success');
      } catch (err) {
        await handleListMutationError(err, 'No se pudo mover el producto.');
      } finally {
        setMovingItemId((cur) => (cur === itemId ? null : cur));
      }
    });
  };

  const handleReorder = (section: 'purchase' | 'consultation', fromIdx: number, toIdx: number) => {
    if (!list) return;
    const prevPurchase = list.purchaseItems;
    const prevConsult = list.consultationItems;
    const arr = section === 'purchase' ? [...list.purchaseItems] : [...list.consultationItems];
    if (toIdx < 0 || toIdx >= arr.length || fromIdx === toIdx) return;
    const [moved] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, moved);
    const orderedIds = arr.map((i) => i.id);
    setList((prev) =>
      prev
        ? {
            ...prev,
            purchaseItems: section === 'purchase' ? arr : prev.purchaseItems,
            consultationItems: section === 'consultation' ? arr : prev.consultationItems,
          }
        : prev
    );
    return enqueueMutation(async () => {
      try {
        const expectedVersion = listVersionRef.current ?? list.version;
        const res = await apiRequest<{list: ListDetailDTO}>(
          `/api/d/${distributorId}/lists/${listId}/reorder`,
          {method: 'PUT', body: JSON.stringify({section, orderedIds, expectedVersion})}
        );
        applyServerList(res.list);
      } catch (err) {
        setList((prev) =>
          prev
            ? {
                ...prev,
                purchaseItems: prevPurchase,
                consultationItems: prevConsult,
              }
            : prev
        );
        await handleListMutationError(err, 'No se pudo guardar el orden.');
      }
    });
  };

  const openLinkDialog = async () => {
    if (!list) return;
    setShowLinkModal(true);
    try {
      const res = await apiRequest<{lists: ListSummaryDTO[]}>(`/api/d/${distributorId}/lists`);
      const neededType = list.type === 'purchase' ? 'consultation' : 'purchase';
      const compat = res.lists.filter((l) => l.status === 'open' && l.type === neededType);
      setCompatibleLists(compat);
      setSelectedLinkId(compat[0]?.id ?? '');
    } catch (err) {
      setShowLinkModal(false);
      onNotify(err instanceof ApiError ? err.message : 'No se pudieron cargar las listas compatibles.', 'error');
    }
  };

  const handleCreateCompatibleAndLink = async () => {
    if (!list) return;
    const newType = list.type === 'purchase' ? 'consultation' : 'purchase';
    try {
      const res = await apiRequest<{list: ListDetailDTO}>(`/api/d/${distributorId}/lists`, {
        method: 'POST',
        body: JSON.stringify({type: newType}),
      });
      setCompatibleLists((prev) => [res.list, ...prev]);
      setSelectedLinkId(res.list.id);
      setConfirmLink(true);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo crear la lista.', 'error');
    }
  };

  const handleExecuteLink = async () => {
    if (!list || !selectedLinkId) return;
    const purchaseListId = list.type === 'purchase' ? list.id : selectedLinkId;
    const consultationListId = list.type === 'consultation' ? list.id : selectedLinkId;
    try {
      const res = await apiRequest<{list: ListDetailDTO; message: string}>(
        `/api/d/${distributorId}/lists/link`,
        {method: 'POST', body: JSON.stringify({purchaseListId, consultationListId})}
      );
      setConfirmLink(false);
      setShowLinkModal(false);
      onNotify(res.message || 'Listas vinculadas.', 'success');
      if (res.list.id !== list.id) {
        onSelectList(res.list.id);
      } else {
        applyServerList(res.list, {force: true});
        loadData();
      }
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudieron vincular las listas.', 'error');
    }
  };

  const handleOpenDocument = async () => {
    if (!list?.documentId) return;
    try {
      const res = await apiRequest<{document: FinalDocumentDTO}>(
        `/api/d/${distributorId}/documents/${list.documentId}`
      );
      onOpenDocument(res.document);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo abrir el documento.', 'error');
    }
  };

  const handleFinalize = async () => {
    if (!list) return;
    setFinalizing(true);
    await enqueueMutation(async () => {
      try {
        const res = await apiRequest<{document: FinalDocumentDTO}>(
          `/api/d/${distributorId}/lists/${list.id}/finalize`,
          {
            method: 'POST',
            body: JSON.stringify({
              expectedCatalogLoadId: list.activeCatalogLoadId,
              expectedListVersion: listVersionRef.current ?? list.version,
            }),
          }
        );
        setShowFinalizeConfirm(false);
        const doc = res.document;
        const msg =
          doc.hasInvoice && doc.hasConstancia
            ? 'Lista finalizada. Factura generada y consulta registrada.'
            : doc.hasInvoice
            ? 'Lista finalizada. Factura generada.'
            : 'Consulta finalizada.';
        onNotify(msg, 'success');
        onOpenDocument(doc);
      } catch (err) {
        setShowFinalizeConfirm(false);
        await handleListMutationError(err, 'No se pudo finalizar la lista.');
      } finally {
        setFinalizing(false);
      }
    });
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-14 rounded-2xl bg-[var(--muted)] animate-pulse" />
        <div className="h-44 rounded-2xl bg-[var(--muted)] animate-pulse" />
      </div>
    );
  }

  if (error || !list) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center space-y-3">
        <p className="text-sm text-[var(--danger)]">{error || 'Lista no encontrada.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold"
        >
          Volver a listas
        </button>
      </div>
    );
  }

  const isOpen = list.status === 'open';
  const showPurchaseSection = list.type === 'purchase' || list.type === 'linked';
  const showConsultSection = list.type === 'consultation' || list.type === 'linked';
  const showStickyControls = isOpen && showPurchaseSection;

  const canFinalizeNow = () => {
    if (list.purchaseLineCount === 0 && list.consultationLineCount === 0) {
      onNotify('Añade al menos un producto para finalizar.', 'error');
      return;
    }
    if (list.hasMissingPrice) {
      onNotify(
        'Hay productos sin precio en la sección de compra. Quítalos o muévelos a la sección de consulta para poder finalizar.',
        'error'
      );
      return;
    }
    setShowFinalizeConfirm(true);
  };

  const renderFinalizeDescription = () => {
    const hasP = list.purchaseLineCount > 0;
    const hasC = list.consultationLineCount > 0;
    if (list.type === 'consultation') {
      return `Se bloqueará “${list.name}” y se guardará la constancia. Ya no podrás editarla.`;
    }
    if (hasP && hasC) {
      return `Se cerrará “${list.name}” de forma permanente. Se generará una factura de compra (con total Bs) y una constancia de consulta en página nueva. Ya no podrás editarla.`;
    }
    if (hasP) {
      return `Se cerrará “${list.name}” de forma permanente y se generará la factura de compra. La sección de consulta está vacía y no generará documento.`;
    }
    return `Se cerrará “${list.name}” de forma permanente y se guardará la constancia de consulta. La sección de compra está vacía y no generará factura.`;
  };

  const renderPurchaseRow = (item: ListItemDTO, idx: number) => (
    <div
      key={item.id}
      draggable={isOpen}
      onDragStart={() => setDragState({section: 'purchase', idx})}
      onDragOver={(e) => {
        if (isOpen) e.preventDefault();
      }}
      onDrop={() => {
        if (!isOpen || !dragState || dragState.section !== 'purchase') return;
        handleReorder('purchase', dragState.idx, idx);
        setDragState(null);
      }}
      className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 space-y-2.5"
    >
      <div className="flex items-start gap-2">
        {isOpen && (
          <div className="min-h-[36px] w-6 flex items-center justify-center text-[var(--muted-fg)] cursor-grab shrink-0">
            <GripVertical className="w-4 h-4" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-[var(--fg)] leading-snug break-words">{item.displayName}</p>
          {item.hasPrice ? (
            <p className="mt-0.5 text-xs text-[var(--muted-fg)] font-mono-num">
              {item.variant ? VARIANT_LABELS[item.variant] : 'Caja'}
              {item.docQuantity ? ` (${item.docQuantity} ${item.docUnit})` : ''}
              {' · '}
              {formatBs(item.unitPriceBsCents ?? 0)}
              {item.unitPriceUsdCents !== null ? ` (${formatUsd(item.unitPriceUsdCents)})` : ''}
            </p>
          ) : (
            <p className="mt-0.5 text-xs font-semibold text-[var(--danger)]">
              Sin precio en el catálogo vigente
            </p>
          )}
        </div>
        {isOpen && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => handleReorder('purchase', idx, idx - 1)}
              aria-label="Subir"
              className="min-h-[34px] min-w-[34px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] disabled:opacity-30"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={idx === list.purchaseItems.length - 1}
              onClick={() => handleReorder('purchase', idx, idx + 1)}
              aria-label="Bajar"
              className="min-h-[34px] min-w-[34px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] disabled:opacity-30"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
        {isOpen ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={`purchase-item-qty-${item.id}`}
              name={`purchaseQty-${item.id}`}
              key={`${item.id}:qty:${item.quantity}:${restoreTick}`}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              aria-label="Cantidad"
              defaultValue={item.quantity}
              onBlur={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n > 0 && n !== item.quantity) {
                  handleUpdatePurchaseItem(item.id, {quantity: n});
                } else {
                  e.target.value = String(item.quantity);
                }
              }}
              className="w-16 min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 text-xs font-mono-num text-[var(--fg)] text-center"
            />

            {distributorId === 'wye' && item.hasPrice && (
              <select
                id={`purchase-item-variant-${item.id}`}
                name={`purchaseVariant-${item.id}`}
                value={item.variant ?? 'price2'}
                onChange={(e) =>
                  handleUpdatePurchaseItem(item.id, {variant: e.target.value as PurchaseVariantKey})
                }
                aria-label="Variante"
                className="min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 text-xs font-semibold text-[var(--fg)]"
              >
                <option value="retail">DETAL</option>
                <option value="price2">Precio 2</option>
                <option value="price3">Precio 3</option>
              </select>
            )}

            <div
              role="group"
              aria-label="Etiqueta de moneda"
              className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[var(--muted)] border border-[var(--border)] shrink-0"
            >
              {(['VES', 'USD'] as CurrencyTag[]).map((tag) => {
                const active = item.currencyTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (!active) {
                        handleUpdatePurchaseItem(item.id, {currencyTag: tag});
                      }
                    }}
                    className={`min-h-[34px] px-2.5 rounded-md text-xs font-bold whitespace-nowrap transition-colors ${
                      active
                        ? 'text-white shadow-sm'
                        : 'text-[var(--muted-fg)] hover:text-[var(--fg)]'
                    }`}
                    style={active ? {backgroundColor: 'var(--primary)'} : undefined}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>

            {!item.hasPrice && list.type === 'linked' && (
              <button
                type="button"
                disabled={movingItemId === item.id}
                onClick={() => handleMoveToConsultation(item.id)}
                className="min-h-[38px] px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1 disabled:opacity-60"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                {movingItemId === item.id ? 'Moviendo...' : 'Mover a consulta'}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setDeleteItemTarget({
                  id: item.id,
                  name: item.displayName,
                  section: 'purchase',
                })
              }
              aria-label="Quitar producto"
              className="min-h-[38px] min-w-[38px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--danger)] hover:bg-red-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="text-xs font-mono-num text-[var(--muted-fg)]">
            Cant. {item.quantity} · Etiqueta <strong className="text-[var(--fg)]">{item.currencyTag}</strong>
          </div>
        )}

        <div className="text-right font-mono-num ml-auto">
          {item.hasPrice && item.lineTotalBsCents !== null ? (
            <>
              <div className="text-sm font-bold text-[var(--fg)]">
                {formatBs(item.lineTotalBsCents)}
              </div>
              {item.currencyTag === 'USD' && (
                <div className="text-[10px] font-sans text-[var(--muted-fg)]">Excluido del total Bs</div>
              )}
            </>
          ) : (
            <span className="text-xs font-semibold text-[var(--danger)]">Sin precio</span>
          )}
        </div>
      </div>
    </div>
  );

  const renderConsultRow = (item: ListItemDTO, idx: number) => (
    <div
      key={item.id}
      draggable={isOpen}
      onDragStart={() => setDragState({section: 'consultation', idx})}
      onDragOver={(e) => {
        if (isOpen) e.preventDefault();
      }}
      onDrop={() => {
        if (!isOpen || !dragState || dragState.section !== 'consultation') return;
        handleReorder('consultation', dragState.idx, idx);
        setDragState(null);
      }}
      className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 flex flex-wrap items-center gap-2.5"
    >
      {isOpen && (
        <div className="w-6 flex items-center justify-center text-[var(--muted-fg)] cursor-grab shrink-0">
          <GripVertical className="w-4 h-4" />
        </div>
      )}
      <div className="flex-1 min-w-[160px]">
        {isOpen && item.isManual ? (
          <input
            id={`consult-item-name-${item.id}`}
            name={`consultName-${item.id}`}
            key={`${item.id}:name:${item.displayName}:${restoreTick}`}
            type="text"
            defaultValue={item.displayName}
            onBlur={(e) => {
              const val = e.target.value.trim().toUpperCase();
              if (val && val !== item.displayName) {
                handleUpdateConsultItem(item.id, {manualName: val});
              } else {
                e.target.value = item.displayName;
              }
            }}
            aria-label="Nombre de consulta manual"
            className="w-full min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm font-bold text-[var(--fg)] uppercase"
          />
        ) : (
          <p className="text-sm font-bold text-[var(--fg)] leading-snug break-words">{item.displayName}</p>
        )}
        <p className="text-[11px] text-[var(--muted-fg)] mt-0.5">
          {item.isManual ? 'Manual' : 'Mi Tienda'}
        </p>
      </div>

      {isOpen ? (
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            id={`consult-item-qty-${item.id}`}
            name={`consultQty-${item.id}`}
            key={`${item.id}:cqty:${item.quantity}:${restoreTick}`}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            aria-label="Cantidad referencial"
            defaultValue={item.quantity}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n > 0 && n !== item.quantity) {
                handleUpdateConsultItem(item.id, {quantity: n});
              } else {
                e.target.value = String(item.quantity);
              }
            }}
            className="w-16 min-h-[38px] rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 text-xs font-mono-num text-center text-[var(--fg)]"
          />
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => handleReorder('consultation', idx, idx - 1)}
            aria-label="Subir"
            className="min-h-[34px] min-w-[34px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] disabled:opacity-30"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={idx === list.consultationItems.length - 1}
            onClick={() => handleReorder('consultation', idx, idx + 1)}
            aria-label="Bajar"
            className="min-h-[34px] min-w-[34px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] disabled:opacity-30"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              setDeleteItemTarget({
                id: item.id,
                name: item.displayName,
                section: 'consultation',
              })
            }
            aria-label="Quitar de consulta"
            className="min-h-[34px] min-w-[34px] rounded-lg border border-[var(--border)] flex items-center justify-center text-[var(--danger)] hover:bg-red-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <span className="text-sm font-bold font-mono-num text-[var(--fg)]">Cant. {item.quantity}</span>
      )}
    </div>
  );

  // Calcular offset dinámico si ambos elementos de compra están fijos (§17.3 sin superposición)
  const summaryClass = stickySummary
    ? 'sticky bottom-[68px] lg:bottom-4 z-20'
    : 'relative';

  return (
    <div className="space-y-4">
      {/* Barra superior siempre accesible: Volver, Título, Vincular, Opciones de fijación */}
      <div className="sticky top-[57px] z-30 -mx-4 px-4 sm:mx-0 sm:px-0 py-2 bg-[var(--bg)]/95 backdrop-blur-sm border-b border-[var(--border)]/70 flex flex-nowrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Volver"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] flex items-center justify-center text-[var(--fg)] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          {editingName && isOpen ? (
            <form onSubmit={handleRename} className="flex items-center gap-1.5 flex-1 min-w-0">
              <input
                id={`list-name-${list.id}`}
                name="listName"
                type="text"
                autoFocus
                maxLength={100}
                aria-label="Nombre de la lista"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--card)] px-2.5 text-sm font-bold text-[var(--fg)]"
              />
              <button
                type="submit"
                className="min-h-[40px] min-w-[40px] rounded-xl text-white flex items-center justify-center shrink-0"
                style={{backgroundColor: 'var(--primary)'}}
                aria-label="Guardar nombre"
              >
                <Check className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (isOpen) setEditingName(true);
              }}
              className="min-w-0 text-left"
              title={isOpen ? 'Toca para renombrar' : undefined}
            >
              <h2 className="text-base font-bold text-[var(--fg)] truncate flex items-center gap-1.5">
                {!isOpen && <Lock className="w-4 h-4 text-[var(--muted-fg)] shrink-0" />}
                <span className="truncate">{list.name}</span>
              </h2>
              <p className="text-[11px] text-[var(--muted-fg)]">
                {list.type === 'linked' ? 'Lista vinculada' : list.type === 'purchase' ? 'Lista de compra' : 'Lista de consulta'}
                {!isOpen ? ' · Finalizada' : ''}
              </p>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOpen && list.documentId && (
            <button
              type="button"
              onClick={handleOpenDocument}
              className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              style={{backgroundColor: 'var(--primary)'}}
            >
              <FileText className="w-4 h-4" />
              Ver documento
            </button>
          )}

          {isOpen && list.type !== 'linked' && (
            <button
              type="button"
              onClick={openLinkDialog}
              className="min-h-[40px] px-3 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Link2 className="w-4 h-4" />
              <span className="hidden sm:inline">
                {list.type === 'purchase' ? 'Vincular a consulta' : 'Vincular a compra'}
              </span>
              <span className="sm:hidden">Vincular</span>
            </button>
          )}

          {/* §17.3 Acceso siempre disponible a los dos controles independientes de fijación */}
          {showStickyControls && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowOptionsMenu((v) => !v)}
                aria-label="Opciones de fijación"
                aria-expanded={showOptionsMenu}
                className="min-h-[40px] px-2.5 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span className="hidden sm:inline">Opciones</span>
              </button>
              {showOptionsMenu && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setShowOptionsMenu(false)}
                    aria-hidden="true"
                  />
                  <div
                    className="absolute right-0 mt-2 w-64 rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-xl p-3 space-y-2 z-40"
                    role="menu"
                  >
                  <p className="text-[11px] font-bold text-[var(--muted-fg)] px-1">
                    Fijación al desplazar
                  </p>
                  <label
                    htmlFor={`list-sticky-search-${list.id}`}
                    className="flex items-center justify-between gap-3 p-2 rounded-xl hover:bg-[var(--muted)] cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-[var(--fg)]">Mantener buscador fijo</span>
                    <input
                      id={`list-sticky-search-${list.id}`}
                      name="stickySearch"
                      type="checkbox"
                      checked={stickySearch}
                      onChange={toggleStickySearch}
                      className="w-5 h-5 accent-[var(--primary)]"
                    />
                  </label>
                  <label
                    htmlFor={`list-sticky-summary-${list.id}`}
                    className="flex items-center justify-between gap-3 p-2 rounded-xl hover:bg-[var(--muted)] cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-[var(--fg)]">Mantener resumen fijo</span>
                    <input
                      id={`list-sticky-summary-${list.id}`}
                      name="stickySummary"
                      type="checkbox"
                      checked={stickySummary}
                      onChange={toggleStickySummary}
                      className="w-5 h-5 accent-[var(--primary)]"
                    />
                  </label>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Aviso de catálogo actualizado (§20) */}
      {isOpen && list.catalogChangedNotice && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-start justify-between gap-3 text-xs text-amber-950">
          <p>
            Esta compra fue actualizada automáticamente con el nuevo catálogo PDF vigente. Se conservaron cantidades, variantes y etiquetas.
          </p>
          <button
            type="button"
            onClick={handleDismissNotice}
            aria-label="Cerrar aviso"
            className="text-amber-900 hover:opacity-70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* === SECCIÓN COMPRA === */}
      {showPurchaseSection && (
        <section className="space-y-3">
          {list.type === 'linked' && (
            <h3 className="text-sm font-bold text-[var(--fg)]">
              Sección de compra ({list.purchaseLineCount})
            </h3>
          )}

          {/* Buscador de compra: fijación independiente (§17.3) */}
          {isOpen && (
            <div
              className={`${
                stickySearch ? 'sticky top-[118px] z-20' : 'relative'
              } bg-[var(--bg)]/95 backdrop-blur-sm py-1 space-y-2`}
            >
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--muted-fg)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id={`list-purchase-search-${list.id}`}
                  name="purchaseSearch"
                  type="search"
                  value={purchaseQuery}
                  onChange={(e) => setPurchaseQuery(e.target.value)}
                  aria-label="Buscar en el catálogo para añadir producto"
                  placeholder="Buscar en el catálogo para añadir producto"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-sm text-[var(--fg)]"
                />
              </div>

              {purchaseQuery.trim() && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-lg max-h-72 overflow-y-auto divide-y divide-[var(--border)]">
                  {purchaseResults.length === 0 ? (
                    <p className="p-3 text-xs text-[var(--muted-fg)]">Sin coincidencias en el catálogo vigente.</p>
                  ) : (
                    purchaseResults.map((it) => {
                      const name = it.distributorId === 'fc' ? (it as FcCatalogItem).pdfName : (it as WyeCatalogItem).sourceName;
                      const priceLabel =
                        it.distributorId === 'fc'
                          ? formatBs((it as FcCatalogItem).boxPriceBsCents)
                          : `P2: ${formatBs((it as WyeCatalogItem).price2.bsCents)}`;
                      return (
                        <button
                          key={it.identityId}
                          type="button"
                          onClick={() => {
                            setAddProduct(
                              it.distributorId === 'fc'
                                ? {
                                    identityId: it.identityId,
                                    documentName: (it as FcCatalogItem).pdfName,
                                    fcBoxPriceBsCents: (it as FcCatalogItem).boxPriceBsCents,
                                  }
                                : {
                                    identityId: it.identityId,
                                    documentName: (it as WyeCatalogItem).sourceName,
                                    wye: {
                                      retail: (it as WyeCatalogItem).retail,
                                      price2: (it as WyeCatalogItem).price2,
                                      price3: (it as WyeCatalogItem).price3,
                                    },
                                  }
                            );
                          }}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--muted)] flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-bold text-[var(--fg)] line-clamp-2">{name}</span>
                          <span className="text-xs font-mono-num font-semibold text-[var(--muted-fg)] shrink-0">
                            {priceLabel}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {list.purchaseItems.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center text-xs text-[var(--muted-fg)]">
              No hay productos en la sección de compra.
            </div>
          ) : (
            <div className="space-y-2.5">{list.purchaseItems.map(renderPurchaseRow)}</div>
          )}

          {/* Resumen de compra: fijación independiente (§17.3) */}
          {isOpen && (
            <div
              className={`${summaryClass} rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-md flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="space-y-0.5">
                <div className="text-xs text-[var(--muted-fg)] font-mono-num">
                  {list.purchaseLineCount} {list.purchaseLineCount === 1 ? 'producto' : 'productos'}
                  {list.purchaseUsdCount > 0 ? ` · ${list.purchaseUsdCount} en USD` : ''}
                </div>
                <div className="text-lg font-bold font-mono-num text-[var(--fg)]">
                  Total: {formatBs(list.purchaseTotalBsCents)}
                </div>
              </div>
              <button
                type="button"
                onClick={canFinalizeNow}
                className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white whitespace-nowrap"
                style={{backgroundColor: 'var(--primary)'}}
              >
                {list.type === 'linked' ? 'Finalizar lista' : 'Finalizar compra'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* === SECCIÓN CONSULTA === */}
      {showConsultSection && (
        <section className={`space-y-3 ${showPurchaseSection ? 'pt-4 border-t border-[var(--border)]' : ''}`}>
          {list.type === 'linked' && (
            <h3 className="text-sm font-bold text-[var(--fg)]">
              Sección de consulta ({list.consultationLineCount})
            </h3>
          )}

          {/* Agregador fijo de consulta (§18) */}
          {isOpen && (
            <div className="sticky top-[118px] z-10 bg-[var(--bg)]/95 backdrop-blur-sm py-1 space-y-2">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[var(--muted-fg)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id={`list-consult-search-${list.id}`}
                    name="consultSearch"
                    type="search"
                    value={consultQuery}
                    onChange={(e) => setConsultQuery(e.target.value)}
                    aria-label="Buscar producto o escribir uno nuevo"
                    placeholder="Buscar producto o escribir uno nuevo"
                    className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-sm text-[var(--fg)]"
                  />
                </div>
                {consultQuery.trim() && (
                  <button
                    type="button"
                    onClick={handleAddConsultManual}
                    className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                    style={{backgroundColor: 'var(--primary)'}}
                  >
                    <Plus className="w-4 h-4" />
                    Agregar
                  </button>
                )}
              </div>

              {consultQuery.trim() && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-lg max-h-60 overflow-y-auto divide-y divide-[var(--border)]">
                  <button
                    type="button"
                    onClick={handleAddConsultManual}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--muted)] text-xs font-semibold flex items-center gap-2"
                    style={{color: 'var(--primary)'}}
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    Agregar “{consultQuery.trim().toUpperCase()}”
                  </button>
                  {consultResults.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleAddConsultShop(s.id)}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--muted)] flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-[var(--fg)]">{s.customName}</span>
                      <span className="text-[11px] text-[var(--muted-fg)]">
                        {s.hasPrice ? 'Mi Tienda' : 'Sin precio'}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {list.consultationItems.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center text-xs text-[var(--muted-fg)]">
              Esta consulta está vacía. Agrega productos desde Mi Tienda o escríbelos manualmente.
            </div>
          ) : (
            <div className="space-y-2">{list.consultationItems.map(renderConsultRow)}</div>
          )}

          {/* Resumen fijo para consulta sola (sin total monetario §18) */}
          {isOpen && list.type === 'consultation' && (
            <div className="sticky bottom-[68px] lg:bottom-4 z-20 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 shadow-md flex items-center justify-between gap-3">
              <div className="text-sm font-bold text-[var(--fg)] font-mono-num">
                {list.consultationLineCount}{' '}
                {list.consultationLineCount === 1 ? 'línea a consultar' : 'líneas a consultar'}
              </div>
              <button
                type="button"
                onClick={canFinalizeNow}
                className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white whitespace-nowrap"
                style={{backgroundColor: 'var(--primary)'}}
              >
                Finalizar consulta
              </button>
            </div>
          )}
        </section>
      )}

      {/* Hoja para agregar producto desde buscador de compra */}
      <AddPurchaseSheet
        open={Boolean(addProduct)}
        distributorId={distributorId}
        product={addProduct}
        fixedListId={list.id}
        onAdded={(msg) => {
          onNotify(msg, 'success');
          setPurchaseQuery('');
          loadData();
        }}
        onError={(msg) => onNotify(msg, 'error')}
        onClose={() => setAddProduct(null)}
      />

      {/* Modal de selección de lista para vincular (§19) */}
      {showLinkModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowLinkModal(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[var(--fg)]">Vincular lista</h3>
                <p className="text-xs text-[var(--muted-fg)] mt-0.5">
                  Elige la lista que quieres vincular.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                aria-label="Cerrar"
                className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {compatibleLists.length === 0 ? (
              <div className="space-y-3 text-center py-3">
                <p className="text-sm text-[var(--muted-fg)]">
                  {list.type === 'purchase'
                    ? 'No tienes listas de consulta abiertas.'
                    : 'No tienes listas de compra abiertas.'}
                </p>
                <button
                  type="button"
                  onClick={handleCreateCompatibleAndLink}
                  className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white"
                  style={{backgroundColor: 'var(--primary)'}}
                >
                  Crear y vincular
                </button>
              </div>
            ) : (
              <>
                <select
                  id={`list-link-select-${list.id}`}
                  name="linkListId"
                  value={selectedLinkId}
                  onChange={(e) => setSelectedLinkId(e.target.value)}
                  aria-label="Lista compatible para vincular"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
                >
                  {compatibleLists.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setConfirmLink(true)}
                  className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-white"
                  style={{backgroundColor: 'var(--primary)'}}
                >
                  Continuar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmLink}
        title="Confirmar vinculación"
        description="Las dos listas se convertirán en una sola lista vinculada con secciones separadas de compra y consulta. Se conservará el nombre de la lista de compra y no habrá desvinculación."
        confirmLabel="Vincular listas"
        onConfirm={handleExecuteLink}
        onCancel={() => setConfirmLink(false)}
      />

      <ConfirmDialog
        open={showFinalizeConfirm}
        title={list.type === 'consultation' ? '¿Finalizar la consulta?' : '¿Finalizar lista?'}
        description={renderFinalizeDescription()}
        confirmLabel="Finalizar"
        loading={finalizing}
        onConfirm={handleFinalize}
        onCancel={() => setShowFinalizeConfirm(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteItemTarget)}
        title={
          deleteItemTarget?.section === 'consultation'
            ? '¿Quitar producto de la consulta?'
            : '¿Quitar producto de la compra?'
        }
        description={
          deleteItemTarget ? (
            <>
              Se quitará <strong className="text-[var(--fg)]">“{deleteItemTarget.name}”</strong> de
              esta lista de{' '}
              {deleteItemTarget.section === 'consultation' ? 'consulta' : 'compra'}.
            </>
          ) : (
            ''
          )
        }
        confirmLabel="Eliminar"
        cancelLabel="Cancelar"
        destructive
        loading={deletingItem}
        onConfirm={handleConfirmDeleteItem}
        onCancel={() => {
          if (!deletingItem) setDeleteItemTarget(null);
        }}
      />
    </div>
  );
};
