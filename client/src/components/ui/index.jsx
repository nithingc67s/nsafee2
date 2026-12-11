import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  Search,
  Sparkles,
  X,
  AlertTriangle,
  Inbox,
  ShieldAlert,
  TrendingUp,
  TrendingDown
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/* Button & IconButton                                                        */
/* -------------------------------------------------------------------------- */
const BUTTON_VARIANTS = {
  primary:
    'bg-[var(--nexus-primary)] hover:bg-[var(--nexus-primary-hover)] active:bg-[var(--nexus-primary-active)] text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  blue:
    'bg-[var(--nexus-blue)] hover:bg-[var(--nexus-blue-hover)] text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  teal:
    'bg-[var(--nexus-teal)] hover:bg-[var(--nexus-teal-hover)] text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  secondary:
    'bg-[var(--nexus-text)] hover:bg-[var(--nexus-text-strong)] text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  outline:
    'bg-[var(--nexus-card)] hover:bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text)] border border-[var(--nexus-border)] hover:border-[var(--nexus-border-strong)] shadow-[var(--nexus-shadow-xs)]',
  subtle:
    'bg-[var(--nexus-surface-subtle)] hover:bg-[var(--nexus-surface-muted)] text-[var(--nexus-text-strong)] border border-transparent',
  ghost:
    'bg-transparent hover:bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text-strong)] border border-transparent',
  danger:
    'bg-[var(--nexus-danger)] hover:bg-red-700 text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  ai:
    'bg-[var(--nexus-ai-violet)] hover:bg-[var(--nexus-ai-violet-hover)] text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  aiPaper:
    'bg-gradient-to-r from-[#3B82F6] to-[#8B5CF6] hover:opacity-95 text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  aiViva:
    'bg-[var(--nexus-sky)] hover:bg-sky-700 text-white border border-transparent shadow-[var(--nexus-shadow-xs)]',
  darkOutline:
    'bg-[var(--nexus-card)] hover:bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text)] border border-[var(--nexus-border)] hover:border-[var(--nexus-border-strong)] shadow-[var(--nexus-shadow-xs)]'
};

