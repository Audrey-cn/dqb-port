/**
 * Biome generation data (`tables/biomes.json`) and the REAL island biomaps
 * (`tables/biomemaps.json`, built from `biomap_stage1..5.json`).
 *
 * Real: BiomeAsset `_Blocks` reference BiomeBlockAsset **rule sets** (rows from
 * the referenced key up to the next ten-key), their `_BlockRates`, biome height
 * ranges, cave types and the BiomeDefine cave parameters. Biomap cells carry
 * the real `BiomeAsset._key` in the low byte and the real land modifier in the
 * high byte (exported from `Assets/Game/Bundles/Biomemap/stageN.bytes`).
 *
 * Approximate (documented in README-WAVE12): height/strata/cave heuristics and
 * the one-cell = one-block scale. Rule categories (rangeCondition 1 = filler,
 * 3 = surface, 2 = water/bedrock) are inferred from the rows.
 */
export interface BiomeRule {
  id: number;
  label: string | null;
  block: number;
  rangeCondition: number;
  rangeArgs: readonly number[];
  settingCondition: number;
  settingArgs: readonly number[];
  noise: number;
  noiseMin: number;
  noiseMax: number;
}

export interface BiomeDefinition {
  id: number;
  label: string | null;
  type: number;
  heightMin: number;
  heightMax: number;
  noise: number;
  erodeLevel: number;
  waterErode: number;
  dioramaBlock: number;
  coast: number;
  lakeSurface: number;
  lakeUnderground: number;
  mapSwapEnable: number;
  caveType: number;
  cliffBlockNoise: number;
  cliffBlockNoiseRate: number;
  cliffBlockUpper: number;
  cliffBlockLower: number;
  blocks: readonly number[];
  blockRates: readonly number[];
  bgParts: readonly number[];
}

export interface CaveParams {
  widthMin: number;
  widthMax: number;
  heightMin: number;
  heightMax: number;
  yMin: number;
  yMax: number;
}

/**
 * `BiomeBlockAsset` rows that carry a `_JLabel` but are not referenced by any
 * BiomeAsset `_Blocks` row (pipeline/out/data/gop/BiomeBlockAsset.json: keys
 * 185, 315, 725, 735). BlockGrid.GetBlockList (RVA 0x74AD90) walks a rule
 * group until the next labelled row, so these still terminate the preceding
 * group even though no biome starts a group there.
 */
const UNREFERENCED_RULE_HEADS = [185, 315, 725, 735] as const;

export class BiomeTable {
  private readonly byId = new Map<number, BiomeDefinition>();
  private readonly rules = new Map<number, BiomeRule>();
  private readonly exactRules = new Map<number, readonly BiomeRule[]>();
  private readonly ruleCache = new Map<number, readonly BiomeRule[]>();
  private readonly resolvedIdCache = new Map<number, number>();
  private readonly warnedUnknown = new Set<number>();
  private readonly groupHeads: readonly number[];
  readonly caveParams: CaveParams;

  constructor(biomes: readonly BiomeDefinition[], rules: readonly BiomeRule[], caveParams: CaveParams) {
    for (const biome of biomes) this.byId.set(biome.id, biome);
    for (const rule of rules) this.rules.set(rule.id, rule);
    this.caveParams = caveParams;
    for (const biome of biomes) this.exactRules.set(biome.id, this.collectExactRules(biome.id));
    // BlockGrid.GetBlockList rule groups (RVA 0x74AD90) run from a referenced
    // head key to the next row that carries a `_JLabel`. The engine table does
    // not ship the label flag, so the four unreferenced labelled heads are
    // transcribed here (see UNREFERENCED_RULE_HEADS) and the rest are exactly
    // the biome `_Blocks` references.
    const heads = new Set<number>(UNREFERENCED_RULE_HEADS);
    for (const biome of biomes) {
      for (const reference of biome.blocks) if (reference > 0) heads.add(reference);
    }
    this.groupHeads = [...heads].sort((a, b) => a - b);
  }

