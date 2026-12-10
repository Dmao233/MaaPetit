/**
 * Pure analytics, trend-windowing, diagnostics, and export helpers for TaskStatsPage.
 */
import type { FishingDayDoc, FishingMode, FishingSessionEntry, FishingTotals } from '@/components/FishingReportPanel';
import {
  countFishMapByRarity, FISH_CATALOG_COUNTS, getFishRarity, isCatalogFishName, normalizeFishLookupName,
} from '@/utils/fishRarity';

export type TrendWindow = '7d' | '30d' | 'month';

export interface DailyTrendPoint {
  day: string;
  label: string;
  catches: number;
  casts: number;
  goldQuality: number;
  purpleQuality: number;
  radiant: number;
  durationMins: number;
  rate: number;
  sessions: number;
}

export interface TimeSlotSummary {
  id: 'morning' | 'afternoon' | 'evening' | 'night';
  label: string;
  rangeLabel: string;
  sessions: number;
  catches: number;
  durationSecs: number;
  cph: number;
}

export interface StopReasonCount {
  reason: string;
  count: number;
  status: 'interrupted' | 'stopped' | 'completed';
}

export interface FishingDiagnosticsSummary {
  totalSessions: number;
  completedSessions: number;
  stoppedSessions: number;
  interruptedSessions: number;
  totalCasts: number;
  totalCatches: number;
  totalEscaped: number;
  totalTimeouts: number;
  totalRedPauses: number;
  totalEats: number;
  totalDurationSecs: number;
  catchRatePct: number;
  escapeRatePct: number;
  timeoutRatePct: number;
  avgRedPausesPerCatch: number;
  stopReasons: StopReasonCount[];
  timeSlots: TimeSlotSummary[];
}

export interface SpeciesCatalogProgress {
  discoveredTotal: number;
  catalogTotal: number;
  discoveredGold: number;
  catalogGold: number;
  discoveredPurple: number;
  catalogPurple: number;
  overallPct: number;
  goldPct: number;
  purplePct: number;
}

const calcRate = (catches: number, secs: number) => (secs >= 60 ? Math.round((catches / secs) * 3600) : 0);
const pct = (part: number, total: number) => (total > 0 ? Math.min(100, Math.round((part / total) * 100)) : 0);
const pad2 = (n: number) => String(n).padStart(2, '0');

function shiftDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function resolveSelectedDayForMonth(
  targetMonth: string,
  currentSelectedDay: string,
  daysMap: Record<string, FishingDayDoc>,
  todayKey: string,
): string {
  if (currentSelectedDay.startsWith(`${targetMonth}-`)) return currentSelectedDay;
  if (todayKey.startsWith(`${targetMonth}-`)) return todayKey;
  const recorded = Object.keys(daysMap)
    .filter((d) => d.startsWith(`${targetMonth}-`) && (daysMap[d]?.summary?.catches ?? 0) > 0)
    .sort();
  return recorded[recorded.length - 1] ?? `${targetMonth}-01`;
}

export function buildTrendWindowDays(windowKind: TrendWindow, activeMonth: string, todayKey: string): string[] {
  if (windowKind === 'month') {
    const [y, m] = activeMonth.split('-').map(Number);
    return Array.from({ length: new Date(y || 2026, m || 1, 0).getDate() }, (_, i) => `${activeMonth}-${pad2(i + 1)}`);
  }
  const span = windowKind === '7d' ? 7 : 30;
  return Array.from({ length: span }, (_, i) => shiftDayKey(todayKey, i - (span - 1)));
}

export function buildDailyTrendSeries(
  days: string[],
  daysMap: Record<string, FishingDayDoc>,
  knownFishRarity: Record<string, string>,
  modeFilter: 'all' | FishingMode = 'all',
): DailyTrendPoint[] {
  return days.map((day) => {
    const doc = daysMap[day];
    let catches = 0, casts = 0, goldQuality = 0, purpleQuality = 0, radiant = 0, secs = 0, sessions = 0;
    if (doc && modeFilter === 'all') {
      const s = doc.summary;
      const dayRarityHint = doc.fish_rarity ? { ...knownFishRarity, ...doc.fish_rarity } : knownFishRarity;
      const rc = countFishMapByRarity(doc.fish, dayRarityHint);
      catches = s?.catches ?? 0;
      casts = s?.casts ?? 0;
      goldQuality = Math.max(rc.gold, s?.gold_rarity_catches ?? 0);
      purpleQuality = Math.max(rc.purple, s?.purple_catches ?? 0);
      radiant = s?.radiant_catches ?? 0;
      secs = s?.duration_secs ?? 0;
      sessions = s?.sessions ?? doc.sessions?.length ?? 0;
    } else if (doc) {
      const dayRarityHint = doc.fish_rarity ? { ...knownFishRarity, ...doc.fish_rarity } : knownFishRarity;
      for (const sess of doc.sessions ?? []) {
        if (sess.mode !== modeFilter) continue;
        const sessRarityHint = sess.fish_rarity ? { ...dayRarityHint, ...sess.fish_rarity } : dayRarityHint;
        const rc = countFishMapByRarity(sess.fish, sessRarityHint);
        catches += sess.catches ?? 0;
        casts += sess.casts ?? 0;
        goldQuality += Math.max(rc.gold, sess.gold_rarity_catches ?? 0);
        purpleQuality += Math.max(rc.purple, sess.purple_catches ?? 0);
        radiant += sess.radiant_catches ?? 0;
        secs += sess.duration_secs ?? 0;
        sessions += 1;
      }
    }
    return { day, label: day.slice(5), catches, casts, goldQuality, purpleQuality, radiant, durationMins: Math.round(secs / 60), rate: calcRate(catches, secs), sessions };
  });
}

