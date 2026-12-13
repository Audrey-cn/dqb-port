/**
 * BiomeCave.Init/GetInfo/GetStraightInfo/GetDiagonalInfo. All coordinates
 * below are local to a 32×32 window beginning at (cell*16-8, cell*16-8).
 */
import type { CaveParams } from './biomes';
import type { BiomeBorders, CaveBorders } from './biome-border';
import {
  CAVE_DIRS, type PerlinNoise, carveEllipsoid, caveHeight, cavePosY, caveWidth, mixRandom,
} from './terrain-real';

type Point = readonly [number, number];
export interface CaveSection {
  x: number;
  z: number;
  radius: number;
  /** Only straight sections are clipped by the two pairs of borders. */
  clip: boolean;
}
const f = Math.fround;
function mid(table: CaveBorders, axis: number, i: number): number {
  return (table[axis][0][i] + table[axis][1][i]) >> 1;
}

/** 0x652420. The first strict crossing is intentional even on flat profiles. */
export function caveCenter(table: CaveBorders): Point {
  for (let x = 0; x < 32; x++) {
    const z = mid(table, 1, x);
    if (mid(table, 0, z) < x) return [x, z];
  }
  return [32, 32];
}

/** 0x654080. A corner is the crossing of the two selected profiles. */
function caveCorner(table: CaveBorders, dx: number, dz: number): Point {
  let x = 0, z = 0;
  for (let i = 0; i < 32; i++) {
    x = table[0][(dx + 1) >> 1][i];
    z = table[1][(dz + 1) >> 1][x];
    if (z < i) break;
  }
  return [x, z];
}

export function caveSections(
  borders: Pick<BiomeBorders, 'caveTable'>, table: CaveBorders,
  cx: number, cz: number, flags: number, seedRandom: number,
  params: CaveParams, emit: (section: CaveSection) => void,
): void {
  const center = caveCenter(table);
  // 0x652140. Choose the pair of bounds perpendicular to travel.
  for (let axis = 0; axis < 2; axis++) {
    const before = flags & (axis ? 0x02 : 0x80);
    const after = flags & (axis ? 0x20 : 0x08);
    if (!before && !after) continue;
    const [low, high] = table[1 - axis];
    for (let i = before ? 0 : center[axis]; i < (after ? 32 : center[axis]); i++) {
      const span = high[i] - low[i];
      const width = caveWidth(span, params.widthMin, params.widthMax);
      const left = low[i] + Math.trunc((span - width) / 2);
      const lo = Math.max(low[i], left);
      const hi = Math.min(high[i], left + width);
      const cross = (lo + hi) / 2;
      emit({ x: axis ? cross : i + 0.5, z: axis ? i + 0.5 : cross, radius: (hi - lo) / 2, clip: true });
    }
  }
  // 0x6518B0. The half-cell hash chooses a side axis. Interpolate widths
  // between the two tables along it. Translating both bounds by ±16, as
  // native does, cancels in the difference. Only hash bit 0 is consumed.
  // BiomeCave..ctor's 16-byte DIAGONAL_DIR_LIST field, hash 6B404968…
  for (const dir of [0, 6, 2, 4]) {
    if (!(flags & (1 << dir))) continue;
    const [dx, dz] = CAVE_DIRS[dir];
    const hash = seedRandom + 0x1031bd1b + (dx + 2 * ((dz + cz * 2) * 0x300 + cx)) * 8;
    const side = mixRandom(hash) & 1;
    const front = 1 - side;
    const beside = borders.caveTable(cx + (side ? 0 : dx), cz + (side ? dz : 0));
    const corner = caveCorner(table, dx, dz);
    const df = corner[front] - center[front];
    const ds = corner[side] - center[side];
    const rows = Math.abs(df) + 1;
    const sideAt = (row: number) => center[side] + Math.trunc(ds * row / rows);
    for (let row = 0; row < rows; row++) {
      const i = center[front] + row * Math.sign(df);
      const from = sideAt(row);
      const delta = sideAt(row + 1) - from;
      const count = Math.abs(delta);
      const span = table[side][1][i] - table[side][0][i];
      const change = beside[side][1][i] - beside[side][0][i] - span;
      for (let step = 0; step <= count; step++) {
        const j = from + step * Math.sign(delta);
        const distance = count === 0 ? span + Math.trunc(change * row / rows) :
          Math.trunc(f(span + f(f(f(row + f(step / count)) / rows) * change)));
        const width = caveWidth(distance, params.widthMin, params.widthMax);
        emit({ x: (side ? i : j) + 0.5, z: (side ? j : i) + 0.5, radius: width / 2, clip: false });
      }
    }
  }
}

/** Emit native world block coordinates once per route node (0x4766D0). */
export function carveRouteNode(
  borders: BiomeBorders, perlin: PerlinNoise, params: CaveParams,
  cx: number, cz: number, flags: number, seedRandom: number,
  write: (x: number, y: number, z: number) => void,
): void {
  const table = borders.caveTable(cx, cz);
  caveSections(borders, table, cx, cz, flags, seedRandom, params, ({ x, z, radius, clip }) => {
    const y = cavePosY(perlin, cx, cz, Math.trunc(x), Math.trunc(z), params.yMin, params.yMax);
    const height = caveHeight(perlin, cx, cz, Math.trunc(x), Math.trunc(z), params.heightMin, params.heightMax);
    carveEllipsoid({ centerX: x, centerZ: z, radius, y, height }, (bx, by, bz) => {
      if (bx >= 32 || bz >= 32) return;
      if (clip && (bx < table[0][0][bz] || bx >= table[0][1][bz] ||
        bz < table[1][0][bx] || bz >= table[1][1][bx])) return;
      write(cx * 16 - 8 + bx, by, cz * 16 - 8 + bz);
    });
  });
}
