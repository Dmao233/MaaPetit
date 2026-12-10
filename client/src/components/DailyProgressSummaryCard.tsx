import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Circle, ClipboardCheck, Clock, RefreshCw } from 'lucide-react';
import { nextDailyResetCountdown, useAccountStateStore } from '@/stores/accountStateStore';
import { buildDailyProgressSummary, DAILY_TIER_LABELS, type DailyModuleStatus } from '@/utils/dailyProgressSummary';

type StatusFilter = 'all' | DailyModuleStatus;

const fmtTime = (iso: string | null) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
};

export function DailyProgressSummaryCard({ liveActive = false }: { liveActive?: boolean }) {
  const accountData = useAccountStateStore((s) => s.data);
  const loading = useAccountStateStore((s) => s.loading);
  const error = useAccountStateStore((s) => s.error);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('all');

  useEffect(() => { void useAccountStateStore.getState().refresh().catch(() => {}); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (liveActive) void useAccountStateStore.getState().refresh().catch(() => {});
    }, liveActive ? 15000 : 60000);
    return () => window.clearInterval(timer);
  }, [liveActive]);

  const summary = useMemo(() => buildDailyProgressSummary(accountData, now), [accountData, now]);
  const resetCountdown = useMemo(() => nextDailyResetCountdown(now), [now]);
  const isExpanded = expanded ?? summary.hasAnyRecord;
  const visibleItems = useMemo(
    () => (filter === 'all' ? summary.items : summary.items.filter((i) => i.status === filter)),
    [filter, summary.items],
  );

  return (
    <section aria-label="今日日常任务进度" className="rounded-2xl border border-border bg-bg-secondary shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button type="button" onClick={() => setExpanded(!isExpanded)} aria-expanded={isExpanded} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
          <ClipboardCheck className="h-4 w-4 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">今日日常进度</span>
              <span className="rounded-md bg-bg-primary px-1.5 py-0.5 text-[11px] tabular-nums text-text-muted">游戏日 {summary.dayKey}</span>
              {summary.accountUid && <span className="rounded-md bg-bg-primary px-1.5 py-0.5 text-[11px] tabular-nums text-text-muted">UID {summary.accountUid}</span>}
              <span className="text-xs tabular-nums text-text-secondary">
                <strong className="text-text-primary">{summary.doneCount}/{summary.totalCount}</strong> 已完成（{summary.completionPct}%）
              </span>
              {summary.failedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-500">
                  <AlertTriangle className="h-3 w-3" />异常 {summary.failedCount}
                </span>
              )}
              {!summary.hasAnyRecord && !loading && <span className="text-xs text-text-muted">今日尚无日常记录</span>}
            </div>
            <div className="mt-1.5 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-bg-primary">
              <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${summary.completionPct}%` }} />
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="hidden items-center gap-1 rounded-lg border border-border bg-bg-primary px-2 py-1 text-[11px] tabular-nums text-text-muted sm:inline-flex" title="距离下次 06:00 服务器日常刷新">
            <Clock className="h-3 w-3 text-accent" />刷新 {resetCountdown}
          </span>
          <button
            type="button"
            onClick={() => { setNow(Date.now()); void useAccountStateStore.getState().refresh().catch(() => {}); }}
            aria-label="刷新今日日常进度"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-bg-primary px-2 py-1 text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary active:scale-[0.96]"
          >
            <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} /><span className="hidden sm:inline">同步</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded(!isExpanded)}
            aria-label={isExpanded ? '收起日常详情' : '展开日常详情'}
            className="rounded-lg border border-border bg-bg-primary p-1 text-text-secondary hover:bg-bg-hover hover:text-text-primary"
          >
            {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="space-y-3 border-t border-border px-4 py-3">
          {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">读取账号日常状态失败：{error}</div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {([['all', `全部 (${summary.totalCount})`], ['done', `已完成 (${summary.doneCount})`], ['failed', `异常 (${summary.failedCount})`], ['pending', `待执行 (${summary.pendingCount})`]] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={clsx(
                    'rounded-lg border px-2 py-0.5 transition-colors active:scale-[0.96]',
                    filter === key ? 'border-accent/45 bg-accent/12 font-medium text-accent' : 'border-border bg-bg-primary text-text-secondary hover:bg-bg-hover',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {summary.lastUpdatedAt && <span className="text-[11px] tabular-nums text-text-muted">最近更新 {fmtTime(summary.lastUpdatedAt)}</span>}
          </div>

          {visibleItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-4 text-center text-xs text-text-muted">当前筛选下没有日常模块记录</div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((item) => (
                <div
                  key={item.id}
                  title={item.summary || item.label}
                  className={clsx(
                    'flex items-start gap-2 rounded-xl border border-l-[3px] px-2.5 py-2 text-xs',
                    item.status === 'done'
                      ? 'border-border border-l-emerald-500 bg-emerald-500/5'
                      : item.status === 'failed'
                        ? 'border-rose-500/35 border-l-rose-500 bg-rose-500/5'
                        : 'border-border border-l-border bg-bg-primary/60',
                  )}
                >
                  {item.status === 'done' ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    : item.status === 'failed' ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                      : <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted/60" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={clsx('truncate font-medium', item.status === 'pending' ? 'text-text-secondary' : 'text-text-primary')}>{item.label}</span>
                      <span className="shrink-0 text-[10px] tabular-nums text-text-muted">{fmtTime(item.confirmedAt) || DAILY_TIER_LABELS[item.tier]}</span>
                    </div>
                    {item.summary && <p className="mt-0.5 truncate text-[11px] text-text-muted">{item.summary}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
