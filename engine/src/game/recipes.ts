/**
 * Crafting tables and resolver, parsed from the synced real
 * `tables/recipes.json` + `tables/stations.json`.
 *
 * Stage availability: `_StageLevels[0]` is the chapter-1 column; 0 means the
 * recipe is available at stage 1, any other value (99 in the data) locks it.
 *
 * Station requirement: CraftRecipeAsset has no station column; the relation is
 * the station's `_Recipes` / `_RecipeExs` lists (verified 717/717 refs resolve,
 * 56 recipes have no station, 325 are offered by several). The runtime enforces
 * the requirement by default (a recipe's station must be "available"); wave 3
 * has no placeable bgPart stations, so the UI exposes a clearly-labelled
 * stationless-craft approximation toggle.
 */
import type { Inventory } from './inventory';
import type { ItemTable } from './items';

export interface RecipeMaterial {
  item: number;
  count: number;
}

export interface RecipeDefinition {
  id: number;
  /** Product item id (`_Item`). */
  item: number;
  /** Product count (`_ItemCount`). */
  count: number;
  category: number;
  craftEvent: number;
  sort: number;
  /** Real `_StageLevels[4]` values; index 0 = chapter 1. */
  stages: readonly number[];
  freeCraft: number;
  materials: readonly RecipeMaterial[];
  /** CraftStationAsset keys that offer this recipe (from _Recipes/_RecipeExs). */
  stations: readonly number[];
}

export interface StationDefinition {
  id: number;
  name: { ja: string | null; zh: string | null; en: string | null };
  /** Item that builds the station (`_ItemId`). */
  item: number;
  /** Recipe that builds the station (`_RecipeId`). */
  recipe: number;
  recipes: readonly number[];
  recipesEx: readonly number[];
}

export interface CraftCategory {
  id: number;
  ja: string | null;
  /** Official Simplified Chinese label (A 原数据：TextAssetCH `_jlabel`
   * `レシピカテゴリ：*` 行，_key 429-439/5140)；源表仅存 ja，zh 由
   * `CATEGORY_ZH` 映射，未命中为 null。 */
  zh: string | null;
}

/** ja 标签 -> 官方简中（`pipeline/out/data/gop/TextAssetCH.json`）。
 * ついか↔追加、トラップ↔ワナ 为同义异写，两键同映。
 * 終わり 为收尾 sentinel：TextAsset 无对应行且 0 配方引用（B 推测，按「无效」处理）。 */
const CATEGORY_ZH: Record<string, string> = {
  '開始': '无效',
  '道具': '道具',
  '食料': '食物',
  'あかり': '照明',
  '中間素材': '半成品材料',
  '武器': '武器',
  '防具': '防具',
  '建材': '建材',
  '家具': '家具',
  'トラップ': '陷阱',
  'ワナ': '陷阱',
  '作業台': '工作台',
  'おまけ': '其他',
  'ついか': '追加道具',
  '追加': '追加道具',
  '終わり': '无效',
};

export type CraftStatus = 'ok' | 'locked-stage' | 'missing-materials' | 'missing-station';

export interface CraftCheck {
  recipe: RecipeDefinition;
  status: CraftStatus;
  /** One click consumes one batch. Always report the actual stock separately
   * from the amount that can be spent without losing a unique quest item. */
  quantities: readonly MaterialQuantity[];
  batches: number;
  /** Materials the inventory lacks (empty when status !== missing-materials). */
  missingMaterials: readonly RecipeMaterial[];
  /** Station names when the station requirement is unmet. */
  missingStations: readonly string[];
  /** Human-readable reason, for the HUD. */
  reason: string;
}

export interface CraftResult {
  ok: boolean;
  check: CraftCheck;
  /** Materials actually consumed (empty when not ok). */
  consumed: readonly RecipeMaterial[];
  /** Product added (when ok). */
  produced: { item: number; count: number; overflow: number } | null;
}

export interface CraftOptions {
  /** One required specimen is kept until the relevant quest is complete. */
  reserveFor?(item: number): number | undefined;
  freeCraftRecipes?: ReadonlySet<number>;
  /** Stage column index, 1 = chapter 1 (uses stages[0]). */
  stage?: number;
  /**
   * When false, the station requirement is reported but not enforced
   * (wave-3 approximation until bgPart stations are placeable).
   */
  requireStation?: boolean;
  /** Whether a given station is available to the player (default: none are). */
  stationAvailable?: (station: StationDefinition) => boolean;
}

export interface MaterialQuantity {
  item: number;
  need: number;
  have: number;
  shortage: number;
  reservedFor?: number;
}

/** CraftWindowMaterial.Refresh (0x9446F0) divides available units by the
 * per-batch requirement. Product count is independent of that divisor. */
