import type { BlockTable } from './blocks';
import type { WorldConfig } from '../core/config';

/**
 * Deterministic FIXTURE island generator. This is debug content, not the real
 * world: terrain height comes from cheap value noise seeded by the config
 * table, and block ids are looked up by name in the pipeline block table.
 *
 * Only chunk layer cy=0 is generated; the binary fixture gallery lives in
 * cy=1 and is provided by the asset loader instead.
 */
export class IslandGenerator {
  private readonly size: number;
  private readonly config: WorldConfig;
  private readonly stone: number;
  private readonly dirt: number;
  private readonly grass: number;
  private readonly sand: number;
  private readonly water: number | null;
  private readonly log: number | null;
  private readonly leaves: number | null;

  constructor(config: WorldConfig, blocks: BlockTable, chunkSize: number) {
    this.size = chunkSize;
    this.config = config;

    const fallbackSolid =
      blocks.getByName('stone')?.id ?? blocks.all.find((b) => b.solid && !b.transparent)?.id;
    if (fallbackSolid === undefined) throw new Error('IslandGenerator: block table has no solid block');

    this.stone = blocks.getByName('stone')?.id ?? fallbackSolid;
    this.dirt = blocks.getByName('dirt')?.id ?? this.stone;
    this.grass = blocks.getByName('grass')?.id ?? this.dirt;
    this.sand = blocks.getByName('sand')?.id ?? this.dirt;
    this.water = blocks.getByName('water')?.id ?? blocks.all.find((b) => b.transparent)?.id ?? null;
    this.log = blocks.getByName('log')?.id ?? null;
    this.leaves = blocks.getByName('leaves')?.id ?? null;
  }

  /** Terrain surface height (the y of the top solid block). */
  heightAt(worldX: number, worldZ: number): number {
    const fine = valueNoise(worldX / 11, worldZ / 11, this.config.seed);
    const coarse = valueNoise(worldX / 31, worldZ / 31, this.config.seed + 17);
    const h = this.config.baseHeight + Math.round(this.config.amplitude * (0.65 * coarse + 0.35 * fine));
    return Math.max(2, Math.min(this.size - 2, h));
  }

  generateChunk(cx: number, cy: number, cz: number): Uint16Array | null {
    if (cy !== 0) return null;
    const radius = this.config.generationRadiusChunks;
    if (Math.abs(cx) > radius || Math.abs(cz) > radius) return null;

    const size = this.size;
    const blocks = new Uint16Array(size * size * size);
    const index = (x: number, y: number, z: number): number => x + z * size + y * size * size;

    for (let lz = 0; lz < size; lz++) {
      const wz = cz * size + lz;
      for (let lx = 0; lx < size; lx++) {
        const wx = cx * size + lx;
        const height = this.heightAt(wx, wz);
        const beach = height <= this.config.seaLevel;

        for (let y = 0; y < height; y++) {
          let id = this.stone;
          if (y === height - 1) id = beach ? this.sand : this.grass;
          else if (y >= height - 3) id = this.dirt;
          blocks[index(lx, y, lz)] = id;
        }

        if (this.water !== null && height <= this.config.seaLevel) {
          for (let y = height; y < this.config.seaLevel; y++) {
            blocks[index(lx, y, lz)] = this.water;
          }
        }

        // Sparse trees, kept away from chunk borders so foliage cannot be
        // clipped into a neighbour chunk.
        if (
          !beach &&
          this.log !== null &&
          this.leaves !== null &&
          lx >= 3 &&
          lx < size - 3 &&
          lz >= 3 &&
          lz < size - 3 &&
          height + 6 < size &&
          hash2(wx, wz, this.config.seed + 101) < 0.015
        ) {
          for (let t = 0; t < 3; t++) blocks[index(lx, height + t, lz)] = this.log;
          for (let dz = -2; dz <= 2; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
              const y = height + 3;
              const x = lx + dx;
              const z = lz + dz;
              if (x >= 0 && x < size && z >= 0 && z < size && blocks[index(x, y, z)] === 0) {
                blocks[index(x, y, z)] = this.leaves;
              }
            }
          }
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              const y = height + 4;
              const x = lx + dx;
              const z = lz + dz;
              if (x >= 0 && x < size && z >= 0 && z < size && blocks[index(x, y, z)] === 0) {
                blocks[index(x, y, z)] = this.leaves;
              }
            }
          }
        }
      }
    }

    return blocks;
  }
}

function hash2(x: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** 2D value noise in [0,1] with a 1-unit lattice. */
function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);

  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fz;
}
