import React, {useEffect} from 'react';
import {X} from 'lucide-react';

interface ShopEditSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  wide?: boolean;
  onClose: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
}

export const ShopEditSheet: React.FC<ShopEditSheetProps> = ({
  open,
  title,
  subtitle,
  wide = false,
  onClose,
  footer,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`w-full ${
          wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'
        } max-h-[92dvh] sm:max-h-[88dvh] rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] shadow-xl flex flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Manija móvil */}
        <div className="pt-2.5 pb-1 sm:hidden shrink-0">
          <div className="mx-auto h-1.5 w-10 rounded-full bg-[var(--border)]" />
        </div>

        {/* Cabecera fija */}
        <div className="px-4 sm:px-5 pt-2 sm:pt-4 pb-3 border-b border-[var(--border)] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-[var(--fg)] leading-tight truncate">
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[var(--muted-fg)] mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[var(--muted-fg)] hover:bg-[var(--muted)] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cuerpo desplazable */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {children}
        </div>

        {/* Pie fijo */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border)] bg-[var(--card)] pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
          {footer}
        </div>
      </div>
    </div>
  );
};
