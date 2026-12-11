import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  Code2,
  ShieldCheck,
  Wifi,
  WifiOff,
  Save,
  AlertTriangle
} from 'lucide-react';
import { MainLayout } from './MainLayout.jsx';

/* -------------------------------------------------------------------------- */
/* Role-Differentiated Clean Colourful Light Workspace Shells                 */
/* Preserves existing RBAC (ADMIN, FACULTY, STUDENT only).                    */
/* -------------------------------------------------------------------------- */
export function AdminLayout({ title, subtitle, actions, breadcrumbs, children }) {
  return (
    <MainLayout
      title={title}
      subtitle={subtitle}
      actions={actions}
      breadcrumbs={breadcrumbs}
      theme="dark-rail"
      workspaceBadge="ADMIN GOVERNANCE"
    >
      {children}
    </MainLayout>
  );
}

export function FacultyLayout({ title, subtitle, actions, breadcrumbs, children }) {
  return (
    <MainLayout
      title={title}
      subtitle={subtitle}
      actions={actions}
      breadcrumbs={breadcrumbs}
      theme="light-rail"
      workspaceBadge="FACULTY STUDIO"
    >
      {children}
    </MainLayout>
  );
}

export function StudentLayout({ title, subtitle, actions, breadcrumbs, children }) {
  return (
    <MainLayout
      title={title}
      subtitle={subtitle}
      actions={actions}
      breadcrumbs={breadcrumbs}
      theme="student-rail"
      workspaceBadge="STUDENT PORTAL"
    >
      {children}
    </MainLayout>
  );
}

/* -------------------------------------------------------------------------- */
/* ProctoringLayout: Clean Light Live Monitoring Workspace (ADMIN & FACULTY)  */
/* -------------------------------------------------------------------------- */
export function ProctoringLayout({ title, subtitle, actions, breadcrumbs, children }) {
  return (
    <MainLayout
      title={title}
      subtitle={subtitle}
      actions={actions}
      breadcrumbs={breadcrumbs}
      theme="proctor-dark"
      workspaceBadge="PROCTORING MONITOR"
      maxWidthClass="max-w-[1600px]"
    >
      {children}
    </MainLayout>
  );
}

