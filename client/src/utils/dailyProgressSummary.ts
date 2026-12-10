import { petitDailyProgress, petitServerDayKey, type AccountView } from '@/stores/accountStateStore';

export type DailyModuleTier = 'T0' | 'T1' | 'T2' | 'custom';
export type DailyModuleStatus = 'done' | 'failed' | 'pending';

/** Mirrors `DEFAULT_MODULE_ORDER` in `agent/daily/modules.py`. */
export const DAILY_MODULE_CATALOG = [
  ['vip_card', '种星月卡', 'T0'],
  ['activity_center', '活动中心签到', 'T0'],
  ['daily_shop', '每日免费项与星锚', 'T0'],
  ['scarecrow_farm', '守耕稻草人委托浇水', 'T1'],
  ['star_express', '星订单接单', 'T1'],
  ['crop_market', '格连菜市查价/出货', 'T1'],
  ['galactic_bazaar', '星空街市每日交游', 'T1'],
  ['footprint_router', '每日足迹智能路由', 'T1'],
  ['rebel_stone', '热贝尔每日开石', 'T2'],
  ['npc_social', '友邻日常互动', 'T2'],
  ['luca_tree', '露卡树浇灌检查', 'T2'],
  ['little_corner', '小街角浏览点赞', 'T0'],
  ['letter_box', '飞件箱一键领取', 'T0'],
  ['lemi_footprints', '络米足迹领奖', 'T0'],
] as const;

export const DAILY_TIER_LABELS: Record<DailyModuleTier, string> = {
  T0: '核心', T1: '经营', T2: '探索', custom: '扩展',
};

export interface DailyProgressItem {
  id: string;
  label: string;
  tier: DailyModuleTier;
  status: DailyModuleStatus;
  confirmedAt: string | null;
  summary: string;
}

export interface DailyProgressSummary {
  dayKey: string;
  accountUid: string | null;
  totalCount: number;
  doneCount: number;
  failedCount: number;
  pendingCount: number;
  completionPct: number;
  hasAnyRecord: boolean;
  lastUpdatedAt: string | null;
  items: DailyProgressItem[];
}

const toStatus = (outcome?: string): DailyModuleStatus =>
  outcome === 'done' ? 'done' : outcome === 'failed' ? 'failed' : 'pending';

export function buildDailyProgressSummary(data: AccountView | null, now = Date.now()): DailyProgressSummary {
  const dayKey = petitServerDayKey(now);
  const recorded = petitDailyProgress(data, now);
  const seen = new Set<string>();
  const items: DailyProgressItem[] = DAILY_MODULE_CATALOG.map(([id, label, tier]) => {
    seen.add(id);
    const rec = recorded[id];
    return { id, label, tier, status: toStatus(rec?.outcome), confirmedAt: rec?.confirmed_at || null, summary: rec?.summary || '' };
  });

  for (const [id, rec] of Object.entries(recorded)) {
    if (!seen.has(id) && rec) {
      items.push({ id, label: id, tier: 'custom', status: toStatus(rec.outcome), confirmedAt: rec.confirmed_at || null, summary: rec.summary || '' });
    }
  }

  let doneCount = 0, failedCount = 0, lastUpdatedMs = -Infinity;
  let lastUpdatedAt: string | null = null;
  for (const item of items) {
    if (item.status === 'done') doneCount += 1;
    else if (item.status === 'failed') failedCount += 1;
    if (item.confirmedAt) {
      const ms = Date.parse(item.confirmedAt);
      if (Number.isFinite(ms) && ms > lastUpdatedMs) {
        lastUpdatedMs = ms;
        lastUpdatedAt = item.confirmedAt;
      } else if (!lastUpdatedAt) {
        lastUpdatedAt = item.confirmedAt;
      }
    }
  }

  const totalCount = items.length;
  return {
    dayKey,
    accountUid: data?.uid ?? null,
    totalCount,
    doneCount,
    failedCount,
    pendingCount: Math.max(0, totalCount - doneCount - failedCount),
    completionPct: totalCount > 0 ? Math.min(100, Math.round((doneCount / totalCount) * 100)) : 0,
    hasAnyRecord: Object.keys(recorded).length > 0,
    lastUpdatedAt,
    items,
  };
}
