import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  ArrowRight, Ban, BarChart3, BookOpen, Check, Droplets, Eraser, Flower2,
  Grid3X3, Maximize2, RotateCcw, SlidersHorizontal, Sparkles, Trash2, Wand2,
} from 'lucide-react';
import { useSaveWorkbenchProgress } from '@/hooks/useSaveWorkbenchProgress';
import { matchesHandbookQuery, matchesProgress } from '@/utils/handbook';
import { flowerPinyin, getFlowerDetails } from '@/utils/handbookFlowers';
import {
  COLOR_SWATCHES, FLOWER_CATEGORIES, FLOWER_FAMILIES, WATER_BONUS_INFO,
  buildBreedingTree, computeEffectiveBreedingRate, estimateYieldDistribution, evaluateGarden,
  flowerKey, getAllBaseFlowerKeys, getColorName, getFamilyColorTiers, getFamilyName,
  getFamilyRecipes, getFlowerCategoryLabel, getFlowerDisplayName, getFlowerIconName,
  getNextUnlockableRecipes, getRecipeByproductColors, getWaterBonusPct, solveOptimalFlowerLayout,
  type BoundaryMode, type BreedingTreeNode, type FlowerCategoryId, type FlowerColorId,
  type FlowerFamilyId, type FlowerPlantCell, type FlowerRecipe, type QuantityMode,
  type SolveObjective, type SpaceMode,
} from '@/utils/flowerHybrid';
import { FlowerFormula, FlowerHandbookDetail } from './handbook/FlowerHandbookDetail';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import {
  HandbookBack, HandbookCard, HandbookChoice, HandbookLayoutToggle, HandbookSearch, HandbookSection,
  handbookControl, handbookGrid, handbookSelected, type HandbookLayout, type ProgressFilter,
} from './handbook/HandbookUI';
import {
  WorkbenchActionButton, WorkbenchCheckChip, WorkbenchCollectionCard, WorkbenchModalFrame,
  WorkbenchNotice, WorkbenchNumberInput, WorkbenchPanel, WorkbenchPillGroup,
  WorkbenchProgressBanner, WorkbenchRangeField, WorkbenchStatTile,
  readStoredNumber, readStoredStringSet, toggleSetValue,
} from './workbench/WorkbenchPrimitives';

const OWNED_STORAGE_KEY = 'maapetit-flower-owned-v1';
const MAX_COUNT_STORAGE_KEY = 'maapetit-flower-max-count-v1';
const DEFAULT_MAX_FLOWER_COUNT = 50;
const MIN_MAX_FLOWER_COUNT = 4;
const MAX_MAX_FLOWER_COUNT = 300;
const CUSTOM_GARDEN_MIN_SIZE = 3;
const CUSTOM_GARDEN_MAX_SIZE = 16;
const CUSTOM_GARDEN_SIZE_OPTIONS = Array.from(
  { length: CUSTOM_GARDEN_MAX_SIZE - CUSTOM_GARDEN_MIN_SIZE + 1 },
  (_, idx) => CUSTOM_GARDEN_MIN_SIZE + idx,
);
const GARDEN_SIZE_PRESETS = [
  { rows: 5, cols: 5, label: '5×5' },
  { rows: 7, cols: 7, label: '7×7' },
  { rows: 9, cols: 9, label: '9×9' },
] as const;

const KNOWN_FLOWER_KEYS = new Set(
  FLOWER_FAMILIES.flatMap(({ id }) => getFamilyColorTiers(id).map(({ color }) => flowerKey(id, color))),
);

type WorkbenchTab = 'recipes' | 'simulator' | 'collection';
type CustomTool = 'obstacle' | 'plant';

interface FlowerWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  initialTarget?: { family: FlowerFamilyId; color: FlowerColorId; openDetail?: boolean } | null;
  onJumpToNeighbor?: (id: string) => void;
  onJumpToStarsea?: (id: string) => void;
}

