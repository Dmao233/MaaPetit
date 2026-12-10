import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  AlertTriangle, ArrowUpRight, Award, Check, Clock, Coins, FlaskConical,
  Flower2, Grid3X3, Sparkles, Sprout, Store, Trash2, Wand2,
} from 'lucide-react';
import { useSaveWorkbenchProgress } from '@/hooks/useSaveWorkbenchProgress';
import { cropMarketWindowInfo } from '@/stores/accountStateStore';
import { matchesHandbookQuery, matchesProgress, readKnownProgress } from '@/utils/handbook';
import { cropDetails } from '@/utils/handbookCrops';
import {
  CROP_CATALOG, CROP_MARKET_CONSTANTS, FERTILIZER_MATERIALS, FERTILIZER_TYPES,
  MUTANT_COLOR_TAGS, PLANTING_LEVELS, RADIANT_PITY_TABLE,
  evaluateCropMarketPlan, evaluateFertilizerBlend, evaluateRadiantProbabilities,
  getColorTagDisplay, getColorTagInfo, getFertilizerTiersForLevel, recommendFertilizerCombos,
  type FertilizerId, type FertilizerInputItem, type MaterialRank, type MutantColorTag,
} from '@/utils/cropPlanting';
import { getFlowerDisplayName, type FlowerColorId, type FlowerFamilyId } from '@/utils/flowerHybrid';
import { CropHandbookDetail } from './handbook/CropHandbookDetail';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import {
  HandbookBack, HandbookCard, HandbookChoice, HandbookLayoutToggle, HandbookSearch,
  handbookControl, handbookGrid, handbookSelected, type HandbookLayout, type ProgressFilter,
} from './handbook/HandbookUI';
import {
  WorkbenchActionButton, WorkbenchCheckChip, WorkbenchCollectionCard, WorkbenchModalFrame,
  WorkbenchNotice, WorkbenchPanel, WorkbenchPillGroup, WorkbenchProgressBanner,
  WorkbenchProgressBar, WorkbenchRangeField, WorkbenchStatTile, WorkbenchStepper,
  batchSetValues, toggleSetValue,
} from './workbench/WorkbenchPrimitives';

const CROP_OWNED_KEY = 'maapetit-crop-owned-v1';
const CROP_META_KEY = 'maapetit-crop-meta-v1';

export type CropWorkbenchTab = 'handbook' | 'radiant' | 'fertilizer' | 'market' | 'progress';
type FormationId = 'giant' | 'alien' | 'king' | 'radiant';

export interface CropWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: CropWorkbenchTab;
  initialCropSeedId?: number | null;
  onJumpToRecipe?: (id: string) => void;
  onJumpToFlower?: (family: FlowerFamilyId, color: FlowerColorId) => void;
}

interface StoredCropMeta {
  plantingLevel: number;
  pityCount: number;
}

const KNOWN_FRUIT_IDS = new Set(CROP_CATALOG.flatMap((crop) => crop.fruits.map((fruit) => fruit.id)));
const CROP_BY_SEED = new Map(CROP_CATALOG.map((crop) => [crop.seedId, crop]));

const EMPTY_SURROUNDING: Record<MutantColorTag, number> = {
  变异红: 0, 变异黄: 0, 变异绿: 0, 变异青: 0, 变异蓝: 0, 变异紫: 0,
};

const FORMATION_GRIDS: Record<FormationId, readonly string[]> = {
  giant: ['A', 'A', 'A', 'A', 'A*', 'A', 'A', 'A', 'A'],
  alien: ['B', 'A', 'B', 'A', 'B', 'A', 'B', 'A', 'B'],
  king: ['丰硕', '奇异', '留空', '待冲', '待冲', '留空', '丰硕', '奇异', '留空'],
  radiant: ['C', 'C', 'C', 'C', '王', '丰', 'C', '奇', 'C'],
};

function loadCropMeta(): StoredCropMeta {
  try {
    const raw = localStorage.getItem(CROP_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredCropMeta>;
      return {
        plantingLevel: Math.max(1, Math.min(12, typeof parsed?.plantingLevel === 'number' ? Math.trunc(parsed.plantingLevel) : 6)),
        pityCount: Math.max(0, Math.min(4, typeof parsed?.pityCount === 'number' ? Math.trunc(parsed.pityCount) : 0)),
      };
    }
  } catch {
    // 忽略损坏缓存
  }
  return { plantingLevel: 6, pityCount: 0 };
}

function formatDuration(minutes: number, isZh: boolean): string {
  if (minutes <= 0) return isZh ? '0 分钟' : '0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (isZh) return h > 0 && m > 0 ? `${h} 小时 ${m} 分钟` : h > 0 ? `${h} 小时` : `${m} 分钟`;
  return h > 0 && m > 0 ? `${h}h ${m}m` : h > 0 ? `${h}h` : `${m}m`;
}

function ColorTagChip({ tag, size = 'sm' }: { tag: MutantColorTag; size?: 'sm' | 'md' }) {
  const info = getColorTagInfo(tag);
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full border border-border bg-bg-primary font-semibold text-text-primary', size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-xs')}>
      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: info.bg }} />
      {getColorTagDisplay(tag)}
    </span>
  );
}

