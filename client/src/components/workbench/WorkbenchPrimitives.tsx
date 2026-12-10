import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { AlertTriangle, Check, Info, Minus, Plus, Search, X, type LucideIcon } from 'lucide-react';
import { useModalFocusTrap } from '../ui/Modal';
import { handbookSelected } from '../handbook/HandbookUI';

export interface WorkbenchTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: LucideIcon;
  badge?: string;
}

export interface WorkbenchOption<T extends string | number = string> {
  id: T;
  label: ReactNode;
  icon?: LucideIcon;
  count?: number;
  title?: string;
}

export const toggleSetValue = <T,>(prev: ReadonlySet<T>, value: T): Set<T> => {
  const next = new Set(prev);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};

export const batchSetValues = <T,>(prev: ReadonlySet<T>, values: Iterable<T>, add: boolean): Set<T> => {
  const next = new Set(prev);
  for (const value of values) {
    if (add) next.add(value);
    else next.delete(value);
  }
  return next;
};

export function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw !== null ? Number.parseInt(raw, 10) : Number.NaN;
    if (Number.isFinite(parsed)) return Math.max(min, Math.min(max, parsed));
  } catch {
    // 忽略损坏的本地存储
  }
  return fallback;
}

export function readStoredStringSet(
  key: string,
  validIds: ReadonlySet<string>,
  fallback: () => Set<string> = () => new Set(),
  migrate?: (value: string) => string,
): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      const result = new Set<string>();
      for (const item of parsed) {
        if (typeof item !== 'string') continue;
        const resolved = migrate ? migrate(item) : item;
        if (validIds.has(resolved)) result.add(resolved);
      }
      return result;
    }
  } catch {
    // 忽略损坏的本地存储
  }
  return fallback();
}

