/**
 * W16-WORLDGEN: terrain transcribed from the game's own world generator.
 *
 * Every formula below cites the decompiled native function it comes from
 * (`spec/worldgen.md`, evidence files `pipeline/out/spec/worldgen/*.c` and the
 * W16 additions in `pipeline/out/spec/worldgen-w16/*.c`).
 *
 * Transcribed (real):
 *  - Perlin gradient noise: BiomeMapPerlinNoise (permutation table 256,
 *    fade ((t*6-15)*t+10)*t*t*t, 2-D grad = (h&1) ? x-y : x+y, 3-D grad
 *    h<8 ? x : y; h<4 ? y : h==12||14 ? x : z; output ((v+1)*0.5) in
 *    [0,1])                                        RVA 0x7450A0 / 0x745820
 *  - public octave GetNoise: rotation (2-D: 0.3z+0.5196x, -0.3x+0.5196z;
 *    3-D: Matrix3 columns {(0.866,0,-0.5),(0,1,0),(0.5,0,0.866)}), frequency
 *    1/(Smooth+0.001) doubled per octave, 0.6 already in the 2D matrix,
 *    octave weights 1, 1/2, 1/4, …, [0.15,0.85] remap and curve processing
 *                                                   RVA 0x744D40 / 0x7453B0
 *  - height: h = trunc(n*(HeightMax-HeightMin+3) + HeightMin - 1), clamped to
 *    [HeightMin,HeightMax]; ErodeLevel != 0 blends up to 3 distinct neighbouring
 *    biomes (AroundData distance list, weights 4.5 - distance) and a per-neighbour
 *    cliff-flat smoothing with BiomeDefine 12 = 400  RVA 0x7478E0
 *  - column blocks: BlockGrid.GetBlockList rule semantics (rangeCondition
 *    0/1/2/3, settingCondition 0/1/2/3/4, _NoiseMin/_NoiseMax gate)
 *                                                   RVA 0x74AD90
 *  - lake / sea / coast overrides: HeightData height==2 propagation over the
 *    40 AroundData offsets (m_bLake or m_bSea), block 80 -> m_uWaterBlock,
 *    _Coast on the top block when m_bSea && height < 4, _LakeSurface at y=2 /
 *    _LakeUnderground at y=1 when m_bLake && height < 4     RVA 0x7478E0
 *  - cliff decoration: _CliffBlockUpper/Lower above the top cell when a
 *    cliff biome's 3-D noise gate passes                  RVA 0x7478E0
 *  - cave routes: BiomeMap.MakeCave / GetCaveEntrance / GetCaveRange /
 *    CanMakeCave / IsCaveIn / IsCaveBranchEnable, with real
 *    BiomeCaveStruct entrance/route/branch parameters from
 *    BiomeCaveAsset via StageLevelAreaAsset     RVA 0x657480/0x6579A0/0x6543B0
 *  - cave carving: BiomeCaveJob.shave ellipsoid (aspect height/(2*radius),
 *    air overwrite)                                  RVA 0x4766D0
 *  - cave size/position noise: GetCaveWidth/GetCaveHeight/GetCavePosY
 *                                                   RVA 0x655150/0x654B80/0x654EC0
 *  - ocean surface: un-generated level area 0 cells are left empty; the water
 *    rule (BiomeBlockAsset block 80, range 2 [2,3), settingCondition 1) and the
 *    lake/sea propagation key on HeightData height == 2, i.e. sea surface y=2
 *                                                   RVA 0x7478E0/0x74AD90
 *
 * RNG: UnityPlayer.dll InitState 0x12DBE0 and Random.value 0x12E620.
 * W18 tests compare seeded byte tables and border samples to those native
 * functions in isolation. A live run starts with a time-dependent seed.
 *
 * RealTerrain retains the compressed one-block-per-cell mode. ScaledTerrain
 * samples 16-block cells via TerrainHeaders and the BiomeBorders profiles.
 */
import type { BiomeDefinition, BiomeRule, BiomeTable } from './biomes';
import type { BiomemapStage } from './biomes';

export const BIOME_CELL = 16;
/**
 * Block coordinate sampled for a biomap cell at the 1-cell = 1-block scale.
 * The native 24x24 sub-block sweep covers indices 4..19 of the cell; index 12
 * (cell centre) is `x*16 + 8`, not +4. Keeping the 16-block `BIOME_CELL`
 * multiplier preserves the noise frequency; the engine only compresses the
 * output grid.
 */
export function cellSampleBlock(cell: number): number {
  return cell * BIOME_CELL + 8;
}
export const WORLD_HEIGHT = 32;
/** Real stage level-area 0 is the sea/un-generated area (IsGenerate RVA 0x46C0). */
const UNGENERATED_LEVEL_AREA = 0;
/** BiomeDefineAsset key 5 (境界線固定サイズ) = 4 — GetBiomeBorder fixed size. */
export const BORDER_FIXED_SIZE = 4;
/** BiomeDefineAsset key 12 (崖フラット) = 400 — cliff smoothing constant. */
export const CLIFF_FLAT = 400;
/** BlockGrid.WATER_BLOCK (RVA 0x74AD90) and HeightData.m_uWaterBlock default. */
export const WATER_BLOCK = 80;
/**
 * Sea/ocean surface. The water rule (`_Block 80, rangeCondition 2, args [2,0],
 * settingCondition 1`) fills y=2, and HeightData height==2 triggers the
 * lake/sea propagation; un-generated level area 0 is not voxel-filled at all
 * (the game renders the ocean with WaterManager). W17: un-generated cells now
 * emit NO blocks at all (matching `BlockGrid.Generate` skipping level area 0);
 * the sea is drawn by one merged surface mesh at `OCEAN_SURFACE_Y +
 * FLUID_TOP_LIFT` (see `render/sea-surface.ts`). This constant is its height.
 */
export const OCEAN_SURFACE_Y = 2;

/**
 * BiomeNoiseAsset rows for height, border, cave, cliff and block noise.
 * Source: pipeline/out/data/gop/BiomeNoiseAsset.json.
 */
interface NoiseRow {
  smooth: number;
  level: number;
  lowest: number;
  highest: number;
  curve?: number;
  /** _CurveType 1 uses _CurveParams[0] as a step in percent. */
  step?: number;
}
const NOISE_ROWS: Readonly<Record<number, NoiseRow>> = {
  1: { smooth: 40, level: 1, lowest: 0, highest: 100 },
  2: { smooth: 40, level: 1, lowest: 10, highest: 100 },
  3: { smooth: 20, level: 1, lowest: -70, highest: 100, curve: -50 },
  4: { smooth: 40, level: 1, lowest: 0, highest: 100 },
  5: { smooth: 25, level: 3, lowest: 0, highest: 100 },
  6: { smooth: 20, level: 2, lowest: 0, highest: 100, step: 10 },
  7: { smooth: 0, level: 0, lowest: 0, highest: 100 },
  8: { smooth: 20, level: 1, lowest: -70, highest: 100, curve: -50 },
  10: { smooth: 8, level: 2, lowest: 0, highest: 100 },
  11: { smooth: 8, level: 2, lowest: 0, highest: 100 },
  12: { smooth: 23, level: 0, lowest: 0, highest: 100 },
  13: { smooth: 100, level: 0, lowest: 50, highest: 50 },
  14: { smooth: 10, level: 0, lowest: 0, highest: 100 },
  20: { smooth: 20, level: 3, lowest: 0, highest: 100 },
  22: { smooth: 15, level: 1, lowest: 0, highest: 100, curve: 30 },
  23: { smooth: 40, level: 1, lowest: -40, highest: 100 },
};
const f = Math.fround;
/** BiomeMapPerlinNoise private constants (RVA 0x8703): fNoiseMin/fNoiseMax. */
const NOISE_MIN = f(0.15);
const NOISE_MAX = f(0.85);
/** BiomeMapPerlinNoise.fFrequencyRate (0.6) — octave-start frequency factor. */
const FREQUENCY_RATE = f(0.6);

/** xorshift mix used by BiomeMap.GetRandomByBlock / GetBlockList hashes. */
export function mixRandom(seed: number): number {
  let u = seed >>> 0;
  u = (Math.imul((u >>> 30) ^ u, 0x6c078965) + 1) >>> 0;
  let v = (Math.imul((u >>> 30) ^ u, 0x6c078965) + 2) >>> 0;
  u = (Math.imul(u, 0x800) ^ u) >>> 0;
  v = (Math.imul((v >>> 30) ^ v, 0x6c078965) + 4) >>> 0;
  return ((((v >>> 11) ^ u) >>> 8) ^ u ^ v) >>> 0;
}