  get(id: number): BiomeDefinition | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.byId.size;
  }

  /**
   * Resolves a real biomap id to a biome that actually carries a
   * BiomeBlockAsset rule set. Real ids not present in `biomes.json` (or with an
   * empty rule set) fall back to the nearest id by absolute distance; ties pick
   * the lower id. The fallback is logged once per id.
   */
  resolve(id: number): BiomeDefinition | undefined {
    const resolved = this.resolveId(id);
    return this.byId.get(resolved);
  }

  /** Nearest rule-bearing id for an otherwise unusable biomap id. */
  resolveId(id: number): number {
    if (this.ruleCacheFor(id).length > 0) return id;
    const cached = this.resolvedIdCache.get(id);
    if (cached !== undefined) return cached;
    let best = -1;
    let bestDistance = Infinity;
    for (const candidate of this.byId.keys()) {
      if (this.ruleCacheFor(candidate).length === 0) continue;
      const distance = Math.abs(candidate - id);
      if (distance < bestDistance || (distance === bestDistance && candidate < best)) {
        best = candidate;
        bestDistance = distance;
      }
    }
    const resolved = best >= 0 ? best : id;
    this.resolvedIdCache.set(id, resolved);
    if (resolved !== id && !this.warnedUnknown.has(id)) {
      this.warnedUnknown.add(id);
      console.warn(
        `biomes: real biomap id ${id} has no BiomeBlockAsset rule set; ` +
          `using nearest id ${resolved} (rule-set categories)`,
      );
    }
    return resolved;
  }

  /** Rule set for a referenced BiomeBlockAsset key (key .. next ten-key). */
  ruleSet(referenceKey: number): readonly BiomeRule[] {
    const out: BiomeRule[] = [];
    const limit = referenceKey % 10 === 0 ? referenceKey + 10 : referenceKey + (10 - (referenceKey % 10));
    for (const rule of this.rules.values()) {
      if (rule.id >= referenceKey && rule.id < limit) out.push(rule);
    }
    return out;
  }

  /**
   * The real BlockGrid.GetBlockList group (RVA 0x74AD90): every rule row from
   * `referenceKey` up to the next labelled head, ascending. This is what the
   * game iterates for one biome `_Blocks` reference; `ruleSet` keeps the older
   * ten-key approximation for callers that only need a category sample.
   */
  ruleGroup(referenceKey: number): readonly BiomeRule[] {
    let end = Infinity;
    for (const head of this.groupHeads) {
      if (head > referenceKey && head < end) end = head;
    }
    const out: BiomeRule[] = [];
    for (const rule of this.rules.values()) {
      if (rule.id >= referenceKey && rule.id < end) out.push(rule);
    }
    out.sort((a, b) => a.id - b.id);
    return out;
  }

  /** All rules contributed by the biome's `_Blocks` list, with their weights. */
  rulesForBiome(biomeId: number): readonly { rule: BiomeRule; weight: number }[] {
    const biome = this.byId.get(this.resolveId(biomeId));
    if (biome === undefined) return [];
    const out: { rule: BiomeRule; weight: number }[] = [];
    biome.blocks.forEach((reference, index) => {
      if (reference <= 0) return;
      const weight = biome.blockRates[index] ?? 0;
      for (const rule of this.ruleSet(reference)) out.push({ rule, weight });
    });
    return out;
  }

  private ruleCacheFor(id: number): readonly BiomeRule[] {
    const known = this.exactRules.get(id);
    if (known !== undefined) return known;
    const cached = this.ruleCache.get(id);
    if (cached !== undefined) return cached;
    const rules = this.collectExactRules(id);
    this.ruleCache.set(id, rules);
    return rules;
  }

  private collectExactRules(biomeId: number): readonly BiomeRule[] {
    const biome = this.byId.get(biomeId);
    if (biome === undefined) return [];
    const out: BiomeRule[] = [];
    biome.blocks.forEach((reference) => {
      if (reference <= 0) return;
      for (const rule of this.ruleSet(reference)) out.push(rule);
    });
    return out;
  }

  /**
   * Weighted block for a range category. Surface = range 3 when available,
   * else range 1; filler = range 1; water = range 2 rows flagged setting 1
   * (the 水 rows) with a block-80 preference; bedrock = range 2 rows with
   * setting 0 / block 1. The range-2 set mixes water and bedrock, so the
   * category filter matters (README-WAVE12).
   */
  pickBlock(biomeId: number, kind: 'surface' | 'filler' | 'water' | 'bedrock', random: () => number): number {
    const weighted = this.rulesForBiome(biomeId);
    const range2 = weighted.filter((entry) => entry.rule.rangeCondition === 2);
    const candidates = kind === 'surface'
      ? (weighted.some((entry) => entry.rule.rangeCondition === 3)
        ? weighted.filter((entry) => entry.rule.rangeCondition === 3)
        : weighted.filter((entry) => entry.rule.rangeCondition === 1))
      : kind === 'filler'
        ? weighted.filter((entry) => entry.rule.rangeCondition === 1)
        : kind === 'water'
          ? (range2.filter((entry) => entry.rule.settingCondition === 1 || entry.rule.block === 80).length > 0
            ? range2.filter((entry) => entry.rule.settingCondition === 1 || entry.rule.block === 80)
            : range2)
          : (range2.filter((entry) => entry.rule.settingCondition === 0 || entry.rule.block === 1).length > 0
            ? range2.filter((entry) => entry.rule.settingCondition === 0 || entry.rule.block === 1)
            : range2);
    if (candidates.length === 0) {
      if (kind === 'bedrock') return 1;
      if (kind === 'water') return 80;
      return weighted[0]?.rule.block ?? 0;
    }
    const total = candidates.reduce((sum, entry) => sum + Math.max(1, entry.weight), 0);
    let roll = random() * total;
    for (const entry of candidates) {
      roll -= Math.max(1, entry.weight);
      if (roll <= 0) return entry.rule.block;
    }
    return candidates[candidates.length - 1].rule.block;
  }
}

