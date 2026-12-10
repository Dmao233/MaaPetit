import { describe, expect, it } from 'vitest';
import type { FishingDayDoc } from '@/components/FishingReportPanel';
import {
  buildDailyTrendSeries, buildFishingDiagnostics, buildSessionsCsv, buildSpeciesCatalogProgress,
  buildTrendWindowDays, formatFishingReportMarkdown, resolveSelectedDayForMonth,
} from '@/utils/fishingStatsAnalytics';

const sampleDays = (): Record<string, FishingDayDoc> => ({
  '2026-11-28': {
    summary: { sessions: 1, casts: 12, catches: 10, gold_rarity_catches: 1, purple_catches: 2, radiant_catches: 1, duration_secs: 1800 },
    fish: { 蓝鳍金枪鱼: 1, 三色锦鲤: 2, 沙丁鱼: 7 },
    sessions: [{
      id: 's1', session_id: 's1', mode: 'coastal', started_at: '2026-11-28T08:15:00+08:00', ended_at: '2026-11-28T08:45:00+08:00',
      duration_secs: 1800, status: 'completed', stop_reason: '已钓够 10 条', casts: 12, catches: 10,
      gold_catches: 1, gold_rarity_catches: 1, purple_catches: 2, radiant_catches: 1, new_catches: 1,
      unidentified_catches: 0, eats: 1, escaped: 1, timeouts: 1, red_pauses: 5, fish: { 蓝鳍金枪鱼: 1, 三色锦鲤: 2, 沙丁鱼: 7 },
    }],
  },
  '2026-12-10': {
    summary: { sessions: 2, casts: 30, catches: 24, gold_rarity_catches: 0, purple_catches: 4, radiant_catches: 0, duration_secs: 3600 },
    fish: { 虹鳟: 4, 沙丁鱼: 20 },
    sessions: [
      {
        id: 's2', session_id: 's2', mode: 'spot', started_at: '2026-12-10T21:00:00+08:00', ended_at: '2026-12-10T21:40:00+08:00',
        duration_secs: 2400, status: 'interrupted', stop_reason: '背包已满', casts: 20, catches: 16,
        gold_catches: 0, purple_catches: 3, new_catches: 0, unidentified_catches: 0, eats: 2, escaped: 2, timeouts: 2, red_pauses: 8,
        fish: { 虹鳟: 3, 沙丁鱼: 13 },
      },
      {
        id: 's3', session_id: 's3', mode: 'coastal', started_at: '2026-12-10T22:00:00+08:00', ended_at: '2026-12-10T22:20:00+08:00',
        duration_secs: 1200, status: 'interrupted', stop_reason: '=cmd|calc', casts: 10, catches: 8,
        gold_catches: 0, purple_catches: 1, new_catches: 0, unidentified_catches: 0, eats: 0, escaped: 1, timeouts: 1, red_pauses: 4,
        fish: { 虹鳟: 1, 沙丁鱼: 7 },
      },
    ],
  },
});

describe('fishingStatsAnalytics', () => {
  it('realigns selectedDay when navigating to another month', () => {
    const days = sampleDays();
    expect(resolveSelectedDayForMonth('2026-11', '2026-12-10', days, '2026-12-10')).toBe('2026-11-28');
    expect(resolveSelectedDayForMonth('2026-10', '2026-12-10', days, '2026-12-10')).toBe('2026-10-01');
    expect(resolveSelectedDayForMonth('2026-12', '2026-11-28', days, '2026-12-10')).toBe('2026-12-10');
  });

  it('builds 7d/30d/month trend windows and filters by mode accurately', () => {
    const days7 = buildTrendWindowDays('7d', '2026-12', '2026-12-10');
    expect(days7).toHaveLength(7);
    expect([days7[0], days7[6]]).toEqual(['2026-12-04', '2026-12-10']);

    const seriesAll = buildDailyTrendSeries(days7, sampleDays(), {});
    expect([seriesAll[6].catches, seriesAll[6].purpleQuality]).toEqual([24, 4]);

    const seriesCoastal = buildDailyTrendSeries(days7, sampleDays(), {}, 'coastal');
    expect([seriesCoastal[6].catches, seriesCoastal[6].sessions]).toEqual([8, 1]);
  });

  it('computes diagnostics funnel, time-slot efficiency, and stop reason aggregation', () => {
    const diag = buildFishingDiagnostics(sampleDays());
    expect([diag.totalSessions, diag.completedSessions, diag.interruptedSessions]).toEqual([3, 1, 2]);
    expect([diag.totalCasts, diag.totalCatches, diag.totalEscaped, diag.totalTimeouts, diag.totalRedPauses, diag.catchRatePct])
      .toEqual([42, 34, 4, 4, 17, 81]);
    expect(diag.timeSlots.find((s) => s.id === 'morning')?.catches).toBe(10);
    expect(diag.timeSlots.find((s) => s.id === 'evening')?.catches).toBe(24);
    expect(diag.stopReasons.length).toBeGreaterThan(0);
  });

  it('calculates species catalog coverage and deduplicates OCR alias names', () => {
    const progress = buildSpeciesCatalogProgress({
      蓝鳍金枪鱼: { count: 2 }, 三色锦鲤: { count: 3 }, 虎河豚: { count: 1 }, 虎河鲀: { count: 2 }, 沙丁鱼: { count: 10 },
    });
    expect([progress.discoveredTotal, progress.discoveredGold, progress.discoveredPurple]).toEqual([4, 1, 2]);
    expect(progress.catalogTotal).toBeGreaterThan(100);
    expect(progress.overallPct).toBeGreaterThan(0);
  });

  it('exports formula-safe CSV and markdown summary report', () => {
    const days = sampleDays();
    const csv = buildSessionsCsv(days);
    expect(csv.startsWith('\uFEFF游戏日,')).toBe(true);
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain('蓝鳍金枪鱼x1');

    const md = formatFishingReportMarkdown({
      accountLabel: 'UID 10001', selectedDay: '2026-12-10', dayDoc: days['2026-12-10'],
      totals: {
        active_days: 2, total_sessions: 3, completed_sessions: 1, total_casts: 42, total_catches: 34,
        total_gold_catches: 1, total_new_catches: 1, total_unidentified_catches: 0, total_eats: 3,
        total_escaped: 4, total_timeouts: 4, total_duration_secs: 5400, best_catches_per_hour: 24,
        fish: { 沙丁鱼: { count: 27 }, 虹鳟: { count: 4 }, 蓝鳍金枪鱼: { count: 1 } },
      },
    });
    expect(md).toContain('UID 10001');
    expect(md).toContain('钓获 24 条');
    expect(md).toContain('鱼典已解锁 3/');
  });
});