/**
 * UnityPlayer.dll 0x12DBE0 seeds the four words with 0x6c078965*x + 1.
 * Random.value (0x12E620) advances xorshift128 and keeps the low 23 bits.
 */
export class UnityRandom {
  private readonly s = new Uint32Array(4);

  constructor(seed: number) {
    this.init(seed);
  }

  init(seed: number): void {
    this.s[0] = seed;
    for (let i = 1; i < 4; i++) this.s[i] = Math.imul(this.s[i - 1], 0x6c078965) + 1;
  }

  next(): number {
    const s = this.s;
    const t = (s[0] ^ (s[0] << 11)) >>> 0;
    s[0] = s[1];
    s[1] = s[2];
    s[2] = s[3];
    s[3] = (s[3] ^ (s[3] >>> 19) ^ (t ^ (t >>> 8))) >>> 0;
    return s[3];
  }

  value(): number {
    return f((this.next() & 0x7fffff) * f(1 / 8388607));
  }
}

/**
 * BiomeMapPerlinNoise.Initialize (RVA 0x745FD0): 256 entries built by repeatedly
 * re-seeding UnityEngine.Random from the previous value.
 */
export function makePermutation(seed: number): Uint8Array {
  const perm = new Uint8Array(256);
  const rand = new UnityRandom(seed);
  let state = seed >>> 0;
  for (let i = 0; i < 256; i++) {
    rand.init(state);
    state = Math.trunc(rand.value() * 4294967296) >>> 0;
    perm[i] = Math.trunc(f(rand.value() * 255));
  }
  return perm;
}

/** BiomeMap.SetSeed (RVA 0x65A170): m_uSeedRandom = first Random.value of seed. */
export function makeStateRandom(seed: number): number {
  const rand = new UnityRandom(seed);
  return Math.trunc(rand.value() * 4294967296) >>> 0;
}

function fade(t: number): number {
  const polynomial = f(f(f(f(t * 6) - 15) * t) + 10);
  return f(polynomial * f(f(t * t) * t));
}

function lerp(a: number, b: number, t: number): number {
  return f(a + f(f(b - a) * t));
}

/** 2-D gradient, BiomeMapPerlinNoise.Grad (RVA 0x745F50): parity picks x+y / x-y. */
function grad2(hash: number, x: number, y: number): number {
  return f(hash & 1 ? x - y : x + y);
}

/** 3-D gradient, BiomeMapPerlinNoise.Grad (RVA 0x745F80). */
function grad3(hash: number, x: number, y: number, z: number): number {
  const h = hash & 0xf;
  const a = h < 8 ? x : y;
  const b = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return f((hash & 1 ? -a : a) + (hash & 2 ? -b : b));
}

export class PerlinNoise {
  private readonly perm: Uint8Array;

  constructor(seed: number) {
    this.perm = makePermutation(seed);
  }

  /**
   * Private BiomeMapPerlinNoise.GetNoise(Vector2) (RVA 0x7450A0).
   * Returns [0,1]; classic Perlin with a 256 permutation table.
   */
  noise2(x: number, z: number): number {
    const xi = Math.floor(x);
    const zi = Math.floor(z);
    const fx = f(x - xi);
    const fz = f(z - zi);
    const X = xi & 0xff;
    const p = this.perm;
    const a = p[X];
    const b = p[(X + 1) & 0xff];
    const aa = p[(a + zi) & 0xff];
    const ab = p[(a + zi + 1) & 0xff];
    const ba = p[(b + zi) & 0xff];
    const bb = p[(b + zi + 1) & 0xff];
    // The second permutation lookup already returned the gradient hash.
    const n00 = grad2(aa, fx, fz);
    const n10 = grad2(ba, fx - 1, fz);
    const n01 = grad2(ab, fx, fz - 1);
    const n11 = grad2(bb, fx - 1, fz - 1);
    const u = fade(fx);
    const v = fade(fz);
    return f(lerp(lerp(n00, n01, v), lerp(n10, n11, v), u) + 1) * 0.5;
  }

  /**
   * Private BiomeMapPerlinNoise.GetNoise(Vector3) (RVA 0x745820). Returns [0,1];
   * trilinear interpolation of 8 corner gradients.
   */
  noise3(x: number, y: number, z: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const fx = f(x - xi);
    const fy = f(y - yi);
    const fz = f(z - zi);
    const X = xi & 0xff;
    const Y = yi & 0xff;
    const Z = zi & 0xff;
    const p = this.perm;
    const u = fade(fx);
    const v = fade(fy);
    const w = fade(fz);
    const corner = (dx: number, dy: number, dz: number): number => {
      const a = p[(X + dx) & 0xff];
      const b = p[(a + Y + dy) & 0xff];
      return p[(b + Z + dz) & 0xff];
    };
    const sample = (dx: number, dy: number, dz: number): number =>
      grad3(corner(dx, dy, dz), fx - dx, fy - dy, fz - dz);
    const n000 = sample(0, 0, 0);
    const n100 = sample(1, 0, 0);
    const n010 = sample(0, 1, 0);
    const n110 = sample(1, 1, 0);
    const n001 = sample(0, 0, 1);
    const n101 = sample(1, 0, 1);
    const n011 = sample(0, 1, 1);
    const n111 = sample(1, 1, 1);
    const x00 = lerp(n000, n100, u);
    const x10 = lerp(n010, n110, u);
    const x01 = lerp(n001, n101, u);
    const x11 = lerp(n011, n111, u);
    const y0 = lerp(x00, x10, v);
    const y1 = lerp(x01, x11, v);
    return f(lerp(y0, y1, w) + 1) * 0.5;
  }

  /**
   * Public BiomeMapPerlinNoise.GetNoise(Vector3, noiseId) (RVA 0x7453B0):
   * Matrix3 rotation, octave loop at frequency 1/(Smooth+0.001) * 0.6, doubled
   * per octave, weighted mean, then [fNoiseMin,fNoiseMax] -> Lowest..Highest.
   */
  noise3ForId(noiseId: number, x: number, y: number, z: number): number {
    return processNoise3(this, noiseId, x, y, z);
  }

  /** Public 2-D overload (RVA 0x744D40). Use float32 before every integer threshold. */
  noise2ForId(noiseId: number, x: number, z: number): number {
    const row = NOISE_ROWS[noiseId];
    if (!row) return 0;
    let freq = f(1 / f(row.smooth + f(0.001)));
    const rx = f(f(f(0.3) * f(z)) + f(f(0.51961523) * f(x)));
    const rz = f(f(f(-0.3) * f(x)) + f(f(0.51961523) * f(z)));
    let sum = 0, total = 0, weight = 1;
    for (let i = 0; i <= row.level; i++) {
      sum = f(sum + this.noise2(f(rx * freq), f(rz * freq)) * weight);
      total += weight;
      weight *= 0.5;
      freq *= 2;
    }
    return mapNoise(f(sum / total), row);
  }
}

function mapNoise(raw: number, row: NoiseRow): number {
  let p = raw <= NOISE_MIN ? 0 : raw >= NOISE_MAX ? 1 : f(f(raw - NOISE_MIN) / f(NOISE_MAX - NOISE_MIN));
  const lo = f(row.lowest / 100);
  if (row.lowest === row.highest) return lo;
  if (row.curve) {
    const amount = Math.abs(row.curve);
    const eased = row.curve < 0 ? f(p * p) : f(1 - f(f(1 - p) * f(1 - p)));
    p = f(f(f(amount * eased) / 100) + f(f((100 - amount) * p) / 100));
  }
  const v = Math.max(0, Math.min(1, lerp(lo, f(row.highest / 100), p)));
  if (!row.step) return v;
  const step = f(row.step / 100);
  const q = f(v / step);
  const i = Math.trunc(q);
  const t = f(f(q - i) * 2 - 1);
  const t5 = f(f(f(f(t * t) * t) * t) * t);
  return f(f(i + f(1 + t5) * 0.5) * step);
}

/*
 * The 3-D path calls `Matrix3.op_Multiply` at 0x3634E0 (79 bytes). That body
 * sums each 3-float column of the matrix and multiplies the corresponding
 * vector component by the sum (IL2CPP may have folded this method with a
 * different operator; this is the code the caller at 0x7453B0 actually
 * reaches). With the constructed columns
 * (0.8660254, 0, -0.5), (0, 1, 0), (0.5, 0, 0.8660254) the sums are
 * 0.3660254, 1.0, 1.3660254, i.e. the noise sample is scaled per axis.
 */
