/**
 * Native-resolution island generation. Scale 16 renders every block. At
 * scales 2/4/8 each column samples an aligned native position and carved
 * voxels are pooled down to the display grid. See spec/worldgen.md §8.
 */
import { blockIndex, chunkCoord, localCoord } from './chunk-store';
import type { BiomeRule, BiomeTable, BiomemapStage } from './biomes';
import { BiomeBorders } from './biome-border';
import { carveRouteNode } from './cave-sections';
import { TerrainHeaders, type BlockHeader } from './terrain-headers';
import {
  BIOME_CELL, CLIFF_AROUND, OCEAN_SURFACE_Y, RealTerrain, WATER_BLOCK, WORLD_HEIGHT,
  applyColumnOverrides, applyRuleGroup, blockRandom, cliffDecorationOffsets, groupForCell, makeStateRandom,
  type CaveRouteParams, type CliffNeighbour,
} from './terrain-real';

/** Supported horizontal scale factors (blocks per biomap cell). */
export const SCALES = [1, 2, 4, 8, 16] as const;
export type TerrainScale = (typeof SCALES)[number];

export interface ScaledTerrainOptions {
  seed: number;
  seaLevel: number;
  caveRoutes?: Map<number, CaveRouteParams> | null;
  /** Blocks per biomap cell; default 16. */
  scale?: number;
  /** Chunk size used for the lazy cave mask cache (default 16). */
  chunkSize?: number;
}

interface CaveNode {
  cx: number;
  cz: number;
  flags: number;
}

export class ScaledTerrain {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly base: RealTerrain;
  readonly perlin: RealTerrain['perlin'];

  private readonly map: BiomemapStage;
  private readonly biomes: BiomeTable;
  private readonly seedRandom: number;
  private readonly chunkSize: number;
  private readonly stride: number;
  private readonly borders: BiomeBorders;
  private readonly headers = new Map<number, TerrainHeaders>();
  private readonly groups = new Map<number, readonly BiomeRule[]>();
  private nodesCache: CaveNode[] | null = null;
  private readonly caveMasks = new Map<string, Uint8Array>();

  constructor(map: BiomemapStage, biomes: BiomeTable, options: ScaledTerrainOptions) {
    const scale = options.scale ?? 16;
    if (!SCALES.includes(scale as TerrainScale)) {
      throw new Error(`ScaledTerrain: scale ${scale} is not one of ${SCALES.join('/')}`);
    }
    this.scale = scale;
    this.map = map;
    this.biomes = biomes;
    this.chunkSize = options.chunkSize ?? 16;
    this.base = new RealTerrain(map, biomes, {
      seed: options.seed,
      seaLevel: options.seaLevel,
      caveRoutes: options.caveRoutes ?? null,
    });
    this.perlin = this.base.perlin;
    this.stride = BIOME_CELL / scale;
    this.borders = new BiomeBorders(map, biomes, this.perlin);
    this.seedRandom = makeStateRandom(options.seed);
    this.width = map.width * scale;
    this.height = map.height * scale;
  }

  // The caller sizes a streamed world from the highest occupied y index.
  // A scan of cell centres alone can miss peaks in the upper half.
  maxLandHeight(): number { return WORLD_HEIGHT - 1; }

  cellHeightAt(cx: number, cz: number): number {
    const half = Math.floor(this.scale / 2);
    return this.heightAt(cx * this.scale + half, cz * this.scale + half);
  }

  isWaterCell(bx: number, bz: number): boolean {
    return bx >= 0 && bz >= 0 && bx < this.width && bz < this.height &&
      this.map.flags[Math.floor(bz / this.scale) * this.map.width + Math.floor(bx / this.scale)] === 0;
  }

