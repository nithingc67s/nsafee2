import React, { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message, type = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => removeToast(id), 4500);
    },
    [removeToast]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none">
        {toasts.map((toast) => {
          const theme =
            toast.type === 'success'
              ? {
                  card: 'bg-white border-[var(--nexus-teal-border)] text-[var(--nexus-text)]',
                  iconBox: 'bg-[var(--nexus-teal-soft)] text-[var(--nexus-teal)]',
                  Icon: CheckCircle2
                }
              : toast.type === 'error'
                ? {
                    card: 'bg-white border-[var(--nexus-coral-border)] text-[var(--nexus-text)]',
                    iconBox: 'bg-[var(--nexus-coral-soft)] text-[var(--nexus-coral-strong)]',
                    Icon: AlertCircle
                  }
                : toast.type === 'warning'
                  ? {
                      card: 'bg-white border-[var(--nexus-amber-border)] text-[var(--nexus-text)]',
                      iconBox: 'bg-[var(--nexus-amber-soft)] text-[var(--nexus-amber-strong)]',
                      Icon: AlertTriangle
                    }
                  : {
                      card: 'bg-white border-[var(--nexus-primary-border)] text-[var(--nexus-text)]',
                      iconBox: 'bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)]',
                      Icon: Info
                    };
          const Icon = theme.Icon;
          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl border text-sm shadow-[var(--nexus-shadow-md)] ${theme.card}`}
            >
              <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${theme.iconBox}`}>
                <Icon className="w-4 h-4" />
              </span>
              <p className="flex-1 leading-snug text-[13px] font-medium pt-0.5">{toast.message}</p>
              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-[var(--nexus-surface-subtle)] cursor-pointer transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