function ColorChip({ family, color, size = 'md', showFamily = false }: {
  family: FlowerFamilyId; color: FlowerColorId; size?: 'sm' | 'md'; showFamily?: boolean;
}) {
  const sw = COLOR_SWATCHES[color];
  const label = showFamily ? getFlowerDisplayName(family, color) : getColorName(family, color);
  return (
    <span className={clsx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-bg-primary font-semibold text-text-primary shadow-xs', size === 'sm' ? 'px-2.5 py-0.5 text-xs' : 'px-3 py-1 text-sm')}>
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-border" style={{ background: sw.accent ? `linear-gradient(135deg, ${sw.bg} 55%, ${sw.accent} 100%)` : sw.bg }} />
      {label}
    </span>
  );
}

function RecipeChipsRow({ recipe, showFamilyPrefix = false }: { recipe: FlowerRecipe; showFamilyPrefix?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-sm">
      {showFamilyPrefix && <span className="mr-1 font-semibold text-text-primary">{getFamilyName(recipe.family)}</span>}
      <ColorChip family={recipe.family} color={recipe.parentA} size="sm" />
      <span className="font-bold text-text-secondary">+</span>
      <ColorChip family={recipe.family} color={recipe.parentB} size="sm" />
      <ArrowRight className="h-3.5 w-3.5 text-text-secondary" />
      <ColorChip family={recipe.family} color={recipe.result} size="sm" />
    </div>
  );
}

function BreedingTreeView({ node, owned, onSimulateRecipe, depth = 0 }: {
  node: BreedingTreeNode; owned: ReadonlySet<string>; onSimulateRecipe: (recipe: FlowerRecipe) => void; depth?: number;
}) {
  const { t } = useTranslation();
  return (
    <div className={clsx('space-y-2.5', depth > 0 && 'ml-4 border-l-2 border-accent/25 pl-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <ColorChip family={node.family} color={node.color} size={depth === 0 ? 'md' : 'sm'} showFamily={depth === 0} />
        <span className="rounded-md bg-bg-tertiary px-2 py-0.5 text-xs font-medium text-text-secondary">
          {node.isBase ? t('flowerWorkbench.baseSeed') : t('flowerWorkbench.hybridColor')}
        </span>
        {owned.has(flowerKey(node.family, node.color)) && (
          <span className="inline-flex items-center gap-1 rounded-md bg-success/15 px-2 py-0.5 text-xs font-semibold text-text-primary">
            <Check className="h-3.5 w-3.5" />{t('flowerWorkbench.owned')}
          </span>
        )}
      </div>
      {node.recipes.map(({ recipe, parentA, parentB }) => (
        <div key={recipe.id} className="space-y-3 rounded-xl border border-border/80 bg-bg-secondary/75 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <RecipeChipsRow recipe={recipe} />
            <WorkbenchActionButton onClick={() => onSimulateRecipe(recipe)} icon={Wand2} tone="accent">
              {t('flowerWorkbench.oneClickLayout')}
            </WorkbenchActionButton>
          </div>
          {(!parentA.isBase || !parentB.isBase) && (
            <div className="space-y-2.5 pt-1">
              {!parentA.isBase && <BreedingTreeView node={parentA} owned={owned} onSimulateRecipe={onSimulateRecipe} depth={depth + 1} />}
              {!parentB.isBase && parentB.color !== parentA.color && <BreedingTreeView node={parentB} owned={owned} onSimulateRecipe={onSimulateRecipe} depth={depth + 1} />}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function FlowerWorkbenchModal({ open, onClose, initialTarget = null, onJumpToNeighbor, onJumpToStarsea }: FlowerWorkbenchModalProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<WorkbenchTab>('recipes');
  const [category, setCategory] = useState<FlowerCategoryId | 'all'>('all');
  const [collectionCategory, setCollectionCategory] = useState<FlowerCategoryId | 'all'>('all');
  const [selectedFamily, setSelectedFamily] = useState<FlowerFamilyId>('moon_rose');
  const [selectedTargetColor, setSelectedTargetColor] = useState<FlowerColorId>('black_velvet');

  const [detailColor, setDetailColor] = useState<FlowerColorId | null>(initialTarget?.openDetail ? initialTarget.color : null);
  const [query, setQuery] = useState('');
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [layout, setLayout] = useState<HandbookLayout>('grid');

  useEffect(() => {
    if (!open) return;
    if (initialTarget && KNOWN_FLOWER_KEYS.has(flowerKey(initialTarget.family, initialTarget.color))) {
      setCategory('all');
      setSelectedFamily(initialTarget.family);
      setSelectedTargetColor(initialTarget.color);
      setTab('recipes');
      setDetailColor(initialTarget.openDetail ? initialTarget.color : null);
    } else {
      setDetailColor(null);
    }
  }, [open, initialTarget]);

  const [owned, setOwned] = useState<Set<string>>(() =>
    readStoredStringSet(OWNED_STORAGE_KEY, KNOWN_FLOWER_KEYS, () => new Set(getAllBaseFlowerKeys()), (item) => (item === 'daisy:champagne' ? 'daisy:pastel_pink' : item)),
  );

  // 排阵求解器状态
  const [spaceMode, setSpaceMode] = useState<SpaceMode>('unbounded');
  const [customRows, setCustomRows] = useState(7);
  const [customCols, setCustomCols] = useState(7);
  const [customObstacles, setCustomObstacles] = useState<boolean[]>(() => new Array<boolean>(49).fill(false));
  const [boundaryMode, setBoundaryMode] = useState<BoundaryMode>('open_grass');
  const [customTool, setCustomTool] = useState<CustomTool>('obstacle');

  const [simFamily, setSimFamily] = useState<FlowerFamilyId>('moon_rose');
  const [activeRecipeId, setActiveRecipeId] = useState<string>(() => getFamilyRecipes('moon_rose')[0]?.id ?? '');
  const [quantityMode, setQuantityMode] = useState<QuantityMode>('fixed_pair');
  const [maxFlowerCount, setMaxFlowerCount] = useState<number>(() =>
    readStoredNumber(MAX_COUNT_STORAGE_KEY, DEFAULT_MAX_FLOWER_COUNT, MIN_MAX_FLOWER_COUNT, MAX_MAX_FLOWER_COUNT),
  );
  const [countA, setCountA] = useState(4);
  const [countB, setCountB] = useState(4);
  const [totalCount, setTotalCount] = useState(10);
  const [strictNoByproduct, setStrictNoByproduct] = useState(false);
  const [objective, setObjective] = useState<SolveObjective>('max_judgments');

  const [guestWaterCount, setGuestWaterCount] = useState(0);
  const [npcWaterCount, setNpcWaterCount] = useState(0);
  const [baseRatePct, setBaseRatePct] = useState(8);

  const [brushColor, setBrushColor] = useState<FlowerColorId | null>('pink');
  const [manualCells, setManualCells] = useState<Array<FlowerPlantCell | null> | null>(null);
  const [isPainting, setIsPainting] = useState(false);

  const saveFailed = useSaveWorkbenchProgress(OWNED_STORAGE_KEY, owned, open);
  const maxCountSaveFailed = useSaveWorkbenchProgress(MAX_COUNT_STORAGE_KEY, maxFlowerCount, open, String);

  useEffect(() => {
    if (!open) return;
    const onMouseUp = () => setIsPainting(false);
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [open]);

  const filteredFamilies = useMemo(() => (category === 'all' ? FLOWER_FAMILIES : FLOWER_FAMILIES.filter((f) => f.category === category)), [category]);
  const collectionFamilies = useMemo(() => (collectionCategory === 'all' ? FLOWER_FAMILIES : FLOWER_FAMILIES.filter((f) => f.category === collectionCategory)), [collectionCategory]);
  const familyTiers = useMemo(() => getFamilyColorTiers(selectedFamily), [selectedFamily]);
  const familyRecipes = useMemo(() => getFamilyRecipes(selectedFamily), [selectedFamily]);
  const matchesFamily = (family: FlowerFamilyId, color: FlowerColorId) =>
    matchesHandbookQuery(query, getFamilyName(family), flowerPinyin[family], getFlowerDisplayName(family, color), getFlowerIconName(family, color));
  const visibleFamilies = filteredFamilies.filter(({ id }) => getFamilyColorTiers(id).some(({ color }) => matchesFamily(id, color)));
  const visibleColors = familyTiers.filter(({ color }) => matchesFamily(selectedFamily, color) && matchesProgress(progressFilter, owned.has(flowerKey(selectedFamily, color))));
  const qualityOf = (color: FlowerColorId, generation: number) => getFlowerDetails(selectedFamily, color)?.quality ?? (generation ? 'blue' : 'common');

  const handleSelectFamily = (fam: FlowerFamilyId) => {
    setSelectedFamily(fam);
    const tiers = getFamilyColorTiers(fam);
    if (tiers.length) setSelectedTargetColor(tiers[tiers.length - 1].color);
  };

  const breedingTree = useMemo(() => buildBreedingTree(selectedFamily, selectedTargetColor), [selectedFamily, selectedTargetColor]);
  const simTiers = useMemo(() => getFamilyColorTiers(simFamily), [simFamily]);
  const simRecipes = useMemo(() => getFamilyRecipes(simFamily), [simFamily]);
  const activeRecipe = useMemo(() => simRecipes.find((r) => r.id === activeRecipeId) ?? simRecipes[0], [simRecipes, activeRecipeId]);
  const isSelfCross = activeRecipe ? activeRecipe.parentA === activeRecipe.parentB : false;
  const byproductRiskColors = useMemo(
    () => (activeRecipe ? getRecipeByproductColors(activeRecipe.family, activeRecipe.parentA, activeRecipe.parentB, activeRecipe.result) : []),
    [activeRecipe],
  );
  const effectiveRate = useMemo(() => computeEffectiveBreedingRate(baseRatePct / 100, guestWaterCount, npcWaterCount), [baseRatePct, guestWaterCount, npcWaterCount]);
  const effectiveQuantityMode: QuantityMode =
    spaceMode === 'unbounded' && quantityMode === 'unlimited' ? 'fixed_pair'
      : isSelfCross && quantityMode === 'auto_split' ? 'fixed_pair' : quantityMode;

  const effCountA = Math.max(isSelfCross ? 2 : 1, Math.min(maxFlowerCount, countA));
  const effCountB = Math.max(1, Math.min(maxFlowerCount, countB));
  const effTotalCount = Math.max(2, Math.min(maxFlowerCount, totalCount));
  const deferredCountA = useDeferredValue(effCountA);
  const deferredCountB = useDeferredValue(effCountB);
  const deferredTotalCount = useDeferredValue(effTotalCount);

  const handleCommitMaxFlowerCount = (next: number) => {
    setMaxFlowerCount(next);
    setCountA((prev) => Math.max(isSelfCross ? 2 : 1, Math.min(next, prev)));
    setCountB((prev) => Math.max(1, Math.min(next, prev)));
    setTotalCount((prev) => Math.max(2, Math.min(next, prev)));
  };

  const solvedLayout = useMemo(() => {
    if (!activeRecipe) {
      return {
        rows: customRows, cols: customCols, cells: new Array<FlowerPlantCell | null>(customRows * customCols).fill(null),
        obstacles: customObstacles, boundaryMode, usedA: 0, usedB: 0, unusedA: 0, unusedB: 0,
      };
    }
    return solveOptimalFlowerLayout({
      family: activeRecipe.family, parentA: activeRecipe.parentA, parentB: activeRecipe.parentB, targetColor: activeRecipe.result,
      spaceMode, rows: customRows, cols: customCols, obstacles: customObstacles, boundaryMode,
      quantityMode: effectiveQuantityMode, countA: deferredCountA, countB: deferredCountB, totalCount: deferredTotalCount,
      strictNoByproduct, objective, effectiveRate,
    });
  }, [activeRecipe, spaceMode, customRows, customCols, customObstacles, boundaryMode, effectiveQuantityMode, deferredCountA, deferredCountB, deferredTotalCount, strictNoByproduct, objective, effectiveRate]);

  const displayRows = spaceMode === 'unbounded' ? solvedLayout.rows : customRows;
  const displayCols = spaceMode === 'unbounded' ? solvedLayout.cols : customCols;
  const displayObstacles = spaceMode === 'unbounded' ? solvedLayout.obstacles : customObstacles;
  const displayBoundary: BoundaryMode = spaceMode === 'unbounded' ? 'open_grass' : boundaryMode;
  const isManualOverride = spaceMode === 'custom' && manualCells !== null && manualCells.length === customRows * customCols;
  const displayCells = isManualOverride ? manualCells : solvedLayout.cells;

  const evaluation = useMemo(
    () => evaluateGarden(displayRows, displayCols, displayCells, { obstacles: displayObstacles, boundaryMode: displayBoundary, targetFamily: activeRecipe?.family, targetColor: activeRecipe?.result }),
    [displayRows, displayCols, displayCells, displayObstacles, displayBoundary, activeRecipe],
  );
  const yieldEstimate = useMemo(
    () => estimateYieldDistribution(displayRows, displayCols, displayCells, {
      obstacles: displayObstacles, boundaryMode: displayBoundary, targetFamily: activeRecipe?.family, targetColor: activeRecipe?.result,
      baseRate: baseRatePct / 100, guestWaterCount, npcWaterCount,
    }),
    [displayRows, displayCols, displayCells, displayObstacles, displayBoundary, activeRecipe, baseRatePct, guestWaterCount, npcWaterCount],
  );

  const handleResizeCustomGarden = (nextRows: number, nextCols: number) => {
    const r = Math.max(CUSTOM_GARDEN_MIN_SIZE, Math.min(CUSTOM_GARDEN_MAX_SIZE, nextRows));
    const c = Math.max(CUSTOM_GARDEN_MIN_SIZE, Math.min(CUSTOM_GARDEN_MAX_SIZE, nextCols));
    setCustomObstacles((prev) => {
      const next = new Array<boolean>(r * c).fill(false);
      for (let y = 0; y < Math.min(r, customRows); y++) {
        for (let x = 0; x < Math.min(c, customCols); x++) next[y * c + x] = prev[y * customCols + x] ?? false;
      }
      return next;
    });
    setCustomRows(r); setCustomCols(c); setManualCells(null);
  };

  const handleEnterCustomFromSolved = () => {
    const targetR = Math.max(5, Math.min(CUSTOM_GARDEN_MAX_SIZE, solvedLayout.rows + 2));
    const targetC = Math.max(5, Math.min(CUSTOM_GARDEN_MAX_SIZE, solvedLayout.cols + 2));
    setCustomRows(targetR); setCustomCols(targetC);
    setCustomObstacles(new Array<boolean>(targetR * targetC).fill(false));
    setBoundaryMode('open_grass'); setCustomTool('obstacle'); setManualCells(null); setSpaceMode('custom');
  };

  const applyCustomCellAction = (index: number, isRightClick = false) => {
    if (spaceMode !== 'custom') return;
    if (customTool === 'obstacle') {
      const nextBlocked = !isRightClick;
      setCustomObstacles((prev) => (prev[index] === nextBlocked ? prev : prev.map((v, i) => (i === index ? nextBlocked : v))));
      setManualCells(null);
      return;
    }
    if (customObstacles[index]) {
      if (isRightClick) setCustomObstacles((prev) => prev.map((v, i) => (i === index ? false : v)));
      return;
    }
    setManualCells((prev) => {
      const base = prev && prev.length === customRows * customCols ? prev : [...solvedLayout.cells];
      const nextVal: FlowerPlantCell | null = isRightClick || brushColor === null ? null : { family: simFamily, color: brushColor };
      const curr = base[index];
      if ((curr === null && nextVal === null) || (curr && nextVal && curr.family === nextVal.family && curr.color === nextVal.color)) return prev;
      const copy = [...base];
      copy[index] = nextVal;
      return copy;
    });
  };

  const handleSelectSimRecipe = (recipe: FlowerRecipe) => {
    setSimFamily(recipe.family); setActiveRecipeId(recipe.id); setBrushColor(recipe.parentA); setManualCells(null);
  };
  const handleSimulateRecipe = (recipe: FlowerRecipe) => { handleSelectSimRecipe(recipe); setDetailColor(null); setTab('simulator'); };
  const toggleOwned = (family: FlowerFamilyId, color: FlowerColorId) => setOwned((prev) => toggleSetValue(prev, flowerKey(family, color)));
  const setFamilyOwnedAll = (family: FlowerFamilyId, selectAll: boolean) => {
    setOwned((prev) => {
      const next = new Set(prev);
      for (const tier of getFamilyColorTiers(family)) {
        const key = flowerKey(family, tier.color);
        if (selectAll || tier.generation === 0) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const totalCatalogColors = useMemo(() => FLOWER_FAMILIES.reduce((sum, fam) => sum + getFamilyColorTiers(fam.id).length, 0), []);
  const nextUnlockables = useMemo(() => getNextUnlockableRecipes(owned), [owned]);
  const selectedTargetOwned = owned.has(flowerKey(selectedFamily, selectedTargetColor));

  const showHalo = spaceMode === 'unbounded';
  const gridRows = showHalo ? displayRows + 2 : displayRows;
  const gridCols = showHalo ? displayCols + 2 : displayCols;
  const compactText = gridCols >= 8;
  const denseGrid = gridCols >= 13;
  const needsScroll = gridCols >= 15;
  const unitShort = t('flowerWorkbench.unitPlantShort');

  const renderCountSlider = (label: ReactNode, ariaLabel: string, value: number, min: number, onUpdate: (next: number) => void) => (
    <WorkbenchRangeField
      label={label}
      value={value}
      min={min}
      max={maxFlowerCount}
      onChange={(next) => { onUpdate(next); setManualCells(null); }}
      valueDisplay={
        <>
          <WorkbenchNumberInput value={value} min={min} max={maxFlowerCount} ariaLabel={ariaLabel} onCommit={(next) => { onUpdate(next); setManualCells(null); }} />
          {unitShort && <span className="font-sans font-medium text-text-secondary">{unitShort}</span>}
        </>
      }
    />
  );

  if (!open) return null;

  return (
    <WorkbenchModalFrame
      open={open}
      onClose={onClose}
      onEscape={detailColor ? () => setDetailColor(null) : onClose}
      title={t('flowerWorkbench.title')}
      subtitle={t('flowerWorkbench.subtitle')}
      icon={Flower2}
      closeAriaLabel={t('flowerWorkbench.closeAria')}
      saveFailed={saveFailed || maxCountSaveFailed}
      activeTab={tab}
      onTabChange={(next) => { setDetailColor(null); setTab(next); }}
      tabs={[
        { id: 'recipes', label: t('flowerWorkbench.tabRecipes'), icon: BookOpen },
        { id: 'simulator', label: t('flowerWorkbench.tabSimulator'), icon: Grid3X3 },
        { id: 'collection', label: t('flowerWorkbench.tabCollection'), badge: `${owned.size}/${totalCatalogColors}`, icon: Sparkles },
      ]}
    >
      {detailColor ? (
        <div key={flowerKey(selectedFamily, detailColor)} className="space-y-4">
          <HandbookBack onBack={() => setDetailColor(null)} />
          <FlowerHandbookDetail
            family={selectedFamily}
            color={detailColor}
            owned={owned.has(flowerKey(selectedFamily, detailColor))}
            onToggle={() => toggleOwned(selectedFamily, detailColor)}
            onFlower={setDetailColor}
            onSimulate={handleSimulateRecipe}
            onNeighbor={onJumpToNeighbor}
            onStarsea={onJumpToStarsea}
          />
          <HandbookSection title={t('flowerWorkbench.breedingTreeTitle')}>
            <BreedingTreeView node={buildBreedingTree(selectedFamily, detailColor)} owned={owned} onSimulateRecipe={handleSimulateRecipe} />
          </HandbookSection>
        </div>
      ) : (
        <>
          {tab === 'recipes' && (
            <div className="space-y-4">
              <WorkbenchPanel>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <WorkbenchPillGroup
                    size="md"
                    value={category}
                    onChange={(catId) => {
                      setCategory(catId);
                      const list = catId === 'all' ? FLOWER_FAMILIES : FLOWER_FAMILIES.filter((f) => f.category === catId);
                      if (list.length > 0 && !list.some((f) => f.id === selectedFamily)) handleSelectFamily(list[0].id);
                    }}
                    options={FLOWER_CATEGORIES.map((cat) => ({ id: cat.id, label: getFlowerCategoryLabel(cat.id) }))}
                  />
                  <span className="text-xs text-text-secondary">{t('flowerWorkbench.familyCountHint', { count: filteredFamilies.length })}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <HandbookSearch
                    value={query}
                    onChange={(value) => {
                      setQuery(value);
                      const match = filteredFamilies.find(({ id }) =>
                        getFamilyColorTiers(id).some(({ color }) => matchesHandbookQuery(value, getFamilyName(id), flowerPinyin[id], getFlowerIconName(id, color), getFlowerDisplayName(id, color))),
                      );
                      if (match && value.trim()) handleSelectFamily(match.id);
                    }}
                  />
                  <HandbookLayoutToggle value={layout} onChange={setLayout} />
                </div>

                <HandbookChoice
                  value={progressFilter}
                  onChange={setProgressFilter}
                  label={t('handbook.progress')}
                  options={(['all', 'missing', 'owned'] as const).map((id) => ({ id, label: t(`handbook.labels.${id}`) }))}
                />

                <div className="flex flex-wrap gap-2">
                  {visibleFamilies.map((fam) => {
                    const active = fam.id === selectedFamily;
                    const tiers = getFamilyColorTiers(fam.id);
                    const famOwned = tiers.filter((item) => owned.has(flowerKey(fam.id, item.color))).length;
                    return (
                      <button
                        key={fam.id}
                        type="button"
                        onClick={() => handleSelectFamily(fam.id)}
                        className={clsx(
                          'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-semibold transition-all',
                          active ? clsx(handbookSelected, 'shadow-xs') : 'border-border bg-bg-secondary text-text-primary hover:border-accent/45 hover:bg-bg-hover',
                        )}
                      >
                        {tiers[0] && <HandbookItemIcon name={getFlowerIconName(fam.id, tiers[0].color)} size={24} />}
                        <span>{getFamilyName(fam.id)}</span>
                        <span className={clsx('rounded-full px-2 py-0.5 text-xs font-medium tabular-nums', active ? 'bg-accent/10 text-text-primary' : famOwned === tiers.length ? 'bg-success/15 text-text-primary' : 'bg-bg-tertiary text-text-secondary')}>
                          {famOwned}/{tiers.length}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </WorkbenchPanel>

              <HandbookSection title={t('handbook.flowerVarieties')}>
                <button
                  type="button"
                  className={handbookControl}
                  disabled={!visibleColors.length}
                  onClick={() =>
                    setOwned((previous) => {
                      const next = new Set(previous);
                      const keys = visibleColors.map(({ color }) => flowerKey(selectedFamily, color));
                      const mark = keys.some((key) => !previous.has(key));
                      for (const key of keys) { if (mark) next.add(key); else next.delete(key); }
                      return next;
                    })
                  }
                >
                  {t(visibleColors.every(({ color }) => owned.has(flowerKey(selectedFamily, color))) ? 'handbook.unmarkAll' : 'handbook.markAll')}
                </button>
                {(['common', 'blue', 'purple', 'gold'] as const).map((quality) => {
                  const colors = visibleColors.filter(({ color, generation }) => qualityOf(color, generation) === quality);
                  if (!colors.length) return null;
                  return (
                    <div key={quality} className="space-y-2">
                      <h4 className="text-sm font-semibold text-text-primary">{t(`handbook.labels.${quality}`)}</h4>
                      <div className={layout === 'grid' ? handbookGrid : 'space-y-2'}>
                        {colors.map(({ color, generation }) => {
                          const name = getFlowerDisplayName(selectedFamily, color);
                          const info = getFlowerDetails(selectedFamily, color);
                          const recipe = familyRecipes.find((entry) => entry.result === color);
                          const source = info?.seed?.shops?.[0]?.name ?? info?.acquisition[0]?.name;
                          return (
                            <HandbookCard
                              key={color}
                              name={name}
                              icon={getFlowerIconName(selectedFamily, color)}
                              layout={layout}
                              subtitle={source ?? (recipe ? [recipe.parentA, recipe.parentB].map((parent) => getColorName(selectedFamily, parent)).join(' + ') : generation ? t('handbook.pendingFormula') : t('flowerWorkbench.genBase'))}
                              onOpen={() => { setSelectedTargetColor(color); setDetailColor(color); }}
                              mark={{ checked: owned.has(flowerKey(selectedFamily, color)), label: `${t('handbook.markOwned')} · ${name}`, onToggle: () => toggleOwned(selectedFamily, color) }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {!visibleColors.length && <p className="text-sm text-text-secondary">{t('handbook.noResults')}</p>}
              </HandbookSection>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-5">
                  <WorkbenchPanel
                    title={t('flowerWorkbench.selectTargetTitle', { family: getFamilyName(selectedFamily) })}
                    headerRight={<span className="rounded-full bg-bg-tertiary px-2.5 py-0.5 text-xs font-medium text-text-secondary">{t('flowerWorkbench.totalColors', { count: familyTiers.length })}</span>}
                  >
                    <div className="grid grid-cols-2 gap-2">
                      {familyTiers.map(({ color, generation }) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setSelectedTargetColor(color)}
                          className={clsx(
                            'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all',
                            selectedTargetColor === color ? 'border-accent bg-accent/10 ring-2 ring-accent/30' : 'border-border bg-bg-secondary hover:border-accent/40 hover:bg-bg-hover',
                          )}
                        >
                          <ColorChip family={selectedFamily} color={color} size="sm" />
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-xs font-medium text-text-secondary">
                              {generation === 0 ? t('flowerWorkbench.genBase') : t('flowerWorkbench.genN', { n: generation })}
                            </span>
                            {owned.has(flowerKey(selectedFamily, color)) && <Check className="h-3.5 w-3.5 text-success" />}
                          </div>
                        </button>
                      ))}
                    </div>
                  </WorkbenchPanel>

                  <WorkbenchPanel
                    title={t('flowerWorkbench.allFamilyRecipes')}
                    headerRight={<span className="text-xs text-text-secondary">{t('flowerWorkbench.formulaCount', { count: familyRecipes.length })}</span>}
                  >
                    <div className="space-y-2.5">
                      {!familyRecipes.length && <p className="text-sm text-text-secondary">{t('handbook.pendingFormula')}</p>}
                      {familyRecipes.map((recipe) => (
                        <div key={recipe.id} className="flex items-center justify-between gap-2.5 rounded-xl border border-border/70 bg-bg-secondary/80 px-3.5 py-2.5">
                          <FlowerFormula recipe={recipe} onFlower={(color) => { setSelectedTargetColor(color); setDetailColor(color); }} />
                          <WorkbenchActionButton onClick={() => handleSimulateRecipe(recipe)} tone="accent">{t('flowerWorkbench.layoutShort')}</WorkbenchActionButton>
                        </div>
                      ))}
                    </div>
                  </WorkbenchPanel>
                </div>

                <div className="space-y-4 lg:col-span-7">
                  <WorkbenchPanel
                    title={
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-text-primary">{t('flowerWorkbench.breedingTreeTitle')}</h3>
                        <span className="text-text-secondary">·</span>
                        <span className="text-base font-semibold text-text-primary">{getFlowerDisplayName(selectedFamily, selectedTargetColor)}</span>
                      </div>
                    }
                    headerRight={
                      <button
                        type="button"
                        onClick={() => toggleOwned(selectedFamily, selectedTargetColor)}
                        className={clsx(
                          'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                          selectedTargetOwned ? 'border-success/50 bg-success/15 text-text-primary hover:bg-success/20' : 'border-border bg-bg-secondary text-text-secondary hover:border-accent/40 hover:text-text-primary',
                        )}
                      >
                        <Check className="h-3.5 w-3.5" />
                        {selectedTargetOwned ? t('flowerWorkbench.markedOwned') : t('flowerWorkbench.markOwned')}
                      </button>
                    }
                  >
                    <div className="border-t border-border/70 pt-3.5">
                      <BreedingTreeView node={breedingTree} owned={owned} onSimulateRecipe={handleSimulateRecipe} />
                    </div>
                  </WorkbenchPanel>

                  <WorkbenchPanel icon={Droplets} title={t('flowerWorkbench.waterBonusTitle')}>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {([
                        ['guest', t('flowerWorkbench.friendWater'), WATER_BONUS_INFO.guest],
                        ['npc', t('flowerWorkbench.npcWater'), WATER_BONUS_INFO.npc],
                      ] as const).map(([kind, label, list]) => (
                        <div key={kind} className="space-y-2 rounded-xl border border-border/70 bg-bg-secondary/75 p-3.5">
                          <p className="text-sm font-semibold text-text-primary">{label}</p>
                          <div className="grid grid-cols-4 gap-1.5">
                            {list.map((entry) => (
                              <div key={entry.count} className="rounded-lg border border-border/60 bg-bg-primary px-2 py-1.5 text-center">
                                <div className="text-xs text-text-secondary">{t('flowerWorkbench.waterCount', { count: entry.count })}</div>
                                <div className="text-sm font-bold text-text-primary tabular-nums">+{entry.percent}%</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </WorkbenchPanel>
                </div>
              </div>
            </div>
          )}

          {tab === 'simulator' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <WorkbenchPanel>
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-text-primary">{t('flowerWorkbench.spaceModeLabel')}</span>
                      <WorkbenchPillGroup
                        variant="segment"
                        value={spaceMode}
                        onChange={(next) => { setSpaceMode(next); setManualCells(null); }}
                        options={[
                          { id: 'unbounded', label: t('flowerWorkbench.spaceUnbounded'), icon: Maximize2 },
                          { id: 'custom', label: t('flowerWorkbench.spaceCustom'), icon: Grid3X3 },
                        ]}
                      />
                    </div>

                    {spaceMode === 'unbounded' ? (
                      <WorkbenchActionButton onClick={handleEnterCustomFromSolved} icon={SlidersHorizontal} tone="accent">
                        {t('flowerWorkbench.toCustomEdit')}
                      </WorkbenchActionButton>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isManualOverride && (
                          <WorkbenchActionButton onClick={() => setManualCells(null)} icon={Wand2} tone="accent">
                            {t('flowerWorkbench.reSolveBtn')}
                          </WorkbenchActionButton>
                        )}
                        <WorkbenchActionButton onClick={() => { setCustomObstacles(new Array<boolean>(customRows * customCols).fill(false)); setManualCells(null); }} icon={RotateCcw}>
                          {t('flowerWorkbench.clearObstacles')}
                        </WorkbenchActionButton>
                        <WorkbenchActionButton onClick={() => { setCustomTool('plant'); setManualCells(new Array<FlowerPlantCell | null>(customRows * customCols).fill(null)); }} icon={Trash2} tone="danger">
                          {t('flowerWorkbench.clearGarden')}
                        </WorkbenchActionButton>
                      </div>
                    )}
                  </div>

                  {spaceMode === 'unbounded' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/8 px-3 py-2 text-xs text-text-secondary">
                      <span>{t('flowerWorkbench.unboundedBanner')}</span>
                      <span className="shrink-0 rounded-md border border-border/60 bg-bg-primary px-2 py-0.5 font-mono font-semibold text-text-primary">
                        {t('flowerWorkbench.compactSize', { rows: evaluation.boundingBoxRows || displayRows, cols: evaluation.boundingBoxCols || displayCols })}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/60 pt-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-text-secondary">{t('flowerWorkbench.gardenSize')}</span>
                        {GARDEN_SIZE_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => handleResizeCustomGarden(preset.rows, preset.cols)}
                            className={clsx('rounded-lg border px-2 py-1 font-semibold transition-colors', customRows === preset.rows && customCols === preset.cols ? handbookSelected : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary')}
                          >
                            {preset.label}
                          </button>
                        ))}
                        <select value={customRows} onChange={(e) => handleResizeCustomGarden(Number(e.target.value), customCols)} className="rounded-lg border border-border bg-bg-secondary px-2 py-1 text-xs text-text-primary">
                          {CUSTOM_GARDEN_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{t('flowerWorkbench.rowsN', { n })}</option>)}
                        </select>
                        <span className="font-semibold text-text-secondary">×</span>
                        <select value={customCols} onChange={(e) => handleResizeCustomGarden(customRows, Number(e.target.value))} className="rounded-lg border border-border bg-bg-secondary px-2 py-1 text-xs text-text-primary">
                          {CUSTOM_GARDEN_SIZE_OPTIONS.map((n) => <option key={n} value={n}>{t('flowerWorkbench.colsN', { n })}</option>)}
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <WorkbenchPillGroup
                          variant="segment"
                          size="xs"
                          value={boundaryMode}
                          onChange={(next) => { setBoundaryMode(next); setManualCells(null); }}
                          options={[
                            { id: 'open_grass', label: t('flowerWorkbench.boundaryOpenGrass'), title: t('flowerWorkbench.boundaryOpenHint') },
                            { id: 'walled', label: t('flowerWorkbench.boundaryWalled'), title: t('flowerWorkbench.boundaryWalledHint') },
                          ]}
                        />
                        <WorkbenchPillGroup
                          variant="segment"
                          size="xs"
                          value={customTool}
                          onChange={setCustomTool}
                          options={[
                            { id: 'obstacle', label: t('flowerWorkbench.obstacleTool'), icon: Ban },
                            { id: 'plant', label: t('flowerWorkbench.plantTool'), icon: Flower2 },
                          ]}
                        />
                      </div>
                    </div>
                  )}
                </WorkbenchPanel>

                <WorkbenchPanel className="select-none sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                    <span>{spaceMode === 'unbounded' || boundaryMode === 'open_grass' ? t('flowerWorkbench.boundaryOpenHint') : t('flowerWorkbench.boundaryWalledHint')}</span>
                    <div className="flex items-center gap-2">
                      {isManualOverride && <span className="rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-text-primary">{t('flowerWorkbench.manualEditedBadge')}</span>}
                      {evaluation.boundingBoxRows > 0 && <span className="font-mono text-text-secondary">{t('flowerWorkbench.compactSize', { rows: evaluation.boundingBoxRows, cols: evaluation.boundingBoxCols })}</span>}
                    </div>
                  </div>

                  <div className="overflow-x-auto pb-1">
                    <div
                      className={clsx('mx-auto rounded-2xl transition-colors', denseGrid ? 'p-2' : 'p-2.5', spaceMode === 'custom' && boundaryMode === 'walled' ? 'border-2 border-text-muted/45 bg-bg-secondary/40' : 'border-2 border-dashed border-success/40 bg-success/5')}
                      style={{ maxWidth: needsScroll ? undefined : `${Math.min(gridCols * 72 + 24, 640)}px`, minWidth: needsScroll ? `${gridCols * 38 + 20}px` : undefined }}
                    >
                      <div className={clsx('grid', denseGrid ? 'gap-1' : 'gap-1.5')} style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
                        {Array.from({ length: gridRows * gridCols }, (_, renderIdx) => {
                          const rr = Math.floor(renderIdx / gridCols);
                          const rc = renderIdx % gridCols;
                          if (showHalo && (rr === 0 || rr === gridRows - 1 || rc === 0 || rc === gridCols - 1)) {
                            return (
                              <div key={`halo-${renderIdx}`} className={clsx('flex aspect-square items-center justify-center border border-dashed border-success/35 bg-success/8 text-[10px] font-medium text-text-primary', denseGrid ? 'rounded-md' : 'rounded-lg')} title={t('flowerWorkbench.boundaryOpenHint')}>
                                {!denseGrid && t('flowerWorkbench.grassMarginBadge')}
                              </div>
                            );
                          }
                          const idx = (showHalo ? rr - 1 : rr) * displayCols + (showHalo ? rc - 1 : rc);
                          const isObstacle = Boolean(displayObstacles[idx]);
                          const cell = isObstacle ? null : displayCells[idx];
                          const info = evaluation.perCell[idx];
                          const sw = cell ? COLOR_SWATCHES[cell.color] : null;
                          const cellTitle = isObstacle
                            ? t('flowerWorkbench.obstacleCellTooltip')
                            : cell
                              ? info?.blocked
                                ? t('flowerWorkbench.cellBlockedTooltip', { name: getFlowerDisplayName(cell.family, cell.color) })
                                : t('flowerWorkbench.cellActiveTooltip', {
                                    name: getFlowerDisplayName(cell.family, cell.color),
                                    target: info?.targetJudgments ?? 0,
                                    byproduct: (info?.byproductJudgments ?? 0) > 0 ? t('flowerWorkbench.cellByproductSuffix', { count: info?.byproductJudgments ?? 0 }) : '',
                                  })
                              : t('flowerWorkbench.emptyCellTooltip');

                          return (
                            <button
                              key={idx}
                              type="button"
                              disabled={spaceMode === 'unbounded'}
                              title={cellTitle}
                              onMouseDown={(e) => { if (spaceMode === 'custom') { e.preventDefault(); setIsPainting(true); applyCustomCellAction(idx, e.button === 2); } }}
                              onMouseEnter={(e) => { if (spaceMode === 'custom' && isPainting) applyCustomCellAction(idx, (e.buttons & 2) !== 0); }}
                              onContextMenu={(e) => { if (spaceMode === 'custom') { e.preventDefault(); applyCustomCellAction(idx, true); } }}
                              className={clsx(
                                'relative flex aspect-square flex-col items-center justify-center text-center transition-all',
                                denseGrid ? 'rounded-md border p-0.5' : 'rounded-xl border-2 p-1',
                                isObstacle ? 'border-text-muted/40 bg-bg-tertiary text-text-secondary'
                                  : cell ? (info?.blocked ? 'border-error ring-2 ring-error/45' : 'border-black/15 shadow-xs')
                                    : 'border-dashed border-border bg-bg-secondary/65',
                                spaceMode === 'custom' && 'cursor-pointer hover:border-accent/60',
                              )}
                              style={
                                isObstacle
                                  ? { backgroundImage: 'repeating-linear-gradient(135deg, transparent, transparent 6px, rgba(128,128,128,0.16) 6px, rgba(128,128,128,0.16) 12px)' }
                                  : sw ? { background: sw.accent ? `linear-gradient(135deg, ${sw.bg} 55%, ${sw.accent} 100%)` : sw.bg } : undefined
                              }
                            >
                              {isObstacle ? (
                                <>
                                  <Ban className="h-3.5 w-3.5 opacity-75" />
                                  {!compactText && <span className="mt-0.5 text-[10px] font-semibold">{t('flowerWorkbench.obstacleBadge')}</span>}
                                </>
                              ) : cell ? (
                                <>
                                  <span className={clsx('max-w-full truncate rounded bg-bg-primary px-0.5 font-bold leading-tight text-text-primary', denseGrid ? 'text-[9px]' : compactText ? 'text-[10px]' : 'text-xs')}>
                                    {getColorName(cell.family, cell.color)}
                                  </span>
                                  {info?.blocked ? (
                                    <span className={clsx('mt-0.5 rounded border border-error bg-bg-primary px-1 py-0.5 font-semibold leading-none text-text-primary', denseGrid ? 'text-[8px]' : 'text-[10px]')}>
                                      {t('flowerWorkbench.blockedBadge')}
                                    </span>
                                  ) : (
                                    <span className={clsx('mt-0.5 inline-flex items-center gap-0.5 rounded bg-bg-primary px-1 py-0.5 font-mono font-semibold leading-none text-text-primary', denseGrid ? 'text-[8px]' : 'text-[10px]')}>
                                      ×{info?.targetJudgments ?? 0}
                                      {(info?.byproductJudgments ?? 0) > 0 && <span>+{info?.byproductJudgments}</span>}
                                    </span>
                                  )}
                                </>
                              ) : !denseGrid && (
                                <span className={clsx('font-medium text-text-secondary', compactText ? 'text-[10px]' : 'text-xs')}>
                                  {t('flowerWorkbench.emptyBadge')}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <p className="text-center text-xs text-text-secondary">
                    {spaceMode === 'unbounded' ? t('flowerWorkbench.paintHintUnbounded') : customTool === 'obstacle' ? t('flowerWorkbench.paintHintObstacle') : t('flowerWorkbench.paintHintFlower')}
                  </p>

                  {!isManualOverride && solvedLayout.unusedA + solvedLayout.unusedB > 0 && (
                    <WorkbenchNotice tone="warning">
                      {t('flowerWorkbench.unusedFlowersHint', { used: solvedLayout.usedA + solvedLayout.usedB, unused: solvedLayout.unusedA + solvedLayout.unusedB })}
                    </WorkbenchNotice>
                  )}
                </WorkbenchPanel>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <WorkbenchStatTile label={t('flowerWorkbench.targetJudgments')} value={evaluation.targetJudgments} />
                  <WorkbenchStatTile label={t('flowerWorkbench.byproductJudgments')} value={evaluation.byproductJudgments} tone={evaluation.byproductJudgments > 0 ? 'warning' : 'success'} />
                  <WorkbenchStatTile label={t('flowerWorkbench.plantedAndSlots')} value={<>{evaluation.plantedCount} <span className="text-sm font-medium text-text-secondary">/ {evaluation.activeSpawnSlots}</span></>} />
                  <WorkbenchStatTile label={t('flowerWorkbench.blockedCount')} value={evaluation.blockedCount} tone={evaluation.blockedCount > 0 ? 'error' : 'success'} />
                </div>

                <WorkbenchPanel
                  icon={BarChart3}
                  title={t('flowerWorkbench.probPanelTitle')}
                  headerRight={
                    <span className="rounded-lg bg-accent/12 px-2.5 py-1 text-xs font-semibold text-text-primary tabular-nums">
                      {t('flowerWorkbench.effectiveRateLabel')}：{(yieldEstimate.effectiveRate * 100).toFixed(1)}%
                    </span>
                  }
                >
                  <WorkbenchNotice tone="info">{t('flowerWorkbench.probDisclaimer')}</WorkbenchNotice>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {([
                      ['guest', t('flowerWorkbench.friendWater'), guestWaterCount, setGuestWaterCount],
                      ['npc', t('flowerWorkbench.npcWater'), npcWaterCount, setNpcWaterCount],
                    ] as const).map(([kind, label, val, setter]) => (
                      <div key={kind} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-text-secondary">{label}</span>
                          <span className="font-semibold text-text-primary tabular-nums">+{getWaterBonusPct(kind, val)}%</span>
                        </div>
                        <div className="grid grid-cols-5 gap-1">
                          {[0, 1, 2, 3, 4].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setter(n)}
                              className={clsx('rounded-lg border py-1 text-xs font-semibold tabular-nums transition-colors', val === n ? handbookSelected : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover')}
                            >
                              {n === 0 ? '0' : t('flowerWorkbench.waterCount', { count: n })}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <WorkbenchRangeField label={t('flowerWorkbench.baseRateLabel')} valueDisplay={`${baseRatePct}%`} value={baseRatePct} min={2} max={25} onChange={setBaseRatePct} />

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <WorkbenchStatTile surface="secondary" label={t('flowerWorkbench.expectedDailyYield')} value={t('flowerWorkbench.expectedUnit', { value: yieldEstimate.expectedTargetYield.toFixed(2) })} />
                    <WorkbenchStatTile surface="secondary" label={t('flowerWorkbench.atLeastOneProb')} value={`${(yieldEstimate.atLeastOneProb * 100).toFixed(1)}%`} />
                    <WorkbenchStatTile surface="secondary" label={t('flowerWorkbench.collisionLossLabel')} value={t('flowerWorkbench.collisionLossValue', { value: yieldEstimate.collisionLoss.toFixed(2) })} tone={yieldEstimate.collisionLoss >= 0.15 ? 'warning' : 'default'} />
                  </div>

                  <div className="space-y-2 pt-1">
                    <p className="text-xs font-semibold text-text-secondary">{t('flowerWorkbench.distributionChartTitle')}</p>
                    <div className="space-y-1.5">
                      {yieldEstimate.distribution.map((bin) => {
                        const pct = Math.max(0, Math.min(100, bin.prob * 100));
                        return (
                          <div key={bin.label} className="flex items-center gap-2.5 text-xs">
                            <span className="w-12 shrink-0 text-right font-medium text-text-secondary tabular-nums">{t('flowerWorkbench.distributionBinLabel', { label: bin.label })}</span>
                            <div className="h-3.5 flex-1 overflow-hidden rounded-md bg-bg-tertiary">
                              <div className={clsx('h-full rounded-md transition-all duration-200', bin.count === 0 ? 'bg-text-muted/45' : 'bg-accent')} style={{ width: `${Math.max(pct > 0.2 ? 1.5 : 0, pct)}%` }} />
                            </div>
                            <span className="w-12 shrink-0 font-mono font-semibold text-text-primary tabular-nums">{pct.toFixed(1)}%</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </WorkbenchPanel>

                {evaluation.outcomeCounts.length > 0 && (
                  <WorkbenchPanel title={t('flowerWorkbench.outcomesTitle')}>
                    <div className="flex flex-wrap gap-2">
                      {evaluation.outcomeCounts.map((item) => (
                        <div key={flowerKey(item.family, item.color)} className={clsx('inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs', item.isTarget ? 'border-accent/45 bg-accent/10' : 'border-warning/40 bg-warning/10')}>
                          <ColorChip family={item.family} color={item.color} size="sm" showFamily />
                          <span className={clsx('rounded px-1.5 py-0.5 text-[10px] font-semibold', item.isTarget ? handbookSelected : 'bg-warning/20 text-text-primary')}>
                            {item.isTarget ? t('flowerWorkbench.targetTag') : t('flowerWorkbench.byproductTag')}
                          </span>
                          <span className="font-mono font-bold text-text-primary tabular-nums">{t('flowerWorkbench.judgmentsCount', { count: item.judgments })}</span>
                        </div>
                      ))}
                    </div>
                  </WorkbenchPanel>
                )}
              </div>

              <div className="space-y-4 lg:col-span-5">
                <WorkbenchPanel
                  icon={Wand2}
                  title={t('flowerWorkbench.targetRecipeTitle')}
                  headerRight={
                    <select
                      value={simFamily}
                      onChange={(e) => {
                        const fam = e.target.value as FlowerFamilyId;
                        setSimFamily(fam);
                        const firstRecipe = getFamilyRecipes(fam)[0];
                        if (firstRecipe) { setActiveRecipeId(firstRecipe.id); setBrushColor(firstRecipe.parentA); }
                        setManualCells(null);
                      }}
                      className="rounded-lg border border-border bg-bg-secondary px-2.5 py-1 text-xs font-semibold text-text-primary"
                    >
                      {FLOWER_FAMILIES.map((f) => <option key={f.id} value={f.id}>{getFamilyName(f.id)}</option>)}
                    </select>
                  }
                >
                  <div className="space-y-2">
                    {!simRecipes.length && <p className="text-sm text-text-secondary">{t('handbook.pendingFormula')}</p>}
                    {simRecipes.map((recipe) => {
                      const active = activeRecipe?.id === recipe.id;
                      return (
                        <button
                          key={recipe.id}
                          type="button"
                          onClick={() => handleSelectSimRecipe(recipe)}
                          className={clsx('flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all', active ? 'border-accent bg-accent/12 ring-1 ring-accent/35' : 'border-border bg-bg-secondary/75 hover:border-accent/45 hover:bg-bg-hover')}
                        >
                          <RecipeChipsRow recipe={recipe} />
                          {active && <Check className="h-4 w-4 shrink-0 text-accent" />}
                        </button>
                      );
                    })}
                  </div>
                </WorkbenchPanel>

                {activeRecipe && (
                  <WorkbenchPanel
                    icon={SlidersHorizontal}
                    title={t('flowerWorkbench.quantityConstraintTitle')}
                    headerRight={
                      effectiveQuantityMode !== 'unlimited' && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-text-secondary" title={t('flowerWorkbench.quantityLimitHint', { min: MIN_MAX_FLOWER_COUNT, max: MAX_MAX_FLOWER_COUNT })}>
                          <span className="font-medium">{t('flowerWorkbench.quantityLimitLabel')}</span>
                          <WorkbenchNumberInput value={maxFlowerCount} min={MIN_MAX_FLOWER_COUNT} max={MAX_MAX_FLOWER_COUNT} ariaLabel={t('flowerWorkbench.quantityLimitLabel')} onDraftChange={setMaxFlowerCount} onCommit={handleCommitMaxFlowerCount} width="md" />
                          {unitShort && <span>{unitShort}</span>}
                        </label>
                      )
                    }
                  >
                    <WorkbenchPillGroup
                      value={effectiveQuantityMode}
                      onChange={(next) => { setQuantityMode(next); setManualCells(null); }}
                      options={[
                        { id: 'fixed_pair', label: isSelfCross ? t('flowerWorkbench.qtyModeFixedSingle') : t('flowerWorkbench.qtyModeFixedPair') },
                        ...(!isSelfCross ? [{ id: 'auto_split' as const, label: t('flowerWorkbench.qtyModeAutoSplit') }] : []),
                        ...(spaceMode === 'custom' ? [{ id: 'unlimited' as const, label: t('flowerWorkbench.qtyModeUnlimited') }] : []),
                      ]}
                    />

                    {effectiveQuantityMode === 'unlimited' ? (
                      <p className="rounded-xl border border-border/70 bg-bg-secondary/75 px-3 py-2.5 text-xs text-text-secondary">{t('flowerWorkbench.unlimitedCustomHint')}</p>
                    ) : effectiveQuantityMode === 'auto_split' && !isSelfCross ? (
                      <div className="space-y-3">
                        {renderCountSlider(t('flowerWorkbench.totalCountLabel'), t('flowerWorkbench.totalCountLabel'), effTotalCount, 2, setTotalCount)}
                        {solvedLayout.bestSplit && (
                          <div className="rounded-xl border border-accent/35 bg-accent/10 px-3 py-2 text-xs font-semibold text-text-primary">
                            {t('flowerWorkbench.recommendedSplit', {
                              nameA: getColorName(activeRecipe.family, activeRecipe.parentA), countA: solvedLayout.bestSplit.countA,
                              nameB: getColorName(activeRecipe.family, activeRecipe.parentB), countB: solvedLayout.bestSplit.countB,
                            })}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {([
                          [activeRecipe.parentA, effCountA, isSelfCross ? 2 : 1, setCountA],
                          ...(!isSelfCross ? [[activeRecipe.parentB, effCountB, 1, setCountB] as const] : []),
                        ] as const).map(([parentColor, val, min, setter], idx) => (
                          <div key={`${parentColor}-${idx}`}>
                            {renderCountSlider(
                              <>
                                <ColorChip family={activeRecipe.family} color={parentColor} size="sm" />
                                {t('flowerWorkbench.parentCountLabel', { name: getColorName(activeRecipe.family, parentColor) })}
                              </>,
                              t('flowerWorkbench.parentCountLabel', { name: getColorName(activeRecipe.family, parentColor) }),
                              val,
                              min,
                              setter,
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2.5 border-t border-border/60 pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-text-secondary">{t('flowerWorkbench.objectiveLabel')}</span>
                        <WorkbenchPillGroup
                          variant="segment"
                          size="xs"
                          value={objective}
                          onChange={(next) => { setObjective(next); setManualCells(null); }}
                          options={[
                            { id: 'max_judgments', label: t('flowerWorkbench.objectiveJudgments') },
                            { id: 'max_expected', label: t('flowerWorkbench.objectiveExpected') },
                          ]}
                        />
                      </div>

                      {!isSelfCross && (
                        <label className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-text-primary">
                          <input type="checkbox" checked={strictNoByproduct} onChange={(e) => { setStrictNoByproduct(e.target.checked); setManualCells(null); }} className="h-3.5 w-3.5 rounded accent-[var(--color-accent)]" />
                          <span>{t('flowerWorkbench.strictNoByproductLabel')}</span>
                        </label>
                      )}

                      {byproductRiskColors.length > 0 && (
                        <WorkbenchNotice tone="warning">
                          {t('flowerWorkbench.byproductRiskNotice', { colors: byproductRiskColors.map((c) => getColorName(activeRecipe.family, c)).join(' / ') })}
                        </WorkbenchNotice>
                      )}
                    </div>
                  </WorkbenchPanel>
                )}

                {spaceMode === 'custom' && (
                  <WorkbenchPanel title={t('flowerWorkbench.brushSectionTitle')} headerRight={<span className="text-xs text-text-secondary">{getFamilyName(simFamily)}</span>}>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setCustomTool('plant'); setBrushColor(null); }}
                        className={clsx('inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors', customTool === 'plant' && brushColor === null ? handbookSelected : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary')}
                      >
                        <Eraser className="h-3.5 w-3.5" />{t('flowerWorkbench.eraser')}
                      </button>
                      {simTiers.map(({ color }) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => { setCustomTool('plant'); setBrushColor(color); }}
                          className={clsx('rounded-full border-2 p-0.5 transition-all', customTool === 'plant' && brushColor === color ? 'scale-[1.03] border-accent ring-2 ring-accent/35' : 'border-transparent hover:border-border')}
                        >
                          <ColorChip family={simFamily} color={color} size="sm" />
                        </button>
                      ))}
                    </div>
                  </WorkbenchPanel>
                )}

                {evaluation.blockedCount > 0 && (
                  <WorkbenchNotice tone="error">{t('flowerWorkbench.blockedWarning', { count: evaluation.blockedCount })}</WorkbenchNotice>
                )}
              </div>
            </div>
          )}

          {tab === 'collection' && (
            <div className="space-y-4">
              <WorkbenchProgressBanner
                title={t('flowerWorkbench.collectionTitle')}
                description={t('flowerWorkbench.collectionDesc')}
                owned={owned.size}
                total={totalCatalogColors}
                actions={
                  <WorkbenchActionButton onClick={() => setOwned(new Set(getAllBaseFlowerKeys()))} icon={RotateCcw}>
                    {t('flowerWorkbench.resetToBase')}
                  </WorkbenchActionButton>
                }
              />

              <WorkbenchPanel tone="accent" icon={Sparkles} title={t('flowerWorkbench.nextUnlockablesTitle', { count: nextUnlockables.length })}>
                {nextUnlockables.length > 0 ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {nextUnlockables.map((recipe) => (
                      <div key={recipe.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-bg-primary px-4 py-3">
                        <RecipeChipsRow recipe={recipe} showFamilyPrefix />
                        <WorkbenchActionButton onClick={() => handleSimulateRecipe(recipe)} icon={Wand2} tone="accent">
                          {t('flowerWorkbench.goLayout')}
                        </WorkbenchActionButton>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-text-secondary">{t('flowerWorkbench.noNextUnlockables')}</p>
                )}
              </WorkbenchPanel>

              <div className="space-y-4">
                <WorkbenchPillGroup size="md" value={collectionCategory} onChange={setCollectionCategory} options={FLOWER_CATEGORIES.map((cat) => ({ id: cat.id, label: getFlowerCategoryLabel(cat.id) }))} />
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {collectionFamilies.map((fam) => {
                    const tiers = getFamilyColorTiers(fam.id);
                    const famOwned = tiers.filter((item) => owned.has(flowerKey(fam.id, item.color))).length;
                    const allOwned = famOwned === tiers.length;
                    return (
                      <WorkbenchCollectionCard
                        key={fam.id}
                        title={getFamilyName(fam.id)}
                        owned={famOwned}
                        total={tiers.length}
                        actionLabel={allOwned ? t('flowerWorkbench.keepBaseOnly') : t('flowerWorkbench.selectAllFamily')}
                        onToggleAll={() => setFamilyOwnedAll(fam.id, !allOwned)}
                      >
                        <div className="flex flex-wrap gap-2">
                          {tiers.map(({ color }) => (
                            <WorkbenchCheckChip key={color} checked={owned.has(flowerKey(fam.id, color))} onClick={() => toggleOwned(fam.id, color)}>
                              <ColorChip family={fam.id} color={color} size="sm" />
                            </WorkbenchCheckChip>
                          ))}
                        </div>
                      </WorkbenchCollectionCard>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </WorkbenchModalFrame>
  );
}
