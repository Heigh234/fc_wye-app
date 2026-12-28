import React, {useState} from 'react';
import {Download, Share, X} from 'lucide-react';
import {usePWAInstall} from '../../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          compact
            ? 'min-h-[44px] w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-[var(--fg)] hover:bg-[var(--muted)] transition-colors'
            : 'min-h-[40px] flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-semibold text-[var(--fg)] hover:bg-[var(--muted)] transition-colors whitespace-nowrap shrink-0'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Instalar app</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 no-print"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-[var(--card)] border border-[var(--border)] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-lg font-bold text-[var(--fg)]">Instalar en tu dispositivo</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Cerrar"
                className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-[var(--muted-fg)] hover:bg-[var(--muted)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {isIOS ? (
              <div className="mt-3 space-y-2 text-sm text-[var(--muted-fg)] leading-relaxed">
                <p>En iPhone o iPad (Safari):</p>
                <p className="flex items-center gap-2 text-[var(--fg)] font-medium">
                  1. Toca el botón <Share className="w-4 h-4 inline" /> Compartir.
                </p>
                <p className="text-[var(--fg)] font-medium">2. Selecciona Agregar a pantalla de inicio.</p>
                <p className="text-[var(--fg)] font-medium">3. Confirma tocando Agregar.</p>
              </div>
            ) : (
              <div className="mt-3 space-y-2 text-sm text-[var(--muted-fg)] leading-relaxed">
                <p>En Chrome, Edge u otro navegador compatible:</p>
                <p className="text-[var(--fg)] font-medium">1. Abre el menú del navegador (tres puntos).</p>
                <p className="text-[var(--fg)] font-medium">2. Toca Instalar aplicación o Agregar a pantalla de inicio.</p>
                <p className="text-xs">La app se abrirá en modo independiente y requiere HTTPS.</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl text-sm font-semibold text-white"
              style={{backgroundColor: 'var(--primary)'}}
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