export function materialQuantities(recipe: RecipeDefinition, inventory: Pick<Inventory, 'count'>,
  options: CraftOptions = {}): { quantities: MaterialQuantity[]; batches: number } {
  const needs = new Map<number, number>();
  for (const {item, count} of recipe.materials) needs.set(item, (needs.get(item) ?? 0) + count);
  let batches = needs.size ? Number.MAX_SAFE_INTEGER : 1;
  const quantities = Array.from(needs, ([item, need]) => {
    const have = inventory.count(item);
    const reservedFor = have > 0 ? options.reserveFor?.(item) : undefined;
    const available = have - (reservedFor ? 1 : 0);
    batches = Math.min(batches, Math.floor(available / need));
    return {item, need, have, shortage: Math.max(0, need - available), reservedFor};
  });
  return { quantities, batches };
}

export class RecipeBook {
  readonly recipes: readonly RecipeDefinition[];
  readonly stations: readonly StationDefinition[];
  readonly categories: readonly CraftCategory[];
  private readonly byId = new Map<number, RecipeDefinition>();
  private readonly stationById = new Map<number, StationDefinition>();

  constructor(
    recipes: readonly RecipeDefinition[],
    stations: readonly StationDefinition[],
    categories: readonly CraftCategory[],
  ) {
    this.recipes = recipes;
    this.stations = stations;
    this.categories = categories;
    for (const recipe of recipes) {
      if (this.byId.has(recipe.id)) throw new Error(`Recipe book: duplicate recipe id ${recipe.id}`);
      this.byId.set(recipe.id, recipe);
    }
    for (const station of stations) {
      this.stationById.set(station.id, station);
    }
  }

  get(id: number): RecipeDefinition | undefined {
    return this.byId.get(id);
  }

  station(id: number): StationDefinition | undefined {
    return this.stationById.get(id);
  }

  /** Recipes whose stage column for `stage` (1-based) is 0. */
  openAtStage(stage: number = 1, unlocked?: ReadonlySet<number>): readonly RecipeDefinition[] {
    return this.recipes.filter((recipe) => this.available(recipe, stage, unlocked));
  }

  private available(recipe: RecipeDefinition, stage: number, unlocked?: ReadonlySet<number>): boolean {
    // Free craft has no fifth StageLevels column. Zero covers both common
    // and story-only rows, so we only expose awarded recipes here.
    return stage === 5 ? unlocked?.has(recipe.id) === true : recipe.stages[stage - 1] === 0;
  }

  /**
   * W15 StageResult unlock rule: every recipe with `_FreeCraft == chapter`
   * (the decompiled `byte@+0x5C == stageId` walk, RVA 0x62A8E0). The exported
   * counts are 335/72/70/50 for chapters 1-4.
   */
  freeCraftFor(chapter: number): readonly number[] {
    return this.recipes
      .filter((recipe) => recipe.freeCraft === chapter)
      .map((recipe) => recipe.id)
      .sort((a, b) => a - b);
  }

  categoriesOf(recipe: RecipeDefinition): readonly number[] {
    return [recipe.category];
  }

  stationName(id: number, locale: 'en' | 'ja' | 'zh' = 'en'): string {
    const station = this.stationById.get(id);
    if (station === undefined) return `station ${id}`;
    const name = station.name;
    const order = locale === 'en' ? [name.en, name.ja, name.zh] : locale === 'zh' ? [name.zh, name.en, name.ja] : [name.ja, name.en, name.zh];
    for (const text of order) if (typeof text === 'string' && text.length > 0) return text;
    return `station ${id}`;
  }

  stationNamesOf(recipe: RecipeDefinition, locale: 'en' | 'ja' | 'zh' = 'en'): readonly string[] {
    const names = recipe.stations.map((id) => this.stationName(id, locale));
    return [...new Set(names)];
  }

  /** Display name for one craft category id (zh uses the TextAssetCH map). */
  categoryName(id: number, locale: 'en' | 'ja' | 'zh' = 'en'): string | undefined {
    const category = this.categories.find((entry) => entry.id === id);
    if (category === undefined) return undefined;
    if (locale === 'zh') return category.zh ?? category.ja ?? undefined;
    return category.ja ?? undefined;
  }