const MATRIX_SUM_X = f(f(0.8660254) - 0.5);
const MATRIX_SUM_Y = 1.0;
const MATRIX_SUM_Z = f(0.5 + f(0.8660254));

function processNoise3(perlin: PerlinNoise, noiseId: number, x: number, y: number, z: number): number {
  const row = NOISE_ROWS[noiseId];
  if (!row) return 0;
  let freq = f(1 / f(row.smooth + f(0.001)));
  const rx = f(MATRIX_SUM_X * f(x));
  const ry = f(MATRIX_SUM_Y * f(y));
  const rz = f(MATRIX_SUM_Z * f(z));
  let sum = 0, total = 0, weight = 1;
  for (let i = 0; i <= row.level; i++) {
    sum = f(sum + weight * perlin.noise3(f(f(rx * freq) * FREQUENCY_RATE), f(f(ry * freq) * FREQUENCY_RATE), f(f(rz * freq) * FREQUENCY_RATE)));
    total += weight;
    weight *= 0.5;
    freq *= 2;
  }
  return mapNoise(f(sum / total), row);
}

/**
 * Height conversion from BlockGrid.Generate (RVA 0x7478E0):
 *   if (ErodeLevel == 0 && (HeightMax == 0 || HeightMin == HeightMax)) h = HeightMin
 *   else h = trunc((HeightMax-HeightMin+3) * noise + HeightMin - 1.0) clamped to
 *            [HeightMin, HeightMax]
 */
export function biomeHeightFormula(
  heightMin: number,
  heightMax: number,
  erodeLevel: number,
  noise: number,
): number {
  if (erodeLevel === 0 && (heightMax === 0 || heightMin === heightMax)) return heightMin;
  if (heightMax === 0) heightMax = heightMin;
  const value = f(f(f(f(noise) * (heightMax - heightMin + 3)) + heightMin) - 1);
  const h = Math.trunc(value);
  return h < heightMin ? heightMin : h > heightMax ? heightMax : h;
}

/** One AroundData row from BlockGrid.s_aroundDataList (40 entries, RVA 0x74C010). */
export interface AroundOffset {
  dx: number;
  dz: number;
  distance: number;
}
/** The 40 s_aroundDataList rows in native order (distances 1, √2, 2, √5, 2√2, 3, √10, 4). */
export const AROUND_DATA: readonly AroundOffset[] = buildAroundData();

function buildAroundData(): AroundOffset[] {
  const groups: { distance: number; offsets: [number, number][] }[] = [
    { distance: 1, offsets: [[-1, 0], [0, -1], [1, 0], [0, 1]] },
    { distance: Math.SQRT2, offsets: [[-1, -1], [-1, 1], [1, -1], [1, 1]] },
    { distance: 2, offsets: [[-2, 0], [0, -2], [0, 2], [2, 0]] },
    {
      distance: Math.sqrt(5),
      offsets: [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]],
    },
    { distance: 2 * Math.SQRT2, offsets: [[-2, -2], [-2, 2], [2, -2], [2, 2]] },
    { distance: 3, offsets: [[-3, 0], [0, -3], [0, 3], [3, 0]] },
    {
      distance: Math.sqrt(10),
      offsets: [[-3, -1], [-3, 1], [-1, -3], [-1, 3], [1, -3], [1, 3], [3, -1], [3, 1]],
    },
    { distance: 4, offsets: [[-4, 0], [0, -4], [0, 4], [4, 0]] },
  ];
  const out: AroundOffset[] = [];
  for (const group of groups) {
    // 0x74C010 stores e.g. 0x3fb50481 (1.4142f), not exact sqrt(2).
    const distance = f(Math.round(group.distance * 10000) / 10000);
    for (const [dx, dz] of group.offsets) out.push({ dx, dz, distance });
  }
  return out;
}

/** BlockGrid.s_nCliffAround (8 neighbour pairs, RVA 0x74C010 static blob). */
export const CLIFF_AROUND: readonly [number, number][] = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1],
];

/** Neighbour data the erosion blend reads (subset of BiomeStruct). */
export interface ErosionNeighbour {
  noise?: number;
  heightMin: number;
  heightMax: number;
  erodeLevel: number;
  distance: number;
}

/**
 * BlockGrid.Generate erode path (RVA 0x7478E0 ~L880-1085). The native code
 * collects up to three distinct neighbour biomes in the 40-cell AroundData
 * window, weights each biome's noise at the same point by `4.5 - distance`,
 * then blends from each lower candidate using (2.25-distance)/2.25
 * (RVA 0x749674, xmm14 = 2.25f, .rdata RVA 0x22714ec).
 */
export function erodedBiomeHeight(
  self: { heightMin: number; heightMax: number; erodeLevel: number },
  neighbours: readonly ErosionNeighbour[],
  noise: number,
): number {
  let sum = f(noise * 4.5);
  let denominator = 4.5;
  for (const neighbour of neighbours) {
    if (neighbour.erodeLevel === 0) continue;
    const weight = f(4.5 - neighbour.distance);
    sum = f(sum + f((neighbour.noise ?? noise) * weight));
    denominator = f(denominator + weight);
  }
  const max = self.heightMax || self.heightMin;
  const mixed = f(sum / denominator);
  let height = biomeHeightFormula(self.heightMin, max, self.erodeLevel, mixed);
  for (const neighbour of neighbours) {
    let nMin = neighbour.heightMin;
    let nMax = neighbour.heightMax === 0 ? neighbour.heightMin : neighbour.heightMax;
    if (nMin < self.heightMin) nMin += 1;
    if (nMax < max) nMax += 1;
    const candidate = neighbour.erodeLevel === 0
      ? nMin
      : biomeHeightFormula(nMin, nMax, neighbour.erodeLevel, mixed);
    if (candidate < height) {
      const k = f(f(f(2.25 - neighbour.distance) / 2.25) * (CLIFF_FLAT / 100));
      const keep = f(1 / f(f(Math.exp(k)) + 1));
      height = Math.trunc(f(f(f(keep * (height - candidate)) + 0.5) + candidate));
    }
  }
  return height;
}

/** Result of one rangeCondition evaluation: [start, end) vertical band. */
export interface RuleBand {
  start: number;
  end: number;
}

/**
 * Vertical band from BlockGrid.GetBlockList (RVA 0x74AD90):
 *  1: [floor(args0*h/100), args1 ? ceil(args1*h/100) : start+1)
 *  2: [args0, args1 ? args1+1 : args0+1)
 *  3: [h-1, h)   (surface cell)
 *  0: empty
 */
export function ruleBand(rule: BiomeRule, height: number): RuleBand {
  if (rule.rangeCondition === 1) {
    const start = Math.floor((rule.rangeArgs[0] ?? 0) * height / 100);
    const end = rule.rangeArgs[1]
      ? Math.floor(((rule.rangeArgs[1] * height) + 99) / 100)
      : start + 1;
    return { start, end };
  }
  if (rule.rangeCondition === 2) {
    const start = rule.rangeArgs[0] ?? 0;
    const end = rule.rangeArgs[1] ? rule.rangeArgs[1] + 1 : start + 1;
    return { start, end };
  }
  if (rule.rangeCondition === 3) {
    return { start: height - 1, end: height };
  }
  return { start: 0, end: 0 };
}

/**
 * Deterministic per-column random used by SettingCondition 3 (RVA 0x74AD90).
 * Mirrors the native xorshift mix over (x, z, y, m_uSeedRandom).
 */
export function ruleRandom(x: number, z: number, y: number, seedRandom: number): number {
  let u = ((z * 0x600 + x) * 0x20 + 0xc5fef0f9 + seedRandom + y) >>> 0;
  u = (Math.imul((u >>> 30) ^ u, 0x6c078965) + 1) >>> 0;
  let v = (Math.imul((u >>> 30) ^ u, 0x6c078965) + 2) >>> 0;
  u = (Math.imul(u, 0x800) ^ u) >>> 0;
  v = (Math.imul((v >>> 30) ^ v, 0x6c078965) + 4) >>> 0;
  return (((((v >>> 11) ^ u) >>> 8) ^ u ^ v) >>> 0) % 100;
}

/**
 * BiomeMap.GetRandomByBlock(x, z, seed) (RVA 0x46C4A0): the same xorshift mix
 * over `z*0x600 + x + seedRandom + seed`; cliff decoration tests its parity.
 */
export function blockRandom(x: number, z: number, seed: number, seedRandom: number): number {
  return mixRandom((z * 0x600 + x + seedRandom + seed) >>> 0);
}

