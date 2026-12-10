import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { BookOpen, Check, ChefHat, Coins, Flame, RotateCcw, Sparkles, UtensilsCrossed, Zap } from 'lucide-react';
import { useSaveWorkbenchProgress } from '@/hooks/useSaveWorkbenchProgress';
import { useCuisineCustomStore } from '@/stores/cuisineCustomStore';
import { cookingDetails, cookingItems, cuisineById, recipeUsesItem } from '@/utils/handbookCooking';
import {
  BUFF_FAMILIES, COOKING_APPLIANCES, CUISINE_RECIPES, DISH_CATEGORIES, DISH_QUALITIES,
  LEGACY_RECIPE_ID_MAP, PANTRY_GROUPS, PANTRY_OPTIONS, QUICK_PANTRY_PRESETS,
  filterRecipes, findCraftableRecipes, formatMaterialCost, formatStaminaPerCoin,
  getApplianceLabel, getBuffFamilyLabel, getBuffFamilySummary, getCategoryHint, getCategoryLabel,
  getPantryGroupLabel, getPantryOptionLabel, getPantryPresetDescription, getPantryPresetLabel,
  getQualityLabel, getRecipeBuffLabel, getRecipeMaterialCost, getRecipeMaterialCostBreakdown,
  getRecipeName, getRecipeNote, getRecipeTagLabel, getSlotLabel, getStaminaPerCoin, isZeroRareRecipe,
  type BuffFamilyId, type CookingApplianceId, type CuisineRecipe, type DishCategoryId, type DishQuality,
  type IngredientId, type IngredientSlot, type PantryQualityMode, type RecipeSortMode,
} from '@/utils/cuisineRecipes';
import { getMaterialCookingCost, getSlotCandidateMaterials, type MaterialPriceEntry, type SlotSelections } from '@/utils/materialPrices';
import { CookingSlotPicker } from './CookingSlotPicker';
import { CookingHandbookDetail } from './handbook/CookingHandbookDetail';
import { HandbookItemIcon } from './handbook/HandbookItemIcon';
import {
  HandbookBack, HandbookCard, HandbookLayoutToggle, handbookControl, handbookGrid, handbookSelected, type HandbookLayout,
} from './handbook/HandbookUI';
import {
  WorkbenchActionButton, WorkbenchCheckChip, WorkbenchCollectionCard, WorkbenchModalFrame,
  WorkbenchPanel, WorkbenchPillGroup, WorkbenchProgressBanner, WorkbenchProgressBar, WorkbenchSearchInput,
  batchSetValues, readStoredStringSet, toggleSetValue,
} from './workbench/WorkbenchPrimitives';

const OWNED_STORAGE_KEY = 'maapetit-cuisine-owned-v1';
const VALID_RECIPE_IDS = new Set(CUISINE_RECIPES.map((r) => r.id));

const QUALITY_STYLES: Record<DishQuality, string> = {
  gold: 'border-amber-500/40 bg-amber-500/15',
  purple: 'border-purple-500/35 bg-purple-500/14',
  normal: 'border-emerald-500/30 bg-emerald-500/10',
};
const QUALITY_DOT_STYLES: Record<DishQuality, string> = {
  gold: 'bg-amber-400',
  purple: 'bg-purple-400',
  normal: 'bg-emerald-400',
};
const BUFF_STYLES: Record<Exclude<BuffFamilyId, 'none'>, string> = {
  fishing: 'border-sky-500/35 bg-sky-500/12',
  stealth: 'border-indigo-500/35 bg-indigo-500/12',
  chop: 'border-orange-500/35 bg-orange-500/12',
  sow: 'border-emerald-500/35 bg-emerald-500/12',
  till: 'border-teal-500/35 bg-teal-500/12',
  happy: 'border-pink-500/35 bg-pink-500/12',
  mystery: 'border-slate-500/35 bg-slate-500/12',
};

function QualityBadge({ quality }: { quality: DishQuality }) {
  return (
    <span className={clsx('inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-none text-text-primary', QUALITY_STYLES[quality])}>
      {getQualityLabel(quality)}
    </span>
  );
}