const BUTTON_SIZES = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-lg',
  sm: 'h-8 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-9 px-4 text-[13.5px] gap-2 rounded-xl',
  lg: 'h-10 px-5 text-sm gap-2 rounded-xl'
};

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  icon: Icon = null,
  className = '',
  disabled = false,
  loading = false,
  children,
  ...rest
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-semibold whitespace-nowrap transition-[background-color,border-color,color,box-shadow,opacity] duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary
      } ${BUTTON_SIZES[size] || BUTTON_SIZES.md} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
      ) : Icon ? (
        <Icon className="w-3.5 h-3.5 shrink-0" />
      ) : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon: Icon,
  label,
  variant = 'outline',
  size = 'sm',
  className = '',
  ...rest
}) {
  const sizeClass =
    size === 'xs' ? 'w-7 h-7 rounded-lg' : size === 'lg' ? 'w-10 h-10 rounded-xl' : 'w-8 h-8 rounded-lg';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
        BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.outline
      } ${sizeClass} ${className}`}
      {...rest}
    >
      {Icon && <Icon className="w-4 h-4 shrink-0" />}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* Card, CardHeader, ChartCard & EnterpriseChartTooltip                       */
/* -------------------------------------------------------------------------- */
export function Card({ className = '', padding = 'md', tone = 'light', children, ...rest }) {
  const padClass =
    padding === 'none' || padding === 'p-0'
      ? ''
      : padding === 'sm'
        ? 'p-4'
        : padding === 'lg'
          ? 'p-6'
          : padding === 'md'
            ? 'p-5'
            : padding;

  const surfaceClass =
    tone === 'tinted'
      ? 'bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)]'
      : tone === 'violet'
        ? 'bg-[var(--nexus-card)] border border-[var(--nexus-ai-violet-border)] shadow-[var(--nexus-shadow-xs)]'
        : tone === 'sky'
          ? 'bg-[var(--nexus-card)] border border-[var(--nexus-sky-border)] shadow-[var(--nexus-shadow-xs)]'
          : 'bg-[var(--nexus-card)] border border-[var(--nexus-border)] shadow-[var(--nexus-shadow-xs)]';

  return (
    <div className={`rounded-2xl ${surfaceClass} ${padClass} ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, className = '' }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="font-display text-[15px] font-semibold tracking-[-0.01em] truncate text-[var(--nexus-text)]">
          {title}
        </h2>
        {subtitle && (
          <p className="text-[12.5px] leading-snug mt-0.5 text-[var(--nexus-text-secondary)]">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
}

export function ChartCard({
  title,
  subtitle,
  action = null,
  legend = null,
  heightClass = 'h-64',
  className = '',
  children
}) {
  return (
    <Card className={`flex flex-col ${className}`}>
      <CardHeader title={title} subtitle={subtitle} action={action} className="mb-4" />
      {legend && (
        <div className="flex flex-wrap items-center gap-4 mb-3 text-xs text-[var(--nexus-text-secondary)]">
          {Array.isArray(legend)
            ? legend.map((item, idx) =>
                item && typeof item === 'object' && 'label' in item ? (
                  <span key={item.label || idx} className="inline-flex items-center gap-1.5 font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.color || 'var(--nexus-primary)' }}
                    />
                    <span>{item.label}</span>
                  </span>
                ) : (
                  <React.Fragment key={idx}>{item}</React.Fragment>
                )
              )
            : legend}
        </div>
      )}
      <div className={`${heightClass} w-full min-w-0`}>{children}</div>
    </Card>
  );
}

export function EnterpriseChartTooltip({
  active,
  payload,
  label,
  valueSuffix = '',
  valueFormatter = null
}) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-xl border border-[var(--nexus-border)] bg-white/95 backdrop-blur-xs px-3.5 py-2.5 shadow-[var(--nexus-shadow-md)] text-xs">
      {label !== undefined && label !== null && (
        <p className="font-semibold text-[var(--nexus-text)] mb-1.5">{label}</p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={entry.dataKey || idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-[var(--nexus-text-secondary)]">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color || 'var(--nexus-primary)' }}
              />
              <span>{entry.name || entry.dataKey}</span>
            </span>
            <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
              {typeof valueFormatter === 'function'
                ? valueFormatter(entry.value, entry)
                : `${entry.value}${valueSuffix}`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* KPI Metric Card (Clean White + Optional Soft Tinted Highlight)             */
/* -------------------------------------------------------------------------- */
const KPI_ICON_STYLES = {
  primary: 'bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)]',
  blue: 'bg-[var(--nexus-blue-soft)] text-[var(--nexus-blue)]',
  violet: 'bg-[var(--nexus-ai-violet-soft)] text-[var(--nexus-ai-violet-text)]',
  sky: 'bg-[var(--nexus-sky-soft)] text-[var(--nexus-sky)]',
  teal: 'bg-[var(--nexus-teal-soft)] text-[var(--nexus-teal)]',
  cyan: 'bg-[var(--nexus-teal-soft)] text-[var(--nexus-teal)]',
  success: 'bg-[var(--nexus-success-soft)] text-[var(--nexus-success)]',
  warning: 'bg-[var(--nexus-amber-soft)] text-[var(--nexus-amber-strong)]',
  amber: 'bg-[var(--nexus-amber-soft)] text-[var(--nexus-amber-strong)]',
  danger: 'bg-[var(--nexus-coral-soft)] text-[var(--nexus-coral-strong)]',
  coral: 'bg-[var(--nexus-coral-soft)] text-[var(--nexus-coral-strong)]',
  neutral: 'bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text-secondary)]',
  default: 'bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text-secondary)]'
};

const KPI_TINT_SURFACE = {
  primary: 'bg-[var(--nexus-primary-soft)]/55 border-[var(--nexus-primary-border)]',
  blue: 'bg-[var(--nexus-blue-soft)]/60 border-[var(--nexus-blue-border)]',
  violet: 'bg-[var(--nexus-ai-violet-soft)]/60 border-[var(--nexus-ai-violet-border)]',
  sky: 'bg-[var(--nexus-sky-soft)]/65 border-[var(--nexus-sky-border)]',
  teal: 'bg-[var(--nexus-teal-soft)]/65 border-[var(--nexus-teal-border)]',
  cyan: 'bg-[var(--nexus-teal-soft)]/65 border-[var(--nexus-teal-border)]',
  success: 'bg-[var(--nexus-success-soft)]/65 border-[var(--nexus-success-border)]',
  warning: 'bg-[var(--nexus-amber-soft)]/70 border-[var(--nexus-amber-border)]',
  amber: 'bg-[var(--nexus-amber-soft)]/70 border-[var(--nexus-amber-border)]',
  danger: 'bg-[var(--nexus-coral-soft)]/70 border-[var(--nexus-coral-border)]',
  coral: 'bg-[var(--nexus-coral-soft)]/70 border-[var(--nexus-coral-border)]'
};

export function KPICard({
  label,
  value,
  helper,
  icon: Icon,
  tone = 'default',
  highlighted = false,
  delta = null,
  deltaPositive = true
}) {
  const iconWrap = KPI_ICON_STYLES[tone] || KPI_ICON_STYLES.default;
  const surface =
    highlighted && KPI_TINT_SURFACE[tone]
      ? KPI_TINT_SURFACE[tone]
      : 'bg-[var(--nexus-card)] border-[var(--nexus-border)] hover:border-[var(--nexus-border-strong)]';

  return (
    <div
      className={`border rounded-2xl p-5 shadow-[var(--nexus-shadow-xs)] transition-colors duration-150 flex flex-col justify-between min-h-[120px] ${surface}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[12.5px] font-medium text-[var(--nexus-text-secondary)] leading-snug">
          {label}
        </span>
        {Icon && (
          <span
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              highlighted ? 'bg-white shadow-[var(--nexus-shadow-xs)]' : ''
            } ${iconWrap}`}
          >
            <Icon className="w-4 h-4" />
          </span>
        )}
      </div>
      <div className="mt-3">
        <div className="flex items-baseline gap-2">
          <p className="nexus-kpi-value leading-none">{value ?? 0}</p>
          {delta && (
            <span
              className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${
                deltaPositive ? 'text-[var(--nexus-success)]' : 'text-[var(--nexus-danger)]'
              }`}
            >
              {deltaPositive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              {delta}
            </span>
          )}
        </div>
        {helper && (
          <p className="text-[12px] text-[var(--nexus-text-secondary)] mt-2 truncate">{helper}</p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* StatusIndicator & RiskBadge                                                */
/* -------------------------------------------------------------------------- */
const STATUS_STYLES = {
  success: {
    text: 'text-[var(--nexus-teal-text)]',
    bg: 'bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)]',
    icon: CheckCircle2
  },
  teal: {
    text: 'text-[var(--nexus-teal-text)]',
    bg: 'bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)]',
    icon: CheckCircle2
  },
  warning: {
    text: 'text-[var(--nexus-amber-strong)]',
    bg: 'bg-[var(--nexus-amber-soft)] border-[var(--nexus-amber-border)]',
    icon: AlertTriangle
  },
  amber: {
    text: 'text-[var(--nexus-amber-strong)]',
    bg: 'bg-[var(--nexus-amber-soft)] border-[var(--nexus-amber-border)]',
    icon: AlertTriangle
  },
  danger: {
    text: 'text-[var(--nexus-coral-strong)]',
    bg: 'bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)]',
    icon: AlertCircle
  },
  coral: {
    text: 'text-[var(--nexus-coral-strong)]',
    bg: 'bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)]',
    icon: AlertCircle
  },
  primary: {
    text: 'text-[var(--nexus-primary)]',
    bg: 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)]',
    icon: Info
  },
  blue: {
    text: 'text-[var(--nexus-blue-text)]',
    bg: 'bg-[var(--nexus-blue-soft)] border-[var(--nexus-blue-border)]',
    icon: Info
  },
  info: {
    text: 'text-[var(--nexus-blue-text)]',
    bg: 'bg-[var(--nexus-blue-soft)] border-[var(--nexus-blue-border)]',
    icon: Info
  },
  sky: {
    text: 'text-[var(--nexus-sky)]',
    bg: 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)]',
    icon: Sparkles
  },
  violet: {
    text: 'text-[var(--nexus-ai-violet-text)]',
    bg: 'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet-border)]',
    icon: Sparkles
  },
  cyan: {
    text: 'text-[var(--nexus-teal-text)]',
    bg: 'bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)]',
    icon: Sparkles
  },
  neutral: {
    text: 'text-[var(--nexus-text-strong)]',
    bg: 'bg-[var(--nexus-surface-subtle)] border-[var(--nexus-border)]',
    icon: Clock
  }
};

export function StatusIndicator({ label, tone = 'neutral', showIcon = false, className = '' }) {
  const style = STATUS_STYLES[tone] || STATUS_STYLES.neutral;
  const Icon = style.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11.5px] font-semibold rounded-md border whitespace-nowrap ${style.bg} ${style.text} ${className}`}
    >
      {showIcon && <Icon className="w-3.5 h-3.5 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}

export function RiskBadge({ level = 'LOW', score = null, dark = false, className = '' }) {
  const normalized = String(level || 'LOW').toUpperCase();
  const styles = dark
    ? {
        LOW: 'bg-teal-950/85 text-teal-200 border-teal-500/45',
        MEDIUM: 'bg-amber-950/85 text-amber-200 border-amber-500/45',
        HIGH: 'bg-orange-950/90 text-orange-200 border-orange-500/50',
        CRITICAL: 'bg-rose-950/90 text-rose-200 border-rose-500/55'
      }
    : {
        LOW: 'bg-[var(--nexus-teal-soft)] text-[var(--nexus-teal-text)] border-[var(--nexus-teal-border)]',
        MEDIUM: 'bg-[var(--nexus-amber-soft)] text-[var(--nexus-amber-strong)] border-[var(--nexus-amber-border)]',
        HIGH: 'bg-orange-50 text-orange-700 border-orange-200',
        CRITICAL: 'bg-[var(--nexus-coral-soft)] text-[var(--nexus-coral-strong)] border-[var(--nexus-coral-border)]'
      };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-semibold rounded-md border font-mono tabular-nums whitespace-nowrap ${
        styles[normalized] || styles.LOW
      } ${className}`}
    >
      <ShieldAlert className="w-3 h-3 shrink-0" />
      <span>
        {score !== null && score !== undefined ? `RISK ${score} · ${normalized}` : normalized}
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* ProgressBar, Breadcrumb, PageHeader & NotificationItem                     */
/* -------------------------------------------------------------------------- */
export function ProgressBar({
  value = 0,
  max = 100,
  tone = 'primary',
  label = null,
  showPercent = false,
  className = ''
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((Number(value) / Number(max)) * 100))) : 0;
  const barTone =
    tone === 'success' || tone === 'teal'
      ? 'bg-[var(--nexus-teal)]'
      : tone === 'warning' || tone === 'amber'
        ? 'bg-[var(--nexus-amber)]'
        : tone === 'danger' || tone === 'coral'
          ? 'bg-[var(--nexus-coral)]'
          : tone === 'violet'
            ? 'bg-[var(--nexus-ai-violet)]'
            : tone === 'sky' || tone === 'cyan'
              ? 'bg-[var(--nexus-sky-bright)]'
              : tone === 'blue'
                ? 'bg-[var(--nexus-blue)]'
                : 'bg-[var(--nexus-primary)]';

  return (
    <div className={className}>
      {(label || showPercent) && (
        <div className="flex items-center justify-between text-xs mb-1.5">
          {label && <span className="font-medium text-[var(--nexus-text-secondary)]">{label}</span>}
          {showPercent && (
            <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">{pct}%</span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full rounded-full bg-[var(--nexus-surface-subtle)] overflow-hidden"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-200 ${barTone}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function Breadcrumb({ items = [], className = '' }) {
  if (!items.length) return null;
  return (
    <nav
      aria-label="Breadcrumb"
      className={`flex items-center gap-1.5 text-xs truncate text-[var(--nexus-text-secondary)] ${className}`}
    >
      {items.map((crumb, idx) => (
        <React.Fragment key={`${crumb.label}-${idx}`}>
          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />}
          {crumb.to && idx < items.length - 1 ? (
            <Link
              to={crumb.to}
              className="font-medium truncate transition-colors hover:text-[var(--nexus-primary)]"
            >
              {crumb.label}
            </Link>
          ) : (
            <span className="font-semibold truncate text-[var(--nexus-text)]">{crumb.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

export function PageHeader({ title, subtitle, actions, className = '' }) {
  return (
    <div className={`flex flex-wrap items-end justify-between gap-4 ${className}`}>
      <div className="min-w-0">
        {title && (
          <h1 className="font-display text-2xl sm:text-[26px] font-bold tracking-[-0.025em] leading-tight truncate text-[var(--nexus-text)]">
            {title}
          </h1>
        )}
        {subtitle && (
          <p className="text-[13.5px] mt-1 text-[var(--nexus-text-secondary)]">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function NotificationItem({
  title,
  message,
  timestamp,
  unread = false,
  action = null,
  className = ''
}) {
  return (
    <div
      className={`py-3.5 px-4 flex items-start justify-between gap-4 transition-colors ${
        unread ? 'bg-[var(--nexus-primary-soft)]/40' : 'bg-transparent hover:bg-[var(--nexus-surface-subtle)]/60'
      } ${className}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {unread && <span className="w-2 h-2 rounded-full bg-[var(--nexus-primary)] shrink-0" />}
          <p className="text-sm font-semibold text-[var(--nexus-text)] truncate">{title}</p>
        </div>
        {message && (
          <p className="text-xs text-[var(--nexus-text-secondary)] mt-1 leading-relaxed">{message}</p>
        )}
        {timestamp && (
          <p className="text-[11px] font-mono text-[var(--nexus-text-muted)] mt-1.5 tabular-nums">
            {timestamp}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Form Controls, SearchField, FilterBar & Tabs                               */
/* -------------------------------------------------------------------------- */
export function InputField({
  label,
  id,
  helper,
  error,
  className = '',
  inputClassName = '',
  ...props
}) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block nexus-label mb-1.5">
          {label}
        </label>
      )}
      <input
        id={id}
        className={`w-full h-9 px-3 text-sm bg-[var(--nexus-card)] text-[var(--nexus-text)] border rounded-xl transition-colors placeholder:text-[var(--nexus-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)] ${
          error ? 'border-[var(--nexus-danger)]' : 'border-[var(--nexus-border)]'
        } ${inputClassName}`}
        {...props}
      />
      {error ? (
        <p className="text-xs text-[var(--nexus-danger)] mt-1">{error}</p>
      ) : helper ? (
        <p className="text-xs text-[var(--nexus-text-muted)] mt-1">{helper}</p>
      ) : null}
    </div>
  );
}

export function SelectField({
  label,
  id,
  helper,
  error,
  className = '',
  selectClassName = '',
  children,
  ...props
}) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block nexus-label mb-1.5">
          {label}
        </label>
      )}
      <select
        id={id}
        className={`w-full h-9 px-3 text-sm bg-[var(--nexus-card)] text-[var(--nexus-text)] border rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)] ${
          error ? 'border-[var(--nexus-danger)]' : 'border-[var(--nexus-border)]'
        } ${selectClassName}`}
        {...props}
      >
        {children}
      </select>
      {error ? (
        <p className="text-xs text-[var(--nexus-danger)] mt-1">{error}</p>
      ) : helper ? (
        <p className="text-xs text-[var(--nexus-text-muted)] mt-1">{helper}</p>
      ) : null}
    </div>
  );
}

export function TextareaField({
  label,
  id,
  helper,
  error,
  className = '',
  rows = 3,
  ...props
}) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block nexus-label mb-1.5">
          {label}
        </label>
      )}
      <textarea
        id={id}
        rows={rows}
        className={`w-full px-3 py-2 text-sm bg-[var(--nexus-card)] text-[var(--nexus-text)] border rounded-xl transition-colors placeholder:text-[var(--nexus-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--nexus-primary)]/18 focus:border-[var(--nexus-primary)] ${
          error ? 'border-[var(--nexus-danger)]' : 'border-[var(--nexus-border)]'
        }`}
        {...props}
      />
      {error ? (
        <p className="text-xs text-[var(--nexus-danger)] mt-1">{error}</p>
      ) : helper ? (
        <p className="text-xs text-[var(--nexus-text-muted)] mt-1">{helper}</p>
      ) : null}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  className = ''
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--nexus-text-muted)]" />
      <input
        type="text"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full h-9 pl-9 pr-3 text-sm rounded-xl border bg-[var(--nexus-card)] border-[var(--nexus-border)] text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] transition-colors focus:outline-none focus:border-[var(--nexus-primary)] focus:ring-2 focus:ring-[var(--nexus-primary)]/15"
      />
    </div>
  );
}

