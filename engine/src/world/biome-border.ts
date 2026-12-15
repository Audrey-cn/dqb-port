/**
 * Native coordinates are always 16 blocks per biomap cell. A border window
 * starts at the centre of the NW cell and covers four neighbouring quadrants.
 * X thresholds are indexed by Z, Z thresholds by X.
 */
import type { BiomeTable, BiomemapStage } from './biomes';
import { BIOME_CELL, BORDER_FIXED_SIZE, type PerlinNoise } from './terrain-real';

export type BorderProfile = readonly [Uint8Array, Uint8Array];
export type CaveBorders = readonly [BorderProfile, BorderProfile];
type CornerLevels = readonly [number, number, number, number]; // NW, NE, SW, SE
const f = Math.fround;

// BiomeMap..ctor (0x65A340), m_borderDataList and RVA field B960...F3AE.
const OFFSET = [[f(45.23), f(32.22)], [f(16.27), f(85.2)]] as const;

/** BiomeMap.GetBiomeBorder (0x6535D0), including the four corner constraints. */
export function biomeBorder(
  noise: Pick<PerlinNoise, 'noise2ForId'>, cx: number, cz: number, levels: CornerLevels,
): BorderProfile {
  const result: BorderProfile = [new Uint8Array(16), new Uint8Array(16)];
  for (let axis = 0; axis < 2; axis++) {
    const a = levels[0], b = levels[axis + 1], c = levels[2 - axis], d = levels[3];
    for (let i = 0; i < BIOME_CELL; i++) {
      const x = f(cx * BIOME_CELL + (axis === 0 ? 8 : i) + OFFSET[axis][0]);
      const z = f(cz * BIOME_CELL + (axis === 0 ? i : 8) + OFFSET[axis][1]);
      const sample = noise.noise2ForId(10, x, z);
      let lo = BORDER_FIXED_SIZE, hi = BIOME_CELL - BORDER_FIXED_SIZE;
      const first = i < 8;
      // An uneroded near corner pins that half to its side of the midpoint.
      // Only two erodible near corners allow the far side to taper the range.
      const nearLo = first ? a : c, nearHi = first ? b : d;
      if (!nearLo) lo = 8;
      if (!nearHi) hi = 8;
      if (nearLo && nearHi) {
        const farLo = first ? c : a, farHi = first ? d : b;
        if (!farLo && farHi) lo = Math.max(lo, first ? i : 15 - i);
        if (farLo && !farHi) hi = Math.min(hi, first ? 16 - i : i + 1);
      }
      const value = Math.trunc(f(f(f((hi - lo + 3) * sample) + lo) - 1));
      result[axis][i] = Math.max(lo, Math.min(hi, value));
    }
  }
  return result;
}

interface BorderWindow {
  profile: BorderProfile;
  /** Original map indices, so equal biome IDs retain their own _BlockRates rolls. */
  owners?: Int32Array;
}

/**
 * BlockGrid.Generate 0x748080 builds a 16×16 ownership window. In the small
 * rectangle where both profiles vary, retain components connected to the
 * perimeter and replace enclosed islands from the west (0x748833..0x748cee).
 * A four-connected flood substitutes for the row-wise component labelling.
 */
function owners(profile: BorderProfile, corners: readonly number[], map: BiomemapStage): Int32Array {
  const out = new Int32Array(256);
  const [xs, zs] = profile;
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      out[z * 16 + x] = corners[Number(x >= xs[z]) + 2 * Number(z >= zs[x])];
    }
  }
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...zs), bottom = Math.max(...zs);
  if (left === right || top === bottom) return out;
  const seen = new Uint8Array(256);
  const queue: number[] = [];
  const add = (i: number, other: number): void => {
    if (!seen[i] && map.biome[out[i]] === map.biome[out[other]]) {
      seen[i] = 1;
      queue.push(i);
    }
  };
  for (let z = top; z < bottom; z++) {
    add(16 * z + left, 16 * z + left - 1);
    add(16 * z + right - 1, 16 * z + right);
  }
  for (let x = left; x < right; x++) {
    add(16 * top + x, 16 * (top - 1) + x);
    add(16 * (bottom - 1) + x, 16 * bottom + x);
  }
  while (queue.length) {
    const i = queue.pop()!;
    if ((i & 15) > left) add(i - 1, i);
    if ((i & 15) + 1 < right) add(i + 1, i);
    if ((i >> 4) > top) add(i - 16, i);
    if ((i >> 4) + 1 < bottom) add(i + 16, i);
  }
  for (let z = top; z < bottom; z++) {
    for (let i = z * 16 + left; i < z * 16 + right; i++) if (!seen[i]) out[i] = out[i - 1];
  }
  return out;
}

export class BiomeBorders {
  private readonly windows = new Map<number, BorderWindow>();
  private readonly map: BiomemapStage;
  private readonly biomes: BiomeTable;
  private readonly perlin: PerlinNoise;

  constructor(map: BiomemapStage, biomes: BiomeTable, perlin: PerlinNoise) {
    this.map = map;
    this.biomes = biomes;
    this.perlin = perlin;
  }

  private window(cx: number, cz: number, needOwners: boolean): BorderWindow {
    const key = (cz + 1) * (this.map.width + 1) + cx + 1;
    let entry = this.windows.get(key);
    if (entry && (!needOwners || entry.owners)) return entry;
    const x0 = Math.max(0, Math.min(this.map.width - 1, cx));
    const x1 = Math.max(0, Math.min(this.map.width - 1, cx + 1));
    const z0 = Math.max(0, Math.min(this.map.height - 1, cz)) * this.map.width;
    const z1 = Math.max(0, Math.min(this.map.height - 1, cz + 1)) * this.map.width;
    const cells = [x0 + z0, x1 + z0, x0 + z1, x1 + z1];
    if (!entry) {
      const level = (i: number) => this.biomes.get(this.map.biome[cells[i]])?.erodeLevel ?? 0;
      entry = { profile: biomeBorder(this.perlin, cx, cz, [level(0), level(1), level(2), level(3)]) };
      if (this.windows.size >= 512) this.windows.delete(this.windows.keys().next().value!);
      this.windows.set(key, entry);
    }
    if (needOwners) entry.owners = owners(entry.profile, cells, this.map);
    return entry;
  }

  /** Map index at a native block. Callers can sample the outermost 8-block halo. */
  ownerAt(x: number, z: number): number {
    const nx = Math.max(-8, Math.min(x, this.map.width * 16 + 7)) - 8;
    const nz = Math.max(-8, Math.min(z, this.map.height * 16 + 7)) - 8;
    return this.window(nx >> 4, nz >> 4, true).owners![(nz & 15) * 16 + (nx & 15)];
  }

  /** GetCaveBorderTable (0x653CB0), [axis][low/high][orthogonal index 0..31]. */
  caveTable(cx: number, cz: number): CaveBorders {
    const result: CaveBorders = [
      [new Uint8Array(32), new Uint8Array(32)],
      [new Uint8Array(32), new Uint8Array(32)],
    ];
    for (let dz = 0; dz < 2; dz++) {
      for (let dx = 0; dx < 2; dx++) {
        const [xs, zs] = this.window(cx - 1 + dx, cz - 1 + dz, false).profile;
        for (let i = 0; i < 16; i++) {
          result[0][dx][dz * 16 + i] = dx * 16 + xs[i];
          result[1][dz][dx * 16 + i] = dz * 16 + zs[i];
        }
      }
    }
    return result;
  }
}
