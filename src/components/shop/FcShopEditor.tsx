import React, {useId, useState} from 'react';
import {ArrowDown, ArrowUp, Plus, RotateCcw, Trash2} from 'lucide-react';
import {
  bpsToInputString,
  calcUnitBaseBsCents,
  calcUnitSaleBsCents,
  formatBs,
} from '../../../shared/money.ts';
import type {ShopItemDTO} from '../../../shared/types.ts';
import {apiRequest, ApiError} from '../../lib/api.ts';
import {ShopEditSheet} from './ShopEditSheet.tsx';

interface FcShopEditorProps {
  item: ShopItemDTO | null;
  index: number;
  total: number;
  onClose: () => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onItemUpdated: (updated: ShopItemDTO) => void;
  onItemRemoved?: (removedId: string) => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

export const FcShopEditor: React.FC<FcShopEditorProps> = (props) => {
  if (!props.item) return null;
  return (
    <FcShopEditorInner
      key={`${props.item.id}:${props.item.version}`}
      {...props}
      item={props.item}
    />
  );
};

interface FcShopEditorInnerProps extends Omit<FcShopEditorProps, 'item'> {
  item: ShopItemDTO;
}

const FcShopEditorInner: React.FC<FcShopEditorInnerProps> = ({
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
  const [unitsInput, setUnitsInput] = useState(
    item.fcUnits !== null ? String(item.fcUnits) : ''
  );
  const [tiers, setTiers] = useState<Array<{id: string; pctValue: string}>>(() =>
    item.fcTiers.length > 0
      ? item.fcTiers.map((t) => ({id: t.id, pctValue: bpsToInputString(t.pctBps)}))
      : [{id: 'temp-0', pctValue: '0'}]
  );
  const [saving, setSaving] = useState(false);
  const [resettingKey, setResettingKey] = useState<string | null>(null);

  const restoreFromConfirmedItem = () => {
    setNameInput(item.customName);
    setUnitsInput(item.fcUnits !== null ? String(item.fcUnits) : '');
    setTiers(
      item.fcTiers.length > 0
        ? item.fcTiers.map((t) => ({id: t.id, pctValue: bpsToInputString(t.pctBps)}))
        : [{id: 'temp-0', pctValue: '0'}]
    );
  };

  const applyConflictItem = async (err: ApiError) => {
    if (err.status === 404) {
      onItemRemoved?.(item.id);
      onClose();
      return;
    }
    const payloadItem = err.data?.item as ShopItemDTO | undefined;
    if (payloadItem) {
      onItemUpdated(payloadItem);
      return;
    }
    try {
      const data = await apiRequest<{item: ShopItemDTO}>(`/api/d/fc/shop/${item.id}`);
      if (data.item) onItemUpdated(data.item);
    } catch {
      onItemRemoved?.(item.id);
      onClose();
    }
  };

  const handleSave = async () => {
    if (saving || resettingKey !== null) return;
    setSaving(true);
    try {
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/fc/shop/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          version: item.version,
          customName: nameInput,
          fcUnits: unitsInput.trim() === '' ? null : Number(unitsInput),
          fcTiers: tiers.map((t) => ({
            id: t.id.startsWith('temp-') ? undefined : t.id,
            pctValue: t.pctValue,
          })),
        }),
      });
      if (res.item) onItemUpdated(res.item);
      onNotify('Producto actualizado.', 'success');
      onClose();
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo guardar.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreFromConfirmedItem();
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await applyConflictItem(err);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetField = async (field: 'name' | 'units' | 'percent', tierId?: string) => {
    if (saving || resettingKey !== null) return;
    const key = tierId ? `pct-${tierId}` : field;
    setResettingKey(key);
    try {
      const res = await apiRequest<{item: ShopItemDTO}>(`/api/d/fc/shop/${item.id}/reset`, {
        method: 'POST',
        body: JSON.stringify({field, tierId, version: item.version}),
      });
      if (res.item) onItemUpdated(res.item);
      onNotify('Campo restablecido.', 'info');
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : 'No se pudo restablecer.', 'error');
      if (err instanceof ApiError && err.isNetwork) {
        restoreFromConfirmedItem();
      } else if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
        await applyConflictItem(err);
      }
    } finally {
      setResettingKey(null);
    }
  };

  const parsedUnits = Number(unitsInput);
  const validUnits = unitsInput.trim() !== '' && Number.isInteger(parsedUnits) && parsedUnits > 0;
  const priceBs = item.fcBoxPriceBsCents;
  const subtitle =
    item.hasPrice && priceBs !== null
      ? `PDF: ${formatBs(priceBs)} por caja · Precio tomado del catálogo vigente`
      : 'Sin precio en el catálogo vigente (configuración conservada)';

  return (
    <ShopEditSheet
      open={Boolean(item)}
      title="Editar producto"
      subtitle={subtitle}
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
            onClick={handleSave}
            disabled={saving}
            className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white disabled:opacity-60"
            style={{backgroundColor: 'var(--primary)'}}
          >
            {saving ? 'Guardando...' : 'Guardar cambios'}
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
            disabled={resettingKey === 'name'}
            onClick={() => handleResetField('name')}
            title="Restablecer nombre del PDF"
            aria-label="Restablecer nombre"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] hover:bg-[var(--muted)] disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Unidades compartidas FC */}
      <div className="space-y-1.5">
        <label htmlFor={`${formId}-units`} className="block text-xs font-semibold text-[var(--fg)]">
          Unidades configuradas (compartidas)
        </label>
        <div className="flex items-center gap-2">
          <input
            id={`${formId}-units`}
            name="fcUnits"
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={unitsInput}
            onChange={(e) => setUnitsInput(e.target.value)}
            placeholder="Sin configurar"
            className="flex-1 min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm font-mono-num text-[var(--fg)]"
          />
          <button
            type="button"
            disabled={resettingKey === 'units'}
            onClick={() => handleResetField('units')}
            title="Restablecer unidades"
            aria-label="Restablecer unidades"
            className="min-h-[44px] px-3.5 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--muted-fg)] hover:bg-[var(--muted)] disabled:opacity-50"
          >
            Limpiar
          </button>
        </div>
      </div>

      {/* Múltiples porcentajes independientes FC (§14.1) */}
      <div className="space-y-2.5 pt-3 border-t border-[var(--border)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--fg)]">
            Porcentajes de venta (independientes)
          </span>
          <button
            type="button"
            onClick={() => setTiers((prev) => [...prev, {id: `temp-${Date.now()}`, pctValue: '0'}])}
            className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--muted)]"
            style={{color: 'var(--primary)'}}
          >
            <Plus className="w-3.5 h-3.5" />
            Añadir %
          </button>
        </div>

        <div className="space-y-2">
          {tiers.map((tier, ti) => {
            const parsedPct = Number(tier.pctValue.replace(',', '.'));
            const pctValid = tier.pctValue.trim() !== '' && !Number.isNaN(parsedPct) && parsedPct >= 0;
            const pctBps = pctValid ? Math.round(parsedPct * 100) : 0;
            const canCalc = item.hasPrice && priceBs !== null && validUnits && pctValid;
            return (
              <div
                key={tier.id}
                className="rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3 flex flex-wrap items-center gap-2.5"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    id={`${formId}-tier-${tier.id}`}
                    name={`fcTierPct-${ti}`}
                    type="text"
                    inputMode="decimal"
                    value={tier.pctValue}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTiers((prev) => prev.map((t, idx) => (idx === ti ? {...t, pctValue: val} : t)));
                    }}
                    aria-label={`Porcentaje ${ti + 1}`}
                    className="w-24 min-h-[42px] rounded-xl border border-[var(--border)] bg-[var(--card)] px-2.5 text-sm font-mono-num text-[var(--fg)]"
                  />
                  <span className="text-xs font-semibold text-[var(--muted-fg)]">%</span>
                </div>

                <div className="flex-1 min-w-[140px] text-xs font-mono-num">
                  {canCalc ? (
                    <>
                      <div className="text-[var(--muted-fg)]">
                        Base: {formatBs(calcUnitBaseBsCents(priceBs!, parsedUnits))}
                      </div>
                      <div className="font-bold text-[var(--fg)]">
                        Venta: {formatBs(calcUnitSaleBsCents(priceBs!, pctBps, parsedUnits))}
                      </div>
                    </>
                  ) : item.hasPrice ? (
                    <span className="text-[var(--muted-fg)] font-sans">
                      Configura las unidades para calcular base y venta.
                    </span>
                  ) : (
                    <span className="text-[var(--danger)] font-sans">Sin precio vigente</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {!tier.id.startsWith('temp-') && (
                    <button
                      type="button"
                      disabled={resettingKey === `pct-${tier.id}`}
                      onClick={() => handleResetField('percent', tier.id)}
                      title="Restablecer porcentaje a 0%"
                      aria-label="Restablecer porcentaje"
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[var(--border)] flex items-center justify-center text-[var(--muted-fg)] hover:bg-[var(--muted)] disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {tiers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setTiers((prev) => prev.filter((_, idx) => idx !== ti))}
                      aria-label="Quitar porcentaje"
                      className="min-h-[40px] min-w-[40px] rounded-xl border border-[var(--border)] flex items-center justify-center text-[var(--danger)] hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Posición en la lista (reordenamiento accesible sin saturar la tarjeta) */}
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
