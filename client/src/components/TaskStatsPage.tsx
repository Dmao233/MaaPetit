import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import clsx from 'clsx';
import { toast } from 'sonner';
import {
  Activity, AlertTriangle, ArrowLeft, BarChart3, BookOpen, CalendarDays, Clock, RefreshCw, Search, TrendingUp, Users,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { petitServerDayKey } from '@/stores/accountStateStore';
import { useExplorationStore } from '@/services/explorationService';
import { apiGet, apiPost } from '@/utils/backendApi';
import { isTauri } from '@/utils/paths';
import {
  calcCatchesPerHour, FishingReportPanel, FishRarityBadge, formatDateTime, formatDuration, MODE_META, RadiantBadge,
  type FishingMode, type FishingStatsResponse,
} from './FishingReportPanel';
import { countFishMapByRarity, FISH_RARITY_META, getFishRarity, raritySortRank, type FishRarity } from '@/utils/fishRarity';
import {
  buildDailyTrendSeries, buildFishingDiagnostics, buildSpeciesCatalogProgress, buildTrendWindowDays, type TrendWindow,
} from '@/utils/fishingStatsAnalytics';
import { Segmented } from './ui/FeaturePage';

const MODE_ORDER: readonly FishingMode[] = ['coastal', 'bazaar_bridge', 'spot', 'assist'];
type StatsView = 'daily' | 'trends' | 'species' | 'diagnostics';
type SpeciesRarityFilter = 'all' | 'rare' | 'gold' | 'purple' | 'radiant';

const VIEWS = [
  { id: 'daily', label: '渔获日报', short: '日报', icon: CalendarDays },
  { id: 'trends', label: '趋势与模式', short: '趋势', icon: TrendingUp },
  { id: 'species', label: '鱼种与图鉴', short: '图鉴', icon: BookOpen },
  { id: 'diagnostics', label: '效率与诊断', short: '诊断', icon: Activity },
] as const;

const companionDays = (firstIso?: string | null, activeDays = 0) => {
  const start = firstIso ? new Date(firstIso) : null;
  return !start || Number.isNaN(start.getTime())
    ? activeDays
    : Math.max(1, activeDays, Math.floor((Date.now() - start.getTime()) / 86_400_000) + 1);
};

function Bar({ pct, tone = 'bg-accent', slim }: { pct: number; tone?: string; slim?: boolean }) {
  return (
    <div className={clsx('w-full overflow-hidden rounded-full bg-bg-primary', slim ? 'h-1.5' : 'h-2')}>
      <div className={clsx('h-full rounded-full transition-all', tone)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

function Panel({ title, subtitle, right, children, className }: {
  title: ReactNode; subtitle?: ReactNode; right?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={clsx('rounded-2xl border border-border bg-bg-secondary p-3.5 shadow-xs sm:p-5', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
          {subtitle && <div className="mt-0.5 text-xs text-text-muted">{subtitle}</div>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function TaskStatsPage({ onClose }: { onClose: () => void }) {
  const anyTaskRunning = useAppStore((s) => s.instances.some((inst) => inst.isRunning));
  const assistRunning = useExplorationStore((s) => s.enabled && s.status === 'running');
  const liveActive = anyTaskRunning || assistRunning;

  const [activeView, setActiveView] = useState<StatsView>('daily');
  const [selectedAccountKey, setSelectedAccountKey] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<FishingStatsResponse['accounts']>([]);
  const [data, setData] = useState<FishingStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState('');
  const [trendWindow, setTrendWindow] = useState<TrendWindow>('30d');
  const [trendMode, setTrendMode] = useState<'all' | FishingMode>('all');
  const [hoverTrendDay, setHoverTrendDay] = useState<string | null>(null);
  const [diagMode, setDiagMode] = useState<'all' | FishingMode>('all');
  const [speciesQuery, setSpeciesQuery] = useState('');
  const [speciesSort, setSpeciesSort] = useState<'count' | 'rarity' | 'recent'>('count');
  const [speciesRarityFilter, setSpeciesRarityFilter] = useState<SpeciesRarityFilter>('all');
  const [showAllSpecies, setShowAllSpecies] = useState(false);

  const requestSeqRef = useRef(0);

  const loadStats = useCallback(async (silent = false, accountOverride?: string | null) => {
    const key = accountOverride !== undefined ? accountOverride : selectedAccountKey;
    const seq = ++requestSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const res = isTauri()
        ? await invoke<FishingStatsResponse>('get_fishing_stats', { accountKey: key })
        : await apiGet<FishingStatsResponse>(key ? `/fishing-stats?accountKey=${encodeURIComponent(key)}` : '/fishing-stats');
      if (seq !== requestSeqRef.current) return;
      setData(res);
      setAccounts(res.accounts ?? []);
      setError('');
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(String(err));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, [selectedAccountKey]);

  const handleClear = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setClearing(true);
    try {
      const key = selectedAccountKey ?? data?.selected_key ?? null;
      const res = isTauri()
        ? await invoke<FishingStatsResponse>('clear_fishing_stats', { accountKey: key })
        : await apiPost<FishingStatsResponse>(key ? `/fishing-stats/clear?accountKey=${encodeURIComponent(key)}` : '/fishing-stats/clear', {});
      toast.success('已清空本地钓鱼统计');
      if (seq === requestSeqRef.current) {
        setData(res);
        setAccounts(res.accounts ?? []);
        setError('');
      }
    } catch (err) {
      toast.error(`清空失败：${String(err)}`);
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
      setClearing(false);
    }
  }, [data?.selected_key, selectedAccountKey]);

  useEffect(() => {
    void loadStats();
    if (!isTauri()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void listen('fishing-stats-changed', () => void loadStats(true)).then((fn) => {
      if (cancelled) {
        fn();
        return;
      }
      dispose = fn;
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [loadStats]);

  useEffect(() => {
    if (!liveActive) return;
    const timer = window.setInterval(() => void loadStats(true), 5000);
    return () => window.clearInterval(timer);
  }, [liveActive, loadStats]);

  const activeAccountKey = selectedAccountKey ?? data?.selected_key ?? '';
  const activeAccountLabel = accounts.find((a) => a.key === activeAccountKey)?.label || activeAccountKey || '当前账号';
  const daysMap = data?.stats?.days ?? {};
  const totals = data?.stats?.totals;
  const totalCatches = totals?.total_catches ?? 0;
  const totalCasts = totals?.total_casts ?? 0;
  const totalDuration = totals?.total_duration_secs ?? 0;
  const avgCph = calcCatchesPerHour(totalCatches, totalDuration);
  const catchRate = totalCasts > 0 ? Math.round((totalCatches / totalCasts) * 100) : 0;

  const knownFishRarity = useMemo(() => Object.fromEntries(
    Object.entries(totals?.fish ?? {}).filter(([, info]) => info.rarity).map(([n, info]) => [n, info.rarity!]),
  ), [totals?.fish]);

  const allSpeciesRows = useMemo(() => Object.entries(totals?.fish ?? {}).map(([name, info]) => ({
    name, count: info.count ?? 0, radiantCount: info.radiant_count ?? 0, lastCaughtAt: info.last_caught_at ?? null,
    rarity: getFishRarity(name, info.rarity) as FishRarity,
  })), [totals?.fish]);

  const rarityTotals = useMemo(() => {
    let gold = 0, purple = 0;
    for (const r of allSpeciesRows) {
      if (r.rarity === 'gold') gold += r.count;
      else if (r.rarity === 'purple') purple += r.count;
    }
    return { gold: Math.max(gold, totals?.total_gold_rarity_catches ?? 0), purple: Math.max(purple, totals?.total_purple_catches ?? 0) };
  }, [allSpeciesRows, totals?.total_gold_rarity_catches, totals?.total_purple_catches]);

  const catalog = useMemo(() => buildSpeciesCatalogProgress(totals?.fish), [totals?.fish]);

  const filteredSpecies = useMemo(() => {
    const q = speciesQuery.trim().toLowerCase();
    return allSpeciesRows
      .filter((item) => {
        if (q && !item.name.toLowerCase().includes(q)) return false;
        if (speciesRarityFilter === 'rare') return item.rarity === 'gold' || item.rarity === 'purple';
        if (speciesRarityFilter === 'gold' || speciesRarityFilter === 'purple') return item.rarity === speciesRarityFilter;
        return speciesRarityFilter === 'radiant' ? item.radiantCount > 0 : true;
      })
      .sort((a, b) =>
        speciesSort === 'rarity'
          ? raritySortRank(b.rarity) - raritySortRank(a.rarity) || b.count - a.count || a.name.localeCompare(b.name, 'zh-CN')
          : speciesSort === 'recent'
            ? (b.lastCaughtAt ?? '').localeCompare(a.lastCaughtAt ?? '') || b.count - a.count
            : b.count - a.count || raritySortRank(b.rarity) - raritySortRank(a.rarity) || a.name.localeCompare(b.name, 'zh-CN'),
      );
  }, [allSpeciesRows, speciesQuery, speciesRarityFilter, speciesSort]);

  const todayKey = petitServerDayKey();
  const trendSeries = useMemo(() => {
    const days = buildTrendWindowDays(trendWindow, todayKey.slice(0, 7), todayKey);
    return buildDailyTrendSeries(days, daysMap, knownFishRarity, trendMode);
  }, [daysMap, knownFishRarity, todayKey, trendMode, trendWindow]);

  const trendPeak = useMemo(() => Math.max(1, ...trendSeries.map((p) => p.catches)), [trendSeries]);
  const activeTrend = useMemo(
    () => (hoverTrendDay ? trendSeries.find((p) => p.day === hoverTrendDay) : null)
      ?? [...trendSeries].reverse().find((p) => p.catches > 0)
      ?? trendSeries[trendSeries.length - 1]
      ?? null,
    [hoverTrendDay, trendSeries],
  );

  const allDiag = useMemo(() => buildFishingDiagnostics(daysMap, 'all'), [daysMap]);
  const diag = useMemo(() => buildFishingDiagnostics(daysMap, diagMode), [daysMap, diagMode]);
  const maxSlotCph = Math.max(1, ...allDiag.timeSlots.map((s) => s.cph));
  const bestSlotId = allDiag.timeSlots.reduce((b, s) => (s.cph > b.cph ? s : b), allDiag.timeSlots[0])?.id;

  const { modeRows, peakModeCph } = useMemo(() => {
    const rareByMode: Record<string, { gold: number; purple: number }> = {};
    for (const doc of Object.values(daysMap)) {
      const dayRarityHint = doc.fish_rarity ? { ...knownFishRarity, ...doc.fish_rarity } : knownFishRarity;
      for (const s of doc.sessions ?? []) {
        const m = String(s.mode || 'spot');
        const sessRarityHint = s.fish_rarity ? { ...dayRarityHint, ...s.fish_rarity } : dayRarityHint;
        const rc = countFishMapByRarity(s.fish, sessRarityHint);
        const cur = rareByMode[m] ?? { gold: 0, purple: 0 };
        rareByMode[m] = { gold: cur.gold + Math.max(rc.gold, s.gold_rarity_catches ?? 0), purple: cur.purple + Math.max(rc.purple, s.purple_catches ?? 0) };
      }
    }
    const map = totals?.by_mode ?? {};
    const rows = MODE_ORDER.map((mode) => {
      const r = map[mode];
      const catches = r?.catches ?? 0, casts = r?.casts ?? 0, durationSecs = r?.duration_secs ?? 0;
      return {
        mode, meta: MODE_META[mode], sessions: r?.sessions ?? 0, completed: r?.completed ?? 0,
        catches, casts, escaped: r?.escaped ?? 0, timeouts: r?.timeouts ?? 0, durationSecs,
        cph: calcCatchesPerHour(catches, durationSecs),
        catchRate: casts > 0 ? Math.round((catches / casts) * 100) : 0,
        gold: Math.max(rareByMode[mode]?.gold ?? 0, r?.gold_rarity_catches ?? 0),
        purple: Math.max(rareByMode[mode]?.purple ?? 0, r?.purple_catches ?? 0),
      };
    });
    return { modeRows: rows, peakModeCph: Math.max(1, ...rows.map((r) => r.cph)) };
  }, [daysMap, knownFishRarity, totals?.by_mode]);

  const kpiCells = [
    {
      label: '累计钓获', value: totalCatches.toLocaleString('zh-CN'), unit: '条',
      sub: (
        <span className="flex flex-wrap gap-x-2">
          <span className={FISH_RARITY_META.gold.textClass}>金 {rarityTotals.gold}</span>
          <span className={FISH_RARITY_META.purple.textClass}>紫 {rarityTotals.purple}</span>
          {(totals?.total_radiant_catches ?? 0) > 0 && <span className="text-fuchsia-500">焕彩 {totals?.total_radiant_catches}</span>}
        </span>
      ),
    },
    { label: '平均 / 峰值效率', value: String(avgCph), unit: '条/时', sub: <>最佳单场 <strong className="text-accent">{totals?.best_catches_per_hour ?? 0}</strong> 条/时</> },
    { label: '全周期上钩率', value: `${catchRate}%`, unit: '', sub: `累计抛竿 ${totalCasts.toLocaleString('zh-CN')} 次` },
    { label: `全鱼典进度 (${catalog.overallPct}%)`, value: String(catalog.discoveredTotal), unit: `/ ${catalog.catalogTotal} 种`, sub: <div className="pt-1"><Bar pct={catalog.overallPct} slim /></div> },
    { label: '陪伴与累计时长', value: formatDuration(totalDuration), unit: '', sub: `陪伴 ${companionDays(totals?.first_recorded_at, totals?.active_days ?? 0)} 天 · ${totals?.active_days ?? 0} 活跃天 · ${totals?.total_sessions ?? 0} 场` },
  ];

  const visibleSpecies = showAllSpecies ? filteredSpecies : filteredSpecies.slice(0, 30);
  const maxSpeciesCount = filteredSpecies[0]?.count ?? 1;
  const totalCastsSafe = Math.max(1, diag.totalCasts);
  const catchW = Math.min(100, Math.round((diag.totalCatches / totalCastsSafe) * 100));
  const escW = Math.min(100 - catchW, Math.round((diag.totalEscaped / totalCastsSafe) * 100));
  const toW = Math.min(100 - catchW - escW, Math.round((diag.totalTimeouts / totalCastsSafe) * 100));
  const completeRate = diag.totalSessions > 0 ? Math.round((diag.completedSessions / diag.totalSessions) * 100) : 0;

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-bg-primary text-text-primary">
      <header className="shrink-0 border-b border-border bg-bg-secondary">
        <div className="flex h-12 items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={onClose} aria-label="返回主界面" className="shrink-0 rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary active:scale-[0.96]">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <BarChart3 className="h-4 w-4 shrink-0 text-accent" />
            <h1 className="truncate text-sm font-semibold tracking-tight">
              <span className="sm:hidden">运行统计</span>
              <span className="hidden sm:inline">运行统计与渔获日报</span>
            </h1>
            {liveActive && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
                <span className="hidden sm:inline">实时同步</span>
                <span className="sm:hidden">实时</span>
              </span>
            )}
            {accounts.length > 1 && (
              <label className="inline-flex min-w-0 max-w-40 items-center gap-1 rounded-lg border border-border bg-bg-primary px-2 py-1 text-xs text-text-secondary sm:max-w-56">
                <Users className="h-3.5 w-3.5 shrink-0 text-accent" />
                <select
                  aria-label="切换统计账号"
                  value={activeAccountKey}
                  onChange={(e) => {
                    const next = e.target.value || null;
                    setSelectedAccountKey(next);
                    setData(null);
                    setError('');
                  }}
                  className="min-w-0 flex-1 truncate bg-transparent text-xs font-medium text-text-primary outline-none"
                >
                  {accounts.map((acc) => <option key={acc.key} value={acc.key}>{acc.label}（{acc.days_count} 天）</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <nav aria-label="统计视角" className="hidden items-center gap-0.5 rounded-xl border border-border bg-bg-primary p-0.5 lg:inline-flex">
              {VIEWS.map(({ id, label, icon: Icon }) => {
                const active = activeView === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveView(id)}
                    className={clsx(
                      'inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-xs transition-colors active:scale-[0.96]',
                      active ? 'bg-accent font-semibold text-on-accent shadow-xs' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                    )}
                  >
                    <Icon className={clsx('h-3.5 w-3.5', active ? 'text-on-accent' : 'opacity-70')} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            {activeView !== 'daily' && (
              <button
                type="button"
                onClick={() => void loadStats()}
                aria-label="刷新统计"
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-bg-primary px-2 py-1.5 text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary active:scale-[0.96] sm:px-2.5"
              >
                <RefreshCw className={clsx('h-3.5 w-3.5', loading && 'animate-spin')} /><span className="hidden sm:inline">刷新</span>
              </button>
            )}
          </div>
        </div>

        {/* 窄屏专属 4 等分导航条：侧栏半屏监看零溢出、零裁切 */}
        <nav aria-label="窄屏统计视角" className="grid grid-cols-4 gap-1 border-t border-border/70 bg-bg-primary/60 px-2.5 py-1.5 lg:hidden">
          {VIEWS.map(({ id, label, short, icon: Icon }) => {
            const active = activeView === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveView(id)}
                className={clsx(
                  'inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-xs transition-colors active:scale-[0.96]',
                  active ? 'bg-accent font-semibold text-on-accent shadow-xs' : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                )}
              >
                <Icon className={clsx('h-3.5 w-3.5 shrink-0', active ? 'text-on-accent' : 'opacity-75')} />
                <span className="truncate sm:hidden">{short}</span>
                <span className="hidden truncate sm:inline">{label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-3 sm:px-4 sm:py-4 xl:px-5 xl:py-5">
        <div className="mx-auto max-w-7xl space-y-4 sm:space-y-5">
          {error && activeView !== 'daily' && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400">
              读取统计失败：{error}
            </div>
          )}

          {activeView !== 'daily' && (
            <section aria-label="全周期核心概览" className="grid grid-cols-2 divide-y divide-border/70 rounded-2xl border border-border bg-bg-secondary shadow-xs sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
              {kpiCells.map((cell, idx) => (
                <div key={cell.label} className={clsx('px-3.5 py-3 sm:px-4 sm:py-3.5', idx === kpiCells.length - 1 && 'col-span-2 sm:col-span-1')}>
                  <div className="text-[11px] font-medium text-text-muted">{cell.label}</div>
                  <div className="mt-1 flex items-baseline gap-1 tabular-nums">
                    <span className="text-xl font-bold tracking-tight text-text-primary sm:text-2xl">{cell.value}</span>
                    {cell.unit && <span className="text-xs text-text-muted">{cell.unit}</span>}
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-text-muted">{cell.sub}</div>
                </div>
              ))}
            </section>
          )}

          {activeView === 'daily' && (
            <FishingReportPanel key={activeAccountKey} data={data} loading={loading} error={error} accountLabel={activeAccountLabel} onRefresh={() => void loadStats()} onClear={handleClear} clearing={clearing} />
          )}

          {activeView === 'trends' && (
            <>
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                <Panel
                  title="多周期渔获与紫金趋势"
                  subtitle={activeTrend && (
                    <span className="flex flex-wrap gap-x-2 tabular-nums text-text-secondary">
                      <strong className="text-text-primary">{activeTrend.day}</strong>
                      <span>共 {activeTrend.catches} 条</span>
                      <span className={FISH_RARITY_META.gold.textClass}>金 {activeTrend.goldQuality}</span>
                      <span className={FISH_RARITY_META.purple.textClass}>紫 {activeTrend.purpleQuality}</span>
                      {activeTrend.rate > 0 && <span>{activeTrend.rate} 条/时</span>}
                    </span>
                  )}
                  right={(
                    <div className="flex flex-wrap items-center gap-2">
                      <Segmented label="趋势周期" value={trendWindow} onChange={setTrendWindow} options={[['7d', '近 7 天'], ['30d', '近 30 天'], ['month', '本月']] as const} />
                      <select aria-label="按模式筛选趋势" value={trendMode} onChange={(e) => setTrendMode(e.target.value as 'all' | FishingMode)} className="rounded-lg border border-border bg-bg-primary px-2 py-1 text-xs outline-none focus:border-accent">
                        <option value="all">全部模式</option>
                        {MODE_ORDER.map((m) => <option key={m} value={m}>{MODE_META[m].shortLabel}</option>)}
                      </select>
                    </div>
                  )}
                >
                  <div className="relative mt-4">
                    <div className="pointer-events-none absolute inset-x-0 top-0 flex h-44 flex-col justify-between">
                      {[trendPeak, Math.round(trendPeak / 2), 0].map((tick, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <span className="w-7 text-right text-[10px] tabular-nums text-text-muted/70">{tick}</span>
                          <div className="h-px flex-1 border-t border-dashed border-border/60" />
                        </div>
                      ))}
                    </div>
                    <div className="relative ml-9 flex h-44 items-stretch gap-1" onMouseLeave={() => setHoverTrendDay(null)}>
                      {trendSeries.map((pt) => {
                        const totalPx = pt.catches > 0 ? Math.max(6, Math.round((pt.catches / trendPeak) * 168)) : 2;
                        const goldH = pt.catches > 0 ? Math.round((pt.goldQuality / pt.catches) * 100) : 0;
                        const purpleH = pt.catches > 0 ? Math.round((pt.purpleQuality / pt.catches) * 100) : 0;
                        return (
                          <div key={pt.day} onMouseEnter={() => setHoverTrendDay(pt.day)} title={`${pt.day}：共 ${pt.catches} 条（金 ${pt.goldQuality} · 紫 ${pt.purpleQuality}）`} className="flex h-44 min-w-0 flex-1 flex-col justify-end">
                            <div
                              className={clsx('flex w-full flex-col justify-end overflow-hidden rounded-t transition-opacity', pt.catches > 0 ? 'bg-accent/55' : 'bg-border/40', activeTrend?.day === pt.day && pt.catches > 0 && 'ring-1 ring-accent')}
                              style={{ height: `${totalPx}px` }}
                            >
                              {goldH > 0 && <div className="w-full bg-amber-500" style={{ height: `${Math.min(100, goldH)}%` }} />}
                              {purpleH > 0 && <div className="w-full bg-purple-500" style={{ height: `${Math.min(100 - goldH, purpleH)}%` }} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="ml-9 mt-1.5 flex items-center justify-between gap-2 border-t border-border pt-1.5 text-[10px] tabular-nums text-text-muted">
                      {(trendSeries.length <= 10 ? trendSeries : Array.from({ length: 6 }, (_, i) => trendSeries[Math.round((i * (trendSeries.length - 1)) / 5)])).map((pt, i) => (
                        <span key={`${i}:${pt.day}`} className="whitespace-nowrap">{pt.label}</span>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-text-muted">
                    {[['bg-accent/60', '普通渔获'], ['bg-purple-500', '紫色品质'], ['bg-amber-500', '金色品质']].map(([c, l]) => (
                      <span key={l} className="inline-flex items-center gap-1.5"><span className={clsx('h-2 w-2 rounded-xs', c)} />{l}</span>
                    ))}
                  </div>
                </Panel>

                <Panel title={<span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4 text-accent" />全天时段出货效率</span>} subtitle="按开钓时间统计各时段小时产出">
                  <div className="mt-4 space-y-3.5">
                    {allDiag.timeSlots.map((slot) => {
                      const isBest = slot.cph > 0 && slot.id === bestSlotId;
                      return (
                        <div key={slot.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5">
                              <strong className="font-medium text-text-primary">{slot.label}</strong>
                              <span className="text-[11px] tabular-nums text-text-muted">{slot.rangeLabel}</span>
                              {isBest && <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">高效</span>}
                            </span>
                            <span className="tabular-nums text-text-secondary"><strong className="text-text-primary">{slot.cph}</strong> 条/时 · {slot.catches} 条</span>
                          </div>
                          <Bar pct={slot.cph > 0 ? Math.max(8, Math.round((slot.cph / maxSlotCph) * 100)) : 0} tone={isBest ? 'bg-accent' : 'bg-accent/50'} />
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              </div>

              <section className="overflow-hidden rounded-2xl border border-border bg-bg-secondary shadow-xs">
                <div className="border-b border-border px-5 py-3 text-sm font-semibold">各钓鱼模式横比矩阵</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-bg-primary/50 text-[11px] text-text-muted">
                      <tr>
                        <th className="px-4 py-2.5 font-medium sm:px-5">模式</th>
                        <th className="hidden px-3 py-2.5 font-medium tabular-nums sm:table-cell">场次 / 完整</th>
                        <th className="px-2.5 py-2.5 font-medium tabular-nums sm:px-3">总钓获</th>
                        <th className="px-2.5 py-2.5 font-medium tabular-nums sm:px-3">紫金产出</th>
                        <th className="hidden px-3 py-2.5 font-medium tabular-nums md:table-cell">上钩率</th>
                        <th className="px-2.5 py-2.5 font-medium tabular-nums sm:px-3">效率</th>
                        <th className="px-4 py-2.5 text-right font-medium tabular-nums sm:px-5">时长</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {modeRows.map((r) => (
                        <tr key={r.mode} className="hover:bg-bg-hover/40">
                          <td className="px-4 py-2.5 sm:px-5 sm:py-3"><span className={clsx('inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium', r.meta.tone)}>{r.meta.shortLabel}</span></td>
                          <td className="hidden px-3 py-3 tabular-nums text-text-secondary sm:table-cell">{r.sessions} 场 <span className="text-text-muted">({r.completed} 完整)</span></td>
                          <td className="px-2.5 py-2.5 font-semibold tabular-nums sm:px-3 sm:py-3">{r.catches.toLocaleString('zh-CN')} 条</td>
                          <td className="px-2.5 py-2.5 tabular-nums sm:px-3 sm:py-3"><span className={FISH_RARITY_META.gold.textClass}>金{r.gold}</span> · <span className={FISH_RARITY_META.purple.textClass}>紫{r.purple}</span></td>
                          <td className="hidden px-3 py-3 tabular-nums text-text-secondary md:table-cell">{r.catchRate}%</td>
                          <td className="px-2.5 py-2.5 sm:px-3 sm:py-3">
                            <div className="flex items-center gap-2">
                              <div className="hidden w-20 sm:block"><Bar pct={r.cph > 0 ? Math.max(8, Math.round((r.cph / peakModeCph) * 100)) : 0} slim /></div>
                              <span className="font-semibold tabular-nums">{r.cph}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-text-secondary sm:px-5 sm:py-3">{formatDuration(r.durationSecs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeView === 'species' && (
            <>
              <section className="grid gap-4 rounded-2xl border border-border bg-bg-secondary p-4 shadow-xs md:grid-cols-3 md:divide-x md:divide-border/70">
                {[
                  { label: '全鱼典收集', got: catalog.discoveredTotal, all: catalog.catalogTotal, pctVal: catalog.overallPct, bar: 'bg-accent', text: 'text-accent' },
                  { label: '金色鱼种图鉴', got: catalog.discoveredGold, all: catalog.catalogGold, pctVal: catalog.goldPct, bar: 'bg-amber-500', text: FISH_RARITY_META.gold.textClass },
                  { label: '紫色鱼种图鉴', got: catalog.discoveredPurple, all: catalog.catalogPurple, pctVal: catalog.purplePct, bar: 'bg-purple-500', text: FISH_RARITY_META.purple.textClass },
                ].map((c, idx) => (
                  <div key={c.label} className={clsx(idx > 0 && 'md:pl-4')}>
                    <div className="flex items-baseline justify-between">
                      <span className={clsx('text-xs font-medium', c.text)}>{c.label}</span>
                      <span className="text-xs tabular-nums text-text-muted"><strong className="text-sm text-text-primary">{c.got}</strong> / {c.all}（{c.pctVal}%）</span>
                    </div>
                    <div className="mt-2"><Bar pct={c.pctVal} tone={c.bar} /></div>
                  </div>
                ))}
              </section>

              <Panel
                title={<span className="inline-flex items-center gap-2">全周期鱼种排行榜 <span className="rounded-full bg-bg-primary px-2 py-0.5 text-[11px] font-normal tabular-nums text-text-muted">{filteredSpecies.length} 种</span></span>}
                right={(
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                      <input type="search" value={speciesQuery} onChange={(e) => setSpeciesQuery(e.target.value)} placeholder="搜索鱼名…" className="w-36 rounded-lg border border-border bg-bg-primary py-1 pl-8 pr-2.5 text-xs outline-none focus:border-accent" />
                    </div>
                    <Segmented label="品质筛选" value={speciesRarityFilter} onChange={setSpeciesRarityFilter} options={[['all', '全部'], ['rare', '紫金'], ['gold', '金色'], ['purple', '紫色'], ['radiant', '焕彩']] as const} />
                    <Segmented label="排序" value={speciesSort} onChange={setSpeciesSort} options={[['count', '钓获'], ['rarity', '品质'], ['recent', '最近']] as const} />
                  </div>
                )}
              >
                {visibleSpecies.length === 0 ? (
                  <div className="mt-4 rounded-xl border border-dashed border-border py-10 text-center text-xs text-text-muted">
                    {allSpeciesRows.length === 0 ? '还没有钓获鱼种记录' : '没有符合当前筛选条件的鱼种'}
                  </div>
                ) : (
                  <>
                    <div className="mt-4 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
                      {visibleSpecies.map((item, idx) => (
                        <div
                          key={item.name}
                          className={clsx(
                            'rounded-xl border border-border border-l-[3px] bg-bg-primary/65 px-3 py-2.5 hover:bg-bg-primary',
                            item.rarity === 'gold' ? 'border-l-amber-500' : item.rarity === 'purple' ? 'border-l-purple-500' : 'border-l-border',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="w-5 shrink-0 text-[11px] font-semibold tabular-nums text-text-muted">#{idx + 1}</span>
                              <span className="truncate text-xs font-semibold">{item.name}</span>
                              <FishRarityBadge rarity={item.rarity} />
                              {item.radiantCount > 0 && <RadiantBadge count={item.radiantCount} />}
                            </div>
                            <span className="shrink-0 text-xs font-bold tabular-nums">×{item.count.toLocaleString('zh-CN')}</span>
                          </div>
                          <div className="mt-2 flex items-center gap-2">
                            <Bar pct={Math.max(6, Math.round((item.count / maxSpeciesCount) * 100))} tone={item.rarity === 'gold' ? 'bg-amber-500' : item.rarity === 'purple' ? 'bg-purple-500' : 'bg-accent/65'} slim />
                            {item.lastCaughtAt && <span className="shrink-0 text-[10px] tabular-nums text-text-muted">{formatDateTime(item.lastCaughtAt)}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                    {filteredSpecies.length > 30 && (
                      <div className="mt-4 flex justify-center">
                        <button type="button" onClick={() => setShowAllSpecies((v) => !v)} className="rounded-lg border border-border bg-bg-primary px-3.5 py-1.5 text-xs font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary">
                          {showAllSpecies ? '收起至前 30 种' : `展开全部 ${filteredSpecies.length} 种鱼类`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </Panel>
            </>
          )}

          {activeView === 'diagnostics' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(['all', ...MODE_ORDER] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDiagMode(m)}
                      className={clsx(
                        'rounded-lg border px-2.5 py-1 text-xs transition-colors active:scale-[0.96]',
                        diagMode === m ? 'border-accent/40 bg-accent/12 font-medium text-accent' : 'border-border bg-bg-primary text-text-secondary hover:bg-bg-hover',
                      )}
                    >
                      {m === 'all' ? '全部模式' : MODE_META[m].shortLabel}
                    </button>
                  ))}
                </div>
                <span className="text-xs tabular-nums text-text-muted">
                  样本：{diag.totalSessions} 场 · {diag.totalCasts} 竿 · 红线 {diag.totalRedPauses} 次（均 {diag.avgRedPausesPerCatch}/条）
                </span>
              </div>

              <Panel
                title="抛竿转化与损耗漏斗"
                right={<span className="text-xs tabular-nums text-text-secondary">会话完整率 <strong className="text-text-primary">{completeRate}%</strong>（完整 {diag.completedSessions} · 手动停 {diag.stoppedSessions} · 中断 {diag.interruptedSessions}）</span>}
              >
                <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-bg-primary">
                  <div className="bg-emerald-500" style={{ width: `${catchW}%` }} title={`成功上钩 ${diag.catchRatePct}%`} />
                  <div className="bg-amber-500" style={{ width: `${escW}%` }} title={`跑鱼损耗 ${diag.escapeRatePct}%`} />
                  <div className="bg-rose-500" style={{ width: `${toW}%` }} title={`超时损耗 ${diag.timeoutRatePct}%`} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { label: '成功上钩', val: `${diag.catchRatePct}%`, sub: `${diag.totalCatches} / ${diag.totalCasts} 竿`, dot: 'bg-emerald-500' },
                    { label: '跑鱼损耗', val: `${diag.escapeRatePct}%`, sub: `累计 ${diag.totalEscaped} 次`, dot: 'bg-amber-500' },
                    { label: '咬钩超时', val: `${diag.timeoutRatePct}%`, sub: `累计 ${diag.totalTimeouts} 次`, dot: 'bg-rose-500' },
                    { label: '红线与进食', val: `${diag.avgRedPausesPerCatch} 次/条`, sub: `红线 ${diag.totalRedPauses} · 进食 ${diag.totalEats}`, dot: 'bg-accent' },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl bg-bg-primary/65 px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-text-muted"><span className={clsx('h-2 w-2 rounded-full', m.dot)} />{m.label}</div>
                      <div className="mt-1 text-base font-bold tabular-nums">{m.val}</div>
                      <div className="text-[11px] tabular-nums text-text-muted">{m.sub}</div>
                    </div>
                  ))}
                </div>
              </Panel>

              <div className="grid gap-4 xl:grid-cols-2">
                <Panel title="各模式损耗与完整度" subtitle="快速定位跑鱼或超时偏高的垂钓模式">
                  <div className="mt-3 divide-y divide-border/70">
                    {modeRows.map((r) => {
                      const lossRate = r.casts > 0 ? Math.round(((r.escaped + r.timeouts) / r.casts) * 100) : 0;
                      return (
                        <div key={r.mode} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                          <span className={clsx('rounded-md px-2 py-0.5 text-[11px] font-medium', r.meta.tone)}>{r.meta.shortLabel}</span>
                          <div className="flex flex-wrap gap-3 tabular-nums text-text-secondary">
                            <span>跑鱼 <strong className="text-text-primary">{r.escaped}</strong></span>
                            <span>超时 <strong className="text-text-primary">{r.timeouts}</strong></span>
                            <span className={lossRate >= 20 ? 'font-semibold text-rose-500' : 'text-text-muted'}>损耗 {lossRate}%</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Panel>

                <Panel title={<span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-4 w-4 text-warning" />停机与中断原因排行（Top 8）</span>} subtitle="汇总所有记录了停止原因或异常中断的会话，快速定位高频退出原因">
                  {diag.stopReasons.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-border py-8 text-center text-xs text-text-muted">当前筛选范围内暂无停机或异常中断记录</div>
                  ) : (
                    <div className="mt-4 space-y-2.5">
                      {diag.stopReasons.map((item) => (
                        <div key={`${item.status}:${item.reason}`} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className={clsx('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium', item.status === 'interrupted' ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400' : item.status === 'stopped' ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400')}>
                                {item.status === 'interrupted' ? '中断' : item.status === 'stopped' ? '手动停' : '完成'}
                              </span>
                              <span className="truncate font-medium">{item.reason}</span>
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-text-secondary">{item.count} 次</span>
                          </div>
                          <Bar pct={Math.max(12, Math.round((item.count / (diag.stopReasons[0]?.count ?? 1)) * 100))} tone={item.status === 'interrupted' ? 'bg-rose-500/75' : 'bg-amber-500/70'} slim />
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