const SLOTS: readonly Pick<TimeSlotSummary, 'id' | 'label' | 'rangeLabel'>[] = [
  { id: 'morning', label: '清晨', rangeLabel: '06:00–12:00' },
  { id: 'afternoon', label: '午后', rangeLabel: '12:00–18:00' },
  { id: 'evening', label: '晚间', rangeLabel: '18:00–24:00' },
  { id: 'night', label: '深夜', rangeLabel: '00:00–06:00' },
];

function extractSessionHour(startedAt?: string | null): number {
  if (!startedAt) return Number.NaN;
  const trimmed = startedAt.trim();
  const wallClock = /^[^T]+T(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:?\d{2})?$/.exec(trimmed);
  if (wallClock) {
    const h = Number(wallClock[1]);
    return h >= 0 && h <= 23 ? h : Number.NaN;
  }
  return new Date(trimmed).getHours();
}

export function buildFishingDiagnostics(
  daysMap: Record<string, FishingDayDoc>,
  modeFilter: 'all' | FishingMode = 'all',
): FishingDiagnosticsSummary {
  let totalSessions = 0, completedSessions = 0, stoppedSessions = 0, interruptedSessions = 0;
  let totalCasts = 0, totalCatches = 0, totalEscaped = 0, totalTimeouts = 0, totalRedPauses = 0, totalEats = 0, totalDurationSecs = 0;
  const reasonMap = new Map<string, StopReasonCount>();
  const timeSlots: TimeSlotSummary[] = SLOTS.map((s) => ({ ...s, sessions: 0, catches: 0, durationSecs: 0, cph: 0 }));

  for (const doc of Object.values(daysMap)) {
    for (const sess of doc.sessions ?? []) {
      if (modeFilter !== 'all' && sess.mode !== modeFilter) continue;
      totalSessions += 1;
      if (sess.status === 'completed') completedSessions += 1;
      else if (sess.status === 'stopped') stoppedSessions += 1;
      else if (sess.status === 'interrupted') interruptedSessions += 1;
      totalCasts += sess.casts ?? 0;
      totalCatches += sess.catches ?? 0;
      totalEscaped += sess.escaped ?? 0;
      totalTimeouts += sess.timeouts ?? 0;
      totalRedPauses += sess.red_pauses ?? 0;
      totalEats += sess.eats ?? 0;
      totalDurationSecs += sess.duration_secs ?? 0;

      const h = extractSessionHour(sess.started_at);
      if (!Number.isNaN(h)) {
        const slot = timeSlots[h >= 6 && h < 12 ? 0 : h >= 12 && h < 18 ? 1 : h >= 18 ? 2 : 3];
        slot.sessions += 1;
        slot.catches += sess.catches ?? 0;
        slot.durationSecs += sess.duration_secs ?? 0;
      }

      const reason = (sess.stop_reason ?? '').trim();
      if (reason && sess.status !== 'running') {
        const status: StopReasonCount['status'] = sess.status === 'interrupted' ? 'interrupted' : sess.status === 'stopped' ? 'stopped' : 'completed';
        const key = `${status}:${reason}`;
        const prev = reasonMap.get(key);
        reasonMap.set(key, prev ? { ...prev, count: prev.count + 1 } : { reason, count: 1, status });
      }
    }
  }
  for (const slot of timeSlots) slot.cph = calcRate(slot.catches, slot.durationSecs);

  return {
    totalSessions, completedSessions, stoppedSessions, interruptedSessions,
    totalCasts, totalCatches, totalEscaped, totalTimeouts, totalRedPauses, totalEats, totalDurationSecs,
    catchRatePct: pct(totalCatches, totalCasts),
    escapeRatePct: pct(totalEscaped, totalCasts),
    timeoutRatePct: pct(totalTimeouts, totalCasts),
    avgRedPausesPerCatch: totalCatches > 0 ? Number((totalRedPauses / totalCatches).toFixed(2)) : 0,
    stopReasons: [...reasonMap.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, 'zh-CN')).slice(0, 8),
    timeSlots,
  };
}

