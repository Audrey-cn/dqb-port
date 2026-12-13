import { BlockTable } from '../src/world/blocks';
import type { BlockDefinition } from '../src/world/blocks';
import type { EngineConfig } from '../src/core/config';
import {
  DIORAMA_HEADER_BYTES,
  DIORAMA_RECORD_BYTES,
  dioramaIndex,
} from '../src/assets/world-format';

/** Shared builders for the real-format and world-source tests. */

export interface RealOptions {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  groundHeight?: number;
  hasFluid?: number;
  npcs?: { x: number; y: number; z: number; dir: number; id: number }[];
  monsters?: { x: number; y: number; z: number; dir: number; id: number }[];
  bgParts?: { x: number; y: number; z: number; dir: number; id: number }[];
  cells: number[];
}

export function buildRealDiorama(options: RealOptions): ArrayBuffer {
  const { sizeX, sizeY, sizeZ, cells } = options;
  const npcs = options.npcs ?? [];
  const monsters = options.monsters ?? [];
  const bgParts = options.bgParts ?? [];
  const nCells = sizeX * sizeY * sizeZ;
  if (cells.length !== nCells) throw new Error(`test cells ${cells.length} != ${nCells}`);

  const buffer = new ArrayBuffer(
    DIORAMA_HEADER_BYTES + nCells + DIORAMA_RECORD_BYTES * (npcs.length + monsters.length + bgParts.length),
  );
  const view = new DataView(buffer);
  view.setUint8(0, 0x44);
  view.setUint8(1, 0x51);
  view.setUint8(2, 0x42);
  view.setUint8(3, 0x57);
  view.setUint16(4, 1, true);
  view.setUint16(6, sizeX, true);
  view.setUint16(8, sizeY, true);
  view.setUint16(10, sizeZ, true);
  view.setUint16(12, options.groundHeight ?? 0, true);
  view.setUint8(20, options.hasFluid ?? 0);
  view.setUint8(21, 0);
  view.setUint16(22, npcs.length, true);
  view.setUint16(24, monsters.length, true);
  view.setUint16(26, bgParts.length, true);
  view.setUint32(28, nCells, true);

  const cellsAt = DIORAMA_HEADER_BYTES;
  for (let i = 0; i < nCells; i++) view.setUint8(cellsAt + i, cells[i]);

  let offset = cellsAt + nCells;
  for (const records of [npcs, monsters, bgParts]) {
    for (const record of records) {
      view.setUint8(offset, record.x);
      view.setUint8(offset + 1, record.y);
      view.setUint8(offset + 2, record.z);
      view.setUint8(offset + 3, record.dir);
      view.setUint16(offset + 4, record.id, true);
      offset += DIORAMA_RECORD_BYTES;
    }
  }
  return buffer;
}

/** 5x3x5 grass platform, a rock pillar at (0,1..2,2), one NPC, one monster. */
export function tinyDioramaBuffer(): ArrayBuffer {
  const sizeX = 5;
  const sizeY = 3;
  const sizeZ = 5;
  const cells = new Array(sizeX * sizeY * sizeZ).fill(0);
  const at = (x: number, y: number, z: number): number => dioramaIndex(x, y, z, sizeX, sizeZ);
  for (let z = 0; z < sizeZ; z++) for (let x = 0; x < sizeX; x++) cells[at(x, 0, z)] = 3;
  cells[at(0, 1, 2)] = 8;
  cells[at(0, 2, 2)] = 8;
  return buildRealDiorama({
    sizeX,
    sizeY,
    sizeZ,
    cells,
    npcs: [{ x: 1, y: 1, z: 2, dir: 1, id: 28 }],
    monsters: [{ x: 3, y: 1, z: 3, dir: 2, id: 7 }],
  });
}

function tiles(tile: number): BlockDefinition['tiles'] {
  const value: BlockDefinition['tiles'] = {
    top: tile, bottom: tile, north: tile, south: tile, east: tile, west: tile,
  };
  return value;
}

export function tinyBlockTable(): BlockTable {
  return new BlockTable([
    { id: 2, name: 'soil', solid: true, transparent: false, tiles: tiles(2) },
    { id: 3, name: 'grass', solid: true, transparent: false, tiles: tiles(3) },
    { id: 8, name: 'rock', solid: true, transparent: false, tiles: tiles(8) },
    { id: 80, name: 'water', solid: false, transparent: true, tiles: tiles(80) },
  ]);
}

export function testConfig(): EngineConfig {
  return {
    simulationHz: 60,
    dayLengthTicks: 1200,
    chunkSize: 16,
    chunkLoadRadius: 2,
    maxLoadedChunks: 64,
    verticalChunks: 2,
    meshJobsPerFrame: 2,
    gravity: 18,
    playerSpeed: 4.3,
    sprintMultiplier: 1.6,
    flySpeed: 11,
    jumpVelocity: 7.2,
    playerWidth: 0.6,
    playerHeight: 1.8,
    eyeHeight: 1.62,
    reach: 4.5,
    lookSensitivity: 0.0022,
    atlas: { columns: 16, rows: 16 },
    camera: { fov: 60, near: 0.1, far: 400 },
    world: {
      generationRadiusChunks: 4,
      baseHeight: 7,
      amplitude: 3,
      seaLevel: 6,
      seed: 20261212,
      spawnX: 20.5,
      spawnZ: 20.5,
    },
  };
}

/** 8x8 real-shape biomap: sea ring (id 7), land interior (id 1), flags 0/2. */
export function testBiomemap(): unknown {
  const width = 8;
  const height = 8;
  const cells: number[] = [];
  const biome: number[] = [];
  const flags: number[] = [];
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const land = x > 0 && x < width - 1 && z > 0 && z < height - 1;
      const biomeId = land ? 1 : 7;
      const flag = land ? 2 : 0;
      biome.push(biomeId);
      flags.push(flag);
      cells.push((flag << 8) | biomeId);
    }
  }
  return {
    width,
    height,
    cells,
    biome,
    flags,
    seaFraction: 0.4375,
    real: true,
    seaCluster: 7,
    clusters: [],
    paletteByCluster: [],
  };
}
