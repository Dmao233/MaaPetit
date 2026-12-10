import { petitDailyProgress, petitServerDayKey, type AccountView } from '@/stores/accountStateStore';

export type DailyModuleTier = 'T0' | 'T1' | 'T2' | 'custom';
export type DailyModuleStatus = 'done' | 'failed' | 'unrecorded';

const PETIT_SERVER_OFFSET_MS = 8 * 60 * 60 * 1000;
const WALL_CLOCK_RE = /(?:T|\s)(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:([+-]\d{2}:?\d{2})|(Z))?$/i;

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
  totalCount: number;
  recordedCount: number;
  doneCount: number;
  failedCount: number;
  unrecordedCount: number;
  hasAnyRecord: boolean;
  lastUpdatedAt: string | null;
  items: DailyProgressItem[];
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

const asNonEmptyString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const toStatus = (outcome?: unknown): DailyModuleStatus =>
  outcome === 'done' ? 'done' : outcome === 'failed' ? 'failed' : 'unrecorded';

/** Format a recorded ISO timestamp as wall-clock HH:MM independent of host timezone. */
export function formatRecordedClockTime(iso: string | null | undefined): string {
  if (typeof iso !== 'string') return '';
  const trimmed = iso.trim();
  if (!trimmed) return '';
  const match = WALL_CLOCK_RE.exec(trimmed);
  if (match) {
    const [, hh, mm, , utcZ] = match;
    if (!utcZ) {
      const hour = Number(hh);
      const minute = Number(mm);
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return `${hh}:${mm}`;
      }
    }
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return '';
  const serverDate = new Date(parsed + PETIT_SERVER_OFFSET_MS);
  return `${String(serverDate.getUTCHours()).padStart(2, '0')}:${String(serverDate.getUTCMinutes()).padStart(2, '0')}`;
}

export function buildDailyProgressSummary(data: AccountView | null, now = Date.now()): DailyProgressSummary {
  const dayKey = petitServerDayKey(now);
  const recorded = petitDailyProgress(data, now);
  const seen = new Set<string>();
  const items: DailyProgressItem[] = DAILY_MODULE_CATALOG.map(([id, label, tier]) => {
    seen.add(id);
    const rec = recorded[id];
    return {
      id,
      label,
      tier,
      status: toStatus(rec?.outcome),
      confirmedAt: asNonEmptyString(rec?.confirmed_at),
      summary: asString(rec?.summary),
    };
  });

  for (const [id, rec] of Object.entries(recorded)) {
    if (!seen.has(id) && rec) {
      items.push({
        id,
        label: id,
        tier: 'custom',
        status: toStatus(rec.outcome),
        confirmedAt: asNonEmptyString(rec.confirmed_at),
        summary: asString(rec.summary),
      });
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
  const recordedCount = doneCount + failedCount;
  return {
    dayKey,
    totalCount,
    recordedCount,
    doneCount,
    failedCount,
    unrecordedCount: Math.max(0, totalCount - recordedCount),
    hasAnyRecord: Object.keys(recorded).length > 0,
    lastUpdatedAt,
    items,
  };
}