export interface BiomemapStage {
  width: number;
  height: number;
  /** Raw little-endian u16 cells: `(flags << 8) | biome`. */
  cells: readonly number[];
  /** Real `BiomeAsset._key` per cell (low byte; 7 = sea). */
  biome: readonly number[];
  /** Real land-modifier flags per cell (high byte, NOT clipped to 0..8). */
  flags: readonly number[];
  /** Fraction of cells whose real biome id is the sea id (7). */
  seaFraction: number;
  /** True when parsed from a real export (biome/flags), false for the legacy PNG table. */
  real: boolean;
  /** Legacy PNG metadata; empty/0 for real exports. */
  seaCluster: number;
  clusters: readonly { rank: number; cells: number; fraction: number; hue: number }[];
  paletteByCluster: readonly number[];
}

export class BiomemapSet {
  readonly stages: Map<number, BiomemapStage>;

  constructor(stages: Map<number, BiomemapStage>) {
    this.stages = stages;
  }

  get(stage: number): BiomemapStage | undefined {
    return this.stages.get(stage);
  }
}

export interface DioramaStampDef {
  biome: number;
  dioramaId: number;
  label: string | null;
  resource: number;
  level: string;
  bytes: number;
}

export class DioramaStampTable {
  readonly placements: readonly DioramaStampDef[];

  constructor(placements: readonly DioramaStampDef[]) {
    this.placements = placements;
  }

  forBiome(biome: number): readonly DioramaStampDef[] {
    return this.placements.filter((placement) => placement.biome === biome);
  }
}