export function WorkbenchModalFrame<T extends string>({
  open, onClose, onEscape, title, subtitle, icon: Icon, closeAriaLabel, tabs, activeTab, onTabChange, saveFailed, children,
}: {
  open: boolean;
  onClose: () => void;
  onEscape?: () => void;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  closeAriaLabel: string;
  tabs: ReadonlyArray<WorkbenchTabItem<T>>;
  activeTab: T;
  onTabChange: (tab: T) => void;
  saveFailed?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  useModalFocusTrap({ active: open, containerRef: dialog, onEscape: onEscape ?? onClose });
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-2.5 sm:p-6"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="flex max-h-[92vh] w-full max-w-6xl min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-bg-secondary text-text-primary shadow-2xl"
      >
        {saveFailed && (
          <p role="alert" className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-sm text-text-primary sm:px-6">
            {t('common.workbenchSaveFailed')}
          </p>
        )}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg-secondary px-4 py-3 sm:gap-4 sm:px-6 sm:py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/15 text-accent sm:h-11 sm:w-11">
              <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-bold tracking-tight text-text-primary sm:text-lg">{title}</h2>
              <p className="mt-0.5 truncate text-xs text-text-secondary">{subtitle}</p>
            </div>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-bg-tertiary/70 p-1">
              {tabs.map((item) => {
                const TabIcon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    className={clsx(
                      'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all sm:gap-2 sm:px-3.5 sm:py-2 sm:text-sm',
                      active ? clsx(handbookSelected, 'shadow-xs') : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                    )}
                  >
                    <TabIcon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                    <span>{item.label}</span>
                    {item.badge && (
                      <span className={clsx('rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums sm:px-2 sm:text-xs', active ? 'bg-accent/10 text-text-primary' : 'bg-bg-primary text-text-secondary')}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-transparent p-2 text-text-secondary transition-colors hover:border-border hover:bg-bg-hover hover:text-text-primary"
              aria-label={closeAriaLabel}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function WorkbenchPanel({
  title, icon: Icon, headerRight, tone = 'default', layout = 'stack', spacing = 'sm', padding = 'sm', className, children,
}: {
  title?: ReactNode;
  icon?: LucideIcon;
  headerRight?: ReactNode;
  tone?: 'default' | 'accent';
  layout?: 'stack' | 'row';
  spacing?: 'sm' | 'md';
  padding?: 'sm' | 'md';
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={clsx(
        'min-w-0 rounded-2xl border',
        padding === 'md' ? 'p-5' : 'p-4',
        layout === 'row'
          ? 'flex flex-wrap items-center justify-between gap-3'
          : spacing === 'md'
            ? 'space-y-4'
            : 'space-y-3.5',
        tone === 'accent' ? 'border-accent/35 bg-accent/8' : 'border-border bg-bg-primary',
        className,
      )}
    >
      {(title || headerRight) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {Icon && <Icon className="h-4 w-4 shrink-0 text-accent" />}
            {typeof title === 'string' ? <h3 className="text-sm font-semibold text-text-primary sm:text-base">{title}</h3> : title}
          </div>
          {headerRight}
        </div>
      )}
      {children}
    </div>
  );
}

export function WorkbenchActionButton({
  onClick, icon: Icon, tone = 'neutral', rounded = 'lg', disabled, title, className, children,
}: {
  onClick: () => void;
  icon?: LucideIcon;
  tone?: 'neutral' | 'accent' | 'danger';
  rounded?: 'lg' | 'xl';
  disabled?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1.5 border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-40',
        rounded === 'xl' ? 'rounded-xl' : 'rounded-lg',
        tone === 'accent' && 'border-accent/40 bg-accent/12 font-semibold text-text-primary hover:bg-accent/20',
        tone === 'neutral' && 'border-border bg-bg-secondary font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary',
        tone === 'danger' && 'border-border bg-bg-secondary font-medium text-text-secondary hover:border-error/40 hover:bg-error/10 hover:underline',
        className,
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      {children}
    </button>
  );
}

export function WorkbenchPillGroup<T extends string | number>({
  value, options, onChange, label, variant = 'pill', size = 'sm', className,
}: {
  value: T;
  options: ReadonlyArray<WorkbenchOption<T>>;
  onChange: (value: T) => void;
  label?: string;
  variant?: 'pill' | 'segment';
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const isSegment = variant === 'segment';
  const btnSize = size === 'xs' ? 'px-2 py-1 text-xs' : size === 'md' ? 'px-3.5 py-1.5 text-xs sm:text-sm' : 'px-2.5 py-1 text-xs';
  const items = options.map((opt) => {
    const active = opt.id === value;
    const Icon = opt.icon;
    return (
      <button
        key={String(opt.id)}
        type="button"
        title={opt.title}
        aria-pressed={active}
        onClick={() => onChange(opt.id)}
        className={clsx(
          'inline-flex items-center gap-1.5 font-medium transition-colors',
          isSegment ? 'rounded-lg' : 'rounded-lg border',
          btnSize,
          active
            ? clsx(handbookSelected, 'font-semibold', isSegment && 'shadow-xs')
            : isSegment
              ? 'text-text-secondary hover:bg-bg-hover hover:text-text-primary'
              : 'border-border/70 bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
        )}
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
        <span>{opt.label}</span>
        {opt.count !== undefined && <span className="text-[11px] opacity-70 tabular-nums">{opt.count}</span>}
      </button>
    );
  });

  if (isSegment) {
    return <div className={clsx('inline-flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-bg-secondary p-1', className)}>{items}</div>;
  }
  return (
    <div className={clsx('flex flex-wrap items-center gap-1.5', className)}>
      {label && <span className="mr-1 text-xs font-medium text-text-secondary">{label}</span>}
      {items}
    </div>
  );
}

export function WorkbenchSearchInput({
  value, onChange, placeholder, clearAriaLabel, className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  clearAriaLabel: string;
  className?: string;
}) {
  return (
    <div className={clsx('relative min-w-[200px] flex-1', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-bg-secondary py-2 pl-9 pr-8 text-sm text-text-primary placeholder:text-text-secondary placeholder:opacity-100 focus:border-accent focus:outline-none"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-text-secondary hover:text-text-primary" aria-label={clearAriaLabel}>
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function WorkbenchProgressBar({ percent, complete = false, height = 'sm' }: { percent: number; complete?: boolean; height?: 'xs' | 'sm' | 'md' }) {
  return (
    <div className={clsx('w-full overflow-hidden rounded-full bg-bg-tertiary', height === 'xs' ? 'h-1.5' : height === 'md' ? 'h-2.5' : 'h-2')}>
      <div className={clsx('h-full rounded-full transition-all duration-200', complete ? 'bg-success' : 'bg-accent')} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
  );
}

export function WorkbenchProgressBanner({
  title, description, owned, total, actions, children,
}: {
  title: string;
  description: string;
  owned: number;
  total: number;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const percent = Math.round((owned / Math.max(1, total)) * 100);
  return (
    <div className="rounded-2xl border border-border bg-bg-primary p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-text-primary">{title}</h3>
          <p className="mt-0.5 text-xs text-text-secondary">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-lg font-bold text-text-primary tabular-nums">
            {owned} / {total}
            <span className="ml-1.5 text-sm font-semibold text-text-secondary">({percent}%)</span>
          </span>
          {actions}
        </div>
      </div>
      <WorkbenchProgressBar percent={percent} complete={owned >= total && total > 0} height="md" />
      {children}
    </div>
  );
}

export function WorkbenchCollectionCard({
  title, subtitle, leading, owned, total, actionLabel, onToggleAll, showBar = true, children,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  owned: number;
  total: number;
  actionLabel: string;
  onToggleAll: () => void;
  showBar?: boolean;
  children: ReactNode;
}) {
  const allOwned = owned === total && total > 0;
  const pct = Math.round((owned / Math.max(1, total)) * 100);
  return (
    <WorkbenchPanel
      title={
        <div className="flex flex-wrap items-center gap-2">
          {leading}
          <span className="text-sm font-semibold text-text-primary sm:text-base">{title}</span>
          <span className={clsx('rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums', allOwned ? 'bg-success/15 text-text-primary' : 'bg-bg-tertiary text-text-secondary')}>
            {owned} / {total}
          </span>
          {subtitle && <span className="hidden text-xs text-text-secondary sm:inline">{subtitle}</span>}
        </div>
      }
      headerRight={
        <button type="button" onClick={onToggleAll} className="text-xs font-semibold text-text-primary hover:underline">
          {actionLabel}
        </button>
      }
    >
      {showBar && <WorkbenchProgressBar percent={pct} complete={allOwned} height="xs" />}
      {children}
    </WorkbenchPanel>
  );
}

export function WorkbenchStatTile({
  label, value, tone = 'default', surface = 'primary', className,
}: {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'error';
  surface?: 'primary' | 'secondary';
  className?: string;
}) {
  return (
    <div className={clsx('min-w-0 border', surface === 'primary' ? 'rounded-2xl border-border bg-bg-primary px-3.5 py-3' : 'rounded-xl border-border/70 bg-bg-secondary/75 px-3 py-2.5', className)}>
      <p className="text-[11px] font-medium text-text-secondary sm:text-xs">{label}</p>
      <div className={clsx('mt-1 w-fit rounded font-bold tabular-nums text-text-primary', surface === 'primary' ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl', tone === 'success' && 'bg-success/15 px-1.5', tone === 'warning' && 'bg-warning/15 px-1.5', tone === 'error' && 'bg-error/15 px-1.5')}>
        {value}
      </div>
    </div>
  );
}

export function WorkbenchNotice({
  tone = 'info', size = 'sm', icon: CustomIcon, children, className,
}: {
  tone?: 'info' | 'warning' | 'error' | 'success' | 'accent';
  size?: 'sm' | 'md';
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  const Icon = CustomIcon ?? (tone === 'warning' || tone === 'error' ? AlertTriangle : Info);
  return (
    <div
      className={clsx(
        'flex items-start gap-2 rounded-xl border leading-relaxed text-text-primary',
        size === 'md' ? 'p-4 text-sm' : 'px-3 py-2 text-xs',
        tone === 'info' && 'border-border/80 bg-bg-secondary/75 text-text-secondary',
        tone === 'warning' && 'border-warning/35 bg-warning/10',
        tone === 'error' && 'border-error/35 bg-error/10',
        tone === 'success' && 'border-success/40 bg-success/10',
        tone === 'accent' && 'border-accent/40 bg-accent/10',
        className,
      )}
    >
      <Icon className={clsx('mt-0.5 shrink-0', size === 'md' ? 'h-5 w-5' : 'h-4 w-4', tone === 'info' && 'text-accent')} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function WorkbenchStepper({
  value, min = 0, max = 999, onChange, prefix,
}: {
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
  prefix?: string;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg-primary px-1.5 py-1 text-xs">
      {prefix && <span className="text-[10px] text-text-secondary">{prefix}</span>}
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} className="rounded p-0.5 text-text-secondary hover:bg-bg-hover hover:text-text-primary">
        <Minus className="h-3 w-3" />
      </button>
      <span className="w-5 text-center font-mono font-bold tabular-nums text-text-primary">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} className="rounded p-0.5 text-text-secondary hover:bg-bg-hover hover:text-text-primary">
        <Plus className="h-3 w-3" />
      </button>
    </div>
  );
}

export function WorkbenchNumberInput({
  value, min, max, onDraftChange, onCommit, ariaLabel, width = 'sm', className,
}: {
  value: number;
  min: number;
  max: number;
  onDraftChange?: (next: number) => void;
  onCommit: (next: number) => void;
  ariaLabel: string;
  width?: 'sm' | 'md';
  className?: string;
}) {
  const [draft, setDraft] = useState(() => String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);

  const commit = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    const next = Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : value;
    setDraft(String(next));
    if (onDraftChange || next !== value) onCommit(next);
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={1}
      value={draft}
      aria-label={ariaLabel}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          (onDraftChange ?? onCommit)(parsed);
        }
      }}
      onBlur={() => commit(draft)}
      onKeyDown={(e) => { if (e.key === 'Enter') { commit(draft); e.currentTarget.blur(); } }}
      className={clsx(width === 'md' ? 'w-16' : 'w-14', 'rounded-md border border-border bg-bg-secondary px-1.5 py-0.5 text-right font-mono text-xs font-bold text-text-primary tabular-nums focus:border-accent focus:outline-none', className)}
    />
  );
}

export function WorkbenchRangeField({
  label, valueDisplay, value, min, max, step = 1, onChange,
}: {
  label: ReactNode;
  valueDisplay: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">{label}</span>
        <div className="inline-flex items-center gap-1 font-mono font-semibold text-text-primary tabular-nums">{valueDisplay}</div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full cursor-pointer accent-[var(--color-accent)]"
      />
    </div>
  );
}

export function WorkbenchCheckChip({
  checked, onClick, title, accentHint = false, children,
}: {
  checked: boolean;
  onClick: () => void;
  title?: string;
  accentHint?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-all',
        checked
          ? 'border-success/55 bg-success/12 font-semibold text-text-primary'
          : accentHint
            ? 'border-accent/35 bg-accent/5 text-text-primary hover:border-accent/60'
            : 'border-border bg-bg-secondary text-text-secondary hover:border-accent/40 hover:text-text-primary',
      )}
    >
      {children}
      {checked && <Check className="h-3.5 w-3.5 shrink-0 text-success" />}
    </button>
  );
}