  private windowAt(bx: number, bz: number): TerrainHeaders | null {
    if (bx < 0 || bz < 0 || bx >= this.width || bz >= this.height) return null;
    const cx = Math.floor(bx / this.scale), cz = Math.floor(bz / this.scale);
    const index = cz * this.map.width + cx;
    if (!this.map.flags[index]) return null;
    const cached = this.headers.get(index);
    if (cached) return cached;
    const headers = new TerrainHeaders(cx, cz, this.map, this.biomes, this.borders, this.perlin);
    if (this.headers.size >= 128) this.headers.delete(this.headers.keys().next().value!);
    this.headers.set(index, headers);
    return headers;
  }

  /** A copy of the generated header for tests/diagnostics. */
  headerAt(bx: number, bz: number): BlockHeader | null {
    return this.windowAt(bx, bz)?.at((bx * this.stride) & 15, (bz * this.stride) & 15) ?? null;
  }

  heightAt(bx: number, bz: number): number {
    return this.headerAt(bx, bz)?.height ?? -1;
  }

  columnAt(bx: number, bz: number): Uint16Array {
    const out = new Uint16Array(WORLD_HEIGHT);
    const window = this.windowAt(bx, bz);
    if (!window) return out;
    const x = bx * this.stride, z = bz * this.stride;
    const lx = x & 15, lz = z & 15;
    const meta = window.at(lx, lz);
    const def = this.biomes.get(meta.biome);
    if (!def) return out;

    const layers = window.layerOwners(lx, lz, this.biomes);
    const context = { seedRandom: this.seedRandom, lake: meta.height < 3 && !meta.sea && meta.lake };
    const scratch = new Uint16Array(WORLD_HEIGHT);
    let start = 0;
    while (start < WORLD_HEIGHT) {
      const owner = layers[start];
      let end = start + 1;
      while (end < WORLD_HEIGHT && layers[end] === owner) end++;
      const source = this.biomes.get(this.map.biome[owner])!;
      const key = groupForCell(source, owner % this.map.width, Math.floor(owner / this.map.width), this.seedRandom);
      if (key) {
        let rules = this.groups.get(key);
        if (!rules) {
          rules = this.biomes.ruleGroup(key);
          this.groups.set(key, rules);
        }
        applyRuleGroup(rules, meta.height, x, z, scratch, this.perlin, context);
        out.set(scratch.subarray(start, end), start);
      }
      start = end;
    }
    applyColumnOverrides(out, {
      height: meta.height, seaFlag: meta.sea, lakeFlag: meta.lake,
      waterBlock: meta.waterBlock, coast: def.coast, lakeSurface: def.lakeSurface, lakeUnderground: def.lakeUnderground,
    });
    if (meta.cliffBiome >= 0 && !out.includes(WATER_BLOCK)) {
      this.applyCliffDecoration(out, x, z, meta, window);
    }
    return out;
  }

  private applyCliffDecoration(
    out: Uint16Array, x: number, z: number, meta: BlockHeader, window: TerrainHeaders,
  ): void {
    const def = this.biomes.get(meta.cliffBiome);
    if (!def) return;
    let top = WORLD_HEIGHT - 1;
    while (top >= 0 && !out[top]) top--;
    if (top < 0 || top + 1 >= WORLD_HEIGHT) return;
    const neighbours: CliffNeighbour[] = [];
    for (const [dx, dz] of CLIFF_AROUND) {
      const i = TerrainHeaders.index((x & 15) + dx, (z & 15) + dz);
      neighbours.push({ height: window.height[i], cliffBiome: window.cliff[i] });
    }
    const parity = blockRandom(x, z, 0x798fca69, this.seedRandom) & 1;
    const layers = cliffDecorationOffsets(meta.height, meta.cliffBiome, neighbours, parity);
    if (!layers) return;
    out[top + 1] = layers.lower ? def.cliffBlockLower : def.cliffBlockUpper;
    if (layers.lower && top + 2 < WORLD_HEIGHT) out[top + 2] = def.cliffBlockUpper;
  }

