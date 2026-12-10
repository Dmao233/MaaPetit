import { describe, expect, it } from 'vitest';
import type { AccountView } from '@/stores/accountStateStore';
import { buildDailyProgressSummary, DAILY_MODULE_CATALOG } from '@/utils/dailyProgressSummary';

const makeView = (period: string, items: Record<string, { outcome: string; confirmed_at: string; summary?: string }>): AccountView => ({
  uid: '10001234', account_key: 'CN:10001234', tasks: { petit_daily: { period, items } },
  blessing: null, catalog: { version: 1, sets: [] }, rotation: null,
});

describe('dailyProgressSummary', () => {
  it('returns empty pending baseline when account state is absent', () => {
    const s = buildDailyProgressSummary(null, Date.parse('2026-12-10T10:00:00+08:00'));
    expect([s.dayKey, s.totalCount, s.doneCount, s.failedCount, s.pendingCount, s.completionPct, s.hasAnyRecord, s.lastUpdatedAt])
      .toEqual(['2026-12-10', DAILY_MODULE_CATALOG.length, 0, 0, DAILY_MODULE_CATALOG.length, 0, false, null]);
  });

  it('aggregates done, failed, pending items and picks the latest timestamp', () => {
    const s = buildDailyProgressSummary(makeView('2026-12-10', {
      vip_card: { outcome: 'done', confirmed_at: '2026-12-10T08:10:00+08:00', summary: '已处理登录月卡领取' },
      letter_box: { outcome: 'done', confirmed_at: '2026-12-10T08:15:30+08:00', summary: '领取飞件 2 封' },
      crop_market: { outcome: 'failed', confirmed_at: '2026-12-10T08:12:00+08:00', summary: '未识别到菜市入口' },
    }), Date.parse('2026-12-10T14:30:00+08:00'));
    expect([s.accountUid, s.hasAnyRecord, s.doneCount, s.failedCount, s.pendingCount, s.lastUpdatedAt])
      .toEqual(['10001234', true, 2, 1, DAILY_MODULE_CATALOG.length - 3, '2026-12-10T08:15:30+08:00']);
    expect(s.items.find((i) => i.id === 'crop_market')?.summary).toBe('未识别到菜市入口');
  });

  it('respects the 06:00 UTC+8 server reset boundary and ignores stale periods', () => {
    const view = makeView('2026-12-09', { vip_card: { outcome: 'done', confirmed_at: '2026-12-09T23:40:00+08:00', summary: '已领' } });
    const before = buildDailyProgressSummary(view, Date.parse('2026-12-10T05:59:00+08:00'));
    expect([before.dayKey, before.doneCount, before.hasAnyRecord]).toEqual(['2026-12-09', 1, true]);
    const after = buildDailyProgressSummary(view, Date.parse('2026-12-10T06:00:00+08:00'));
    expect([after.dayKey, after.doneCount, after.hasAnyRecord]).toEqual(['2026-12-10', 0, false]);
  });

  it('retains unknown backend module ids instead of dropping them silently', () => {
    const s = buildDailyProgressSummary(
      makeView('2026-12-10', { seasonal_event: { outcome: 'done', confirmed_at: '2026-12-10T10:20:00+08:00', summary: '节日活动签到完成' } }),
      Date.parse('2026-12-10T11:00:00+08:00'),
    );
    expect([s.totalCount, s.doneCount]).toEqual([DAILY_MODULE_CATALOG.length + 1, 1]);
    expect(s.items.find((i) => i.id === 'seasonal_event')).toMatchObject({ id: 'seasonal_event', tier: 'custom', status: 'done' });
  });
});