/* -------------------------------------------------------------------------- */
/* ExamLayout: NSAFE Browser Distraction-Free Clean Light Assessment Shell    */
/* -------------------------------------------------------------------------- */
export function ExamLayout({
  examTitle,
  candidateName = 'Candidate',
  lockdownSubtitle = 'Exam Environment: ACTIVE LOCKDOWN',
  timerDisplay = '00:00',
  timerUrgent = false,
  violationsCount = 0,
  technicalWarningsCount = 0,
  behavioralWarningsCount = 0,
  onViolationsClick,
  progressPercent = 0,
  networkOnline = true,
  saveStatus = 'AUTO-SAVE ACTIVE',
  children
}) {
  const safeProgress = Math.max(2, Math.min(100, Number(progressPercent) || 0));

  return (
    <div className="min-h-screen bg-[var(--nexus-bg)] text-[var(--nexus-text)] flex flex-col">
      {/* Crisp White NSAFE Browser Header */}
      <header className="sticky top-0 z-30 bg-white text-[var(--nexus-text)] border-b border-[var(--nexus-border)] shadow-[var(--nexus-shadow-xs)]">
        <div className="px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Left: NSAFE Browser Identity & Lockdown Subtitle */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#4F46E5] to-[#3B82F6] flex items-center justify-center shrink-0 shadow-xs">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-2">
                <span className="font-display text-sm sm:text-[15px] font-bold tracking-tight text-[var(--nexus-text)] whitespace-nowrap">
                  NSAFE Browser
                </span>
                {examTitle && (
                  <span className="hidden md:inline text-xs text-[var(--nexus-text-secondary)] truncate max-w-[320px]">
                    · {examTitle}
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono tracking-wide text-[var(--nexus-primary)] truncate">
                {lockdownSubtitle}
              </p>
            </div>
          </div>

          {/* Right: Compact Candidate, Connectivity, Timer & Violation Counter */}
          <div className="flex items-center gap-2.5 sm:gap-3.5 text-xs shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 text-[var(--nexus-text-secondary)]">
              <span>Candidate:</span>
              <span className="font-semibold text-[var(--nexus-text)] max-w-[140px] truncate">
                {candidateName}
              </span>
            </div>

            <span
              className={`hidden xl:inline-flex items-center gap-1 font-mono text-[11px] whitespace-nowrap font-medium ${
                networkOnline ? 'text-[var(--nexus-teal)]' : 'text-[var(--nexus-coral-strong)] font-semibold'
              }`}
            >
              {networkOnline ? (
                <Wifi className="w-3.5 h-3.5 text-[var(--nexus-teal)]" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-[var(--nexus-coral-strong)]" />
              )}
              {networkOnline ? 'Online' : 'Offline'}
            </span>

            {!networkOnline && (
              <span className="inline-flex xl:hidden items-center gap-1 text-[var(--nexus-coral-strong)] font-semibold whitespace-nowrap">
                <WifiOff className="w-3.5 h-3.5 text-[var(--nexus-coral-strong)]" />
                Offline
              </span>
            )}

            <span
              title={saveStatus}
              className="hidden 2xl:inline-flex items-center gap-1 font-mono text-[11px] text-[var(--nexus-text-secondary)] whitespace-nowrap"
            >
              <Save className="w-3 h-3 text-[var(--nexus-blue)]" />
              {saveStatus}
            </span>

            <div
              aria-label="Time Remaining"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono font-bold tabular-nums border whitespace-nowrap ${
                timerUrgent
                  ? 'bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)] text-[var(--nexus-coral-strong)]'
                  : 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)] text-[var(--nexus-primary)]'
              }`}
            >
              <Clock
                className={`w-3.5 h-3.5 ${
                  timerUrgent ? 'text-[var(--nexus-coral-strong)]' : 'text-[var(--nexus-primary)]'
                }`}
              />
              <span className="text-[var(--nexus-text-secondary)] font-sans font-medium hidden md:inline">
                Time Remaining:
              </span>
              <span>{timerDisplay}</span>
            </div>

            <button
              type="button"
              onClick={onViolationsClick}
              aria-label={`Violations: ${violationsCount}`}
              title={`Security Violations: ${violationsCount} · Behavioral Warnings: ${behavioralWarningsCount} · Technical Warnings: ${technicalWarningsCount}`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono font-bold tabular-nums border transition-colors cursor-pointer whitespace-nowrap ${
                violationsCount > 0
                  ? 'bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)] text-[var(--nexus-coral-strong)] hover:bg-red-100/70'
                  : behavioralWarningsCount > 0 || technicalWarningsCount > 0
                    ? 'bg-[var(--nexus-amber-soft)] border-[var(--nexus-amber-border)] text-[var(--nexus-amber-strong)] hover:bg-amber-100/70'
                    : 'bg-[var(--nexus-surface-subtle)] border-[var(--nexus-border)] text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-muted)]/60'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 ${
                  violationsCount > 0
                    ? 'text-[var(--nexus-coral-strong)]'
                    : behavioralWarningsCount > 0 || technicalWarningsCount > 0
                      ? 'text-[var(--nexus-amber)]'
                      : 'text-[var(--nexus-teal)]'
                }`}
              />
              <span>Violations: {violationsCount}</span>
            </button>
          </div>
        </div>

        {/* Thin Horizontal Exam Progress Indicator */}
        <div
          role="progressbar"
          aria-label="Examination Progress"
          aria-valuenow={Math.round(safeProgress)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1 w-full bg-[var(--nexus-surface-subtle)] overflow-hidden"
        >
          <div
            className="h-full bg-gradient-to-r from-[#4F46E5] to-[#3B82F6] transition-all duration-300"
            style={{ width: `${safeProgress}%` }}
          />
        </div>
      </header>

      {/* Main Split Examination Workspace */}
      <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-4 flex flex-col">
        <span className="sr-only">{saveStatus}</span>
        {children}
      </main>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* CodingArenaLayout: Clean Light Developer Split-Pane IDE Shell              */
/* -------------------------------------------------------------------------- */
export function CodingArenaLayout({
  title,
  subtitle,
  difficulty,
  backTo = '/',
  actions = null,
  topbarControls = null,
  children
}) {
  const diffColor =
    difficulty === 'HARD'
      ? 'text-[var(--nexus-coral-strong)] bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)]'
      : difficulty === 'MEDIUM'
        ? 'text-[var(--nexus-amber-strong)] bg-[var(--nexus-amber-soft)] border-[var(--nexus-amber-border)]'
        : 'text-[var(--nexus-teal-text)] bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)]';

  return (
    <div className="min-h-screen flex flex-col bg-[var(--nexus-bg)] text-[var(--nexus-text)]">
      <header className="min-h-[60px] py-2 shrink-0 bg-white text-[var(--nexus-text)] border-b border-[var(--nexus-border)] px-4 sm:px-6 flex flex-wrap items-center justify-between gap-3 shadow-[var(--nexus-shadow-xs)]">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            to={backTo}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--nexus-text-strong)] hover:text-[var(--nexus-primary)] px-2.5 py-1.5 rounded-lg bg-[var(--nexus-surface-subtle)] hover:bg-[var(--nexus-primary-soft)] transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Workspace</span>
          </Link>
          <div className="h-5 w-px bg-[var(--nexus-border)] hidden sm:block" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)] flex items-center justify-center shrink-0">
                <Code2 className="w-4 h-4" />
              </span>
              <h1 className="font-display text-sm sm:text-[15px] font-bold text-[var(--nexus-text)] truncate">
                {title}
              </h1>
              {difficulty && (
                <span
                  className={`hidden sm:inline-flex px-2 py-0.5 text-[11px] font-semibold rounded-md border ${diffColor}`}
                >
                  {difficulty}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="hidden lg:block text-[11px] text-[var(--nexus-text-secondary)] truncate mt-0.5">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
          {topbarControls}
        </div>
      </header>

      <main className="flex-1 flex flex-col min-h-0 px-4 sm:px-6 py-5 max-w-[1600px] w-full mx-auto">
        {children}
      </main>
    </div>
  );
}
