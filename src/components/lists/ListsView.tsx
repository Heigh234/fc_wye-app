import React, {useCallback, useEffect, useState} from 'react';
import {
  ClipboardList,
  Link2,
  Lock,
  Plus,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import {formatBs} from '../../../shared/money.ts';
import {formatCaracasDateTime} from '../../../shared/normalize.ts';
import type {DistributorId, ListSummaryDTO, ListType} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {ConfirmDialog} from '../ui/ConfirmDialog.tsx';

interface ListsViewProps {
  distributorId: DistributorId;
  isOwner: boolean;
  onSelectList: (listId: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

const TYPE_META: Record<ListType, {label: string; Icon: React.FC<{className?: string}>}> = {
  purchase: {label: 'Compra', Icon: ShoppingCart},
  consultation: {label: 'Consulta', Icon: ClipboardList},
  linked: {label: 'Vinculada', Icon: Link2},
};

export const ListsView: React.FC<ListsViewProps> = ({
  distributorId,
  isOwner,
  onSelectList,
  onNotify,
}) => {
  const [lists, setLists] = useState<ListSummaryDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ListSummaryDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchLists = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{lists: ListSummaryDTO[]}>(`/api/d/${distributorId}/lists`);
      setLists(data.lists);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las listas.');
    } finally {
      setLoading(false);
    }
  }, [distributorId]);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{lists: ListSummaryDTO[]}>(`/api/d/${distributorId}/lists`)
      .then((data) => {
        if (cancelled) return;
        setLists(data.lists);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las listas.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [distributorId]);

  const handleCreate = async (type: 'purchase' | 'consultation') => {
    setCreating(true);
    try {
      const res = await apiRequest<{list: {id: string}}>(`/api/d/${distributorId}/lists`, {
        method: 'POST',
        body: JSON.stringify({type}),
      });
      setShowCreate(false);
      onNotify('Lista creada.', 'success');
      onSelectList(res.list.id);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo crear la lista.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/d/${distributorId}/lists/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      onNotify('Lista eliminada.', 'info');
      fetchLists();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo eliminar la lista.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-2xl bg-[var(--muted)] animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 text-center space-y-3">
        <p className="text-sm text-[var(--danger)] font-medium">{error}</p>
        <button
          type="button"
          onClick={fetchLists}
          className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] text-sm font-semibold"
        >
          Reintentar
        </button>
      </div>
    );
  }

  const openLists = lists.filter((l) => l.status === 'open');
  const finalizedLists = lists.filter((l) => l.status === 'finalized');

  const renderCard = (l: ListSummaryDTO) => {
    const meta = TYPE_META[l.type];
    const TypeIcon = meta.Icon;
    const hasPurchase = l.type === 'purchase' || l.type === 'linked';
    const hasConsult = l.type === 'consultation' || l.type === 'linked';

    return (
      <div
        key={l.id}
        className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4 flex items-center justify-between gap-3 hover:border-[var(--primary)]/50 transition-colors"
      >
        <button
          type="button"
          onClick={() => onSelectList(l.id)}
          className="flex-1 min-w-0 text-left space-y-1.5"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold text-[var(--fg)] truncate">{l.name}</span>
            {l.status === 'finalized' && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted-fg)]">
                <Lock className="w-3.5 h-3.5" />
                Finalizada
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted-fg)]">
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--fg)]">
              <TypeIcon className="w-3.5 h-3.5 text-[var(--primary)]" />
              {meta.label}
            </span>
            {hasPurchase && (
              <>
                <span>·</span>
                <span className="font-mono-num">
                  {l.purchaseLineCount} {l.purchaseLineCount === 1 ? 'línea' : 'líneas'} compra
                </span>
                {l.purchaseUsdCount > 0 && (
                  <>
                    <span>·</span>
                    <span className="font-mono-num font-semibold text-[var(--fg)]">
                      {l.purchaseUsdCount} USD
                    </span>
                  </>
                )}
              </>
            )}
            {hasConsult && (
              <>
                <span>·</span>
                <span className="font-mono-num">
                  {l.consultationLineCount} consulta
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-mono-num">
            {hasPurchase && (
              <span className="font-bold text-[var(--fg)]">Total {formatBs(l.purchaseTotalBsCents)}</span>
            )}
            {l.hasMissingPrice && l.status === 'open' && (
              <span className="font-sans font-semibold text-[var(--danger)]">· Hay productos sin precio</span>
            )}
            {l.finalizedAt && (
              <span className="text-[var(--muted-fg)]">
                {hasPurchase ? '· ' : ''}
                {formatCaracasDateTime(l.finalizedAt)}
              </span>
            )}
          </div>
        </button>

        {isOwner && (
          <button
            type="button"
            onClick={() => setDeleteTarget(l)}
            aria-label={`Eliminar ${l.name}`}
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] hover:text-[var(--danger)] hover:bg-red-50 shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[var(--fg)]">Compras y listas</h2>
          <p className="text-xs text-[var(--muted-fg)]">Listas abiertas y cerradas de esta distribuidora.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          style={{backgroundColor: 'var(--primary)'}}
        >
          <Plus className="w-4 h-4" />
          Nueva lista
        </button>
      </div>

      {lists.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center space-y-4">
          <ShoppingCart className="w-10 h-10 mx-auto text-[var(--muted-fg)]" />
          <p className="text-sm text-[var(--muted-fg)] max-w-md mx-auto">
            Aún no tienes listas. Crea una lista de compra o una lista de consulta para preparar tu próximo pedido.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white"
            style={{backgroundColor: 'var(--primary)'}}
          >
            Nueva lista
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {openLists.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-[var(--muted-fg)]">Abiertas ({openLists.length})</h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{openLists.map(renderCard)}</div>
            </div>
          )}

          {finalizedLists.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold text-[var(--muted-fg)]">Finalizadas ({finalizedLists.length})</h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">{finalizedLists.map(renderCard)}</div>
            </div>
          )}
        </div>
      )}

      {/* Modal de creación (§26) */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1.5 w-10 rounded-full bg-[var(--border)] sm:hidden" />
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[var(--fg)]">Nueva lista</h3>
                <p className="text-xs text-[var(--muted-fg)] mt-0.5">Elige el tipo de lista que quieres crear.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                aria-label="Cerrar"
                className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={creating}
                onClick={() => handleCreate('purchase')}
                className="w-full min-h-[72px] p-4 rounded-2xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--primary)] text-left flex items-center gap-3.5"
              >
                <ShoppingCart className="w-6 h-6 shrink-0" style={{color: 'var(--primary)'}} />
                <div>
                  <div className="text-sm font-bold text-[var(--fg)]">Lista de compra</div>
                  <div className="text-xs text-[var(--muted-fg)]">
                    Productos del catálogo vigente con precios Bs, variantes y total.
                  </div>
                </div>
              </button>
              <button
                type="button"
                disabled={creating}
                onClick={() => handleCreate('consultation')}
                className="w-full min-h-[72px] p-4 rounded-2xl border border-[var(--border)] bg-[var(--bg)] hover:border-[var(--primary)] text-left flex items-center gap-3.5"
              >
                <ClipboardList className="w-6 h-6 shrink-0" style={{color: 'var(--primary)'}} />
                <div>
                  <div className="text-sm font-bold text-[var(--fg)]">Lista de consulta de productos</div>
                  <div className="text-xs text-[var(--muted-fg)]">
                    Sin total monetario. Admite Mi Tienda (incluso Sin precio) y texto manual.
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.status === 'finalized'
            ? 'Eliminar lista finalizada'
            : 'Eliminar lista'
        }
        description={
          deleteTarget
            ? deleteTarget.status === 'finalized'
              ? `Se eliminará de forma permanente la lista finalizada “${deleteTarget.name}” junto con todas sus líneas y el documento/factura asociado. Esta acción no se puede deshacer.`
              : `Se eliminará la lista abierta “${deleteTarget.name}” junto con todas sus líneas. Esta acción no se puede deshacer.`
            : ''
        }
        confirmLabel="Eliminar"
        destructive
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
};
