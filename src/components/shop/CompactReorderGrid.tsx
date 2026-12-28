import React, {useEffect, useState} from 'react';
import {Check, LayoutGrid} from 'lucide-react';
import type {ShopItemDTO} from '../../../shared/types.ts';
import {CompactReorderTile} from './CompactReorderTile.tsx';

interface CompactReorderGridProps {
  items: ShopItemDTO[];
  onPersistOrder: (next: ShopItemDTO[]) => void;
  onExit: () => void;
}

export const CompactReorderGrid: React.FC<CompactReorderGridProps> = ({
  items,
  onPersistOrder,
  onExit,
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [showPosition, setShowPosition] = useState(false);

  const validSelected =
    selectedIndex !== null && selectedIndex < items.length ? selectedIndex : null;
  const validDrag = dragIndex !== null && dragIndex < items.length ? dragIndex : null;
  const validDragOver =
    dragOverIndex !== null && dragOverIndex < items.length ? dragOverIndex : null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (validSelected !== null) {
        setSelectedIndex(null);
      } else {
        onExit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [validSelected, onExit]);

  // Clic para intercambiar posiciones exactas
  const handleSelect = (idx: number) => {
    if (validSelected === null) {
      setSelectedIndex(idx);
      return;
    }
    if (validSelected === idx) {
      setSelectedIndex(null);
      return;
    }
    const next = [...items];
    const tmp = next[validSelected];
    next[validSelected] = next[idx];
    next[idx] = tmp;
    setSelectedIndex(null);
    onPersistOrder(next);
  };

  // Arrastrar para insertar en destino y desplazar el resto
  const handleDrop = (targetIdx: number) => {
    const fromIdx = validDrag;
    setDragIndex(null);
    setDragOverIndex(null);
    if (fromIdx === null || fromIdx === targetIdx) return;

    const next = [...items];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(targetIdx, 0, moved);
    setSelectedIndex(null);
    onPersistOrder(next);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };

  return (
    <div className="hidden lg:block space-y-3">
      <div className="sticky top-[57px] z-20 rounded-2xl border border-[var(--border)] bg-[var(--card)]/95 backdrop-blur-sm px-4 py-3 shadow-sm flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-[var(--primary)] shrink-0" />
            <h3 className="text-sm font-bold text-[var(--fg)]">
              Modo reordenamiento ({items.length})
            </h3>
            {validSelected !== null && (
              <span className="text-xs font-semibold text-[var(--primary)]">
                · Seleccionado #{validSelected + 1} (haz clic en otro cuadro para intercambiar)
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--muted-fg)] mt-0.5">
            Arrastra para insertar y desplazar · Clic en dos cuadros para intercambiar posiciones · Se guarda automáticamente
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <label
            htmlFor="compact-reorder-show-position"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--fg)] cursor-pointer select-none whitespace-nowrap"
          >
            <input
              id="compact-reorder-show-position"
              name="showPosition"
              type="checkbox"
              checked={showPosition}
              onChange={(e) => setShowPosition(e.target.checked)}
              className="w-4 h-4 accent-[var(--primary)]"
            />
            Mostrar posición
          </label>
          <button
            type="button"
            onClick={onExit}
            className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            style={{backgroundColor: 'var(--primary)'}}
          >
            <Check className="w-4 h-4" />
            Salir del modo
          </button>
        </div>
      </div>

      <div className="grid grid-cols-5 xl:grid-cols-6 gap-2">
        {items.map((item, idx) => (
          <CompactReorderTile
            key={item.id}
            item={item}
            index={idx}
            showPosition={showPosition}
            isSelected={validSelected === idx}
            isDragging={validDrag === idx}
            isDragOver={validDragOver === idx && validDrag !== null && validDrag !== idx}
            onSelect={handleSelect}
            onDragStart={(i) => {
              setSelectedIndex(null);
              setDragIndex(i);
            }}
            onDragEnter={(i) => {
              if (validDrag !== null && i !== validDrag) {
                setDragOverIndex(i);
              }
            }}
            onDragEnd={handleDragEnd}
            onDrop={handleDrop}
          />
        ))}
      </div>
    </div>
  );
};