export function FilterBar({ children, className = '' }) {
  return (
    <div
      className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--nexus-card)] border-[var(--nexus-border)] shadow-[var(--nexus-shadow-xs)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Tabs({ tabs = [], activeId, onChange, accent = 'primary', className = '' }) {
  const activeCountClass =
    accent === 'violet'
      ? 'bg-[var(--nexus-ai-violet-soft)] text-[var(--nexus-ai-violet-text)]'
      : accent === 'sky'
        ? 'bg-[var(--nexus-sky-soft)] text-[var(--nexus-sky)]'
        : 'bg-[var(--nexus-primary-soft)] text-[var(--nexus-primary)]';

  return (
    <div
      role="tablist"
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border bg-[var(--nexus-surface-subtle)] border-[var(--nexus-border)] ${className}`}
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange?.(tab.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-[var(--nexus-card)] text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)]'
                : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`font-mono text-[11px] tabular-nums px-1.5 py-0.25 rounded ${
                  active
                    ? activeCountClass
                    : 'bg-[var(--nexus-surface-muted)] text-[var(--nexus-text-secondary)]'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* DataTable (Clean White Surface, Subtle Hover Rhythm & Pagination)          */
/* -------------------------------------------------------------------------- */
export function DataTable({
  columns = [],
  rows = [],
  rowKey = (row, idx) => row._id || row.id || idx,
  searchable = false,
  searchPlaceholder = 'Search records...',
  searchKeys = [],
  pageSize = 10,
  emptyTitle = 'No records found',
  emptyDescription = 'Adjust your filters or add a new record to get started.',
  toolbarExtra = null,
  loading = false
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const keys = searchKeys.length ? searchKeys : columns.map((c) => c.key).filter(Boolean);
      return keys.some((key) => {
        const val = typeof key === 'function' ? key(row) : row?.[key];
        return String(val ?? '').toLowerCase().includes(q);
      });
    });
  }, [rows, query, searchKeys, columns]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [query, rows.length]);

  if (loading) {
    return <SkeletonTable rows={5} cols={Math.max(3, columns.length)} />;
  }

  return (
    <div className="bg-[var(--nexus-card)] border border-[var(--nexus-border)] rounded-2xl shadow-[var(--nexus-shadow-xs)] overflow-hidden">
      {(searchable || toolbarExtra) && (
        <div className="px-4 py-3 border-b border-[var(--nexus-divider)] flex flex-wrap items-center justify-between gap-3 bg-[var(--nexus-bg)]">
          {searchable ? (
            <SearchField
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              ariaLabel={searchPlaceholder}
              className="w-full sm:w-72"
            />
          ) : (
            <div />
          )}
          {toolbarExtra && <div className="flex flex-wrap items-center gap-2">{toolbarExtra}</div>}
        </div>
      )}

      {visibleRows.length === 0 ? (
        <div className="p-8">
          <EmptyState title={emptyTitle} description={emptyDescription} />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px] text-left">
            <thead>
              <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-bg)] text-[11.5px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                {columns.map((col, idx) => (
                  <th
                    key={col.key || idx}
                    className={`px-4 py-3 whitespace-nowrap ${col.align === 'right' ? 'text-right' : ''}`}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nexus-divider)] bg-[var(--nexus-card)]">
              {visibleRows.map((row, idx) => (
                <tr
                  key={rowKey(row, idx)}
                  className="hover:bg-[var(--nexus-bg)] transition-colors duration-100"
                >
                  {columns.map((col, cIdx) => (
                    <td
                      key={col.key || cIdx}
                      className={`px-4 py-3 text-[var(--nexus-text)] ${col.align === 'right' ? 'text-right' : ''} ${
                        col.className || ''
                      }`}
                    >
                      {col.render ? col.render(row) : row?.[col.key] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {filteredRows.length > pageSize && (
        <div className="px-4 py-3 border-t border-[var(--nexus-divider)] flex items-center justify-between text-xs text-[var(--nexus-text-secondary)] bg-[var(--nexus-bg)]">
          <span className="tabular-nums">
            Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredRows.length)} of{' '}
            {filteredRows.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 border border-[var(--nexus-border)] rounded-lg bg-[var(--nexus-card)] hover:bg-[var(--nexus-surface-subtle)] disabled:opacity-40 cursor-pointer"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 border border-[var(--nexus-border)] rounded-lg bg-[var(--nexus-card)] hover:bg-[var(--nexus-surface-subtle)] disabled:opacity-40 cursor-pointer"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* AISurface (Distinct Selective AI Identity: violet | paper | viva)          */
/* -------------------------------------------------------------------------- */
const AI_SURFACE_THEMES = {
  violet: {
    border: 'nexus-ai-violet',
    bar: 'nexus-ai-bar-violet',
    label: 'text-[var(--nexus-ai-violet-text)]',
    icon: 'text-[var(--nexus-ai-violet)]',
    processing:
      'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet-border)] text-[var(--nexus-ai-violet-text)]'
  },
  paper: {
    border: 'nexus-ai-blue-violet',
    bar: 'nexus-ai-bar-paper',
    label: 'text-[var(--nexus-primary)]',
    icon: 'text-[var(--nexus-ai-violet)]',
    processing:
      'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)] text-[var(--nexus-primary)]'
  },
  viva: {
    border: 'nexus-ai-sky',
    bar: 'nexus-ai-bar-sky',
    label: 'text-[var(--nexus-sky)]',
    icon: 'text-[var(--nexus-sky-bright)]',
    processing: 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)] text-[var(--nexus-sky)]'
  }
};

export function AISurface({
  title,
  subtitle,
  accent = 'violet',
  processing = false,
  processingLabel = 'Analyzing with AI...',
  reviewStatus = 'Human Review Recommended',
  sources = [],
  error = '',
  action = null,
  className = '',
  children
}) {
  const palette = AI_SURFACE_THEMES[accent] || AI_SURFACE_THEMES.violet;

  return (
    <div
      className={`bg-[var(--nexus-card)] border rounded-2xl overflow-hidden shadow-[var(--nexus-shadow-xs)] ${palette.border} ${className}`}
    >
      <div className={`h-1 w-full ${palette.bar}`} />
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${palette.label}`}>
                <Sparkles className={`w-3.5 h-3.5 ${palette.icon}`} />
                AI-Assisted Workspace
              </span>
              {reviewStatus && (
                <span className="text-[11px] font-medium text-[var(--nexus-text-secondary)] border-l border-[var(--nexus-border-strong)] pl-2">
                  {reviewStatus}
                </span>
              )}
            </div>
            {title && <h2 className="nexus-card-heading mt-1">{title}</h2>}
            {subtitle && <p className="nexus-secondary mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>

        {processing && (
          <div
            className={`mb-4 px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${palette.processing}`}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>{processingLabel}</span>
          </div>
        )}

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[var(--nexus-coral-soft)] border border-[var(--nexus-coral-border)] text-xs font-medium text-[var(--nexus-coral-strong)] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div>{children}</div>

        {sources.length > 0 && (
          <div className="mt-4 pt-3 border-t border-[var(--nexus-divider)]">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)] mb-1.5">
              Grounded Sources ({sources.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {sources.map((src, idx) => (
                <span
                  key={idx}
                  className="text-xs px-2.5 py-0.5 rounded-md bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text-strong)] border border-[var(--nexus-border)]"
                >
                  {typeof src === 'string' ? src : src.title || src.documentTitle || `Source ${idx + 1}`}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Skeleton Loaders                                                           */
/* -------------------------------------------------------------------------- */
export function Skeleton({ className = 'h-4 w-full' }) {
  return <div className={`animate-pulse rounded-lg bg-[var(--nexus-surface-muted)] ${className}`} />;
}

export function SkeletonCard() {
  return (
    <div className="bg-[var(--nexus-card)] border border-[var(--nexus-border)] rounded-2xl p-5 space-y-3 min-h-[120px]">
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-9 w-9 rounded-xl" />
      </div>
      <Skeleton className="h-7 w-20" />
      <Skeleton className="h-3 w-36" />
    </div>
  );
}

export function SkeletonTable({ rows = 5, cols = 4 }) {
  return (
    <div className="bg-[var(--nexus-card)] border border-[var(--nexus-border)] rounded-2xl p-5 space-y-3">
      <Skeleton className="h-9 w-64" />
      <div className="space-y-3 pt-2">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, cIdx) => (
              <Skeleton key={cIdx} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* EmptyState, ErrorState & ToastBanner                                       */
/* -------------------------------------------------------------------------- */
export function EmptyState({ icon = Inbox, title, description, action = null }) {
  const IconComponent = icon;
  return (
    <div className="flex flex-col items-center justify-center text-center py-9 px-4">
      <div className="w-11 h-11 rounded-2xl border flex items-center justify-center mb-3 bg-[var(--nexus-surface-subtle)] border-[var(--nexus-border)] text-[var(--nexus-primary)]">
        <IconComponent className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-semibold text-[var(--nexus-text)]">{title}</h3>
      {description && (
        <p className="text-[13px] mt-1 max-w-md text-[var(--nexus-text-secondary)]">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="bg-[var(--nexus-coral-soft)] border border-[var(--nexus-coral-border)] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-start gap-2.5 text-sm text-red-900">
        <AlertCircle className="w-5 h-5 text-[var(--nexus-coral-strong)] shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Unable to complete request</p>
          <p className="text-xs text-red-700 mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function ToastBanner({ tone = 'info', message, onClose }) {
  if (!message) return null;
  const toneClass =
    tone === 'success'
      ? 'bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)] text-teal-900'
      : tone === 'error'
        ? 'bg-[var(--nexus-coral-soft)] border-[var(--nexus-coral-border)] text-red-900'
        : tone === 'warning'
          ? 'bg-[var(--nexus-amber-soft)] border-[var(--nexus-amber-border)] text-amber-900'
          : 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)] text-indigo-900';

  return (
    <div
      className={`px-4 py-3 rounded-xl border text-sm font-medium flex items-center justify-between gap-3 ${toneClass}`}
    >
      <span>{message}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss message"
          className="opacity-70 hover:opacity-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Modal, ConfirmDialog & Drawer                                              */
/* -------------------------------------------------------------------------- */
export function Modal({
  open,
  title,
  subtitle = '',
  onClose,
  maxWidthClass = 'max-w-lg',
  footer = null,
  children
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px]" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 w-full ${maxWidthClass} rounded-2xl border shadow-[var(--nexus-shadow-lg)] overflow-hidden bg-[var(--nexus-card)] border-[var(--nexus-border)] text-[var(--nexus-text)]`}
      >
        <div className="px-6 py-4 border-b border-[var(--nexus-divider)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold truncate">{title}</h3>
            {subtitle && (
              <p className="text-xs mt-0.5 text-[var(--nexus-text-secondary)]">{subtitle}</p>
            )}
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg transition-colors cursor-pointer text-slate-400 hover:text-slate-700 hover:bg-[var(--nexus-surface-subtle)]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="p-6 max-h-[75vh] overflow-y-auto">{children}</div>
        {footer && (
          <div className="px-6 py-3.5 border-t border-[var(--nexus-divider)] bg-[var(--nexus-bg)] flex items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title = 'Confirm Action',
  description = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  onConfirm,
  onClose
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-[var(--nexus-text-secondary)] leading-relaxed">{description}</p>
    </Modal>
  );
}

export function Drawer({ open, title, subtitle, onClose, widthClass = 'max-w-lg', children }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 w-full ${widthClass} bg-[var(--nexus-card)] h-full border-l border-[var(--nexus-border)] shadow-[var(--nexus-shadow-lg)] flex flex-col`}
      >
        <div className="px-6 py-4 border-b border-[var(--nexus-divider)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="nexus-card-heading truncate">{title}</h2>
            {subtitle && <p className="nexus-secondary mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-[var(--nexus-surface-subtle)] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Tooltip & DropdownMenu                                                     */
/* -------------------------------------------------------------------------- */
export function Tooltip({ text, children }) {
  return (
    <span className="relative group inline-flex items-center">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1 text-[11px] font-medium bg-[var(--nexus-text)] text-white rounded-lg whitespace-nowrap shadow-md z-30"
      >
        {text}
      </span>
    </span>
  );
}

export function DropdownMenu({ trigger, items = [], align = 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div ref={ref} className="relative inline-block">
      <div onClick={() => setOpen((o) => !o)}>{trigger}</div>
      {open && (
        <div
          className={`absolute mt-2 w-52 bg-[var(--nexus-card)] border border-[var(--nexus-border)] rounded-xl shadow-[var(--nexus-shadow-md)] py-1.5 z-40 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {items.map((item, idx) => {
            if (item.divider) {
              return <div key={idx} className="my-1 border-t border-[var(--nexus-divider)]" />;
            }
            const Icon = item.icon;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setOpen(false);
                  item.onClick?.();
                }}
                className={`w-full px-3.5 py-2 text-left text-sm flex items-center gap-2.5 transition-colors cursor-pointer ${
                  item.danger
                    ? 'text-[var(--nexus-danger)] hover:bg-[var(--nexus-coral-soft)]'
                    : 'text-[var(--nexus-text)] hover:bg-[var(--nexus-surface-subtle)]'
                }`}
              >
                {Icon && <Icon className="w-4 h-4 shrink-0 text-[var(--nexus-text-secondary)]" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