export function parseBiomeTable(data: unknown): BiomeTable {
  const root = asObject(data, 'biomes');
  const rows = root.biomes;
  const ruleRows = root.rules;
  if (!Array.isArray(rows) || !Array.isArray(ruleRows)) throw new Error('Biomes: bad arrays');
  const caveRaw = asObject(root.caveParams ?? {}, 'caveParams');
  const numberOr = (key: string, fallback: number): number =>
    typeof caveRaw[key] === 'number' ? (caveRaw[key] as number) : fallback;
  const biomes = rows.map((raw) => {
    const record = asObject(raw, 'biome');
    return {
      id: record.id as number,
      label: textOrNull(record.label),
      type: record.type as number,
      heightMin: record.heightMin as number,
      heightMax: record.heightMax as number,
      noise: record.noise as number,
      erodeLevel: record.erodeLevel as number,
      waterErode: record.waterErode as number,
      dioramaBlock: record.dioramaBlock as number,
      coast: record.coast as number,
      lakeSurface: record.lakeSurface as number,
      lakeUnderground: record.lakeUnderground as number,
      mapSwapEnable: record.mapSwapEnable as number,
      caveType: record.caveType as number,
      cliffBlockNoise: record.cliffBlockNoise as number,
      cliffBlockNoiseRate: record.cliffBlockNoiseRate as number,
      cliffBlockUpper: record.cliffBlockUpper as number,
      cliffBlockLower: record.cliffBlockLower as number,
      blocks: numberArray(record.blocks),
      blockRates: numberArray(record.blockRates),
      bgParts: numberArray(record.bgParts),
    };
  });
  const rules = ruleRows.map((raw) => {
    const record = asObject(raw, 'rule');
    return {
      id: record.id as number,
      label: textOrNull(record.label),
      block: record.block as number,
      rangeCondition: record.rangeCondition as number,
      rangeArgs: numberArray(record.rangeArgs),
      settingCondition: record.settingCondition as number,
      settingArgs: numberArray(record.settingArgs),
      noise: record.noise as number,
      noiseMin: record.noiseMin as number,
      noiseMax: record.noiseMax as number,
    };
  });
  return new BiomeTable(biomes, rules, {
    widthMin: numberOr('widthMin', 3), widthMax: numberOr('widthMax', 5),
    heightMin: numberOr('heightMin', 2), heightMax: numberOr('heightMax', 5),
    yMin: numberOr('yMin', 3), yMax: numberOr('yMax', 7),
  });
}

export function parseBiomemapSet(data: unknown): BiomemapSet {
  const root = asObject(data, 'biomemaps');
  const stagesRaw = asObject(root.stages, 'stages');
  const stages = new Map<number, BiomemapStage>();
  for (const [key, value] of Object.entries(stagesRaw)) {
    const stage = Number(key);
    const record = asObject(value, `stage${key}`);
    const width = record.width as number;
    const height = record.height as number;
    if (typeof width !== 'number' || !Number.isInteger(width) || width <= 0) throw new Error(`Biomemap stage${key}: bad width`);
    if (typeof height !== 'number' || !Number.isInteger(height) || height <= 0) throw new Error(`Biomemap stage${key}: bad height`);
    const count = width * height;
    const cells = numberArray(record.cells);
    if (cells.length !== count) throw new Error(`Biomemap stage${key}: cells length != width*height`);
    // Real exports carry `biome`/`flags`; the legacy PNG table carried
    // `biomeCells`/`high`. Both become the same real-id/flags view.
    const real = Array.isArray(record.biome) && Array.isArray(record.flags);
    const biome = real ? numberArray(record.biome) : numberArray(record.biomeCells);
    const flags = real ? numberArray(record.flags) : numberArray(record.high);
    if (biome.length !== count) throw new Error(`Biomemap stage${key}: biome length != width*height`);
    if (flags.length !== count) throw new Error(`Biomemap stage${key}: flags length != width*height`);
    const seaFraction = typeof record.seaFraction === 'number'
      ? (record.seaFraction as number)
      : biome.reduce((sum, id) => sum + (id === 7 ? 1 : 0), 0) / count;
    stages.set(stage, {
      width,
      height,
      cells,
      biome,
      flags,
      seaFraction,
      real,
      seaCluster: typeof record.seaCluster === 'number' ? (record.seaCluster as number) : 0,
      clusters: Array.isArray(record.clusters) ? record.clusters as BiomemapStage['clusters'] : [],
      paletteByCluster: numberArray(record.paletteByCluster),
    });
  }
  return new BiomemapSet(stages);
}

export function parseDioramaStamps(data: unknown): DioramaStampTable {
  const root = asObject(data, 'dioramas');
  const rows = root.placements;
  if (!Array.isArray(rows)) throw new Error('Dioramas: bad placements');
  const placements: DioramaStampDef[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'placement');
    placements.push({
      biome: record.biome as number,
      dioramaId: record.dioramaId as number,
      label: textOrNull(record.label),
      resource: record.resource as number,
      level: record.level as string,
      bytes: record.bytes as number,
    });
  }
  return new DioramaStampTable(placements);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Biome data: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberArray(value: unknown): readonly number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is number => typeof entry === 'number');
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}