export function buildSpeciesCatalogProgress(
  fishMap?: Record<string, { count: number; rarity?: string | null }>,
): SpeciesCatalogProgress {
  const discovered = new Map<string, 'gold' | 'purple' | 'normal'>();
  for (const [name, info] of Object.entries(fishMap ?? {})) {
    const key = info && (info.count ?? 0) > 0 ? normalizeFishLookupName(name) : '';
    if (!key || !isCatalogFishName(key)) continue;
    const rarity = getFishRarity(name, info.rarity);
    const prev = discovered.get(key);
    if (!prev || rarity === 'gold' || (rarity === 'purple' && prev === 'normal')) discovered.set(key, rarity);
  }
  let discoveredGold = 0, discoveredPurple = 0;
  for (const r of discovered.values()) {
    if (r === 'gold') discoveredGold += 1;
    else if (r === 'purple') discoveredPurple += 1;
  }
  const { total: catalogTotal, gold: catalogGold, purple: catalogPurple } = FISH_CATALOG_COUNTS;
  return {
    discoveredTotal: discovered.size, catalogTotal, discoveredGold, catalogGold, discoveredPurple, catalogPurple,
    overallPct: pct(discovered.size, catalogTotal), goldPct: pct(discoveredGold, catalogGold), purplePct: pct(discoveredPurple, catalogPurple),
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildSessionsCsv(daysMap: Record<string, FishingDayDoc>): string {
  const rows = [
    '游戏日,开始时间,结束时间,模式,状态,停止原因,时长(秒),抛竿,钓获,金色品质,紫色品质,焕彩,金边,进食,跑鱼,超时,红线次数,鱼种明细',
  ];
  for (const day of Object.keys(daysMap).sort()) {
    for (const s of (daysMap[day]?.sessions ?? []) as FishingSessionEntry[]) {
      const fish = Object.entries(s.fish ?? {}).filter(([, q]) => q > 0).map(([n, q]) => `${n}x${q}`).join('; ');
      rows.push(
        [day, s.started_at, s.ended_at ?? '', s.mode, s.status, s.stop_reason ?? '', s.duration_secs ?? 0, s.casts ?? 0, s.catches ?? 0, s.gold_rarity_catches ?? 0, s.purple_catches ?? 0, s.radiant_catches ?? 0, s.gold_catches ?? 0, s.eats ?? 0, s.escaped ?? 0, s.timeouts ?? 0, s.red_pauses ?? 0, fish]
          .map(escapeCsvCell)
          .join(','),
      );
    }
  }
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

export function formatFishingReportMarkdown({
  accountLabel, selectedDay, dayDoc, totals, dayRarity,
}: {
  accountLabel: string;
  selectedDay: string;
  dayDoc?: FishingDayDoc;
  totals?: FishingTotals;
  dayRarity?: { gold: number; purple: number };
}): string {
  const ds = dayDoc?.summary;
  const dayCatches = ds?.catches ?? 0;
  const dayCph = calcRate(dayCatches, ds?.duration_secs ?? 0);
  const progress = buildSpeciesCatalogProgress(totals?.fish);
  const resolvedDayRarity = dayRarity ?? (() => {
    if (!dayDoc) return { gold: 0, purple: 0 };
    const known = Object.fromEntries(
      Object.entries(totals?.fish ?? {})
        .filter(([, info]) => info?.rarity === 'gold' || info?.rarity === 'purple')
        .map(([n, info]) => [n, info.rarity!]),
    );
    const mergedHint = dayDoc.fish_rarity ? { ...known, ...dayDoc.fish_rarity } : known;
    const fromNames = countFishMapByRarity(dayDoc.fish, mergedHint);
    return {
      gold: Math.max(fromNames.gold, ds?.gold_rarity_catches ?? 0),
      purple: Math.max(fromNames.purple, ds?.purple_catches ?? 0),
    };
  })();
  const lines = [
    `### MaaPetit 渔获战报（${accountLabel} · ${selectedDay}）`,
    `- **当日战绩**：钓获 ${dayCatches} 条 / 抛竿 ${ds?.casts ?? 0} 次 · 耗时 ${Math.round((ds?.duration_secs ?? 0) / 60)} 分钟${dayCph > 0 ? `（${dayCph} 条/时）` : ''}`,
    `- **当日稀有**：金色 ${resolvedDayRarity.gold} · 紫色 ${resolvedDayRarity.purple} · 焕彩 ${ds?.radiant_catches ?? 0}`,
    `- **全周期累计**：共 ${totals?.total_catches ?? 0} 条（${totals?.active_days ?? 0} 活跃天 · ${((totals?.total_duration_secs ?? 0) / 3600).toFixed(1)} 小时）· 鱼典已解锁 ${progress.discoveredTotal}/${progress.catalogTotal}（${progress.overallPct}%）`,
  ];
  const topFish = Object.entries(dayDoc?.fish ?? {}).filter(([, q]) => q > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')).slice(0, 6);
  if (topFish.length > 0) lines.push(`- **当日热门**：${topFish.map(([n, q]) => `${n} ×${q}`).join('、')}`);
  return lines.join('\n');
}
