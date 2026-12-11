import React from 'react';
import { X, ShieldAlert, Eye, AlertTriangle } from 'lucide-react';

export function EventHistoryModal({ open, onClose, counters, events = [] }) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Session Monitoring Event History"
      className="fixed inset-0 z-50 bg-[#0A0F1C]/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-2xl border border-[#E5E7EF] max-w-2xl w-full max-h-[82vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 bg-[#0F1523] text-white flex items-center justify-between border-b border-[#233047]">
          <div>
            <h2 className="text-sm font-bold tracking-wide">EXAMINATION MONITORING LOG</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Technical warnings are recorded separately and do not count as cheating violations.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close monitoring log"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3 p-4 bg-[#F6F7FB] border-b border-[#E5E7EF] text-xs tabular-nums">
          <div className="p-3 rounded-xl bg-white border border-red-200/80">
            <span className="text-[#64748B] block">Security Violations</span>
            <strong className="text-xl font-mono text-red-600">{counters?.securityViolations ?? 0}</strong>
          </div>
          <div className="p-3 rounded-xl bg-white border border-orange-200/80">
            <span className="text-[#64748B] block">Behavioral Warnings</span>
            <strong className="text-xl font-mono text-orange-600">{counters?.behavioralWarnings ?? 0}</strong>
          </div>
          <div className="p-3 rounded-xl bg-white border border-amber-200/80">
            <span className="text-[#64748B] block">Technical Warnings</span>
            <strong className="text-xl font-mono text-amber-600">{counters?.technicalWarnings ?? 0}</strong>
          </div>
        </div>

        <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
          {events.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No integrity warnings or violations recorded in this session.
            </p>
          ) : (
            events.map((ev, idx) => {
              const isSec = ev.category === 'SECURITY_VIOLATION';
              const isTech = ev.category === 'TECHNICAL_WARNING';
              const Icon = isSec ? ShieldAlert : isTech ? AlertTriangle : Eye;
              return (
                <div
                  key={ev._id || `${ev.eventType}-${idx}`}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isSec ? 'text-red-600' : isTech ? 'text-amber-600' : 'text-orange-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">
                        {String(ev.eventType || '').replace(/_/g, ' ')}{' '}
                        <span className="font-normal text-slate-500">
                          · {isSec ? 'Security Violation' : isTech ? 'Technical Warning' : 'Behavioral Warning'}
                        </span>
                      </p>
                      <p className="text-slate-600 mt-0.5">{ev.explanation}</p>
                      <p className="text-[11px] font-mono text-slate-400 mt-1">
                        Confidence {Math.round((ev.confidence ?? 1) * 100)}% · Severity:{' '}
                        {ev.severity || 'MEDIUM'} · Action: {ev.actionTaken || 'RECORDED'}
                        {ev.acknowledgedByStudent
                          ? ` · Acknowledged${
                              ev.acknowledgedAt
                                ? ` ${new Date(ev.acknowledgedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit'
                                  })}`
                                : ''
                            }`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                    {ev.occurredAt
                      ? new Date(ev.occurredAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit'
                        })
                      : ''}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
