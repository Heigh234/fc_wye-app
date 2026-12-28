import React, {useEffect, useState} from 'react';
import {Plus, X} from 'lucide-react';
import {calcLineAmountBsCents, formatBs, formatUsd} from '../../../shared/money.ts';
import {
  VARIANT_LABELS,
  type CurrencyTag,
  type DistributorId,
  type ListSummaryDTO,
  type PurchaseVariantKey,
  type WyeCatalogItem,
} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';

export interface ProductForPurchase {
  identityId: string;
  documentName: string; // siempre pdfName/sourceName en mayúsculas (§17)
  fcBoxPriceBsCents?: number;
  wye?: Pick<WyeCatalogItem, 'retail' | 'price2' | 'price3'>;
}

interface AddPurchaseSheetProps {
  open: boolean;
  distributorId: DistributorId;
  product: ProductForPurchase | null;
  fixedListId?: string | null; // cuando se añade desde dentro de una lista abierta
  onAdded: (message: string, listId: string) => void;
  onError: (msg: string) => void;
  onClose: () => void;
}

export const AddPurchaseSheet: React.FC<AddPurchaseSheetProps> = (props) => {
  if (!props.open || !props.product) return null;
  return (
    <AddPurchaseSheetInner
      key={`${props.distributorId}:${props.product.identityId}:${props.fixedListId ?? ''}`}
      {...props}
      product={props.product}
    />
  );
};

interface AddPurchaseSheetInnerProps extends Omit<AddPurchaseSheetProps, 'product'> {
  product: ProductForPurchase;
}