export interface ColumnContext {
  /** Random seed part from BiomeMap.SetSeed (m_uSeedRandom). */
  seedRandom: number;
  /** Lake flag (HeightData.m_bLake). */
  lake: boolean;
}

/**
 * One BlockGrid.GetBlockList call (RVA 0x74AD90): clears `list`, applies the
 * rule group in order, returns the (possibly raised) height.
 */
export function applyRuleGroup(
  rules: readonly BiomeRule[],
  height: number,
  x: number,
  z: number,
  list: Uint16Array,
  perlin: PerlinNoise,
  context: ColumnContext,
): number {
  list.fill(0);
  let nHeight = height;
  for (const rule of rules) {
    const band = ruleBand(rule, nHeight);
    if (band.end > nHeight) nHeight = band.end;
    for (let y = band.start; y < band.end; y++) {
      if (y < 0 || y >= WORLD_HEIGHT) continue;
      if (rule.noise !== 0) {
        const gate = perlin.noise3ForId(rule.noise, x + 135.25, y - 1.23, z + 5563.2) * 100;
        if (gate < rule.noiseMin || gate > rule.noiseMax) continue;
      }
      const setting = rule.settingCondition;
      if (setting === 1) {
        if (list[y] !== 0) continue;
      } else if (setting === 2) {
        if (list[y] !== (rule.settingArgs[0] ?? 0)) continue;
      } else if (setting === 3) {
        if (ruleRandom(x, z, y, context.seedRandom) >= (rule.settingArgs[0] ?? 0)) continue;
      } else if (setting === 4) {
        if (!context.lake) continue;
      }
      list[y] = rule.block;
    }
  }
  return nHeight;
}

/** Pick one _Blocks index per source cell (0x7478E0, before GetBiomeBorder). */
export function groupForCell(def: BiomeDefinition, cx: number, cz: number, seedRandom: number): number {
  const total = def.blockRates.reduce((sum, amount) => sum + amount, 0);
  if (total > 0) {
    let roll = mixRandom((cz * 0x600 + cx) * 16 + seedRandom - 0x35e21c37) % total;
    for (let i = 0; i < def.blockRates.length; i++) {
      if (roll < def.blockRates[i]) return def.blocks[i];
      roll -= def.blockRates[i];
    }
  }
  // Sparse test packs can omit the five weights.
  return def.blocks[0] ?? 0;
}

/** Reduced-scale column, one source cell. The block-scale path also blends bands. */
export function buildColumn(
  biome: BiomeDefinition,
  table: BiomeTable,
  height: number,
  x: number,
  z: number,
  perlin: PerlinNoise,
  context: ColumnContext,
): Uint16Array {
  const out = new Uint16Array(WORLD_HEIGHT);
  const key = groupForCell(biome, x, z, context.seedRandom);
  if (key) applyRuleGroup(table.ruleGroup(key), height, cellSampleBlock(x), cellSampleBlock(z), out, perlin, context);
  return out;
}

/** GetCaveWidth (RVA 0x655150): width = clamp(borderDistance - 10, WidthMin, WidthMax). */
export function caveWidth(borderDistance: number, widthMin: number, widthMax: number): number {
  const value = borderDistance - 10;
  if (value < widthMin) return widthMin;
  if (value > widthMax) return widthMax;
  return value;
}

/** GetCaveHeight (RVA 0x654B80), noise id 11 (2-D public GetNoise). Default 2..5. */
export function caveHeight(
  perlin: PerlinNoise,
  biomeX: number,
  biomeZ: number,
  blockX: number,
  blockZ: number,
  heightMin: number,
  heightMax: number,
): number {
  const noise = perlin.noise2ForId(11, blockX - 8 + biomeX * BIOME_CELL + 7.25, blockZ - 8 + biomeZ * BIOME_CELL + f(8.621));
  let h = Math.trunc(f(noise * (heightMax - heightMin + 3))) + 1 + heightMin;
  if (h < heightMin) h = heightMin;
  if (h > heightMax) h = heightMax;
  return h;
}

/** GetCavePosY (RVA 0x654EC0), noise id 12 (2-D public GetNoise). Default 3..7. */
export function cavePosY(
  perlin: PerlinNoise,
  biomeX: number,
  biomeZ: number,
  blockX: number,
  blockZ: number,
  yMin: number,
  yMax: number,
): number {
  const noise = perlin.noise2ForId(12, blockX - 8 + biomeX * BIOME_CELL + f(36.12), blockZ - 8 + biomeZ * BIOME_CELL + f(641.45));
  let y = Math.trunc(f(noise * (yMax - yMin + 3))) + 1 + yMin;
  if (y < yMin) y = yMin;
  if (y > yMax) y = yMax;
  return y;
}

export interface CaveEllipsoid {
  centerX: number;
  centerZ: number;
  radius: number;
  y: number;
  height: number;
}

/**
 * BiomeCaveJob.shave (RVA 0x4766D0): ellipsoid air overwrite.
 * condition ((cx-x)-0.5)^2 * k^2 + (h/2-(y-y0)-0.5)^2 + ((cz-z)-0.5)^2 * k^2 <= (h/2)^2
 * with k = height / (2*radius). Writes air (id 0) for y in [y, min(32, y+height)).
 */