export function CropWorkbenchModal({
  open, onClose, initialTab = 'radiant', initialCropSeedId, onJumpToFlower, onJumpToRecipe,
}: CropWorkbenchModalProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.language || 'zh-CN').toLowerCase().startsWith('zh');

  const [detailSeed, setDetailSeed] = useState(initialCropSeedId ?? null);
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<HandbookLayout>('grid');
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [tab, setTab] = useState<CropWorkbenchTab>(initialTab);
  const [now, setNow] = useState(() => Date.now());
  const detailCrop = detailSeed == null ? undefined : CROP_BY_SEED.get(detailSeed);

  const [ownedFruits, setOwnedFruits] = useState<Set<number>>(() => readKnownProgress(CROP_OWNED_KEY, KNOWN_FRUIT_IDS));
  const [meta, setMeta] = useState<StoredCropMeta>(() => loadCropMeta());
  const { plantingLevel, pityCount } = meta;

  const [selectedSeedId, setSelectedSeedId] = useState<number>(CROP_CATALOG[1]?.seedId ?? 30213);
  const [formationId, setFormationId] = useState<FormationId>('radiant');
  const [selectedMutantIdx, setSelectedMutantIdx] = useState<number>(0);
  const [surroundingTags, setSurroundingTags] = useState<Record<MutantColorTag, number>>(() => ({ ...EMPTY_SURROUNDING }));

  const [targetFertilizer, setTargetFertilizer] = useState<FertilizerId>('SUPERIOR');
  const [targetBags, setTargetBags] = useState<number>(20);
  const [blendInputs, setBlendInputs] = useState<FertilizerInputItem[]>([
    { materialId: 'withered', rank: 0, count: 2 },
    { materialId: 'crop_fruit', rank: 0, count: 14 },
  ]);

  const marketCrops = useMemo(() => CROP_CATALOG.filter((c) => c.inCropMarket), []);
  const [marketSeedId, setMarketSeedId] = useState<number>(marketCrops[1]?.seedId ?? 30213);
  const [marketQty, setMarketQty] = useState<number>(60);
  const [isCurrentPeriod, setIsCurrentPeriod] = useState<boolean>(true);
  const [ownPricePct, setOwnPricePct] = useState<number>(135);
  const [friendPricePct, setFriendPricePct] = useState<number>(240);
  const [dailyUsed, setDailyUsed] = useState<number>(0);
  const [useKingUnit, setUseKingUnit] = useState<boolean>(false);

  useEffect(() => {
    if (open) {
      setDetailSeed(initialCropSeedId ?? null);
      setTab(initialCropSeedId && CROP_BY_SEED.has(initialCropSeedId) ? 'handbook' : initialTab);
      setNow(Date.now());
    }
  }, [open, initialTab, initialCropSeedId]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [open]);

  const saveFailed = useSaveWorkbenchProgress(CROP_OWNED_KEY, ownedFruits, open);
  const metaSaveFailed = useSaveWorkbenchProgress(CROP_META_KEY, meta, open, JSON.stringify);

  const selectedCrop = useMemo(() => CROP_CATALOG.find((c) => c.seedId === selectedSeedId) ?? CROP_CATALOG[0], [selectedSeedId]);
  const selectedMutant = selectedCrop.mutants[selectedMutantIdx] ?? selectedCrop.mutants[0];
  const radiantEval = useMemo(() => evaluateRadiantProbabilities(selectedCrop, pityCount, surroundingTags), [selectedCrop, pityCount, surroundingTags]);

  const fertilizerTiers = useMemo(() => getFertilizerTiersForLevel(plantingLevel), [plantingLevel]);
  const effectiveTargetBags = useMemo(() => Math.min(targetBags, fertilizerTiers[fertilizerTiers.length - 1]?.bags ?? 15), [fertilizerTiers, targetBags]);
  const blendEval = useMemo(() => evaluateFertilizerBlend(plantingLevel, blendInputs), [plantingLevel, blendInputs]);
  const recommendedCombos = useMemo(() => recommendFertilizerCombos(plantingLevel, targetFertilizer, effectiveTargetBags), [plantingLevel, targetFertilizer, effectiveTargetBags]);

  const marketCrop = useMemo(() => marketCrops.find((c) => c.seedId === marketSeedId) ?? marketCrops[0], [marketCrops, marketSeedId]);
  const marketWindow = useMemo(() => cropMarketWindowInfo(now), [now]);
  const marketPlan = useMemo(
    () => evaluateCropMarketPlan({ crop: marketCrop, quantity: marketQty, isCurrentPeriod, ownPricePct, friendPricePct, dailyUsedSoFar: dailyUsed, useKingUnit }),
    [marketCrop, marketQty, isCurrentPeriod, ownPricePct, friendPricePct, dailyUsed, useKingUnit],
  );

  const totalFruitsCount = useMemo(() => CROP_CATALOG.reduce((s, c) => s + c.fruits.length, 0), []);
  const totalRadiantCount = useMemo(() => CROP_CATALOG.reduce((s, c) => s + c.mutants.length, 0), []);
  const ownedRadiantCount = useMemo(() => CROP_CATALOG.reduce((s, c) => s + c.mutants.filter((m) => ownedFruits.has(m.fruitId)).length, 0), [ownedFruits]);

  const applyOptimalSurroundingForMutant = (idx: number) => {
    const m = selectedCrop.mutants[idx];
    if (!m) return;
    setSelectedMutantIdx(idx);
    const next = { ...EMPTY_SURROUNDING };
    if (m.colorTags[0]) next[m.colorTags[0]] = m.tagThreshold;
    setSurroundingTags(next);
  };

  const setBlendMaterialCount = (materialId: string, rank: MaterialRank, nextCount: number) => {
    setBlendInputs((prev) => {
      const clamped = Math.max(0, nextCount);
      const idx = prev.findIndex((it) => it.materialId === materialId && it.rank === rank);
      if (idx === -1) return clamped > 0 ? [...prev, { materialId, rank, count: clamped }] : prev;
      if (clamped === 0) return prev.filter((_, i) => i !== idx);
      const copy = [...prev];
      copy[idx] = { ...copy[idx], count: clamped };
      return copy;
    });
  };

  const toggleOwnedFruit = (fruitId: number) => setOwnedFruits((prev) => toggleSetValue(prev, fruitId));
  const toggleWholeCropOwned = (seedId: number, markAll: boolean) => {
    const crop = CROP_CATALOG.find((c) => c.seedId === seedId);
    if (crop) setOwnedFruits((prev) => batchSetValues(prev, crop.fruits.map((f) => f.id), markAll));
  };

  const visibleCrops = CROP_CATALOG.filter((crop) => {
    const detail = cropDetails[crop.seedId];
    return matchesHandbookQuery(query, crop.name, detail?.enName, detail?.twName) &&
      matchesProgress(progressFilter, detail?.fruits.normal !== undefined && ownedFruits.has(detail.fruits.normal));
  });

  const rankLabels = isZh ? ['普通', '良', '特优(紫)', '特等(金)'] : ['Normal', 'Good', 'Purple', 'Gold'];
  const primaryTag = selectedMutant?.colorTags[0] ?? '变异红';
  const primaryTagMeta = getColorTagInfo(primaryTag);

  return (
    <WorkbenchModalFrame
      open={open}
      onClose={onClose}
      onEscape={detailCrop ? () => setDetailSeed(null) : onClose}
      title={t('cropWorkbench.title')}
      subtitle={t('cropWorkbench.subtitle')}
      icon={Sprout}
      closeAriaLabel={t('cropWorkbench.closeAria')}
      saveFailed={saveFailed || metaSaveFailed}
      activeTab={tab}
      onTabChange={(next) => { setDetailSeed(null); setTab(next); }}
      tabs={[
        { id: 'handbook', label: t('handbook.crops'), icon: Sprout },
        { id: 'radiant', label: t('cropWorkbench.tabRadiant'), icon: Sparkles },
        { id: 'fertilizer', label: t('cropWorkbench.tabFertilizer'), icon: FlaskConical },
        { id: 'market', label: t('cropWorkbench.tabMarket'), icon: Store },
        { id: 'progress', label: t('cropWorkbench.tabProgress'), badge: `${ownedFruits.size}/${totalFruitsCount}`, icon: Award },
      ]}
    >
      {detailCrop ? (
        <div key={detailCrop.seedId}>
          <HandbookBack onBack={() => setDetailSeed(null)} />
          <CropHandbookDetail
            crop={detailCrop}
            owned={ownedFruits}
            onToggle={toggleOwnedFruit}
            onRecipe={onJumpToRecipe}
            onRadiant={() => { setSelectedSeedId(detailCrop.seedId); setSelectedMutantIdx(0); setDetailSeed(null); setTab('radiant'); }}
          />
        </div>
      ) : (
        <>
          {tab === 'handbook' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <HandbookSearch value={query} onChange={setQuery} />
                <HandbookLayoutToggle value={layout} onChange={setLayout} />
              </div>
              <HandbookChoice
                value={progressFilter}
                onChange={setProgressFilter}
                label={t('handbook.progress')}
                options={(['all', 'missing', 'owned'] as const).map((id) => ({ id, label: t(`handbook.labels.${id}`) }))}
              />
              {visibleCrops.length ? (
                <div className={layout === 'grid' ? handbookGrid : 'space-y-2'}>
                  {visibleCrops.map((crop) => {
                    const detail = cropDetails[crop.seedId];
                    const fruitId = detail?.fruits.normal;
                    const name = isZh ? crop.name : detail?.enName || crop.name;
                    return (
                      <HandbookCard
                        key={crop.seedId}
                        name={name}
                        icon={crop.name}
                        layout={layout}
                        subtitle={t('handbook.price', { price: crop.basePrice })}
                        onOpen={() => setDetailSeed(crop.seedId)}
                        mark={fruitId !== undefined ? { checked: ownedFruits.has(fruitId), label: `${t('handbook.markPlanted')} · ${name}`, onToggle: () => toggleOwnedFruit(fruitId) } : undefined}
                      />
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>
              )}
            </div>
          )}

          {tab === 'radiant' && (
            <div className="space-y-4">
              <WorkbenchPanel
                title={t('cropWorkbench.selectCropTitle')}
                headerRight={
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={handbookControl} onClick={() => setDetailSeed(selectedCrop.seedId)}>
                      <span className="inline-flex items-center gap-2"><HandbookItemIcon name={selectedCrop.name} size={24} />{t('handbook.viewDetails')}</span>
                    </button>
                    <span className="text-xs text-text-secondary">
                      {t('cropWorkbench.cropSummaryMeta', {
                        name: selectedCrop.name,
                        cycle: selectedCrop.singleDay ? t('cropWorkbench.singleDayCrop') : t('cropWorkbench.multiDayCrop', { rounds: selectedCrop.rounds }),
                        base: selectedCrop.basePrice, king: selectedCrop.kingPrice, material: selectedCrop.materialPrice,
                      })}
                    </span>
                  </div>
                }
              >
                <div className="flex flex-wrap gap-1.5">
                  {CROP_CATALOG.map((crop) => {
                    const active = crop.seedId === selectedCrop.seedId;
                    const rOwned = crop.mutants.filter((m) => ownedFruits.has(m.fruitId)).length;
                    return (
                      <button
                        key={crop.seedId}
                        type="button"
                        onClick={() => { setSelectedSeedId(crop.seedId); setSelectedMutantIdx(0); }}
                        className={clsx(
                          'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all',
                          active ? clsx(handbookSelected, 'shadow-xs') : 'border-border bg-bg-secondary text-text-primary hover:border-accent/45 hover:bg-bg-hover',
                        )}
                      >
                        <HandbookItemIcon name={crop.name} size={24} />
                        <span>{crop.name}</span>
                        <span className={clsx('rounded px-1 py-0.5 text-[10px] font-medium', active ? 'bg-accent/10 text-text-primary' : crop.singleDay ? 'bg-success/15 text-text-primary' : 'bg-bg-tertiary text-text-secondary')}>
                          {crop.singleDay ? t('cropWorkbench.tag1Day') : t('cropWorkbench.tagMulti')}
                        </span>
                        {rOwned > 0 && <span className="font-mono text-[10px] text-text-secondary">{rOwned}/4</span>}
                      </button>
                    );
                  })}
                </div>
              </WorkbenchPanel>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-7">
                  <WorkbenchPanel
                    title={
                      <div>
                        <h3 className="text-sm font-semibold text-text-primary">{t('cropWorkbench.pityTitle')}</h3>
                        <p className="mt-0.5 text-xs text-text-secondary">{t('cropWorkbench.pityDesc')}</p>
                      </div>
                    }
                    headerRight={
                      <span className="rounded-xl bg-accent/15 px-3 py-1 text-sm font-bold text-text-primary tabular-nums">
                        {t('cropWorkbench.nextRadiantChance', { pct: Math.round(radiantEval.radiantTriggerProb * 100) })}
                      </span>
                    }
                  >
                    <div className="grid grid-cols-5 gap-1.5">
                      {RADIANT_PITY_TABLE.map((row) => (
                        <button
                          key={row.commonCount}
                          type="button"
                          onClick={() => setMeta((prev) => ({ ...prev, pityCount: row.commonCount }))}
                          className={clsx(
                            'rounded-xl border px-2 py-2 text-center transition-all',
                            pityCount === row.commonCount ? clsx(handbookSelected, 'shadow-xs') : 'border-border bg-bg-secondary text-text-secondary hover:border-accent/45 hover:text-text-primary',
                          )}
                        >
                          <div className="text-[11px] font-medium">{t('cropWorkbench.pityStreak', { count: row.commonCount })}</div>
                          <div className="mt-0.5 text-sm font-bold tabular-nums">{row.radiantPct}%</div>
                        </button>
                      ))}
                    </div>
                  </WorkbenchPanel>

                  <WorkbenchPanel
                    title={t('cropWorkbench.radiantVariantsTitle', { name: selectedCrop.name })}
                    headerRight={<span className="text-xs text-text-secondary">{t('cropWorkbench.clickVariantHint')}</span>}
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {radiantEval.entries.map((entry, idx) => (
                        <div
                          key={entry.mutant.fruitId}
                          onClick={() => setSelectedMutantIdx(idx)}
                          className={clsx(
                            'cursor-pointer space-y-2.5 rounded-xl border p-3.5 transition-all',
                            idx === selectedMutantIdx ? 'border-accent bg-accent/10 ring-1 ring-accent/35' : 'border-border bg-bg-secondary/75 hover:border-accent/45',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-bold text-text-primary">{entry.mutant.name}</span>
                                {entry.mutant.isMaterial && (
                                  <span className="rounded bg-warning/20 px-1.5 py-0.5 text-[10px] font-bold text-text-primary">
                                    {t('cropWorkbench.rareMaterialTag')}
                                  </span>
                                )}
                                {ownedFruits.has(entry.mutant.fruitId) && <Check className="h-3.5 w-3.5 text-success" />}
                              </div>
                              <p className="mt-0.5 text-xs text-text-secondary tabular-nums">
                                {t('cropWorkbench.sellPriceLabel', { price: entry.mutant.price })}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); applyOptimalSurroundingForMutant(idx); }}
                              className="shrink-0 rounded-lg border border-accent/40 bg-accent/12 px-2 py-1 text-[11px] font-semibold text-text-primary hover:bg-accent/20"
                            >
                              {t('cropWorkbench.simulateInduce')}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-text-secondary">{t('cropWorkbench.needAround', { count: entry.mutant.tagThreshold })}</span>
                            {entry.mutant.colorTags.map((tag) => <ColorTagChip key={tag} tag={tag} />)}
                            <span className={clsx('ml-auto rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums', entry.boosted ? 'bg-success/15 text-text-primary' : 'bg-bg-tertiary text-text-secondary')}>
                              {entry.matchedCount}/{entry.mutant.tagThreshold} {entry.boosted ? t('cropWorkbench.boostActive') : t('cropWorkbench.boostInactive')}
                            </span>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] tabular-nums">
                              <span className="text-text-secondary">{t('cropWorkbench.radiantShareLabel')}</span>
                              <span className="font-mono font-bold text-text-primary">
                                {(entry.shareWhenRadiant * 100).toFixed(1)}%
                                <span className="ml-1.5 font-normal text-text-secondary">
                                  ({t('cropWorkbench.overallShort')} {(entry.overallProb * 100).toFixed(1)}%)
                                </span>
                              </span>
                            </div>
                            <WorkbenchProgressBar percent={entry.shareWhenRadiant * 100} complete={entry.boosted} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2 rounded-xl border border-border/75 bg-bg-secondary/65 p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-text-primary">{t('cropWorkbench.surroundingSimTitle')}</span>
                        <button type="button" onClick={() => setSurroundingTags({ ...EMPTY_SURROUNDING })} className="text-text-secondary hover:underline">
                          {t('cropWorkbench.resetZero')}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {MUTANT_COLOR_TAGS.map((tagInfo) => (
                          <div key={tagInfo.tag} className="flex items-center justify-between gap-1.5 rounded-lg border border-border bg-bg-primary px-2 py-1.5">
                            <ColorTagChip tag={tagInfo.tag} />
                            <WorkbenchStepper value={surroundingTags[tagInfo.tag] ?? 0} min={0} max={8} onChange={(next) => setSurroundingTags((prev) => ({ ...prev, [tagInfo.tag]: next }))} />
                          </div>
                        ))}
                      </div>
                    </div>
                  </WorkbenchPanel>
                </div>

                <div className="space-y-4 lg:col-span-5">
                  {selectedMutant && (
                    <WorkbenchPanel icon={Flower2} title={t('cropWorkbench.inducePlantsTitle', { name: selectedMutant.name })}>
                      {selectedMutant.colorTags.map((tag) => {
                        const info = getColorTagInfo(tag);
                        return (
                          <div key={tag} className="space-y-2.5 rounded-xl border border-border/80 bg-bg-secondary/75 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <ColorTagChip tag={tag} size="md" />
                              <span className="text-[11px] text-text-secondary">
                                {t('cropWorkbench.needCountAroundKing', { count: selectedMutant.tagThreshold })}
                              </span>
                            </div>
                            {info.flowerLinks.length > 0 && (
                              <div className="space-y-1.5">
                                <p className="text-[11px] font-semibold text-text-secondary">{t('cropWorkbench.tagFlowersJumpHint')}</p>
                                <div className="flex flex-wrap gap-1.5">
                                  {info.flowerLinks.map((link) => (
                                    <button
                                      key={`${link.family}-${link.color}`}
                                      type="button"
                                      onClick={() => onJumpToFlower?.(link.family, link.color)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent/10 px-2 py-1 text-xs font-medium text-text-primary transition-colors hover:bg-accent/20"
                                    >
                                      <span>{getFlowerDisplayName(link.family, link.color)}</span>
                                      <ArrowUpRight className="h-3 w-3" />
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                            {info.treesAndBushes.length > 0 && (
                              <p className="text-xs leading-relaxed text-text-secondary">
                                <span className="font-semibold text-text-primary">{t('cropWorkbench.tagTreesLabel')}：</span>
                                {info.treesAndBushes.slice(0, 6).join('、')}
                              </p>
                            )}
                            {info.crops.length > 0 && (
                              <p className="text-xs leading-relaxed text-text-secondary">
                                <span className="font-semibold text-text-primary">{t('cropWorkbench.tagCropsLabel')}：</span>
                                {info.crops.slice(0, 6).join('、')}
                              </p>
                            )}
                            {info.treesAndBushes.length === 0 && info.crops.length === 0 && (
                              <p className="text-xs text-text-primary">{t('cropWorkbench.flowersOnlyTagWarning')}</p>
                            )}
                          </div>
                        );
                      })}
                    </WorkbenchPanel>
                  )}

                  <WorkbenchPanel icon={Grid3X3} title={t('cropWorkbench.formationsTitle')}>
                    <WorkbenchPillGroup
                      value={formationId}
                      onChange={setFormationId}
                      options={[
                        { id: 'giant', label: t('cropWorkbench.formGiant') },
                        { id: 'alien', label: t('cropWorkbench.formAlien') },
                        { id: 'king', label: t('cropWorkbench.formKing') },
                        { id: 'radiant', label: t('cropWorkbench.formRadiant') },
                      ]}
                    />
                    <div className="space-y-2.5">
                      <div className="mx-auto grid max-w-[230px] grid-cols-3 gap-1.5">
                        {FORMATION_GRIDS[formationId].map((label, i) => {
                          const isColor = label === 'C';
                          const isKing = label === '王' || label === '待冲' || label === 'A*';
                          const isAlt = label === 'B' || label === '奇异' || label === '奇';
                          const isEmpty = label === '留空';
                          return (
                            <div
                              key={i}
                              className={clsx(
                                'flex aspect-square items-center justify-center rounded-lg border px-1 text-center text-xs font-bold',
                                isEmpty ? 'border-dashed border-border bg-bg-secondary/50 text-text-secondary'
                                  : isKing ? 'border-accent bg-accent/20 text-text-primary'
                                    : isAlt ? 'border-warning/45 bg-warning/15 text-text-primary'
                                      : !isColor ? 'border-success/40 bg-success/15 text-text-primary' : 'border-black/15',
                              )}
                              style={isColor ? { backgroundColor: primaryTagMeta.bg } : undefined}
                            >
                              {isColor ? (
                                <span className="rounded bg-bg-primary px-1 text-text-primary">{getColorTagDisplay(primaryTag).replace('变异', '')}</span>
                              ) : label === 'A' || label === 'A*' ? selectedCrop.name.slice(0, 2)
                                : label === 'B' ? t('cropWorkbench.otherCropShort') : label}
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-xs leading-relaxed text-text-secondary">
                        {formationId === 'radiant'
                          ? t('cropWorkbench.formRadiantDesc', { count: selectedMutant?.tagThreshold ?? 2, tag: getColorTagDisplay(primaryTag) })
                          : t(`cropWorkbench.form${formationId[0].toUpperCase()}${formationId.slice(1)}Desc`)}
                      </p>
                    </div>
                  </WorkbenchPanel>
                </div>
              </div>
            </div>
          )}

          {tab === 'fertilizer' && (
            <div className="space-y-4">
              <WorkbenchPanel className="flex flex-wrap items-center justify-between gap-3 space-y-0">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-2">
                    <span className="font-semibold text-text-primary">{t('cropWorkbench.plantingLevelLabel')}</span>
                    <select
                      value={plantingLevel}
                      onChange={(e) => setMeta((prev) => ({ ...prev, plantingLevel: Number(e.target.value) }))}
                      className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs font-semibold text-text-primary"
                    >
                      {PLANTING_LEVELS.map((lv) => (
                        <option key={lv.level} value={lv.level}>
                          Lv.{lv.level} ({t('cropWorkbench.maxBagsCap', { bags: lv.maxFertilizerBags })})
                        </option>
                      ))}
                    </select>
                  </label>
                  <WorkbenchPillGroup
                    label={t('cropWorkbench.targetFertLabel')}
                    value={targetFertilizer}
                    onChange={setTargetFertilizer}
                    options={FERTILIZER_TYPES.map((ft) => ({ id: ft.id, label: isZh ? ft.zhName : ft.enName }))}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-text-secondary">{t('cropWorkbench.targetTierLabel')}</span>
                  <select
                    value={effectiveTargetBags}
                    onChange={(e) => setTargetBags(Number(e.target.value))}
                    className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1.5 text-xs font-semibold text-text-primary tabular-nums"
                  >
                    {fertilizerTiers.filter((tr) => tr.bags >= 10).map((tr) => (
                      <option key={tr.bags} value={tr.bags}>
                        {t('cropWorkbench.tierOption', { bags: tr.bags, score: tr.scoreBar, time: formatDuration(tr.minutes, isZh) })}
                      </option>
                    ))}
                  </select>
                </label>
              </WorkbenchPanel>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-7">
                  <WorkbenchPanel>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <WorkbenchStatTile surface="secondary" label={t('cropWorkbench.outputBagsLabel')} value={t('cropWorkbench.bagsCount', { count: blendEval.outputBags })} />
                      <WorkbenchStatTile surface="secondary" label={t('cropWorkbench.fermentTimeLabel')} value={<span className="text-base">{formatDuration(blendEval.fermentMinutes, isZh)}</span>} />
                      <WorkbenchStatTile surface="secondary" label={t('cropWorkbench.totalScoreLabel')} value={blendEval.totalScore} />
                      <WorkbenchStatTile surface="secondary" label={t('cropWorkbench.overflowLabel')} value={blendEval.overflowScore} tone={blendEval.overflowScore > 0 ? 'warning' : 'success'} />
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      {([
                        ['N', t('cropWorkbench.npkN'), blendEval.totalN, 8],
                        ['P', t('cropWorkbench.npkP'), blendEval.totalP, 6],
                        ['K', t('cropWorkbench.npkK'), blendEval.totalK, 2],
                      ] as const).map(([key, label, value, threshold]) => {
                        const hit = value >= threshold;
                        return (
                          <div key={key} className={clsx('space-y-1 rounded-xl border px-3 py-2', hit ? 'border-success/45 bg-success/10' : 'border-border bg-bg-secondary/70')}>
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="font-semibold text-text-primary">{label}</span>
                              <span className={clsx('font-mono font-bold', hit ? 'text-text-primary' : 'text-text-secondary')}>{value} / {threshold}</span>
                            </div>
                            <WorkbenchProgressBar percent={(value / threshold) * 100} complete={hit} />
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-2">
                      {FERTILIZER_TYPES.map((ft) => {
                        const pct = blendEval.probabilities[ft.id] * 100;
                        const boosted = blendEval.triggeredBonus === ft.id;
                        return (
                          <div key={ft.id} className="flex items-center gap-2.5 text-xs">
                            <span className="w-24 shrink-0 truncate font-semibold text-text-primary">{isZh ? ft.zhName : ft.enName}</span>
                            <div className="h-3.5 flex-1 overflow-hidden rounded-md bg-bg-tertiary">
                              <div className={clsx('h-full rounded-md transition-all', boosted ? 'bg-success' : 'bg-accent')} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-16 shrink-0 text-right font-mono font-bold tabular-nums text-text-primary">{pct.toFixed(1)}%</span>
                            {boosted && <span className="shrink-0 rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-bold text-text-primary">+20%</span>}
                          </div>
                        );
                      })}
                    </div>

                    {blendEval.nextTier && blendEval.overflowScore > 0 && (
                      <WorkbenchNotice tone="warning">
                        {t('cropWorkbench.overflowTip', { overflow: blendEval.overflowScore, need: blendEval.pointsToNextTier, nextBags: blendEval.nextTier.bags })}
                      </WorkbenchNotice>
                    )}
                  </WorkbenchPanel>

                  <WorkbenchPanel
                    title={t('cropWorkbench.customInputTitle')}
                    headerRight={
                      <WorkbenchActionButton onClick={() => setBlendInputs([])} icon={Trash2}>{t('cropWorkbench.clearAll')}</WorkbenchActionButton>
                    }
                  >
                    <div className="space-y-2">
                      {FERTILIZER_MATERIALS.map((mat) => {
                        const rank0 = blendInputs.find((i) => i.materialId === mat.id && i.rank === 0)?.count ?? 0;
                        const rank1 = blendInputs.find((i) => i.materialId === mat.id && i.rank === 1)?.count ?? 0;
                        return (
                          <div key={mat.id} className={clsx('flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5', rank0 + rank1 > 0 ? 'border-accent/45 bg-accent/8' : 'border-border/75 bg-bg-secondary/60')}>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-semibold text-text-primary">{isZh ? mat.zhName : mat.enName}</span>
                                <span className="font-mono text-[11px] text-text-secondary">
                                  N:{mat.nByRank[0]} P:{mat.pByRank[0]} K:{mat.kByRank[0]} · {t('cropWorkbench.scoreShort', { val: mat.scoreByRank[0] })}
                                </span>
                              </div>
                              <p className="truncate text-[11px] text-text-secondary">{isZh ? mat.examplesZh : mat.examplesEn}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {([0, 1] as const).map((rk) => (
                                <WorkbenchStepper key={rk} prefix={rankLabels[rk]} value={rk === 0 ? rank0 : rank1} onChange={(next) => setBlendMaterialCount(mat.id, rk, next)} />
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </WorkbenchPanel>
                </div>

                <div className="space-y-4 lg:col-span-5">
                  <WorkbenchPanel icon={Wand2} title={t('cropWorkbench.recommendedCombosTitle', { bags: effectiveTargetBags })}>
                    <div className="space-y-2.5">
                      {recommendedCombos.map((combo) => {
                        const isExact = combo.evalResult.outputBags === effectiveTargetBags && combo.evalResult.overflowScore === 0;
                        return (
                          <div key={combo.id} className="space-y-2 rounded-xl border border-border bg-bg-secondary/75 p-3.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <h4 className="text-sm font-bold text-text-primary">{isZh ? combo.titleZh : combo.titleEn}</h4>
                                <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">{isZh ? combo.noteZh : combo.noteEn}</p>
                              </div>
                              <WorkbenchActionButton onClick={() => setBlendInputs(combo.items)} tone="accent">{t('cropWorkbench.applyCombo')}</WorkbenchActionButton>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {combo.items.map((it, i) => {
                                const mat = FERTILIZER_MATERIALS.find((m) => m.id === it.materialId);
                                return (
                                  <span key={i} className="rounded-lg border border-border bg-bg-primary px-2 py-0.5 text-xs font-medium text-text-primary">
                                    {mat ? (isZh ? mat.zhName : mat.enName) : it.materialId} ({rankLabels[it.rank]}) ×{it.count}
                                  </span>
                                );
                              })}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-text-secondary tabular-nums">
                              <span>N:{combo.evalResult.totalN} P:{combo.evalResult.totalP} K:{combo.evalResult.totalK}</span>
                              <span>·</span>
                              <span className="font-semibold text-text-primary">{t('cropWorkbench.bagsCount', { count: combo.evalResult.outputBags })}</span>
                              <span>·</span>
                              <span className={clsx('rounded px-1 text-text-primary', isExact ? 'bg-success/15 font-semibold' : 'bg-warning/15')}>
                                {isExact ? t('cropWorkbench.exactFertilizerTier') : t('cropWorkbench.overflowShort', { val: combo.evalResult.overflowScore })}
                              </span>
                              {combo.evalResult.outputBags !== effectiveTargetBags && (
                                <span className="text-warning">{t('cropWorkbench.fertilizerTierDiffers', { count: effectiveTargetBags })}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </WorkbenchPanel>

                  <WorkbenchPanel title={t('cropWorkbench.fertPitfallsTitle')}>
                    <div className="space-y-2.5">
                      {FERTILIZER_TYPES.map((ft) => (
                        <div key={ft.id} className="space-y-1 rounded-xl border border-border/75 bg-bg-secondary/65 p-3 text-xs">
                          <div className="font-bold text-text-primary">{isZh ? ft.zhName : ft.enName}</div>
                          <p className="text-text-secondary">{isZh ? ft.condSummaryZh : ft.condSummaryEn}</p>
                          <p className="text-text-primary">{isZh ? ft.effectZh : ft.effectEn}</p>
                          <p className="flex items-start gap-1 text-text-primary">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{isZh ? ft.pitfallZh : ft.pitfallEn}</span>
                          </p>
                        </div>
                      ))}
                    </div>
                  </WorkbenchPanel>
                </div>
              </div>
            </div>
          )}

          {tab === 'market' && (
            <div className="space-y-4">
              <WorkbenchPanel className="flex flex-wrap items-center justify-between gap-3 space-y-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Clock className="h-5 w-5 text-accent" />
                  <span className="text-sm font-bold text-text-primary">{t('cropWorkbench.marketWindowLabel')}：{marketWindow.label}</span>
                  <span className="rounded-lg bg-accent/12 px-2.5 py-1 text-xs font-semibold text-text-primary tabular-nums">
                    {t('cropWorkbench.marketNextReset', { next: marketWindow.nextLabel, countdown: marketWindow.countdown })}
                  </span>
                </div>
                <span className="text-xs text-text-secondary">
                  {t('cropWorkbench.marketLimitsRule', { daily: CROP_MARKET_CONSTANTS.dailyTotalLimit, own: CROP_MARKET_CONSTANTS.ownPerCropLimit, friend: CROP_MARKET_CONSTANTS.friendPerCropLimit })}
                </span>
              </WorkbenchPanel>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <WorkbenchPanel className="space-y-4 p-5 lg:col-span-6">
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-text-secondary">{t('cropWorkbench.marketSelectCrop')}</span>
                    <WorkbenchPillGroup value={marketCrop.seedId} onChange={setMarketSeedId} options={marketCrops.map((crop) => ({ id: crop.seedId, label: crop.name }))} />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {([
                      [t('cropWorkbench.marketInventoryQty'), marketQty, 1, 500, (v: number) => setMarketQty(Math.max(0, v))],
                      [t('cropWorkbench.marketDailyUsed'), dailyUsed, 0, 200, (v: number) => setDailyUsed(Math.max(0, Math.min(200, v)))],
                    ] as const).map(([label, val, min, max, setter]) => (
                      <label key={label} className="space-y-1">
                        <span className="block text-xs font-semibold text-text-secondary">{label}</span>
                        <input type="number" min={min} max={max} value={val} onChange={(e) => setter(Number(e.target.value) || 0)} className="w-full rounded-xl border border-border bg-bg-secondary px-3 py-2 font-mono text-sm font-bold text-text-primary" />
                      </label>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <WorkbenchRangeField label={t('cropWorkbench.ownPriceLabel')} valueDisplay={`${ownPricePct}% (${marketPlan.ownUnitPrice} ${t('cropWorkbench.coinUnit')})`} value={ownPricePct} min={100} max={300} step={5} onChange={setOwnPricePct} />
                    <WorkbenchRangeField label={t('cropWorkbench.friendPriceLabel')} valueDisplay={`${friendPricePct}% (${marketPlan.friendUnitPrice} ${t('cropWorkbench.coinUnit')})`} value={friendPricePct} min={100} max={300} step={5} onChange={setFriendPricePct} />
                  </div>

                  <div className="flex flex-wrap items-center gap-4 border-t border-border/60 pt-2 text-xs">
                    {([
                      [isCurrentPeriod, setIsCurrentPeriod, t('cropWorkbench.isCurrentPeriodLabel')],
                      [useKingUnit, setUseKingUnit, t('cropWorkbench.useKingPriceLabel')],
                    ] as const).map(([checked, setter, label]) => (
                      <label key={label} className="inline-flex cursor-pointer items-center gap-2 font-medium text-text-primary">
                        <input type="checkbox" checked={checked} onChange={(e) => setter(e.target.checked)} className="h-3.5 w-3.5 rounded accent-[var(--color-accent)]" />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </WorkbenchPanel>

                <div className="space-y-4 lg:col-span-6">
                  <WorkbenchNotice tone={marketPlan.adviceTone === 'success' ? 'success' : marketPlan.adviceTone === 'warning' ? 'warning' : 'accent'} icon={Coins} className="p-4 text-sm font-medium">
                    {isZh ? marketPlan.adviceZh : marketPlan.adviceEn}
                  </WorkbenchNotice>
                  <div className="grid grid-cols-2 gap-3">
                    <WorkbenchStatTile label={t('cropWorkbench.totalRevenueLabel')} value={<>{marketPlan.totalRevenue.toLocaleString()} <span className="text-xs font-medium text-text-secondary">{t('cropWorkbench.coinUnit')}</span></>} />
                    <WorkbenchStatTile label={t('cropWorkbench.friendGainLabel')} value={`+${marketPlan.friendExtraGain.toLocaleString()}`} />
                    <WorkbenchStatTile label={t('cropWorkbench.dispatchSplitLabel')} value={<span className="text-base">{t('cropWorkbench.dispatchSplitVal', { own: marketPlan.sellOwnCount, friend: marketPlan.sellFriendCount })}</span>} />
                    <WorkbenchStatTile label={t('cropWorkbench.remainingStockLabel')} value={<span className="text-base">{marketPlan.remainingCount}</span>} />
                  </div>
                  {!isCurrentPeriod && marketPlan.nonCurrentLoss > 0 && (
                    <WorkbenchNotice tone="error">{t('cropWorkbench.nonCurrentLossWarn', { loss: marketPlan.nonCurrentLoss.toLocaleString() })}</WorkbenchNotice>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'progress' && (
            <div className="space-y-4">
              <WorkbenchProgressBanner
                title={t('cropWorkbench.codexTitle')}
                description={t('cropWorkbench.codexSub', { radiantOwned: ownedRadiantCount, radiantTotal: totalRadiantCount })}
                owned={ownedFruits.size}
                total={totalFruitsCount}
                actions={<WorkbenchActionButton onClick={() => setOwnedFruits(new Set())}>{t('cropWorkbench.clearAll')}</WorkbenchActionButton>}
              />

              <WorkbenchPanel title={t('cropWorkbench.levelRoadmapTitle')} headerRight={<span className="text-xs text-text-secondary">{t('cropWorkbench.currentLevelHint', { lv: plantingLevel })}</span>}>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {PLANTING_LEVELS.map((lv) => (
                    <button
                      key={lv.level}
                      type="button"
                      onClick={() => setMeta((prev) => ({ ...prev, plantingLevel: lv.level }))}
                      className={clsx(
                        'space-y-1.5 rounded-xl border p-3 text-left transition-all',
                        plantingLevel === lv.level ? 'border-accent bg-accent/12 ring-1 ring-accent/35' : plantingLevel >= lv.level ? 'border-success/35 bg-success/8' : 'border-border bg-bg-secondary/65 hover:border-accent/40',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-text-primary">Lv.{lv.level}</span>
                        <span className="font-mono text-[11px] text-text-secondary">{t('cropWorkbench.maxBagsCap', { bags: lv.maxFertilizerBags })}</span>
                      </div>
                      <p className="text-[11px] font-medium text-text-primary">{t('cropWorkbench.reqPrefix')}：{(isZh ? lv.requirements : lv.enRequirements).join(' + ')}</p>
                      <p className="text-[11px] leading-relaxed text-text-secondary">{(isZh ? lv.unlocks : lv.enUnlocks).join(' · ')}</p>
                    </button>
                  ))}
                </div>
              </WorkbenchPanel>

              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {CROP_CATALOG.map((crop) => {
                  const cnt = crop.fruits.filter((f) => ownedFruits.has(f.id)).length;
                  const allOwned = cnt === crop.fruits.length;
                  return (
                    <WorkbenchCollectionCard
                      key={crop.seedId}
                      title={crop.name}
                      leading={<HandbookItemIcon name={crop.name} size={28} />}
                      owned={cnt}
                      total={crop.fruits.length}
                      showBar={false}
                      actionLabel={allOwned ? t('cropWorkbench.unselectCrop') : t('cropWorkbench.selectAllCrop')}
                      onToggleAll={() => toggleWholeCropOwned(crop.seedId, !allOwned)}
                    >
                      <div className="flex flex-wrap gap-1.5">
                        {crop.fruits.map((f, idx) => (
                          <WorkbenchCheckChip key={f.id} checked={ownedFruits.has(f.id)} accentHint={idx >= 5} onClick={() => toggleOwnedFruit(f.id)}>
                            <HandbookItemIcon name={f.name} size={23} />
                            <span>{f.name}</span>
                          </WorkbenchCheckChip>
                        ))}
                      </div>
                    </WorkbenchCollectionCard>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </WorkbenchModalFrame>
  );
}