const AddPurchaseSheetInner: React.FC<AddPurchaseSheetInnerProps> = ({
  distributorId,
  product,
  fixedListId = null,
  onAdded,
  onError,
  onClose,
}) => {
  const [lists, setLists] = useState<ListSummaryDTO[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>(fixedListId ?? '');
  const [quantityStr, setQuantityStr] = useState('1');
  const [currencyTag, setCurrencyTag] = useState<CurrencyTag>('VES');
  const [variant, setVariant] = useState<PurchaseVariantKey>(
    distributorId === 'wye' ? 'price2' : 'box'
  );
  const [loadingLists, setLoadingLists] = useState(!fixedListId);
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (fixedListId) return;
    let cancelled = false;
    apiRequest<{lists: ListSummaryDTO[]}>(`/api/d/${distributorId}/lists`)
      .then((res) => {
        if (cancelled) return;
        const compatible = res.lists.filter(
          (l) => l.status === 'open' && (l.type === 'purchase' || l.type === 'linked')
        );
        setLists(compatible);
        setSelectedListId(compatible[0]?.id ?? '');
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLists(false);
      });
    return () => {
      cancelled = true;
    };
  }, [distributorId, fixedListId]);

  const qtyNum = Number(quantityStr);
  const validQty = Number.isInteger(qtyNum) && qtyNum > 0;

  let activeBs = 0;
  let activeUsd: number | null = null;
  let activeDocQty: number | null = null;
  let activeDocUnit: string | null = null;

  if (distributorId === 'fc') {
    activeBs = product.fcBoxPriceBsCents ?? 0;
  } else if (product.wye) {
    const vData =
      variant === 'retail'
        ? product.wye.retail
        : variant === 'price3'
        ? product.wye.price3
        : product.wye.price2;
    activeBs = vData.bsCents;
    activeUsd = vData.usdCents;
    activeDocQty = vData.quantity;
    activeDocUnit = vData.sourceUnit;
  }

  const linePreviewBs = validQty ? calcLineAmountBsCents(activeBs, qtyNum) : 0;

  const handleCreateQuickList = async () => {
    setSaving(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{list: {id: string; name: string}}>(`/api/d/${distributorId}/lists`, {
        method: 'POST',
        body: JSON.stringify({type: 'purchase'}),
      });
      setLists((prev) => [
        {
          id: res.list.id,
          distributorId,
          name: res.list.name,
          type: 'purchase',
          status: 'open',
          version: 1,
          createdAt: new Date().toISOString(),
          finalizedAt: null,
          purchaseLineCount: 0,
          purchaseUsdCount: 0,
          purchaseTotalBsCents: 0,
          consultationLineCount: 0,
          hasMissingPrice: false,
          documentId: null,
        },
        ...prev,
      ]);
      setSelectedListId(res.list.id);
    } catch (err) {
      setLocalError(err instanceof ApiError ? err.message : 'No se pudo crear la lista.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validQty) {
      setLocalError('La cantidad debe ser un número entero positivo.');
      return;
    }
    if (!selectedListId) {
      setLocalError('Selecciona o crea una lista de compra.');
      return;
    }
    setSaving(true);
    setLocalError(null);
    try {
      const res = await apiRequest<{message: string}>(
        `/api/d/${distributorId}/lists/${selectedListId}/purchase-items`,
        {
          method: 'POST',
          body: JSON.stringify({
            identityId: product.identityId,
            quantity: qtyNum,
            currencyTag,
            variant: distributorId === 'wye' ? variant : 'box',
          }),
        }
      );
      onAdded(res.message || 'Producto agregado a la lista.', selectedListId);
      onClose();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'No se pudo agregar el producto.';
      setLocalError(msg);
      onError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <form
        onSubmit={handleAdd}
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto h-1.5 w-10 rounded-full bg-[var(--border)] sm:hidden" />
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-[var(--border)]">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[var(--fg)]">Agregar producto</h3>
            <p className="text-xs font-semibold text-[var(--muted-fg)] mt-1 leading-snug break-words">
              {product.documentName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)] hover:bg-[var(--muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!fixedListId && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="add-purchase-list-select" className="text-xs font-semibold text-[var(--fg)]">Lista de compra</label>
              <button
                type="button"
                onClick={handleCreateQuickList}
                disabled={saving}
                className="text-xs font-semibold inline-flex items-center gap-1"
                style={{color: 'var(--primary)'}}
              >
                <Plus className="w-3.5 h-3.5" />
                Nueva compra
              </button>
            </div>
            {loadingLists ? (
              <div className="h-11 rounded-xl bg-[var(--muted)] animate-pulse" />
            ) : lists.length === 0 ? (
              <p className="text-xs text-[var(--muted-fg)] py-2">
                No tienes listas de compra abiertas. Toca “Nueva compra” para crear una.
              </p>
            ) : (
              <select
                id="add-purchase-list-select"
                name="listId"
                value={selectedListId}
                onChange={(e) => setSelectedListId(e.target.value)}
                aria-label="Lista de compra destino"
                className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--fg)]"
              >
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.purchaseLineCount} líneas)
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {distributorId === 'wye' && product.wye ? (
          <div>
            <label className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Variante documental</label>
            <div className="grid grid-cols-1 gap-2">
              {(['retail', 'price2', 'price3'] as const).map((vk) => {
                const vd = product.wye![vk];
                const active = variant === vk;
                return (
                  <button
                    key={vk}
                    type="button"
                    onClick={() => setVariant(vk)}
                    className="min-h-[52px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors"
                    style={{
                      borderColor: active ? 'var(--primary)' : 'var(--border)',
                      backgroundColor: active ? 'var(--primary-soft)' : 'var(--bg)',
                    }}
                  >
                    <div>
                      <span className="text-sm font-bold text-[var(--fg)]">{VARIANT_LABELS[vk]}</span>
                      {vd.quantity !== null && (
                        <span className="ml-2 text-xs text-[var(--muted-fg)]">
                          ({vd.quantity} {vd.sourceUnit})
                        </span>
                      )}
                    </div>
                    <div className="text-right font-mono-num">
                      <div className="text-sm font-bold text-[var(--fg)]">{formatBs(vd.bsCents)}</div>
                      <div className="text-xs text-[var(--muted-fg)]">({formatUsd(vd.usdCents)})</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-[var(--muted)] p-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--muted-fg)]">Precio por caja</span>
            <span className="text-sm font-bold font-mono-num text-[var(--fg)]">{formatBs(activeBs)}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="add-purchase-quantity" className="block text-xs font-semibold text-[var(--fg)] mb-1.5">
              Cantidad {activeDocQty ? `(grupos de ${activeDocQty})` : '(presentaciones)'}
            </label>
            <input
              id="add-purchase-quantity"
              name="quantity"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              required
              value={quantityStr}
              onChange={(e) => setQuantityStr(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-mono-num text-[var(--fg)]"
            />
          </div>

          <div>
            <span className="block text-xs font-semibold text-[var(--fg)] mb-1.5">Etiqueta</span>
            <div
              role="group"
              aria-label="Etiqueta de moneda"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--muted)] border border-[var(--border)]"
            >
              {(['VES', 'USD'] as CurrencyTag[]).map((tag) => {
                const active = currencyTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (!active) setCurrencyTag(tag);
                    }}
                    className={`min-h-[36px] rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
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
          </div>
        </div>

        <div className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 space-y-2">
          <div className="text-xs text-[var(--muted-fg)]">
            {validQty ? qtyNum : 0} × {formatBs(activeBs)}
            {activeUsd !== null ? ` (${formatUsd(activeUsd)})` : ''}
            {activeDocQty ? ` · ${activeDocQty} ${activeDocUnit}` : ''}
          </div>
          <div className="space-y-0.5 pt-1.5 border-t border-[var(--border)]/60">
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-xs font-semibold text-[var(--fg)]">
                {currencyTag === 'USD' ? 'Referencia Bs' : 'Importe de línea'}
              </span>
              <span className="text-base font-bold font-mono-num text-[var(--fg)] whitespace-nowrap shrink-0">
                {formatBs(linePreviewBs)}
              </span>
            </div>
            {currencyTag === 'USD' && (
              <p className="text-[11px] text-[var(--muted-fg)]">
                Excluida del total Bs
              </p>
            )}
          </div>
        </div>

        {localError && (
          <p className="text-sm text-[var(--danger)] font-medium" role="alert">
            {localError}
          </p>
        )}

        <button
          type="submit"
          disabled={saving || !selectedListId}
          className="w-full min-h-[48px] rounded-xl text-sm font-semibold text-white disabled:opacity-50"
          style={{backgroundColor: 'var(--primary)'}}
        >
          {saving ? 'Agregando...' : 'Agregar'}
        </button>
      </form>
    </div>
  );
};
