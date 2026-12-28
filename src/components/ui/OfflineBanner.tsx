import React from 'react';
import {RefreshCw, WifiOff} from 'lucide-react';
import {useOnlineStatus} from '../../hooks/useOnlineStatus.ts';

interface OfflineBannerProps {
  serverUnreachable: boolean;
  onRetry: () => void;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({serverUnreachable, onRetry}) => {
  const isOnline = useOnlineStatus();
  if (isOnline && !serverUnreachable) return null;

  return (
    <div
      className="sticky top-0 z-50 bg-[#7C2D12] text-white px-4 py-2.5 flex items-center justify-between gap-3 text-sm no-print"
      role="alert"
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span className="truncate font-medium">
          Sin conexión con el servidor. Los cambios no se guardan sin conexión.
        </span>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="min-h-[36px] px-3 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold flex items-center gap-1.5 shrink-0 whitespace-nowrap"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Reintentar
      </button>
    </div>
  );
};