export function carveEllipsoid(
  info: CaveEllipsoid,
  write: (x: number, y: number, z: number) => void,
): void {
  const { centerX, centerZ, radius, y, height } = info;
  const end = Math.min(WORLD_HEIGHT, y + height);
  const aspect = f(height / (radius * 2));
  const limit = (height * 0.5) * (height * 0.5);
  const minX = Math.max(0, Math.trunc(centerX - radius));
  const maxX = Math.trunc(centerX + radius);
  const minZ = Math.max(0, Math.trunc(centerZ - radius));
  const maxZ = Math.trunc(centerZ + radius);
  for (let z = minZ; z < maxZ; z++) {
    for (let x = minX; x < maxX; x++) {
      const dx = f(((centerX - x) - 0.5) * aspect);
      const dz = f(((centerZ - z) - 0.5) * aspect);
      for (let cy = y; cy < end; cy++) {
        const dy = (height * 0.5 - (cy - y)) - 0.5;
        if (f(f(f(dx * dx) + dy * dy) + f(dz * dz)) <= limit) write(x, cy, z);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Cave routes (BiomeMap.MakeCave / GetCaveEntrance/GetCaveRange/CanMakeCave)
// ---------------------------------------------------------------------------

/** BiomeCaveStruct entrance/route parameters (fields +0x54..+0x59). */
export interface CaveRouteParams {
  entranceMin: number;
  entranceMax: number;
  routeMin: number;
  routeMax: number;
  branchRate: number;
  rewardRate: number;
  caveId: number;
}

/** Parsed `cave_routes` table: level-area index -> BiomeCaveStruct values. */
export function parseCaveRoutes(data: unknown, stage: number): Map<number, CaveRouteParams> {
  const out = new Map<number, CaveRouteParams>();
  if (typeof data !== 'object' || data === null) return out;
  const root = data as Record<string, unknown>;
  const stages = root.stages;
  if (typeof stages !== 'object' || stages === null) return out;
  const stageRows = (stages as Record<string, unknown>)[String(stage)];
  if (typeof stageRows !== 'object' || stageRows === null) return out;
  for (const [key, value] of Object.entries(stageRows as Record<string, unknown>)) {
    const index = Number(key);
    if (!Number.isInteger(index) || typeof value !== 'object' || value === null) continue;
    const row = value as Record<string, unknown>;
    const numberOr = (name: string): number => (typeof row[name] === 'number' ? (row[name] as number) : 0);
    out.set(index, {
      entranceMin: numberOr('entranceMin'),
      entranceMax: numberOr('entranceMax'),
      routeMin: numberOr('routeMin'),
      routeMax: numberOr('routeMax'),
      branchRate: numberOr('branchRate'),
      rewardRate: numberOr('rewardRate'),
      caveId: numberOr('caveId'),
    });
  }
  return out;
}

/** Cave direction -> (dx,dz): NW, N, NE, E, SE, S, SW, W (RVA 0x654320/0x654350). */
export const CAVE_DIRS: readonly [number, number][] = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
];

/** GetCaveDir(offsetX, offsetZ) (RVA 0x654320). */
export function caveDirFromOffset(offsetX: number, offsetZ: number): number {
  if (offsetZ < 0) {
    if (offsetX < 0) return 0;
    return (offsetX !== 0 ? 1 : 0) + 1;
  }
  if (offsetZ !== 0) {
    if (offsetX < 0) return 6;
    return (offsetX === 0 ? 1 : 0) + 4;
  }
  return offsetX >= 0 ? 3 : 7;
}

/** GetCaveDir(dirFlags) (RVA 0x654350): a single-bit mask maps to its index; otherwise 0xFF. */
export function caveDirFromFlags(dirFlags: number): number {
  const flag = dirFlags & 0xff;
  if (flag === 0) return 0xff;
  for (let dir = 0; dir < 8; dir++) if (flag === 1 << dir) return dir;
  return 0xff;
}

/**
 * BlockGrid.cctor (RVA 0x74C010) AroundData offsets; shared with the lake/sea
 * propagation (the native HeightData scan uses the same 40-entry list).
 */
export function aroundOffsets(): readonly AroundOffset[] {
  return AROUND_DATA;
}

export interface CliffNeighbour {
  height: number;
  /** HeightData.m_uCliffBlockBiome of the neighbour (+1), -1 when none. */
  cliffBiome: number;
}

/**
 * Cliff decoration gate (RVA 0x7478E0 ~L1466-1580). Native iterates the 8
 * s_nCliffAround columns and requires:
 *  - `within`: a neighbour with the SAME m_uCliffBlockBiome whose height is
 *    within ±1 of self (`*(char*)(self+1) == *(char*)(neighbour+1)`);
 *  - `higher`: any neighbour strictly higher than self;
 *  - oneHigher (same cliff biome) and twoHigher (any biome) decide the layer:
 *    one higher + one at least two higher + odd GetRandomByBlock parity
 *    (0x798fca69) => lower at top+1 and upper at top+2, else upper at top+1.
 */
export function cliffDecorationOffsets(
  height: number,
  cliffBiome: number,
  neighbours: readonly CliffNeighbour[],
  parity: number,
): { upper: boolean; lower: boolean } | null {
  let higher = false;
  let withinSame = false;
  let oneHigherSame = false;
  let twoHigher = false;
  for (const neighbour of neighbours) {
    if (neighbour.height < 0) continue;
    if (neighbour.height > height) higher = true;
    if (neighbour.height >= height + 2) twoHigher = true;
    if (
      neighbour.cliffBiome === cliffBiome &&
      neighbour.height - 1 <= height &&
      height <= neighbour.height + 1
    ) {
      withinSame = true;
      if (neighbour.height === height + 1) oneHigherSame = true;
    }
  }
  if (!higher || !withinSame) return null;
  if (oneHigherSame && twoHigher && parity !== 0) return { upper: true, lower: true };
  return { upper: true, lower: false };
}

/**
 * BiomeMap.GetCaveEntrance candidate hash (RVA 0x6543B0):
 * `((seedIndex*0x60 + z) * 0x600 + x) * 0x10 + m_uSeedRandom + salt`.
 */
export function caveEntranceHash(
  seedIndex: number,
  x: number,
  z: number,
  seedRandom: number,
  salt: number,
): number {
  return mixRandom(
    ((((seedIndex * 0x60 + z) * 0x600 + x) * 0x10 + seedRandom + salt) >>> 0),
  );
}

/**
 * Native "keep candidate when hash % count == 0" reservoir selection from
 * GetCaveEntrance: scanning order fixes the candidate coordinates, so the
 * chosen entry is the LAST one whose hash is divisible by its 1-based count.
 * `anchorX/anchorZ` select the hash coordinates (native uses the entrance cell
 * for the inside/outside direction picks and the candidate cell for the final
 * cell pick).
 */
export function hashedReservoir<T extends { x: number; z: number }>(
  candidates: readonly T[],
  seedIndex: number,
  seedRandom: number,
  salt: number,
  anchorX: number | null = null,
  anchorZ: number | null = null,
): T | null {
  let chosen: T | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const x = anchorX ?? candidate.x;
    const z = anchorZ ?? candidate.z;
    if (caveEntranceHash(seedIndex, x, z, seedRandom, salt) % (i + 1) === 0) {
      chosen = candidate;
    }
  }
  return chosen;
}

// ---------------------------------------------------------------------------
// RealTerrain
// ---------------------------------------------------------------------------

/** Context for the post-GetBlockList block overrides (RVA 0x7478E0). */
export interface ColumnOverrideContext {
  height: number;
  /** HeightData.m_bSea (sea-influenced height==2 neighbourhood). */
  seaFlag: boolean;
  /** HeightData.m_bLake (lake-influenced height==2 neighbourhood). */
  lakeFlag: boolean;
  /** HeightData.m_uWaterBlock (neighbour _WaterErode override of block 80). */
  waterBlock: number;
  coast: number;
  lakeSurface: number;
  lakeUnderground: number;
}

/**
 * BlockGrid.Generate block-list corrections (RVA 0x7478E0 ~L1391-1550):
 *  - replace the water placeholder 80 with HeightData.waterBlock
 *  - _Coast on the top solid cell when m_bSea && height < 4
 *  - _LakeSurface at y=2 / _LakeUnderground at y=1 when m_bLake && height < 4
 * Mutates `list` in place (native overwrites the same uBlockList).
 */
export function applyColumnOverrides(list: Uint16Array, context: ColumnOverrideContext): void {
  for (let y = 0; y < WORLD_HEIGHT; y++) {
    let id = list[y];
    if (id === WATER_BLOCK) id = context.waterBlock;
    if (id === 0) continue;
    // Native applies the coast/lake overrides inside `if (block != 'P')`, i.e.
    // after the placeholder replacement; a default water block (80) skips them.
    if (id !== WATER_BLOCK) {
      if (
        context.seaFlag &&
        context.height < 4 &&
        y === context.height - 1 &&
        context.coast !== 0
      ) {
        id = context.coast;
      } else if (context.lakeFlag && context.height < 4) {
        if (context.height >= 3 && y === 2 && context.lakeSurface !== 0) id = context.lakeSurface;
        if (context.height >= 2 && y === 1 && context.lakeUnderground !== 0) id = context.lakeUnderground;
      }
    }
    list[y] = id;
  }
}

/** A transcribed terrain instance for one island stage. */
export class RealTerrain {
  readonly width: number;
  readonly height: number;
  readonly seaLevel: number;
  readonly perlin: PerlinNoise;
  private readonly map: BiomemapStage;
  private readonly biomes: BiomeTable;
  private readonly seedRandom: number;
  private readonly caveRoutes: Map<number, CaveRouteParams> | null;
  private readonly heights: Int16Array;
  private readonly lakeFlags: Uint8Array;
  private readonly seaFlags: Uint8Array;
  private readonly seaInfluence: Uint8Array;
  private readonly waterBlocks: Uint16Array;
  /** Cliff biome id per cell (-1 = none), from the native erosion neighbour scan. */
  private readonly cliffBiomes: Int16Array;
  /**
   * HeightData.m_bHighLevelAround (+3): set when this cell's `ErodeLevel` is
   * lower than a collected neighbour's (BlockGrid.Generate RVA 0x7478E0
   * ~L1010). Used for native-scale vertical stratum ownership.
   * At the compressed scale we only expose the flag.
   */
  private readonly highLevelAround: Uint8Array;
  private caveAir: Uint8Array | null = null;
  private caveGraphCache: Uint8Array | null = null;
  /** Level area of each cave-graph cell (-1 = not on a route); native border mask. */
  private readonly caveArea: Int16Array;

  constructor(
    map: BiomemapStage,
    biomes: BiomeTable,
    options: { seed: number; seaLevel: number; caveRoutes?: Map<number, CaveRouteParams> | null },
  ) {
    this.map = map;
    this.biomes = biomes;
    this.width = map.width;
    this.height = map.height;
    this.seaLevel = Math.max(0, Math.trunc(options.seaLevel));
    this.perlin = new PerlinNoise(options.seed);
    this.seedRandom = makeStateRandom(options.seed);
    this.caveRoutes = options.caveRoutes ?? null;
    const count = map.width * map.height;
    this.heights = new Int16Array(count);
    this.lakeFlags = new Uint8Array(count);
    this.seaFlags = new Uint8Array(count);
    this.seaInfluence = new Uint8Array(count);
    this.waterBlocks = new Uint16Array(count).fill(WATER_BLOCK);
    this.cliffBiomes = new Int16Array(count).fill(-1);
    this.highLevelAround = new Uint8Array(count);
    this.caveArea = new Int16Array(count).fill(-1);
    this.buildHeightField();
  }

  private cell(x: number, z: number): { biome: number; flags: number } {
    const cx = x < 0 ? 0 : x >= this.width ? this.width - 1 : x;
    const cz = z < 0 ? 0 : z >= this.height ? this.height - 1 : z;
    const index = cz * this.width + cx;
    return { biome: this.map.biome[index] ?? 0, flags: this.map.flags[index] ?? 0 };
  }

  private inBounds(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.width && z < this.height;
  }

  /**
   * Sea/un-generated cells: `IsGenerate(levelArea)` is false for level area 0
   * (RVA 0x46C500). A biome id 7 cell with a generated level area (stage 4 has
   * 48 of them) is a shallow sea-biome land cell, not an un-generated cell —
   * the native check is the level area only.
   */
  isWaterCell(x: number, z: number): boolean {
    return this.cell(x, z).flags === UNGENERATED_LEVEL_AREA;
  }

  /**
   * Full height field pass (BlockGrid.Generate RVA 0x7478E0): per-cell height
   * with the erode blend, then lake/sea propagation and the cliff noise gate.
   */
  private buildHeightField(): void {
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        const index = z * this.width + x;
        const { biome } = this.cell(x, z);
        this.seaInfluence[index] = biome === 7 ? 1 : 0;
        if (this.isWaterCell(x, z)) {
          this.heights[index] = -1;
          continue;
        }
        this.heights[index] = this.computeHeight(x, z, index);
      }
    }
    // HeightData height == 2 propagates m_bLake / m_bSea over the 40 AroundData
    // offsets (native also handles the 24x24 buffer neighbourhood; at the 1-cell
    // scale the same 40-entry list is the whole neighbourhood).
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        const index = z * this.width + x;
        if (this.heights[index] !== 2) continue;
        const intoSea = this.seaInfluence[index] !== 0;
        (intoSea ? this.seaFlags : this.lakeFlags)[index] = 1;
        for (const around of AROUND_DATA) {
          const nx = x + around.dx;
          const nz = z + around.dz;
          if (!this.inBounds(nx, nz)) continue;
          const nIndex = nz * this.width + nx;
          if (intoSea) this.seaFlags[nIndex] = 1;
          else this.lakeFlags[nIndex] = 1;
        }
      }
    }
    // Cliff block biome gate: 3-D noise id = column owner's _CliffBlockNoise
    // (+0xc0), sampled at (blockX, height*5.0, blockZ); clear when the value is
    // below _CliffBlockNoiseRate/100 (+0xd0).
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        const index = z * this.width + x;
        const cliffId = this.cliffBiomes[index];
        if (cliffId < 0) continue;
        const def = this.biomes.get(this.map.biome[index]);
        if (def === undefined || def.cliffBlockNoise === 0) continue;
        const height = Math.max(0, this.heights[index]);
        const noise = this.perlin.noise3ForId(
          def.cliffBlockNoise,
          cellSampleBlock(x),
          height * 5.0,
          cellSampleBlock(z),
        );
        if (noise < def.cliffBlockNoiseRate / 100) this.cliffBiomes[index] = -1;
      }
    }
  }

  /**
   * Per-cell height (RVA 0x7478E0). The cell is sampled at its centre block
   * `(x*16+8, z*16+8)`; native sweep indices 4..19 cover the cell interior and
   * index 12 is the centre.
   */
  private computeHeight(x: number, z: number, index: number): number {
    const { biome } = this.cell(x, z);
    const def = this.biomes.get(biome);
    if (def === undefined) return -1;
    const noise = this.perlin.noise2ForId(def.noise, cellSampleBlock(x), cellSampleBlock(z));
    if (def.erodeLevel === 0) {
      const h = biomeHeightFormula(def.heightMin, def.heightMax, def.erodeLevel, noise);
      return h < 0 ? 0 : h > WORLD_HEIGHT ? WORLD_HEIGHT : h;
    }
    // Collect up to three distinct neighbouring biomes (native loop breaks at 3).
    const neighbours: ErosionNeighbour[] = [];
    const seen = new Set<number>([biome]);
    for (const around of AROUND_DATA) {
      const nx = x + around.dx;
      const nz = z + around.dz;
      if (!this.inBounds(nx, nz)) continue;
      const nBiome = this.cell(nx, nz).biome;
      if (seen.has(nBiome)) continue;
      const nDef = this.biomes.get(nBiome);
      if (nDef === undefined) continue;
      seen.add(nBiome);
      neighbours.push({
        noise: nDef.erodeLevel ? this.perlin.noise2ForId(nDef.noise, cellSampleBlock(x), cellSampleBlock(z)) : 0,
        heightMin: nDef.heightMin,
        heightMax: nDef.heightMax,
        erodeLevel: nDef.erodeLevel,
        distance: around.distance,
      });
      // Native side effects while walking neighbours:
      //  - m_uWaterBlock = neighbour._WaterErode when non-zero
      //  - cliff biome selection when the neighbour carries the cliff overrides
      //  - m_bHighLevelAround when this biome erodes less than the neighbour
      if (nDef.waterErode !== 0) this.waterBlocks[index] = nDef.waterErode;
      if (nBiome === 7) this.seaInfluence[index] = 1;
      if (
        nDef.heightMax < def.heightMax &&
        def.cliffBlockNoise !== 0 &&
        nDef.cliffBlockUpper !== 0 &&
        nDef.cliffBlockLower !== 0
      ) {
        const current = this.cliffBiomes[index];
        if (current < 0) {
          this.cliffBiomes[index] = nBiome;
        } else {
          const currentDef = this.biomes.get(current);
          if (currentDef === undefined || currentDef.erodeLevel < nDef.erodeLevel) {
            this.cliffBiomes[index] = nBiome;
          }
        }
      }
      // HeightData.m_bHighLevelAround (+3): native sets it when the neighbour's
      // _ErodeLevel is greater than the self biome's (RVA 0x7478E0 ~L1010).
      if (def.erodeLevel < nDef.erodeLevel) this.highLevelAround[index] = 1;
      if (neighbours.length >= 3) break;
    }
    const h = erodedBiomeHeight(def, neighbours, noise);
    return h < 0 ? 0 : h > WORLD_HEIGHT ? WORLD_HEIGHT : h;
  }

  heightAt(x: number, z: number): number {
    const cx = x < 0 ? 0 : x >= this.width ? this.width - 1 : x;
    const cz = z < 0 ? 0 : z >= this.height ? this.height - 1 : z;
    return this.heights[cz * this.width + cx];
  }

  /** Highest solid height of any land column. */
  maxLandHeight(): number {
    let max = this.seaLevel;
    for (let i = 0; i < this.heights.length; i++) {
      const h = this.heights[i];
      if (h > max) max = h;
    }
    return max;
  }

  /** Lake flag passed to GetBlockList (native: height < 3 && !m_bSea). */
  lakeAt(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const index = z * this.width + x;
    return this.heights[index] < 3 && this.seaFlags[index] === 0 && this.lakeFlags[index] !== 0;
  }

  /** Raw HeightData.m_bLake flag (override path; independent of the height<3 test). */
  isLakeInfluenced(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    return this.lakeFlags[z * this.width + x] !== 0;
  }

  /** Water block for a column (neighbour _WaterErode override of block 80). */
  waterBlockAt(x: number, z: number): number {
    if (!this.inBounds(x, z)) return WATER_BLOCK;
    return this.waterBlocks[z * this.width + x];
  }

  /** True when HeightData.m_bSea is set (sea-influenced height==2 neighbourhood). */
  isSeaInfluenced(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    return this.seaFlags[z * this.width + x] !== 0;
  }

  /** Cliff biome selected by the erosion neighbour scan (-1 = no decoration). */
  cliffBiomeAt(x: number, z: number): number {
    if (!this.inBounds(x, z)) return -1;
    return this.cliffBiomes[z * this.width + x];
  }

  /** HeightData.m_bHighLevelAround for the compressed view. */
  hasHighLevelAround(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    return this.highLevelAround[z * this.width + x] !== 0;
  }

  /** Level area recorded on a cave-graph cell (-1 when not on a route). */
  caveAreaAt(x: number, z: number): number {
    if (!this.inBounds(x, z)) return -1;
    return this.caveArea[z * this.width + x];
  }

  /** BiomeMap.CanMakeCave cell test (RVA 0x652770 at the 1-cell scale). */
  isCaveableCell(x: number, z: number): boolean {
    return this.caveable(x, z);
  }

  /** 32-block column for (x,z); cave carving is applied later. */
  columnAt(x: number, z: number): Uint16Array {
    const out = new Uint16Array(WORLD_HEIGHT);
    const h = this.heightAt(x, z);
    if (h < 0) {
      // Level area 0 is not voxel-generated by BlockGrid.Generate (IsGenerate
      // RVA 0x46C500 skips it). W17: return NO blocks here; the ocean surface is
      // one merged mesh (render/sea-surface.ts) instead of a per-column skin.
      return out;
    }
    const cx = x < 0 ? 0 : x >= this.width ? this.width - 1 : x;
    const cz = z < 0 ? 0 : z >= this.height ? this.height - 1 : z;
    const index = cz * this.width + cx;
    const { biome } = this.cell(cx, cz);
    const resolved = this.biomes.resolveId(biome);
    const def = this.biomes.get(resolved);
    if (def === undefined) return out;
    const built = buildColumn(def, this.biomes, h, cx, cz, this.perlin, {
      seedRandom: this.seedRandom,
      lake: this.lakeAt(cx, cz),
    });
    applyColumnOverrides(built, {
      height: h,
      seaFlag: this.seaFlags[index] !== 0,
      lakeFlag: this.lakeFlags[index] !== 0,
      waterBlock: this.waterBlockAt(cx, cz),
      coast: def.coast,
      lakeSurface: def.lakeSurface,
      lakeUnderground: def.lakeUnderground,
    });
    for (let y = 0; y < WORLD_HEIGHT; y++) {
      if (built[y] !== 0) out[y] = built[y];
    }
    this.applyCliffDecoration(out, cx, cz, h);
    if (h > 0 && out[0] === 0) out[0] = 1;
    return out;
  }

  /**
   * Cliff decoration above the top cell (RVA 0x7478E0 ~L1466-1580). W17
   * replaces the W16 height/parity-only test with the native conditions
   * (same-cliff-biome neighbour header, one-higher + two-higher layer choice).
   */
  private applyCliffDecoration(out: Uint16Array, x: number, z: number, height: number): void {
    const index = z * this.width + x;
    const cliffId = this.cliffBiomes[index];
    if (cliffId < 0) return;
    const def = this.biomes.get(cliffId);
    if (def === undefined) return;
    let top = -1;
    for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
      if (out[y] !== 0) { top = y; break; }
    }
    if (top < 0 || top + 1 >= WORLD_HEIGHT) return;
    const neighbours: CliffNeighbour[] = [];
    for (const [dx, dz] of CLIFF_AROUND) {
      const nx = x + dx;
      const nz = z + dz;
      if (!this.inBounds(nx, nz)) continue;
      neighbours.push({
        height: this.heights[nz * this.width + nx],
        cliffBiome: this.cliffBiomes[nz * this.width + nx],
      });
    }
    const parity = blockRandom(cellSampleBlock(x), cellSampleBlock(z), 0x798fca69, this.seedRandom) & 1;
    const layers = cliffDecorationOffsets(height, cliffId, neighbours, parity);
    if (layers === null) return;
    if (out.includes(WATER_BLOCK)) return;
    out[top + 1] = layers.lower ? def.cliffBlockLower : def.cliffBlockUpper;
    if (layers.lower && top + 2 < WORLD_HEIGHT) out[top + 2] = def.cliffBlockUpper;
  }

  // -------------------------------------------------------------------------
  // Caves
  // -------------------------------------------------------------------------

  private caveable(x: number, z: number): boolean {
    if (!this.inBounds(x, z)) return false;
    const { biome, flags } = this.cell(x, z);
    if (flags === UNGENERATED_LEVEL_AREA) return false;
    const def = this.biomes.get(biome);
    return def !== undefined && def.caveType === 2;
  }

  private caveParams(levelArea: number): CaveRouteParams | null {
    const row = this.caveRoutes?.get(levelArea) ?? null;
    if (row !== null) {
      if (row.entranceMin === 0 && row.entranceMax === 0 && row.routeMin === 0 && row.routeMax === 0) {
        return null;
      }
      return row;
    }
    const params = this.biomes.caveParams;
    return {
      entranceMin: 1, entranceMax: 1,
      routeMin: params.heightMin, routeMax: params.heightMax,
      branchRate: 0, rewardRate: 0, caveId: 0,
    };
  }

  /** BiomeMap.GetCaveRange (RVA 0x654FE0): bounding box of the level area. */
  private caveRange(levelArea: number): { x0: number; x1: number; z0: number; z1: number } {
    let x0 = this.width;
    let x1 = 0;
    let z0 = this.height;
    let z1 = 0;
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        const { flags } = this.cell(x, z);
        if (flags !== levelArea || !this.caveable(x, z)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    }
    return { x0, x1: x1 + 1, z0, z1: z1 + 1 };
  }

  /** BiomeMap.IsCaveBranchEnable(x, z, levelArea) (RVA 0x656170). */
  private branchEnabled(x: number, z: number, levelArea: number, dirFlags: Uint8Array): boolean {
    if (!this.inBounds(x, z)) return false;
    const { biome, flags } = this.cell(x, z);
    if (flags !== levelArea) return false;
    if (dirFlags[z * this.width + x] !== 0) return false;
    const def = this.biomes.get(biome);
    return def !== undefined && def.caveType === 2;
  }

  /** BiomeMap.IsCaveIn(x, z, levelArea) (RVA 0x656290): all 8 neighbours caveable+empty. */
  private isCaveIn(x: number, z: number, levelArea: number, dirFlags: Uint8Array): boolean {
    for (const [dx, dz] of CLIFF_AROUND) {
      if (!this.branchEnabled(x + dx, z + dz, levelArea, dirFlags)) return false;
    }
    return true;
  }

  /**
   * BiomeMap.GetCaveEntrance (RVA 0x6543B0). W17 implements the native hashed
   * selection: for every qualifying cell the inside/outside direction is kept
   * only when `hash % count == 0` (reservoir over the qualifying directions),
   * and the final cell is selected the same way over all qualifying cells
   * (`+0x69fb2888`). W16 returned the first qualifying cell/direction.
   */
  private caveEntrance(
    levelArea: number,
    range: { x0: number; x1: number; z0: number; z1: number },
    dirFlags: Uint8Array,
    seedIndex: number,
  ): { x: number; z: number; inside: number; outside: number } | null {
    const candidates: { x: number; z: number; inside: number; outside: number }[] = [];
    for (let z = range.z0; z < range.z1; z++) {
      for (let x = range.x0; x < range.x1; x++) {
        if (!this.caveable(x, z)) continue;
        if (this.cell(x, z).flags !== levelArea) continue;
        if (dirFlags[z * this.width + x] !== 0) continue;
        let clear = true;
        for (const [dx, dz] of CLIFF_AROUND) {
          if (!this.inBounds(x + dx, z + dz) || dirFlags[(z + dz) * this.width + (x + dx)] !== 0) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        const inside: { x: number; z: number; dir: number }[] = [];
        const outside: { x: number; z: number; dir: number }[] = [];
        for (let dir = 0; dir < 8; dir++) {
          const [dx, dz] = CAVE_DIRS[dir];
          const nx = x + dx;
          const nz = z + dz;
          if (!this.inBounds(nx, nz)) continue;
          const neighbour = this.cell(nx, nz);
          if (neighbour.flags !== levelArea) continue;
          const def = this.biomes.get(neighbour.biome);
          if (def === undefined) continue;
          if (def.caveType === 2 && this.isCaveIn(nx, nz, levelArea, dirFlags)) {
            inside.push({ x: nx, z: nz, dir });
          } else if (def.caveType === 1) {
            outside.push({ x: nx, z: nz, dir });
          }
        }
        if (inside.length === 0 || outside.length === 0) continue;
        const insidePick = hashedReservoir(inside, seedIndex, this.seedRandom, 0x265024af, x, z);
        const outsidePick = hashedReservoir(outside, seedIndex, this.seedRandom, 0x5a5e3d19, x, z);
        if (insidePick === null || outsidePick === null) continue;
        candidates.push({ x, z, inside: insidePick.dir, outside: outsidePick.dir });
      }
    }
    return hashedReservoir(candidates, seedIndex, this.seedRandom, 0x69fb2888);
  }

  /**
   * BiomeMap.MakeCave(index, BiomeCaveStruct, x, z) (RVA 0x6579A0): set the
   * direction-bit graph. The native function walks up to `routeLength-2`
   * frontier steps; the engine keeps a single cursor and uses the first valid
   * candidate of the native 5-direction window, with the real branch rate as
   * the stop probability.
   */
  private makeCaveRoute(
    levelArea: number,
    params: CaveRouteParams,
    startX: number,
    startZ: number,
    seedIndex: number,
    dirFlags: Uint8Array,
  ): void {
    const length = pickRange(params.routeMin, params.routeMax, (this.seedRandom + seedIndex + 0x7d6b51a7) >>> 0);
    if (length <= 2) return;
    let x = startX;
    let z = startZ;
    for (let step = 0; step < length - 2; step++) {
      const base = caveDirFromFlags(dirFlags[z * this.width + x]);
      const candidate: number[] = [];
      for (let t = 0; t < 5; t++) {
        const dir = (base + 2 + t) & 7;
        const dx = CAVE_DIRS[dir][0];
        const dz = CAVE_DIRS[dir][1];
        const nx = x + dx;
        const nz = z + dz;
        if (!this.branchEnabled(nx, nz, levelArea, dirFlags)) continue;
        if ((dir & 1) === 0) {
          const left = (dir + 1) & 7;
          const right = (dir + 7) & 7;
          const lx = x + CAVE_DIRS[left][0];
          const lz = z + CAVE_DIRS[left][1];
          const rx = x + CAVE_DIRS[right][0];
          const rz = z + CAVE_DIRS[right][1];
          if (!this.branchEnabled(lx, lz, levelArea, dirFlags)) continue;
          if (!this.branchEnabled(rx, rz, levelArea, dirFlags)) continue;
          let blocked = false;
          for (let k = 0; k < 7; k++) {
            const wx = x + CAVE_DIRS[(dir + 5 + k) & 7][0];
            const wz = z + CAVE_DIRS[(dir + 5 + k) & 7][1];
            if (this.inBounds(wx, wz) && dirFlags[wz * this.width + wx] !== 0) { blocked = true; break; }
          }
          if (blocked) continue;
        }
        candidate.push(dir);
      }
      if (candidate.length === 0) return;
      const mix = mixRandom((this.seedRandom + step * 0x10 + (z * 0x600 + x) + 0x2efe0892) >>> 0);
      const dir = candidate[mix % candidate.length];
      dirFlags[z * this.width + x] |= 1 << dir;
      this.caveArea[z * this.width + x] = levelArea;
      const nx = x + CAVE_DIRS[dir][0];
      const nz = z + CAVE_DIRS[dir][1];
      dirFlags[nz * this.width + nx] = 1 << ((dir + 4) & 7);
      this.caveArea[nz * this.width + nx] = levelArea;
      x = nx;
      z = nz;
      // The native loop ends when the branch roll fails (branchRate is the
      // percentage chance to keep extending), so short routes stop early.
      const roll = mixRandom((this.seedRandom + step + (z * 0x600 + x) + 0x6f1a2b3c) >>> 0) % 100;
      if (roll >= params.branchRate) return;
    }
  }

  /**
   * BiomeMap.MakeCave() (RVA 0x657480): clear the generated cells' dir flags,
   * then per level area pick the real entrance count and seed the route graph.
   * `caveGraph()` returns the flags; carving happens in `carveCaves`.
   */
  caveGraph(): Uint8Array {
    if (this.caveGraphCache !== null) return this.caveGraphCache;
    const dirFlags = new Uint8Array(this.width * this.height);
    const levelAreas = new Set<number>();
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        if (!this.caveable(x, z)) continue;
        const flags = this.cell(x, z).flags;
        if (flags !== UNGENERATED_LEVEL_AREA) levelAreas.add(flags);
      }
    }
    for (const levelArea of levelAreas) {
      const params = this.caveParams(levelArea);
      if (params === null) continue;
      const count = pickRange(params.entranceMin, params.entranceMax, (this.seedRandom + 0x91f657f1) >>> 0);
      const range = this.caveRange(levelArea);
      let seedIndex = 0;
      for (let entrance = 0; entrance < count; entrance++) {
        const found = this.caveEntrance(levelArea, range, dirFlags, seedIndex);
        if (found === null) break;
        const index = found.z * this.width + found.x;
        dirFlags[index] |= (1 << found.outside) | (1 << found.inside);
        this.caveArea[index] = levelArea;
        const nx = found.x + CAVE_DIRS[found.inside][0];
        const nz = found.z + CAVE_DIRS[found.inside][1];
        if (this.inBounds(nx, nz)) {
          dirFlags[nz * this.width + nx] = 1 << ((found.inside + 4) & 7);
          this.caveArea[nz * this.width + nx] = levelArea;
        }
        this.makeCaveRoute(levelArea, params, found.x, found.z, seedIndex, dirFlags);
        seedIndex++;
      }
    }
    this.caveGraphCache = dirFlags;
    return dirFlags;
  }

  /**
   * Carve the dir-flag graph. `BiomeCaveJob.process` (RVA 0x4765C0) walks every
   * cell with `GetCaveDirFlags != 0` and runs `BiomeCave.Init` -> GetInfo ->
   * shave; `GetStraightInfo`/`GetDiagonalInfo` derive the cross-section from the
   * 2x16 border table, which the 1-cell scale cannot represent. The engine's
   * reduction carves one ellipsoid at the cell centre plus one at each
   * connection midpoint, using the real width/height/Y noise.
   */
  private carveCaves(): Uint8Array {
    const air = new Uint8Array(this.width * WORLD_HEIGHT * this.height);
    const graph = this.caveGraph();
    const widthMin = this.biomes.caveParams.widthMin;
    const widthMax = this.biomes.caveParams.widthMax;
    const heightMin = this.biomes.caveParams.heightMin;
    const heightMax = this.biomes.caveParams.heightMax;
    const yMin = this.biomes.caveParams.yMin;
    const yMax = this.biomes.caveParams.yMax;
    let currentArea = -1;
    const write = (x: number, y: number, z: number): void => {
      if (x < 0 || z < 0 || x >= this.width || z >= this.height || y < 0 || y >= WORLD_HEIGHT) return;
      if (!this.caveable(x, z)) return;
      // Native shave() is masked by GetCaveBorderTable to the route's level
      // area; `caveArea` is the 1-cell equivalent of that border mask.
      if (currentArea >= 0 && this.caveArea[z * this.width + x] !== currentArea) return;
      air[(y * this.height + z) * this.width + x] = 1;
    };
    for (let z = 0; z < this.height; z++) {
      for (let x = 0; x < this.width; x++) {
        const flags = graph[z * this.width + x];
        if (flags === 0) continue;
        currentArea = this.caveArea[z * this.width + x];
        const width = caveWidth(BIOME_CELL - 10, widthMin, widthMax);
        const radius = Math.max(1, width / 2);
        const startHeight = caveHeight(this.perlin, x, z, 8, 8, heightMin, heightMax);
        const centerY = cavePosY(this.perlin, x, z, 8, 8, yMin, yMax);
        carveEllipsoid({ centerX: x + 0.5, centerZ: z + 0.5, radius, y: centerY, height: startHeight }, write);
        for (let dir = 0; dir < 8; dir++) {
          if ((flags & (1 << dir)) === 0) continue;
          const [dx, dz] = CAVE_DIRS[dir];
          const mx = x + 0.5 + dx * 0.5;
          const mz = z + 0.5 + dz * 0.5;
          carveEllipsoid({ centerX: mx, centerZ: mz, radius, y: centerY, height: startHeight }, write);
        }
      }
    }
    return air;
  }

  /** True when (x,y,z) was carved by a cave. */
  isCaveAir(x: number, y: number, z: number): boolean {
    if (this.caveAir === null) this.caveAir = this.carveCaves();
    if (x < 0 || z < 0 || x >= this.width || z >= this.height || y < 0 || y >= WORLD_HEIGHT) return false;
    return this.caveAir[(y * this.height + z) * this.width + x] !== 0;
  }

  /** Final block id at (x,y,z): column block unless a cave shaved it. */
  blockAt(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    if (this.isCaveAir(x, y, z)) return 0;
    const column = this.columnAt(x, z);
    return column[y] ?? 0;
  }

  /** Number of carved cave cells (diagnostics/tests). */
  caveCellCount(): number {
    if (this.caveAir === null) this.caveAir = this.carveCaves();
    let count = 0;
    for (let i = 0; i < this.caveAir.length; i++) count += this.caveAir[i];
    return count;
  }

  /** Number of cells in the cave direction graph (tests). */
  caveGraphCellCount(): number {
    const graph = this.caveGraph();
    let count = 0;
    for (let i = 0; i < graph.length; i++) if (graph[i] !== 0) count++;
    return count;
  }
}

/** Native range pick: min when max is 0/unset, else min + random % (max-min+1). */
export function pickRange(min: number, max: number, seed: number): number {
  if (max === 0) return min;
  if (max <= min) return min;
  return min + (mixRandom(seed) % (max - min + 1));
}
