import React, {useEffect} from 'react';
import {AlertCircle, CheckCircle2, Info, X} from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export const Toast: React.FC<ToastProps> = ({toast, onDismiss}) => {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onDismiss, toast.tone === 'error' ? 5000 : 3200);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const Icon = toast.tone === 'error' ? AlertCircle : toast.tone === 'success' ? CheckCircle2 : Info;
  const bg =
    toast.tone === 'error'
      ? 'bg-[var(--danger)] text-white'
      : toast.tone === 'success'
      ? 'bg-[var(--primary)] text-white'
      : 'bg-[var(--fg)] text-white';

  return (
    <div
      className="fixed bottom-20 lg:bottom-6 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md z-50 no-print"
      role="status"
      aria-live="polite"
    >
      <div className={`flex items-start gap-2.5 rounded-2xl px-4 py-3 shadow-lg ${bg}`}>
        <Icon className="w-5 h-5 shrink-0 mt-0.5" />
        <p className="text-sm font-medium leading-snug flex-1">{toast.text}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar aviso"
          className="p-0.5 opacity-80 hover:opacity-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