  /** Stage/station/material gate for one recipe. */
  check(recipe: RecipeDefinition, inventory: Inventory, options: CraftOptions = {}): CraftCheck {
    const stage = options.stage ?? 1;
    const column = stage - 1;
    const stageValue = recipe.stages[column];
    const { quantities, batches } = materialQuantities(recipe, inventory, options);

    if (!this.available(recipe, stage, options.freeCraftRecipes)) {
      return {
        recipe,
        status: 'locked-stage',
        quantities, batches: 0,
        missingMaterials: [],
        missingStations: [],
        reason: stage === 5 ? 'clear the corresponding chapter first' : `locked at stage ${stage} (stage column = ${stageValue})`,
      };
    }

    const requireStation = options.requireStation === true;
    if (requireStation && recipe.stations.length > 0) {
      const available = options.stationAvailable ?? (() => false);
      const stations = recipe.stations
        .map((id) => this.stationById.get(id))
        .filter((station): station is StationDefinition => station !== undefined);
      if (!stations.some(available)) {
        const names = this.stationNamesOf(recipe);
        return {
          recipe,
          status: 'missing-station',
          quantities, batches: 0,
          missingMaterials: [],
          missingStations: names,
          reason:
            `needs station: ${names.slice(0, 3).join(' / ')}` +
            (names.length > 3 ? ` (+${names.length - 3} more)` : ''),
        };
      }
    }

    const missing = quantities.filter(m => m.shortage > 0).map(m => ({item:m.item, count:m.shortage}));
    if (missing.length > 0) {
      return {
        recipe,
        status: 'missing-materials',
        quantities, batches: 0,
        missingMaterials: missing,
        missingStations: [],
        reason: 'missing materials',
      };
    }

    return { recipe, status: 'ok', quantities, batches, missingMaterials: [], missingStations: [], reason: 'ready' };
  }

  /**
   * Crafts one recipe: consumes materials, adds the product (overflow-aware).
   * Fails atomically when the check is not `ok`.
   */
  craft(recipe: RecipeDefinition, inventory: Inventory, options: CraftOptions = {}): CraftResult {
    const check = this.check(recipe, inventory, options);
    if (check.status !== 'ok') {
      return { ok: false, check, consumed: [], produced: null };
    }
    const consumed = check.quantities.map(({item,need}) => ({ item, count:need }));
    if (!inventory.removeAll(consumed)) {
      return {
        ok: false,
        check: { ...check, status: 'missing-materials', reason: 'missing materials' },
        consumed: [],
        produced: null,
      };
    }
    const added = inventory.add(recipe.item, recipe.count);
    return {
      ok: true,
      check,
      consumed,
      produced: { item: recipe.item, count: recipe.count, overflow: added.overflow },
    };
  }
}

export function parseRecipeBook(recipesData: unknown, stationsData: unknown, items: ItemTable): RecipeBook {
  const recipesRoot = asObject(recipesData, 'recipes');
  const rows = recipesRoot.recipes;
  if (!Array.isArray(rows)) throw new Error('Recipe book: "recipes" must be an array');

  const recipes: RecipeDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'recipe');
    const materials: RecipeMaterial[] = [];
    const materialsRaw = record.materials;
    if (Array.isArray(materialsRaw)) {
      for (const pair of materialsRaw) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const item = pair[0];
        const count = pair[1];
        if (typeof item === 'number' && item > 0 && typeof count === 'number' && count > 0) {
          if (!items.has(item)) throw new Error(`Recipe book: unresolved material item ${item}`);
          materials.push({ item, count });
        }
      }
    }
    recipes.push({
      id: integerField(record, 'id'),
      item: integerField(record, 'item'),
      count: integerField(record, 'count'),
      category: integerField(record, 'category'),
      craftEvent: integerField(record, 'craftEvent'),
      sort: integerField(record, 'sort'),
      stages: numberArray(record.stages),
      freeCraft: integerField(record, 'freeCraft'),
      materials,
      stations: numberArray(record.stations),
    });
  }

  const stationsRoot = asObject(stationsData, 'stations');
  const stationRows = stationsRoot.stations;
  if (!Array.isArray(stationRows)) throw new Error('Recipe book: "stations" must be an array');
  const stations: StationDefinition[] = [];
  for (const raw of stationRows) {
    const record = asObject(raw, 'station');
    const name = asObject(record.name, 'station.name');
    stations.push({
      id: integerField(record, 'id'),
      name: {
        ja: textOrNull(name.ja),
        zh: textOrNull(name.zh),
        en: textOrNull(name.en),
      },
      item: integerField(record, 'item'),
      recipe: integerField(record, 'recipe'),
      recipes: numberArray(record.recipes),
      recipesEx: numberArray(record.recipesEx),
    });
  }

  const categories: CraftCategory[] = [];
  const categoriesRaw = recipesRoot.categories;
  if (Array.isArray(categoriesRaw)) {
    for (const raw of categoriesRaw) {
      const record = asObject(raw, 'category');
      const ja = textOrNull(record.ja);
      categories.push({ id: integerField(record, 'id'), ja, zh: ja !== null ? CATEGORY_ZH[ja] ?? null : null });
    }
  }

  return new RecipeBook(recipes, stations, categories);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Recipe book: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function integerField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Recipe book: "${key}" must be an integer`);
  }
  return value;
}

function numberArray(value: unknown): readonly number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is number => typeof entry === 'number');
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
