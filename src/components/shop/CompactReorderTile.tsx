import React from 'react';
import type {ShopItemDTO} from '../../../shared/types.ts';

interface CompactReorderTileProps {
  item: ShopItemDTO;
  index: number;
  showPosition: boolean;
  isSelected: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onSelect: (index: number) => void;
  onDragStart: (index: number) => void;
  onDragEnter: (index: number) => void;
  onDragEnd: () => void;
  onDrop: (index: number) => void;
}

export const CompactReorderTile: React.FC<CompactReorderTileProps> = ({
  item,
  index,
  showPosition,
  isSelected,
  isDragging,
  isDragOver,
  onSelect,
  onDragStart,
  onDragEnter,
  onDragEnd,
  onDrop,
}) => {
  const baseClasses =
    'group relative w-full min-h-[68px] rounded-xl border-2 px-2.5 py-2 text-left transition-all select-none cursor-grab active:cursor-grabbing flex flex-col justify-center';

  const stateClasses = isSelected
    ? 'border-[var(--primary)] bg-[var(--primary-soft)] ring-2 ring-[var(--primary)]/30 shadow-sm'
    : isDragOver
    ? 'border-dashed border-[var(--primary)] bg-[var(--primary-soft)]/70 scale-[1.02]'
    : 'border-[var(--border)] bg-[var(--card)] hover:border-[var(--primary)]/60 hover:bg-[var(--muted)]/50';

  const draggingClasses = isDragging ? 'opacity-40' : 'opacity-100';

  return (
    <button
      type="button"
      draggable
      aria-pressed={isSelected}
      title={`${index + 1}. ${item.customName}`}
      onClick={() => onSelect(index)}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', item.id);
        onDragStart(index);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        onDragEnter(index);
      }}
      onDragEnd={onDragEnd}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(index);
      }}
      className={`${baseClasses} ${stateClasses} ${draggingClasses}`}
    >
      {showPosition && (
        <span
          className={`text-[10px] font-bold font-mono-num leading-none mb-1 ${
            isSelected ? 'text-[var(--primary)]' : 'text-[var(--muted-fg)]'
          }`}
        >
          #{index + 1}
        </span>
      )}
      <span className="text-[11.5px] font-bold text-[var(--fg)] leading-tight line-clamp-3 break-words">
        {item.customName}
      </span>
    </button>
  );
};
