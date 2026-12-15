/** BlockGrid.Generate (0x7478E0). Compact, lazy 24×24 HeightData windows. */
import type { BiomeTable, BiomemapStage } from './biomes';
import type { BiomeBorders } from './biome-border';
import {
  AROUND_DATA, WATER_BLOCK, WORLD_HEIGHT, biomeHeightFormula, erodedBiomeHeight,
  type ErosionNeighbour, type PerlinNoise,
} from './terrain-real';

const SIZE = 24;
const MARGIN = 4;
const LENGTH = SIZE * SIZE;
const f = Math.fround;
const offsets = AROUND_DATA.map(({ dx, dz, distance }) => ({
  owner: dx + dz * 32, header: dx + dz * SIZE, distance,
}));

export interface BlockHeader {
  biome: number;
  height: number;
  cliffBiome: number;
  waterBlock: number;
  highLevelAround: boolean;
  seaInfluence: boolean;
  sea: boolean;
  lake: boolean;
}

export class TerrainHeaders {
  // Owner window spans -8..+23. Native four-block erosion reaches this far
  // from the edges of the height window (-4..+19).
  readonly owners = new Int32Array(32 * 32);
  readonly height = new Uint8Array(LENGTH);
  readonly cliff = new Int16Array(LENGTH).fill(-1);
  readonly water = new Uint8Array(LENGTH).fill(WATER_BLOCK);
  readonly high = new Uint8Array(LENGTH);
  readonly seaInfluence = new Uint8Array(LENGTH);
  readonly sea = new Uint8Array(LENGTH);
  readonly lake = new Uint8Array(LENGTH);
  private readonly map: BiomemapStage;

  static index(lx: number, lz: number): number { return lx + MARGIN + (lz + MARGIN) * SIZE; }
  static ownerIndex(lx: number, lz: number): number { return lx + 8 + (lz + 8) * 32; }

  constructor(cx: number, cz: number, map: BiomemapStage, biomes: BiomeTable, borders: BiomeBorders, perlin: PerlinNoise) {
    this.map = map;
    const x0 = cx * 16, z0 = cz * 16;
    const ids = new Uint8Array(32 * 32);
    for (let z = -8, i = 0; z < 24; z++) {
      for (let x = -8; x < 24; x++, i++) {
        const owner = borders.ownerAt(x0 + x, z0 + z);
        this.owners[i] = owner;
        ids[i] = map.biome[owner];
      }
    }
    const neighbours: ErosionNeighbour[] = [];
    for (let z = -4, i = 0; z < 20; z++) {
      for (let x = -4; x < 20; x++, i++) {
        const o = TerrainHeaders.ownerIndex(x, z);
        const id = ids[o];
        const def = biomes.get(id);
        if (!def) continue;
        const wx = x0 + x, wz = z0 + z;
        this.seaInfluence[i] = Number(id === 7);
        const noise = perlin.noise2ForId(def.noise, wx, wz);
        if (def.erodeLevel === 0) {
          this.height[i] = biomeHeightFormula(def.heightMin, def.heightMax, 0, noise);
          continue;
        }
        neighbours.length = 0;
        let first = -1, second = -1, cliffLevel = -1;
        for (const offset of offsets) {
          const next = ids[o + offset.owner];
          if (next === id || next === first || next === second) continue;
          const other = biomes.get(next);
          if (!other) continue;
          if (next === 7) this.seaInfluence[i] = 1;
          if (other.waterErode) this.water[i] = other.waterErode;
          if (other.erodeLevel > def.erodeLevel) this.high[i] = 1;
          if (other.heightMax < def.heightMax && def.cliffBlockNoise && other.cliffBlockUpper &&
              other.cliffBlockLower && other.erodeLevel > cliffLevel) {
            this.cliff[i] = next;
            cliffLevel = other.erodeLevel;
          }
          neighbours.push({
            heightMin: other.heightMin, heightMax: other.heightMax, erodeLevel: other.erodeLevel,
            distance: offset.distance, noise: other.erodeLevel ? perlin.noise2ForId(other.noise, wx, wz) : 0,
          });
          if (neighbours.length === 3) break;
          if (first < 0) first = next;
          else second = next;
        }
        this.height[i] = erodedBiomeHeight(def, neighbours, noise);
      }
    }
    // The isolated-pit pass runs on the interior only, in Z-major order.
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const i = TerrainHeaders.index(x, z);
        const h = this.height[i];
        if (h >= this.height[i-1] || h >= this.height[i+1] || h >= this.height[i-SIZE] || h >= this.height[i+SIZE]) continue;
        const def = biomes.get(ids[TerrainHeaders.ownerIndex(x, z)]);
        if (def && h < (def.heightMax || def.heightMin)) this.height[i]++;
      }
    }
    // Noise gate uses the column owner's parameters. The selected cliff
    // biome only supplies the upper/lower block IDs. One-block halo for 8-way checks.
    for (let z = -1; z <= 16; z++) {
      for (let x = -1; x <= 16; x++) {
        const i = TerrainHeaders.index(x, z);
        if (this.cliff[i] < 0) continue;
        const def = biomes.get(ids[TerrainHeaders.ownerIndex(x, z)])!;
        if (perlin.noise3ForId(def.cliffBlockNoise, x0 + x, this.height[i] * 5, z0 + z) < f(def.cliffBlockNoiseRate / 100)) {
          this.cliff[i] = -1;
        }
      }
    }
    // 0x749a..0x749c: both the source itself and all 40 offsets. Pull
    // neighbouring sources into each interior block, avoiding halo wraparound.
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const i = TerrainHeaders.index(x, z);
        if (this.height[i] === 2) (this.seaInfluence[i] ? this.sea : this.lake)[i] = 1;
        for (const offset of offsets) {
          const n = i + offset.header;
          if (this.height[n] === 2) (this.seaInfluence[n] ? this.sea : this.lake)[i] = 1;
        }
      }
    }
  }

  /** Which source cell contributes each vertical band (0x749ca0..0x74a2b0). */
  layerOwners(lx: number, lz: number, biomes: BiomeTable): Int32Array {
    const i = TerrainHeaders.index(lx, lz);
    const o = TerrainHeaders.ownerIndex(lx, lz);
    const owner = this.owners[o];
    const layers = new Int32Array(WORLD_HEIGHT).fill(owner);
    if (!this.high[i]) return layers;
    const seen = new Set([this.map.biome[owner]]);
    for (const offset of offsets) {
      const other = this.owners[o + offset.owner];
      const id = this.map.biome[other];
      if (seen.has(id)) continue;
      const def = biomes.get(id);
      if (!def) continue;
      seen.add(id);
      const end = Math.trunc(f(f(f(4.5 - offset.distance) / 4.5) * this.height[i]));
      for (let y = 0; y < end; y++) {
        if ((biomes.get(this.map.biome[layers[y]])?.erodeLevel ?? 0) < def.erodeLevel) layers[y] = other;
      }
      if (seen.size === 4) break;
    }
    return layers;
  }

  at(lx: number, lz: number): BlockHeader {
    const i = TerrainHeaders.index(lx, lz);
    return {
      biome: this.map.biome[this.owners[TerrainHeaders.ownerIndex(lx, lz)]],
      height: this.height[i], cliffBiome: this.cliff[i], waterBlock: this.water[i],
      highLevelAround: !!this.high[i], seaInfluence: !!this.seaInfluence[i], sea: !!this.sea[i], lake: !!this.lake[i],
    };
  }
}
