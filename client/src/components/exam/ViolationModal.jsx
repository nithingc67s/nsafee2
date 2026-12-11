import React from 'react';
import { AlertTriangle, Eye, ShieldAlert } from 'lucide-react';

/**
 * Centered AI Monitoring & Security Notification Modal.
 * Visually adapts header tone and status copy by authoritative classification:
 * - TECHNICAL_WARNING -> CAMERA ENVIRONMENT WARNING (amber/orange, non-accusatory)
 * - BEHAVIORAL_WARNING -> ATTENTION WARNING (orange, advisory)
 * - SECURITY_VIOLATION -> VIOLATION DETECTED (red, policy-enforced)
 */
export function ViolationModal({ alert, onDismiss }) {
  if (!alert) return null;

  const isSecurity = alert.category === 'SECURITY_VIOLATION';
  const isTechnical = alert.category === 'TECHNICAL_WARNING';

  const headerBg = isSecurity
    ? 'bg-red-600'
    : isTechnical
      ? 'bg-amber-600'
      : 'bg-orange-600';

  const borderClass = isSecurity
    ? 'border-red-300'
    : isTechnical
      ? 'border-amber-300'
      : 'border-orange-300';

  const categoryTextColor = isSecurity
    ? 'text-red-700'
    : isTechnical
      ? 'text-amber-700'
      : 'text-orange-700';

  const statusBg = isSecurity
    ? 'bg-red-50 border-red-200 text-red-900'
    : isTechnical
      ? 'bg-amber-50 border-amber-200 text-amber-900'
      : 'bg-orange-50 border-orange-200 text-orange-900';

  const Icon = isSecurity ? ShieldAlert : isTechnical ? AlertTriangle : Eye;
  const severity = alert.severity || (isSecurity ? 'HIGH' : isTechnical ? 'LOW' : 'MEDIUM');
  const eventCode = String(alert.eventType || 'EVENT').toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nsafe-violation-modal-title"
      className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        className={`w-full max-w-lg bg-white rounded-2xl border-2 ${borderClass} shadow-2xl overflow-hidden`}
      >
        {/* Red / Orange Header Bar */}
        <div className={`${headerBg} px-6 py-4 flex items-center gap-3 text-white`}>
          <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Icon className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2
              id="nsafe-violation-modal-title"
              className="text-base font-bold tracking-wide text-white"
            >
              {alert.headerTitle || (isSecurity ? 'VIOLATION DETECTED' : 'ATTENTION WARNING')}
            </h2>
            <p className="text-xs text-white/90 font-mono">
              NSAFEE Integrity Engine · Confidence {Math.round((alert.confidence ?? 1) * 100)}%
            </p>
          </div>
        </div>

        {/* Crisp White Content Body */}
        <div className="p-6 space-y-4">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={`text-xs font-bold tracking-wider uppercase ${categoryTextColor}`}>
                {alert.categoryLabel || eventCode.replace(/_/g, ' ')}
              </p>
              <span className="text-[11px] font-mono font-semibold text-slate-600">
                TYPE: {eventCode}
              </span>
            </div>
            <p className="text-sm sm:text-[15px] text-slate-800 leading-relaxed mt-2">
              {alert.explanation}
            </p>
          </div>

          <div className={`p-3.5 rounded-xl border text-xs leading-relaxed ${statusBg}`}>
            {alert.statusMessage}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#64748B] pt-2 border-t border-[#EEF0F6] tabular-nums">
            <span>
              Category: {isSecurity ? 'Security Violation' : isTechnical ? 'Technical Warning' : 'Behavioral Warning'}
            </span>
            <span>Severity: {severity}</span>
            <span>
              {alert.occurredAt
                ? new Date(alert.occurredAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit'
                  })
                : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="w-full py-3 px-4 rounded-xl bg-[#0F1523] hover:bg-[#1E293B] text-white text-sm font-bold tracking-wide transition-colors cursor-pointer"
          >
            I UNDERSTAND
          </button>
        </div>
      </div>
    </div>
  );
}