function BuffBadge({ recipe }: { recipe: CuisineRecipe }) {
  const { t } = useTranslation();
  if (recipe.buffFamily === 'none') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-bg-tertiary/70 px-2 py-0.5 text-xs text-text-secondary">
        {t('cookingWorkbench.pureStamina')}
      </span>
    );
  }
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold text-text-primary', BUFF_STYLES[recipe.buffFamily])}>
      <Sparkles className="h-3 w-3 shrink-0" />
      <span>{getRecipeBuffLabel(recipe)}</span>
      {recipe.buffChance !== null && (
        <span className="ml-0.5 rounded bg-black/8 px-1 py-0.5 text-[10px] font-semibold leading-none tabular-nums dark:bg-white/12">
          {recipe.buffChance === 100 ? t('cookingWorkbench.buffGuaranteed') : `${recipe.buffChance}%`}
        </span>
      )}
    </span>
  );
}

function RecipeCard({
  recipe, isOwned, onToggleOwned, missingSlots, onOpen, slotSelections, onSlotSelect,
}: {
  recipe: CuisineRecipe;
  isOwned: boolean;
  onToggleOwned: (id: string) => void;
  missingSlots?: IngredientSlot[];
  onOpen: () => void;
  slotSelections: SlotSelections;
  onSlotSelect: (slotIndex: number, materialId: number | null) => void;
}) {
  const { t } = useTranslation();
  const materialCost = getRecipeMaterialCost(recipe, slotSelections);
  const costBreakdown = useMemo(() => getRecipeMaterialCostBreakdown(recipe, slotSelections), [recipe, slotSelections]);
  const efficiency = getStaminaPerCoin(recipe, slotSelections);
  const slotCandidates = useMemo(
    () => recipe.ingredients.map((slot) => getSlotCandidateMaterials(slot) as readonly MaterialPriceEntry[]),
    [recipe],
  );
  const missingSet = useMemo(() => new Set(missingSlots ?? []), [missingSlots]);
  const displayName = getRecipeName(recipe);
  const displayNote = getRecipeNote(recipe);

  const priceTooltip = useMemo(() => {
    if (materialCost === null || costBreakdown.length === 0) return undefined;
    const detail = costBreakdown
      .map((d) => {
        const qSuffix = d.slot.quality === 'purple' ? `·${t('cookingWorkbench.purpleShort')}` : d.slot.quality === 'gold' ? `·${t('cookingWorkbench.goldShort')}` : '';
        if (d.price === null || d.minPrice === null) return `${getSlotLabel(d.slot)}${qSuffix}: ?`;
        const cheapestNames = d.candidates.filter((c) => getMaterialCookingCost(c) === d.minPrice).map((c) => c.name);
        return `${getSlotLabel(d.slot)}${qSuffix}(${formatMaterialCost(d.price)})：${cheapestNames.join('、')}`;
      })
      .join('\n');
    return t('cookingWorkbench.priceBreakdownTitle', { detail });
  }, [costBreakdown, materialCost, t]);

  return (
    <div className="relative flex flex-col justify-between gap-3 rounded-2xl border border-border bg-bg-primary p-4 transition-colors hover:border-accent/40">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={onOpen} className="inline-flex items-center gap-2 text-left text-[15px] font-bold text-text-primary hover:underline after:absolute after:inset-0 after:rounded-2xl">
                <HandbookItemIcon name={recipe.name} size={36} rounded />{displayName}
              </button>
              <QualityBadge quality={recipe.quality} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-1 rounded-md bg-bg-tertiary px-2 py-0.5 font-medium text-text-primary">
                <Flame className="h-3 w-3 text-accent" />{getApplianceLabel(recipe.appliance)}
              </span>
              <span className="rounded-md border border-border/60 bg-bg-secondary px-2 py-0.5">{getCategoryLabel(recipe.category)}</span>
              {materialCost !== null && (
                <span title={priceTooltip} className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-medium text-text-primary tabular-nums">
                  <Coins className="h-3 w-3 shrink-0" />
                  {t('cookingWorkbench.priceLabel', { price: formatMaterialCost(materialCost) })}
                </span>
              )}
              {recipe.tags.map((tag) => <span key={tag}>#{getRecipeTagLabel(tag)}</span>)}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="text-right">
              {recipe.stamina !== null ? (
                <>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-accent/12 px-2.5 py-1 text-sm font-bold text-text-primary tabular-nums">
                    <Zap className="h-3.5 w-3.5 shrink-0" />+{recipe.stamina}
                  </div>
                  {efficiency !== null && (
                    <div className="mt-0.5 text-[11px] text-text-secondary tabular-nums">
                      {t('cookingWorkbench.staminaPerCoin', { ratio: formatStaminaPerCoin(efficiency) })}
                    </div>
                  )}
                </>
              ) : (
                <span className="inline-flex items-center rounded-lg border border-dashed border-border px-2 py-1 text-xs text-text-secondary">
                  {t('cookingWorkbench.staminaTbd')}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onToggleOwned(recipe.id)}
              title={isOwned ? t('cookingWorkbench.ownedTooltip') : t('cookingWorkbench.markOwnedTooltip')}
              aria-label={isOwned ? t('cookingWorkbench.unmarkOwnedAria', { name: displayName }) : t('cookingWorkbench.markOwnedAria', { name: displayName })}
              className={clsx(
                'relative z-10 flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
                isOwned ? 'border-success/50 bg-success/15 text-text-primary hover:bg-success/25' : 'border-border bg-bg-secondary text-text-secondary hover:border-accent/40 hover:text-text-primary',
              )}
            >
              <Check className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-1.5">
          {recipe.ingredients.length > 0 ? (
            recipe.ingredients.map((slot, idx) => (
              <div key={`${recipe.id}-slot-${idx}`} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span className="text-xs font-bold text-text-secondary">+</span>}
                <CookingSlotPicker
                  slot={slot}
                  candidates={slotCandidates[idx]}
                  selectedId={slotSelections[String(idx)] ?? null}
                  missing={missingSet.has(slot)}
                  onSelect={(materialId) => onSlotSelect(idx, materialId)}
                />
              </div>
            ))
          ) : (
            <span className="inline-flex items-center rounded-lg border border-dashed border-border bg-bg-tertiary/50 px-2.5 py-1 text-xs text-text-secondary">
              {t('cookingWorkbench.noFixedIngredients')}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
        <BuffBadge recipe={recipe} />
        {displayNote && <span className="text-xs leading-relaxed text-text-secondary">{displayNote}</span>}
      </div>
    </div>
  );
}

interface CookingWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  initialRecipeId?: string | null;
  onJumpToNeighbor?: (id: string) => void;
}

export function CookingWorkbenchModal({ open, onClose, initialRecipeId, onJumpToNeighbor }: CookingWorkbenchModalProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'catalog' | 'pantry' | 'collection'>('catalog');
  const [detailId, setDetailId] = useState(initialRecipeId ?? null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [layout, setLayout] = useState<HandbookLayout>('grid');
  const detailRecipe = detailId ? cuisineById.get(detailId) : undefined;

  // Tab 1: 食谱与 Buff 速查
  const [query, setQuery] = useState('');
  const [appliance, setAppliance] = useState<CookingApplianceId | 'all'>('all');
  const [category, setCategory] = useState<DishCategoryId | 'all'>('all');
  const [buffFamily, setBuffFamily] = useState<BuffFamilyId | 'all'>('all');
  const [quality, setQuality] = useState<DishQuality | 'all'>('all');
  const [zeroRareOnly, setZeroRareOnly] = useState(false);
  const [unownedOnly, setUnownedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<RecipeSortMode>('default');

  // Tab 2: 手头食材反查
  const [selectedPantry, setSelectedPantry] = useState<Set<IngredientId>>(
    () => new Set<IngredientId>(['any_fish', 'freshwater_fish', 'sea_fish']),
  );
  const [pantryQualityMode, setPantryQualityMode] = useState<PantryQualityMode>('normal_only');
  const [pantryAppliance, setPantryAppliance] = useState<CookingApplianceId | 'all'>('all');
  const [pantrySort, setPantrySort] = useState<RecipeSortMode>('stamina_desc');
  const [showAllAlmostReady, setShowAllAlmostReady] = useState(false);

  // Tab 3: 图鉴收集进度
  const [owned, setOwned] = useState<Set<string>>(() =>
    readStoredStringSet(OWNED_STORAGE_KEY, VALID_RECIPE_IDS, () => new Set(), (v) => LEGACY_RECIPE_ID_MAP[v] ?? v),
  );
  const [collectionCategory, setCollectionCategory] = useState<DishCategoryId | 'all'>('all');
  const [collectionUnownedOnly, setCollectionUnownedOnly] = useState(false);

  const cuisineCustom = useCuisineCustomStore((state) => state.data);
  const selectCuisineMaterial = useCuisineCustomStore((state) => state.selectMaterial);
  useEffect(() => { void useCuisineCustomStore.getState().initialize(); }, []);
  const saveFailed = useSaveWorkbenchProgress(OWNED_STORAGE_KEY, owned, open);

  useEffect(() => {
    if (open) {
      setDetailId(initialRecipeId ?? null);
      if (initialRecipeId) setTab('catalog');
    }
  }, [open, initialRecipeId]);

  const totalRecipes = CUISINE_RECIPES.length;
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of CUISINE_RECIPES) counts[r.category] = (counts[r.category] ?? 0) + 1;
    return counts;
  }, []);

  const filteredRecipes = useMemo(() => {
    const base = filterRecipes({ query, appliance, category, buffFamily, quality, zeroRareOnly, sortBy, slotSelections: cuisineCustom.dishes });
    return base.filter((recipe) => (!unownedOnly || !owned.has(recipe.id)) && (!itemId || recipeUsesItem(recipe, itemId)));
  }, [query, appliance, category, buffFamily, quality, zeroRareOnly, unownedOnly, sortBy, owned, itemId, cuisineCustom.dishes]);

  const hasActiveCatalogFilter =
    Boolean(itemId) || query.trim().length > 0 || appliance !== 'all' || category !== 'all' ||
    buffFamily !== 'all' || quality !== 'all' || zeroRareOnly || unownedOnly || sortBy !== 'default';

  const resetCatalogFilters = () => {
    setQuery(''); setItemId(null); setAppliance('all'); setCategory('all');
    setBuffFamily('all'); setQuality('all'); setZeroRareOnly(false); setUnownedOnly(false); setSortBy('default');
  };

  const selectedBuffDef = useMemo(
    () => (buffFamily === 'all' ? null : BUFF_FAMILIES.find((b) => b.id === buffFamily) ?? null),
    [buffFamily],
  );
  const pantryResult = useMemo(
    () => findCraftableRecipes(selectedPantry, pantryQualityMode, pantrySort, pantryAppliance, cuisineCustom.dishes),
    [selectedPantry, pantryQualityMode, pantrySort, pantryAppliance, cuisineCustom.dishes],
  );
  const toggleOwned = (id: string) => setOwned((prev) => toggleSetValue(prev, id));
  const setCategoryOwnedAll = (catId: DishCategoryId, selectAll: boolean) =>
    setOwned((prev) => batchSetValues(prev, CUISINE_RECIPES.filter((r) => r.category === catId).map((r) => r.id), selectAll));
  const markZeroRareOwned = () =>
    setOwned((prev) => batchSetValues(prev, CUISINE_RECIPES.filter(isZeroRareRecipe).map((r) => r.id), true));

  const applyPantryPreset = (presetId: string) => {
    const preset = QUICK_PANTRY_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPantry(new Set(preset.ingredients));
    setPantryQualityMode(preset.qualityMode);
    setShowAllAlmostReady(false);
  };

  const applianceStats = useMemo(
    () => COOKING_APPLIANCES.map((app) => {
      const list = CUISINE_RECIPES.filter((r) => r.appliance === app.id);
      const count = list.filter((r) => owned.has(r.id)).length;
      return { ...app, owned: count, total: list.length, percent: Math.round((count / Math.max(1, list.length)) * 100) };
    }),
    [owned],
  );
  const collectionCategories = useMemo(
    () => (collectionCategory === 'all' ? DISH_CATEGORIES : DISH_CATEGORIES.filter((c) => c.id === collectionCategory)),
    [collectionCategory],
  );
  const visibleAlmostReady = showAllAlmostReady ? pantryResult.almostReady : pantryResult.almostReady.slice(0, 8);

  const renderRecipeCard = (recipe: CuisineRecipe, missingSlots?: IngredientSlot[]) => (
    <RecipeCard
      key={recipe.id}
      recipe={recipe}
      isOwned={owned.has(recipe.id)}
      onToggleOwned={toggleOwned}
      onOpen={() => setDetailId(recipe.id)}
      missingSlots={missingSlots}
      slotSelections={cuisineCustom.dishes[recipe.id] ?? {}}
      onSlotSelect={(slotIndex, materialId) => selectCuisineMaterial(recipe.id, slotIndex, materialId)}
    />
  );

  if (!open) return null;

  return (
    <WorkbenchModalFrame
      open={open}
      onClose={onClose}
      onEscape={detailRecipe ? () => setDetailId(null) : onClose}
      title={t('cookingWorkbench.title')}
      subtitle={t('cookingWorkbench.subtitle', { count: totalRecipes })}
      icon={ChefHat}
      closeAriaLabel={t('cookingWorkbench.closeAria')}
      saveFailed={saveFailed}
      activeTab={tab}
      onTabChange={(next) => { setDetailId(null); setTab(next); }}
      tabs={[
        { id: 'catalog', label: t('cookingWorkbench.tabCatalog'), icon: BookOpen },
        { id: 'pantry', label: t('cookingWorkbench.tabPantry'), badge: selectedPantry.size > 0 ? `${selectedPantry.size}` : undefined, icon: UtensilsCrossed },
        { id: 'collection', label: t('cookingWorkbench.tabCollection'), badge: `${owned.size}/${totalRecipes}`, icon: Sparkles },
      ]}
    >
      {detailRecipe ? (
        <div key={detailRecipe.id}>
          <HandbookBack onBack={() => setDetailId(null)} />
          <CookingHandbookDetail
            recipe={detailRecipe}
            owned={owned}
            buff={<BuffBadge recipe={detailRecipe} />}
            slotSelections={cuisineCustom.dishes[detailRecipe.id]}
            onToggleOwned={() => toggleOwned(detailRecipe.id)}
            onRecipe={setDetailId}
            onNeighbor={onJumpToNeighbor}
            onIngredient={(id) => { resetCatalogFilters(); setItemId(id); setTab('catalog'); setDetailId(null); }}
          />
        </div>
      ) : (
        <>
          {tab === 'catalog' && (
            <div className="space-y-4">
              <WorkbenchPanel>
                <div className="flex flex-wrap items-center gap-2">
                  <WorkbenchSearchInput value={query} onChange={setQuery} placeholder={t('cookingWorkbench.searchPlaceholder')} clearAriaLabel={t('cookingWorkbench.clearSearch')} />
                  <WorkbenchPillGroup
                    variant="segment"
                    value={sortBy}
                    onChange={setSortBy}
                    options={[
                      { id: 'default', label: t('cookingWorkbench.sortDefault') },
                      { id: 'stamina_desc', label: t('cookingWorkbench.sortStamina') },
                      { id: 'efficiency_desc', label: t('cookingWorkbench.sortEfficiency') },
                      { id: 'price_desc', label: t('cookingWorkbench.sortPrice') },
                    ]}
                  />
                  {([
                    [zeroRareOnly, () => setZeroRareOnly((v) => !v), 'zeroRareOnly', 'zeroRareTooltip'],
                    [unownedOnly, () => setUnownedOnly((v) => !v), 'unownedOnly', 'unownedOnlyTooltip'],
                  ] as const).map(([active, onClick, labelKey, tipKey]) => (
                    <button
                      key={labelKey}
                      type="button"
                      onClick={onClick}
                      title={t(`cookingWorkbench.${tipKey}`)}
                      className={clsx(
                        'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors',
                        active ? clsx(handbookSelected, 'font-semibold') : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                      )}
                    >
                      {t(`cookingWorkbench.${labelKey}`)}
                    </button>
                  ))}
                  {hasActiveCatalogFilter && (
                    <WorkbenchActionButton onClick={resetCatalogFilters} icon={RotateCcw} rounded="xl">
                      {t('cookingWorkbench.reset')}
                    </WorkbenchActionButton>
                  )}
                </div>

                <WorkbenchPillGroup
                  className="border-t border-border/60 pt-3"
                  label={t('cookingWorkbench.category')}
                  value={category}
                  onChange={setCategory}
                  options={[
                    { id: 'all', label: t('cookingWorkbench.all'), count: totalRecipes },
                    ...DISH_CATEGORIES.map((cat) => ({ id: cat.id, label: getCategoryLabel(cat.id), count: categoryCounts[cat.id] ?? 0, title: getCategoryHint(cat.id) })),
                  ]}
                />

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 pt-3">
                  <WorkbenchPillGroup
                    label={t('cookingWorkbench.appliance')}
                    value={appliance}
                    onChange={setAppliance}
                    options={[{ id: 'all', label: t('cookingWorkbench.all') }, ...COOKING_APPLIANCES.map((app) => ({ id: app.id, label: getApplianceLabel(app.id) }))]}
                  />
                  <div className="hidden h-4 w-px bg-border/70 sm:block" />
                  <WorkbenchPillGroup
                    label={t('cookingWorkbench.quality')}
                    value={quality}
                    onChange={setQuality}
                    options={[{ id: 'all', label: t('cookingWorkbench.all') }, ...DISH_QUALITIES.map((q) => ({ id: q.id, label: getQualityLabel(q.id) }))]}
                  />
                </div>

                <WorkbenchPillGroup
                  className="border-t border-border/60 pt-3"
                  label={t('cookingWorkbench.buff')}
                  value={buffFamily}
                  onChange={setBuffFamily}
                  options={[{ id: 'all', label: t('cookingWorkbench.allBuffs') }, ...BUFF_FAMILIES.map((b) => ({ id: b.id, label: getBuffFamilyLabel(b.id), title: getBuffFamilySummary(b.id) }))]}
                />

                {selectedBuffDef && (
                  <p className="rounded-xl border border-accent/25 bg-accent/8 px-3 py-2 text-xs text-text-secondary">
                    <span className="font-semibold text-text-primary">{getBuffFamilyLabel(selectedBuffDef.id)}: </span>
                    {getBuffFamilySummary(selectedBuffDef.id)}
                  </p>
                )}
              </WorkbenchPanel>

              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-text-secondary">
                <span className="tabular-nums">
                  {t('cookingWorkbench.matchCountPrefix')} <strong className="text-text-primary">{filteredRecipes.length}</strong> {t('cookingWorkbench.matchCountSuffix', { total: totalRecipes })}
                </span>
                <span>
                  {t('cookingWorkbench.syncHintPrefix')} <Check className="inline h-3.5 w-3.5 text-success" /> {t('cookingWorkbench.syncHintSuffix')}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <HandbookLayoutToggle value={layout} onChange={setLayout} />
                {itemId && <button type="button" onClick={() => setItemId(null)} className={handbookControl}>{cookingItems[itemId]?.name} ×</button>}
              </div>

              {filteredRecipes.length > 0 ? (
                <div className={layout === 'grid' ? handbookGrid : 'grid grid-cols-1 gap-3.5 md:grid-cols-2'}>
                  {filteredRecipes.map((recipe) => {
                    const selections = cuisineCustom.dishes[recipe.id] ?? {};
                    const cost = getRecipeMaterialCost(recipe, selections);
                    return layout === 'grid' ? (
                      <HandbookCard
                        key={recipe.id}
                        name={getRecipeName(recipe)}
                        icon={recipe.name}
                        badge={`${getCategoryLabel(recipe.category)} · ${getQualityLabel(recipe.quality)}`}
                        subtitle={
                          <>
                            {cookingDetails[recipe.name]?.level ? `${t('handbook.cookingLevel', { level: cookingDetails[recipe.name].level })} · ` : ''}
                            {recipe.stamina !== null ? `${t('handbook.stamina', { value: recipe.stamina })}${cost !== null ? ' · ' : ''}` : ''}
                            {cost !== null ? t('handbook.price', { price: formatMaterialCost(cost) }) : ''}
                            <br /><BuffBadge recipe={recipe} />
                          </>
                        }
                        onOpen={() => setDetailId(recipe.id)}
                        mark={{ checked: owned.has(recipe.id), label: t('cookingWorkbench.markOwnedAria', { name: getRecipeName(recipe) }), onToggle: () => toggleOwned(recipe.id) }}
                      />
                    ) : renderRecipeCard(recipe);
                  })}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-bg-primary py-12 text-center">
                  <p className="text-sm font-medium text-text-secondary">{t('cookingWorkbench.noMatch')}</p>
                  <WorkbenchActionButton onClick={resetCatalogFilters} icon={RotateCcw} tone="accent">
                    {t('cookingWorkbench.clearFilters')}
                  </WorkbenchActionButton>
                </div>
              )}
            </div>
          )}

          {tab === 'pantry' && (
            <div className="space-y-4">
              <WorkbenchPanel
                title={
                  <div>
                    <h3 className="text-base font-bold text-text-primary">{t('cookingWorkbench.pantryTitle')}</h3>
                    <p className="mt-0.5 text-xs text-text-secondary">{t('cookingWorkbench.pantryDesc')}</p>
                  </div>
                }
                headerRight={
                  <WorkbenchActionButton onClick={() => setSelectedPantry(new Set())} icon={RotateCcw} disabled={selectedPantry.size === 0}>
                    {t('cookingWorkbench.clearSelected', { count: selectedPantry.size })}
                  </WorkbenchActionButton>
                }
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-text-secondary">{t('cookingWorkbench.quickPresets')}</span>
                  {QUICK_PANTRY_PRESETS.map((preset) => (
                    <WorkbenchActionButton key={preset.id} onClick={() => applyPantryPreset(preset.id)} tone="accent" title={getPantryPresetDescription(preset)}>
                      {getPantryPresetLabel(preset)}
                    </WorkbenchActionButton>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                  <WorkbenchPillGroup
                    label={t('cookingWorkbench.ingredientQuality')}
                    value={pantryQualityMode}
                    onChange={setPantryQualityMode}
                    options={[
                      { id: 'normal_only', label: t('cookingWorkbench.qualityNormalOnly') },
                      { id: 'up_to_purple', label: t('cookingWorkbench.qualityUpToPurple') },
                      { id: 'ignore', label: t('cookingWorkbench.qualityIgnore') },
                    ]}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <WorkbenchPillGroup
                      size="xs"
                      value={pantryAppliance}
                      onChange={setPantryAppliance}
                      options={[{ id: 'all', label: t('cookingWorkbench.allAppliances') }, ...COOKING_APPLIANCES.filter((app) => app.id !== 'any').map((app) => ({ id: app.id, label: getApplianceLabel(app.id) }))]}
                    />
                    <WorkbenchPillGroup
                      variant="segment"
                      size="xs"
                      value={pantrySort}
                      onChange={setPantrySort}
                      options={[
                        { id: 'stamina_desc', label: t('cookingWorkbench.sortStaminaFirst') },
                        { id: 'efficiency_desc', label: t('cookingWorkbench.sortEfficiencyFirst') },
                        { id: 'price_desc', label: t('cookingWorkbench.sortPriceFirst') },
                      ]}
                    />
                  </div>
                </div>
              </WorkbenchPanel>

              <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
                <WorkbenchPanel className="lg:col-span-5 lg:sticky lg:top-0 lg:max-h-[calc(90vh-220px)] lg:overflow-y-auto">
                  {PANTRY_GROUPS.map((group) => (
                    <div key={group.id} className="space-y-1.5">
                      <div className="text-xs font-semibold text-text-secondary">{getPantryGroupLabel(group.id)}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {PANTRY_OPTIONS.filter((o) => o.group === group.id).map((opt) => {
                          const active = selectedPantry.has(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSelectedPantry((prev) => toggleSetValue(prev, opt.id))}
                              className={clsx(
                                'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                                active
                                  ? clsx(handbookSelected, 'font-semibold')
                                  : opt.isCategory
                                    ? 'border-dashed border-border bg-bg-secondary text-text-primary hover:border-accent/45 hover:bg-bg-hover'
                                    : 'border-border/70 bg-bg-secondary text-text-secondary hover:border-accent/45 hover:bg-bg-hover hover:text-text-primary',
                              )}
                            >
                              {active && <Check className="h-3 w-3 shrink-0" />}
                              <span>{getPantryOptionLabel(opt)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </WorkbenchPanel>

                <div className="space-y-4 lg:col-span-7">
                  <WorkbenchPanel
                    tone="accent"
                    icon={UtensilsCrossed}
                    title={t('cookingWorkbench.craftableTitle', { count: pantryResult.craftable.length })}
                    headerRight={
                      pantryQualityMode === 'normal_only' && pantryResult.craftable.length > 0 && (
                        <span className="text-xs text-text-secondary">{t('cookingWorkbench.normalSupplyNote')}</span>
                      )
                    }
                  >
                    {selectedPantry.size === 0 ? (
                      <p className="text-sm text-text-secondary">{t('cookingWorkbench.pantryEmptyPrompt')}</p>
                    ) : pantryResult.craftable.length > 0 ? (
                      <div className="grid grid-cols-1 gap-3">{pantryResult.craftable.map((recipe) => renderRecipeCard(recipe))}</div>
                    ) : (
                      <p className="text-sm text-text-secondary">{t('cookingWorkbench.pantryNoMatch')}</p>
                    )}
                  </WorkbenchPanel>

                  {selectedPantry.size > 0 && pantryResult.almostReady.length > 0 && (
                    <WorkbenchPanel
                      title={
                        <div>
                          <h3 className="text-base font-bold text-text-primary">{t('cookingWorkbench.almostReadyTitle', { count: pantryResult.almostReady.length })}</h3>
                          <p className="mt-0.5 text-xs text-text-secondary">{t('cookingWorkbench.almostReadyDesc')}</p>
                        </div>
                      }
                      headerRight={
                        pantryResult.almostReady.length > 8 && (
                          <button type="button" onClick={() => setShowAllAlmostReady((v) => !v)} className="text-xs font-semibold text-text-primary hover:underline">
                            {showAllAlmostReady ? t('cookingWorkbench.collapsePartial') : t('cookingWorkbench.expandAllCount', { count: pantryResult.almostReady.length })}
                          </button>
                        )
                      }
                    >
                      <div className="grid grid-cols-1 gap-3">
                        {visibleAlmostReady.map(({ recipe, missingSlots }) => renderRecipeCard(recipe, missingSlots))}
                      </div>
                    </WorkbenchPanel>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'collection' && (
            <div className="space-y-4">
              <WorkbenchProgressBanner
                title={t('cookingWorkbench.collectionTitle')}
                description={t('cookingWorkbench.collectionDesc')}
                owned={owned.size}
                total={totalRecipes}
                actions={
                  <>
                    <WorkbenchActionButton onClick={markZeroRareOwned} tone="accent">{t('cookingWorkbench.selectZeroRare')}</WorkbenchActionButton>
                    <WorkbenchActionButton onClick={() => setOwned(new Set())} icon={RotateCcw} disabled={owned.size === 0}>
                      {t('cookingWorkbench.clearProgress')}
                    </WorkbenchActionButton>
                  </>
                }
              >
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 lg:grid-cols-4">
                  {applianceStats.map((stat) => (
                    <div key={stat.id} className="space-y-2 rounded-xl border border-border/70 bg-bg-secondary/70 p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-text-primary">{getApplianceLabel(stat.id)}</span>
                        <span className="tabular-nums text-text-secondary">{stat.owned} / {stat.total} ({stat.percent}%)</span>
                      </div>
                      <WorkbenchProgressBar percent={stat.percent} complete={stat.owned === stat.total} height="xs" />
                    </div>
                  ))}
                </div>
              </WorkbenchProgressBanner>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <WorkbenchPillGroup
                  size="md"
                  value={collectionCategory}
                  onChange={setCollectionCategory}
                  options={[{ id: 'all', label: t('cookingWorkbench.allCategories') }, ...DISH_CATEGORIES.map((cat) => ({ id: cat.id, label: getCategoryLabel(cat.id) }))]}
                />
                <button
                  type="button"
                  onClick={() => setCollectionUnownedOnly((v) => !v)}
                  className={clsx(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    collectionUnownedOnly ? clsx(handbookSelected, 'font-semibold') : 'border-border bg-bg-primary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                  )}
                >
                  {t('cookingWorkbench.unownedOnly')}
                </button>
              </div>

              <div className="space-y-4">
                {collectionCategories.map((cat) => {
                  const list = CUISINE_RECIPES.filter((r) => r.category === cat.id);
                  const catOwned = list.filter((r) => owned.has(r.id)).length;
                  const allOwned = catOwned === list.length;
                  const visibleList = collectionUnownedOnly ? list.filter((r) => !owned.has(r.id)) : list;
                  return (
                    <WorkbenchCollectionCard
                      key={cat.id}
                      title={getCategoryLabel(cat.id)}
                      subtitle={getCategoryHint(cat.id)}
                      owned={catOwned}
                      total={list.length}
                      actionLabel={allOwned ? t('cookingWorkbench.unselectAll') : t('cookingWorkbench.selectAllCategory')}
                      onToggleAll={() => setCategoryOwnedAll(cat.id, !allOwned)}
                    >
                      {visibleList.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {visibleList.map((recipe) => {
                            const displayNote = getRecipeNote(recipe);
                            const title = `${getApplianceLabel(recipe.appliance)} · ${
                              recipe.stamina !== null ? t('cookingWorkbench.staminaTooltip', { stamina: recipe.stamina }) : t('cookingWorkbench.staminaTbd')
                            } · ${
                              recipe.ingredients.length > 0 ? recipe.ingredients.map(getSlotLabel).join(' + ') : t('cookingWorkbench.noFixedIngredients')
                            }${displayNote ? ` (${displayNote})` : ''}`;
                            return (
                              <WorkbenchCheckChip key={recipe.id} checked={owned.has(recipe.id)} onClick={() => toggleOwned(recipe.id)} title={title}>
                                <span className={clsx('h-2 w-2 shrink-0 rounded-full', QUALITY_DOT_STYLES[recipe.quality])} />
                                <span>{getRecipeName(recipe)}</span>
                                <span className="text-[11px] text-text-secondary">{getApplianceLabel(recipe.appliance)}</span>
                              </WorkbenchCheckChip>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-text-primary">{t('cookingWorkbench.categoryCompleted')}</p>
                      )}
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
