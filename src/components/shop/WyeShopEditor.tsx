import React, {useId, useState} from 'react';
import {ArrowDown, ArrowUp, RotateCcw} from 'lucide-react';
import {
  bpsToInputString,
  calcUnitBaseBsCents,
  calcUnitSaleBsCents,
  formatBs,
  formatPercentFromBps,
  formatUsd,
} from '../../../shared/money.ts';
import {
  VARIANT_LABELS,
  type ShopItemDTO,
  type WyeVariantKey,
} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {ShopEditSheet} from './ShopEditSheet.tsx';

interface WyeShopEditorProps {
  item: ShopItemDTO | null;
  index: number;
  total: number;
  onClose: () => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onItemUpdated: (updated: ShopItemDTO) => void;
  onItemRemoved?: (removedId: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

const VARIANT_KEYS: WyeVariantKey[] = ['retail', 'price2', 'price3'];

function buildInitialWyeFields(
  item: ShopItemDTO
): Record<WyeVariantKey, {units: string; pct: string}> {
  return {
    retail: {
      units:
        item.wyeVariants?.retail.units !== null && item.wyeVariants?.retail.units !== undefined
          ? String(item.wyeVariants.retail.units)
          : '',
      pct: bpsToInputString(item.wyeVariants?.retail.pctBps ?? 0),
    },
    price2: {
      units:
        item.wyeVariants?.price2.units !== null && item.wyeVariants?.price2.units !== undefined
          ? String(item.wyeVariants.price2.units)
          : '',
      pct: bpsToInputString(item.wyeVariants?.price2.pctBps ?? 0),
    },
    price3: {
      units:
        item.wyeVariants?.price3.units !== null && item.wyeVariants?.price3.units !== undefined
          ? String(item.wyeVariants.price3.units)
          : '',
      pct: bpsToInputString(item.wyeVariants?.price3.pctBps ?? 0),
    },
  };
}

function buildVariantVersions(item: ShopItemDTO): Record<WyeVariantKey, number> {
  return {
    retail: item.wyeVariants?.retail.version ?? 1,
    price2: item.wyeVariants?.price2.version ?? 1,
    price3: item.wyeVariants?.price3.version ?? 1,
  };
}

export const WyeShopEditor: React.FC<WyeShopEditorProps> = (props) => {
  if (!props.item) return null;
  return (
    <WyeShopEditorInner
      key={props.item.id}
      {...props}
      item={props.item}
    />
  );
};

interface WyeShopEditorInnerProps extends Omit<WyeShopEditorProps, 'item'> {
  item: ShopItemDTO;
}

const WyeShopEditorInner: React.FC<WyeShopEditorInnerProps> = ({
  item,
  index,
  total,
  onClose,
  onMove,
  onItemUpdated,
  onItemRemoved,
  onNotify,
}) => {
  const formId = useId();
  const [nameInput, setNameInput] = useState(item.customName);
  const [fields, setFields] = useState<Record<WyeVariantKey, {units: string; pct: string}>>(() =>
    buildInitialWyeFields(item)
  );
  const [itemVersion, setItemVersion] = useState(item.version);
  const [variantVersions, setVariantVersions] = useState<Record<WyeVariantKey, number>>(() =>
    buildVariantVersions(item)
  );
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const lastConfirmedRef = React.useRef<ShopItemDTO>(item);

  const syncFromServerItem = (
    serverItem: ShopItemDTO,
    scope: {name?: boolean; variant?: WyeVariantKey; all?: boolean}
  ) => {
    lastConfirmedRef.current = serverItem;
    onItemUpdated(serverItem);
    setItemVersion(serverItem.version);
    const nextVarVers = buildVariantVersions(serverItem);
    if (scope.all) {
      setNameInput(serverItem.customName);
      setFields(buildInitialWyeFields(serverItem));
      setVariantVersions(nextVarVers);
      return;
    }
    if (scope.name) {
      setNameInput(serverItem.customName);
    }
    if (scope.variant) {
      const vk = scope.variant;
      const fresh = buildInitialWyeFields(serverItem)[vk];
      setFields((prev) => ({...prev, [vk]: fresh}));
      setVariantVersions((prev) => ({...prev, [vk]: nextVarVers[vk]}));
    }
  };

  const restoreScopeFromConfirmed = (scope: {name?: boolean; variant?: WyeVariantKey; all?: boolean}) => {
    const confirmed = lastConfirmedRef.current;
    if (scope.all) {
      setNameInput(confirmed.customName);
      setFields(buildInitialWyeFields(confirmed));
      return;
    }
    if (scope.name) {
      setNameInput(confirmed.customName);
    }
    if (scope.variant) {
      const vk = scope.variant;
      const prevVal = buildInitialWyeFields(confirmed)[vk];
      setFields((prev) => ({...prev, [vk]: prevVal}));
    }
  };

  const handleConflictError = async (
    err: ApiError,
    scope: {name?: boolean; variant?: WyeVariantKey; all?: boolean}
  ) => {
    if (err.status === 404) {
      onItemRemoved?.(item.id);
      onClose();
      return;
    }
    const payloadItem = err.data?.item as ShopItemDTO | undefined;
    if (payloadItem) {
      syncFromServerItem(payloadItem, scope);
      return;
    }
    try {
      const data = await apiRequest<{item: ShopItemDTO}>(`/api/d/wye/shop/${item.id}`);
      if (data.item) syncFromServerItem(data.item, scope);
    } catch (fetchErr) {
      if (fetchErr instanceof ApiError && fetchErr.status === 404) {
        onItemRemoved?.(item.id);
        onClose();
      } else {
        restoreScopeFromConfirmed(scope);
      }
    }
  };

  const saveName = async () => {
    if (savingKey) return;
    setSavingKey('name');
    try {
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/wye/shop/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({version: itemVersion, customName: nameInput}),
      });
      if (res.item) syncFromServerItem(res.item, {name: true});
      onNotify('Nombre actualizado.', 'success');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo guardar.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreScopeFromConfirmed({name: true});
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await handleConflictError(err, {name: true});
      }
    } finally {
      setSavingKey(null);
    }
  };

  const saveVariant = async (vk: WyeVariantKey) => {
    if (savingKey) return;
    setSavingKey(vk);
    try {
      const f = fields[vk];
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/wye/shop/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          wyeField: {
            variant: vk,
            version: variantVersions[vk],
            units: f.units.trim() === '' ? null : Number(f.units),
            pctValue: f.pct,
          },
        }),
      });
      if (res.item) syncFromServerItem(res.item, {variant: vk});
      onNotify(`${VARIANT_LABELS[vk]} actualizado.`, 'success');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo guardar.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreScopeFromConfirmed({variant: vk});
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await handleConflictError(err, {variant: vk});
      }
    } finally {
      setSavingKey(null);
    }
  };

  const saveAll = async () => {
    if (savingKey) return;
    setSavingKey('all');
    try {
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/wye/shop/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          version: itemVersion,
          customName: nameInput,
          wyeFields: VARIANT_KEYS.map((vk) => ({
            variant: vk,
            units: fields[vk].units.trim() === '' ? null : Number(fields[vk].units),
            pctValue: fields[vk].pct,
          })),
        }),
      });
      if (res.item) syncFromServerItem(res.item, {all: true});
      onNotify('Producto actualizado.', 'success');
      onClose();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo guardar.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreScopeFromConfirmed({all: true});
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await handleConflictError(err, {all: true});
      }
    } finally {
      setSavingKey(null);
    }
  };

  const resetField = async (field: 'name' | 'units' | 'percent', variant?: WyeVariantKey) => {
    if (savingKey) return;
    setSavingKey(`reset-${field}-${variant ?? ''}`);
    const scope = field === 'name' ? {name: true} : variant ? {variant} : {all: true};
    try {
      const bodyPayload =
        field === 'name'
          ? {field, version: itemVersion}
          : {field, variant, variantVersion: variant ? variantVersions[variant] : undefined};
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/wye/shop/${item.id}/reset`, {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
      if (res.item) syncFromServerItem(res.item, scope);
      onNotify('Campo restablecido.', 'info');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'Error al restablecer.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreScopeFromConfirmed(scope);
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await handleConflictError(err, scope);
      }
    } finally {
      setSavingKey(null);
    }
  };

  const subtitle = item.hasPrice
    ? [
        item.wyeCategory || null,
        item.wyeDiscountBps !== null ? `Descto. ref. ${formatPercentFromBps(item.wyeDiscountBps)}` : null,
        'Precio tomado del PDF vigente',
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Sin precio en el catálogo vigente (configuración conservada)';

  return (
    <ShopEditSheet
      open={Boolean(item)}
      title="Editar producto"
      subtitle={subtitle}
      wide
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-sm font-semibold text-[var(--fg)] hover:bg-[var(--muted)]"
          >
            Cerrar
          </button>
          <button
            type="button"
            disabled={savingKey !== null}
            onClick={saveAll}
            className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white disabled:opacity-60"
            style={{backgroundColor: 'var(--primary)'}}
          >
            {savingKey === 'all' ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
      }
    >
      {/* Nombre personalizado */}
      <div className="space-y-1.5">
        <label htmlFor={`${formId}-name`} className="block text-xs font-semibold text-[var(--fg)]">
          Nombre personalizado
        </label>
        <div className="flex items-center gap-2">
          <input
            id={`${formId}-name`}
            name="customName"
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value.toUpperCase())}
            className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-bold text-[var(--fg)] uppercase"
          />
          <button
            type="button"
            disabled={savingKey !== null}
            onClick={saveName}
            className="min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--fg)] hover:bg-[var(--muted)] disabled:opacity-50 shrink-0"
          >
            {savingKey === 'name' ? '...' : 'Guardar'}
          </button>
          <button
            type="button"
            disabled={savingKey !== null}
            onClick={() => resetField('name')}
            title="Restablecer nombre del PDF"
            aria-label="Restablecer nombre"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] hover:bg-[var(--muted)] disabled:opacity-50 shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 3 bloques estrictamente independientes W&E (§14.1) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
        {VARIANT_KEYS.map((vk) => {
          const vd = item.wyeVariants?.[vk];
          const f = fields[vk];
          const unitsNum = Number(f.units);
          const unitsValid = f.units.trim() !== '' && Number.isInteger(unitsNum) && unitsNum > 0;
          const pctNum = Number(f.pct.replace(',', '.'));
          const pctValid = f.pct.trim() !== '' && !Number.isNaN(pctNum) && pctNum >= 0;
          const pctBps = pctValid ? Math.round(pctNum * 100) : 0;
          const bs = vd?.bsCents ?? null;
          const canCalc = item.hasPrice && bs !== null && unitsValid && pctValid;

          return (
            <div
              key={vk}
              className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3.5 space-y-2.5 flex flex-col"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-[var(--fg)]">{VARIANT_LABELS[vk]}</span>
                  {vd?.docQuantity !== null && vd?.docQuantity !== undefined && (
                    <span className="block text-[11px] text-[var(--muted-fg)]">
                      PDF: {vd.docQuantity} {vd.docUnit}
                    </span>
                  )}
                </div>
                {item.hasPrice && bs !== null && (
                  <div className="text-right font-mono-num">
                    <div className="text-xs font-bold text-[var(--fg)]">{formatBs(bs)}</div>
                    {vd?.usdCents !== null && vd?.usdCents !== undefined && (
                      <div className="text-[11px] text-[var(--muted-fg)]">({formatUsd(vd.usdCents)})</div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor={`${formId}-${vk}-units`}
                      className="text-[11px] font-semibold text-[var(--muted-fg)]"
                    >
                      Unid.
                    </label>
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() => resetField('units', vk)}
                      title={`Restablecer unidades ${VARIANT_LABELS[vk]}`}
                      aria-label={`Restablecer unidades ${VARIANT_LABELS[vk]}`}
                      className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center text-[var(--muted-fg)] hover:text-[var(--fg)] disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                  <input
                    id={`${formId}-${vk}-units`}
                    name={`wye-${vk}-units`}
                    type="number"
                    min={1}
                    step={1}
                    inputMode="numeric"
                    aria-label={`Unidades ${VARIANT_LABELS[vk]}`}
                    value={f.units}
                    onChange={(e) =>
                      setFields((prev) => ({...prev, [vk]: {...prev[vk], units: e.target.value}}))
                    }
                    placeholder="—"
                    className="w-full min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 text-xs font-mono-num text-[var(--fg)]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor={`${formId}-${vk}-pct`}
                      className="text-[11px] font-semibold text-[var(--muted-fg)]"
                    >
                      %
                    </label>
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() => resetField('percent', vk)}
                      title={`Restablecer porcentaje ${VARIANT_LABELS[vk]}`}
                      aria-label={`Restablecer porcentaje ${VARIANT_LABELS[vk]}`}
                      className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center text-[var(--muted-fg)] hover:text-[var(--fg)] disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                  <input
                    id={`${formId}-${vk}-pct`}
                    name={`wye-${vk}-pct`}
                    type="text"
                    inputMode="decimal"
                    aria-label={`Porcentaje ${VARIANT_LABELS[vk]}`}
                    value={f.pct}
                    onChange={(e) =>
                      setFields((prev) => ({...prev, [vk]: {...prev[vk], pct: e.target.value}}))
                    }
                    className="w-full min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 text-xs font-mono-num text-[var(--fg)]"
                  />
                </div>
              </div>

              <div className="text-xs font-mono-num min-h-[34px] flex-1">
                {canCalc ? (
                  <>
                    <div className="text-[var(--muted-fg)]">
                      Base: {formatBs(calcUnitBaseBsCents(bs!, unitsNum))}
                    </div>
                    <div className="font-bold text-[var(--fg)]">
                      Venta: {formatBs(calcUnitSaleBsCents(bs!, pctBps, unitsNum))}
                    </div>
                  </>
                ) : item.hasPrice ? (
                  <span className="text-[var(--muted-fg)] font-sans text-[11px]">
                    Configura unidades para calcular base y venta.
                  </span>
                ) : (
                  <span className="text-[var(--danger)] font-sans text-[11px]">Sin precio vigente</span>
                )}
              </div>

              <button
                type="button"
                disabled={savingKey !== null}
                onClick={() => saveVariant(vk)}
                className="w-full min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)] text-xs font-semibold text-[var(--fg)] disabled:opacity-50"
              >
                {savingKey === vk ? 'Guardando...' : `Guardar ${VARIANT_LABELS[vk]}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Posición en la lista */}
      <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3">
        <span className="text-xs font-semibold text-[var(--muted-fg)]">
          Posición en Mi Tienda ({index + 1} de {total})
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={index <= 0}
            onClick={() => onMove(index, -1)}
            className="min-h-[40px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1.5 hover:bg-[var(--muted)] disabled:opacity-40"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            Subir
          </button>
          <button
            type="button"
            disabled={index < 0 || index >= total - 1}
            onClick={() => onMove(index, 1)}
            className="min-h-[40px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold text-[var(--fg)] inline-flex items-center gap-1.5 hover:bg-[var(--muted)] disabled:opacity-40"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            Bajar
          </button>
        </div>
      </div>
    </ShopEditSheet>
  );
};
