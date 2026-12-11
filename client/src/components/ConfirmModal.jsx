import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  onConfirm,
  onCancel,
  busy = false
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmClasses =
    variant === 'danger'
      ? 'bg-[#DC2626] hover:bg-red-700 text-white'
      : 'bg-[#4F46E5] hover:bg-[#4338CA] text-white';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A0F1C]/60 backdrop-blur-[2px] p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="bg-white border border-[#E5E7EF] rounded-2xl max-w-md w-full p-6 shadow-[var(--nexus-shadow-lg)]"
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5">
            {variant === 'danger' && (
              <span className="w-8 h-8 rounded-xl bg-red-50 text-[#DC2626] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
            )}
            <h3 className="text-base font-bold text-[#0F172A] tracking-tight">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="text-[#94A3B8] hover:text-[#334155] p-1 rounded-lg hover:bg-[#F6F7FB] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-[#475569] leading-relaxed mb-6">{message}</p>
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 text-sm font-semibold text-[#334155] bg-white border border-[#E5E7EF] rounded-xl hover:bg-[#F6F7FB] cursor-pointer transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-semibold rounded-xl disabled:opacity-60 transition-colors cursor-pointer ${confirmClasses}`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