  private caveNodes(): CaveNode[] {
    if (this.nodesCache !== null) return this.nodesCache;
    const graph = this.base.caveGraph();
    const nodes: CaveNode[] = [];
    for (let cz = 0; cz < this.map.height; cz++) {
      for (let cx = 0; cx < this.map.width; cx++) {
        const index = cz * this.map.width + cx;
        const flags = graph[index];
        if (flags === 0) continue;
        nodes.push({ cx, cz, flags });
      }
    }
    this.nodesCache = nodes;
    return nodes;
  }

  /** Number of cave-graph cells (cell resolution, same as native MakeCave). */
  caveGraphCellCount(): number {
    return this.base.caveGraphCellCount();
  }

  private caveMask(chunkX: number, chunkY: number, chunkZ: number): Uint8Array {
    const key = `${chunkX},${chunkY},${chunkZ}`;
    const cached = this.caveMasks.get(key);
    if (cached) return cached;
    const size = this.chunkSize;
    const mask = new Uint8Array(size * size * size);
    const x0 = chunkX * size, z0 = chunkZ * size, y0 = chunkY * size;
    const write = (x: number, y: number, z: number): void => {
      const wx = Math.floor(x / this.stride), wz = Math.floor(z / this.stride);
      const lx = wx - x0, ly = y - y0, lz = wz - z0;
      if (lx < 0 || lx >= size || ly < 0 || ly >= size || lz < 0 || lz >= size) return;
      if (wx < 0 || wz < 0 || wx >= this.width || wz >= this.height || this.isWaterCell(wx, wz)) return;
      mask[blockIndex(lx, ly, lz, size)] = 1;
    };
    if (y0 < this.biomes.caveParams.yMax + this.biomes.caveParams.heightMax) {
      for (const node of this.caveNodes()) {
        // Each node's 32×32 local mask includes eight neighbouring blocks
        // on each side. A ±2 chunk margin used to cut off boundary sections.
        const nx = node.cx * 16 - 8, nz = node.cz * 16 - 8;
        if (nx + 32 <= x0 * this.stride || nx >= (x0 + size) * this.stride ||
            nz + 32 <= z0 * this.stride || nz >= (z0 + size) * this.stride) continue;
        carveRouteNode(this.borders, this.perlin, this.biomes.caveParams, node.cx, node.cz, node.flags, this.seedRandom, write);
      }
    }
    if (this.caveMasks.size >= 512) this.caveMasks.delete(this.caveMasks.keys().next().value!);
    this.caveMasks.set(key, mask);
    return mask;
  }

  /** True when (bx, by, bz) was carved by a cave (lazy per-chunk mask). */
  isCaveAir(bx: number, by: number, bz: number): boolean {
    if (by < 0 || by >= WORLD_HEIGHT) return false;
    const cx = chunkCoord(bx, this.chunkSize);
    const cy = chunkCoord(by, this.chunkSize);
    const cz = chunkCoord(bz, this.chunkSize);
    const mask = this.caveMask(cx, cy, cz);
    const lx = localCoord(bx, this.chunkSize);
    const ly = localCoord(by, this.chunkSize);
    const lz = localCoord(bz, this.chunkSize);
    return mask[blockIndex(lx, ly, lz, this.chunkSize)] !== 0;
  }

  /** Final block id at a world block position. */
  blockAt(bx: number, by: number, bz: number): number {
    if (by < 0 || by >= WORLD_HEIGHT) return 0;
    if (this.isCaveAir(bx, by, bz)) return 0;
    return this.columnAt(bx, bz)[by] ?? 0;
  }

  /** Count carved cave blocks in a block-coordinate box (tests/diagnostics). */
  caveBlockCount(x0: number, z0: number, x1: number, z1: number): number {
    let count = 0;
    for (let bz = z0; bz < z1; bz++) {
      for (let bx = x0; bx < x1; bx++) {
        for (let y = 0; y < WORLD_HEIGHT; y++) if (this.isCaveAir(bx, y, bz)) count++;
      }
    }
    return count;
  }

  /** Sea surface height used by the single ocean mesh. */
  static seaSurfaceY(): number {
    return OCEAN_SURFACE_Y;
  }
}
