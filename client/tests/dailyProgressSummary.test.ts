import { describe, expect, it } from 'vitest';
import type { AccountView } from '@/stores/accountStateStore';
import {
  buildDailyProgressSummary,
  DAILY_MODULE_CATALOG,
  formatRecordedClockTime,
} from '@/utils/dailyProgressSummary';

const makeView = (period: string, items: Record<string, { outcome: string; confirmed_at: string; summary?: string }>): AccountView => ({
  uid: '10001234', account_key: 'CN:10001234', tasks: { petit_daily: { period, items } },
  blessing: null, catalog: { version: 1, sets: [] }, rotation: null,
});

describe('dailyProgressSummary', () => {
  it('returns empty unrecorded baseline when account state is absent', () => {
    const s = buildDailyProgressSummary(null, Date.parse('2026-12-10T10:00:00+08:00'));
    expect([s.dayKey, s.totalCount, s.recordedCount, s.doneCount, s.failedCount, s.unrecordedCount, s.hasAnyRecord, s.lastUpdatedAt])
      .toEqual(['2026-12-10', DAILY_MODULE_CATALOG.length, 0, 0, 0, DAILY_MODULE_CATALOG.length, false, null]);
  });

  it('aggregates done, failed, unrecorded items and picks the latest timestamp', () => {
    const s = buildDailyProgressSummary(makeView('2026-12-10', {
      vip_card: { outcome: 'done', confirmed_at: '2026-12-10T08:10:00+08:00', summary: '已处理登录月卡领取' },
      letter_box: { outcome: 'done', confirmed_at: '2026-12-10T08:15:30+08:00', summary: '领取飞件 2 封' },
      crop_market: { outcome: 'failed', confirmed_at: '2026-12-10T08:12:00+08:00', summary: '未识别到菜市入口' },
    }), Date.parse('2026-12-10T14:30:00+08:00'));
    expect([s.hasAnyRecord, s.recordedCount, s.doneCount, s.failedCount, s.unrecordedCount, s.lastUpdatedAt])
      .toEqual([true, 3, 2, 1, DAILY_MODULE_CATALOG.length - 3, '2026-12-10T08:15:30+08:00']);
    expect(s.items.find((i) => i.id === 'crop_market')?.summary).toBe('未识别到菜市入口');
    expect(s.items.find((i) => i.id === 'luca_tree')?.status).toBe('unrecorded');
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
    expect([s.totalCount, s.recordedCount, s.doneCount]).toEqual([DAILY_MODULE_CATALOG.length + 1, 1, 1]);
    expect(s.items.find((i) => i.id === 'seasonal_event')).toMatchObject({ id: 'seasonal_event', tier: 'custom', status: 'done' });
  });

  it('safely normalizes non-string summary and confirmed_at values from malformed records', () => {
    const malformed = {
      uid: null,
      account_key: null,
      tasks: {
        petit_daily: {
          period: '2026-12-10',
          items: {
            vip_card: { outcome: 'done', confirmed_at: { raw: 123 }, summary: { text: 'object' } },
            custom_mod: { outcome: 'failed', confirmed_at: 42, summary: ['bad'] },
          },
        },
      },
      blessing: null,
      catalog: { version: 1, sets: [] },
      rotation: null,
    } as unknown as AccountView;

    const s = buildDailyProgressSummary(malformed, Date.parse('2026-12-10T10:00:00+08:00'));
    const vip = s.items.find((i) => i.id === 'vip_card');
    const custom = s.items.find((i) => i.id === 'custom_mod');
    expect(vip).toMatchObject({ status: 'done', confirmedAt: null, summary: '' });
    expect(custom).toMatchObject({ status: 'failed', confirmedAt: null, summary: '' });
    expect(s.lastUpdatedAt).toBeNull();
  });

  it('formats recorded timestamps using wall-clock HH:MM independent of host timezone', () => {
    expect(formatRecordedClockTime('2026-12-10T08:15:30+08:00')).toBe('08:15');
    expect(formatRecordedClockTime('2026-12-10T23:05:00-05:00')).toBe('23:05');
    expect(formatRecordedClockTime('2026-12-10T00:15:30Z')).toBe('08:15');
    expect(formatRecordedClockTime(null)).toBe('');
    expect(formatRecordedClockTime('not-a-timestamp')).toBe('');
  });
});
