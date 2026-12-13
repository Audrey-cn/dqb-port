import { describe, expect, it } from 'vitest';
import type { AssetRegistry } from '../src/assets/registry';
import type { WorldFile } from '../src/assets/world-format';
import { parseDioramaWorld } from '../src/assets/world-format';
import { createWorldSource, parseWorldKind } from '../src/world/sources';
import { tinyBlockTable, testConfig, testBiomemap, tinyDioramaBuffer } from './helpers';

const fixtureWorld: WorldFile = {
  format: 'fixture',
  world: {
    version: 1,
    chunkSize: 16,
    sizeX: 16,
    sizeY: 16,
    sizeZ: 16,
    flags: 0,
    blocks: new Uint16Array(16 * 16 * 16),
  },
};

const realWorld: WorldFile = {
  format: 'real',
  diorama: parseDioramaWorld(tinyDioramaBuffer()),
};

function fakeRegistry(): AssetRegistry {
  const biomemaps = {
    stages: {
      1: testBiomemap(),
    },
  };
  const biomes = {
    caveParams: { widthMin: 3, widthMax: 5, heightMin: 2, heightMax: 5, yMin: 3, yMax: 7 },
    biomes: [
      {
        id: 1, label: 'plains', type: 1, heightMin: 2, heightMax: 8, noise: 1, erodeLevel: 3,
        waterErode: 0, dioramaBlock: 2, coast: 11, lakeSurface: 2, lakeUnderground: 2,
        mapSwapEnable: 1, caveType: 0, cliffBlockNoise: 0, cliffBlockNoiseRate: 0,
        cliffBlockUpper: 3, cliffBlockLower: 2, blocks: [1], blockRates: [100], bgParts: [],
      },
      {
        id: 7, label: 'sea', type: 7, heightMin: 2, heightMax: 2, noise: 7, erodeLevel: 0,
        waterErode: 0, dioramaBlock: 0, coast: 0, lakeSurface: 0, lakeUnderground: 0,
        mapSwapEnable: 0, caveType: 0, cliffBlockNoise: 0, cliffBlockNoiseRate: 0,
        cliffBlockUpper: 0, cliffBlockLower: 0, blocks: [130], blockRates: [100], bgParts: [],
      },
    ],
    rules: [
      { id: 1, label: 'plains', block: 2, rangeCondition: 1, rangeArgs: [0, 100], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
      { id: 2, label: null, block: 3, rangeCondition: 3, rangeArgs: [0, 100], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
      { id: 3, label: null, block: 1, rangeCondition: 2, rangeArgs: [0, 0], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
      { id: 130, label: 'sea', block: 0, rangeCondition: 0, rangeArgs: [0, 0], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
    ],
  };
  const dioramas = { placements: [] };
  return {
    entries: [{ id: 'world:tiny' }],
    async world(id: string): Promise<WorldFile> {
      return id === 'chunk_0_0' ? fixtureWorld : realWorld;
    },
    async table(id: string): Promise<unknown> {
      if (id === 'biomemap_stage1') return testBiomemap();
      if (id === 'biomemaps') return biomemaps;
      if (id === 'biomes') return biomes;
      if (id === 'dioramas') return dioramas;
      throw new Error(`unexpected table ${id}`);
    },
  } as unknown as AssetRegistry;
}

describe('world source switch', () => {
  it('maps the ?world parameter to fixture / island / real', () => {
    expect(parseWorldKind(null)).toBe('fixture');
    expect(parseWorldKind('fixture')).toBe('fixture');
    expect(parseWorldKind('island')).toBe('island');
    expect(parseWorldKind('real')).toBe('real');
    expect(() => parseWorldKind('nope')).toThrow(/Unknown/);
  });

  it('builds the fixture source with the gallery chunk at (0,1,0)', async () => {
    const source = await createWorldSource({
      kind: 'fixture',
      level: null,
      registry: fakeRegistry(),
      config: testConfig(),
      blockTable: tinyBlockTable(),
    });
    expect(source.kind).toBe('fixture');
    expect(source.approximate).toBe(true);
    const gallery = source.provider(0, 1, 0);
    expect(gallery).not.toBeNull();
    expect(gallery?.length).toBe(16 * 16 * 16);
    expect(source.spawn.y).toBeGreaterThan(0);
  });

  it('builds a real level source from the real DQBW container', async () => {
    const source = await createWorldSource({
      kind: 'real',
      level: 'tiny',
      registry: fakeRegistry(),
      config: testConfig(),
      blockTable: tinyBlockTable(),
    });
    expect(source.kind).toBe('real');
    expect(source.approximate).toBe(false);
    // Stand beside the NPC (1,1,2) on the same floor, clear of the high wall at x=0.
    expect(source.spawn.mode).toBe('walk');
    expect(source.spawn.x).toBe(1.5);
    expect(source.spawn.y).toBe(1);
    expect(source.spawn.z).toBe(1.5);
    expect(source.markers.filter((marker) => marker.kind === 'npc')).toHaveLength(1);
    expect(source.markers.filter((marker) => marker.kind === 'monster')).toHaveLength(1);
    expect(source.loadRadius).toBe(1);
    expect(source.verticalChunks).toBe(1);
    expect(source.maxLoadedChunks).toBe(1);

    const chunk = source.provider(0, 0, 0);
    expect(chunk).not.toBeNull();
    if (chunk === null) throw new Error('expected a chunk');
    expect(chunk[1 + 2 * 16 + 0 * 256]).toBe(3);
    expect(chunk[0 + 2 * 16 + 1 * 256]).toBe(8);
    expect(source.provider(1, 0, 0)).toBeNull();
    expect(source.provider(0, 1, 0)).toBeNull();
  });

  it('builds the biomap island stand-in with real block ids', async () => {
    const source = await createWorldSource({
      kind: 'island',
      level: null,
      registry: fakeRegistry(),
      config: testConfig(),
      blockTable: tinyBlockTable(),
    });
    expect(source.kind).toBe('island');
    expect(source.approximate).toBe(true);
    expect(source.spawn.mode).toBe('walk');
    expect(source.spawn.y).toBeGreaterThan(source.seaSurface!.surfaceY);

    const chunk = source.provider(0, 0, 0);
    expect(chunk).not.toBeNull();
    if (chunk === null) throw new Error('expected an island chunk');
    const { x, y, z } = source.spawn;
    const foot = Math.floor(x) + 16 * Math.floor(z) + 256 * y;
    expect(tinyBlockTable().isSolid(chunk[foot - 256])).toBe(true);
    expect(chunk[foot]).toBe(0);
    expect(Array.from(chunk).includes(3)).toBe(true); // grass-top soil (rangeCondition 3)
    expect(Array.from(chunk).includes(2)).toBe(true); // soil (rangeCondition 1 filler)
    expect(Array.from(chunk).includes(1)).toBe(true); // bedrock (rangeCondition 2, y=0)
    // W17: level-area-0 cells are not voxel-filled; the island exposes one
    // merged sea surface spec instead.
    expect(Array.from(chunk).includes(80)).toBe(false);
    const sea = source.seaSurface;
    expect(sea).toBeDefined();
    expect(sea?.cellsX).toBe(8);
    expect(sea?.mask[0]).toBe(1); // (0,0) is the sea border cell
    expect(sea?.mask[1 * 8 + 1]).toBe(0); // (1,1) is land
  });

  it('scales the island to native 16-block cells when requested', async () => {
    const source = await createWorldSource({
      kind: 'island',
      level: null,
      registry: fakeRegistry(),
      config: testConfig(),
      blockTable: tinyBlockTable(),
      scale: 16,
    });
    expect(source.kind).toBe('island');
    expect(source.label).toContain('scale 16');
    // 8×8 cells × 16 blocks = 128×128 blocks, chunk size 16.
    expect(source.seaSurface?.cellSize).toBe(16);
    expect(source.seaSurface?.cellsX).toBe(8);
    expect(source.loadRadius).toBe(2);
    expect(source.maxLoadedChunks).toBe(64);
    expect(source.spawn.x).toBeGreaterThan(16);
    // Chunk (0,0) is the sea ring (level area 0) -> no voxels; chunk (1,1)
    // contains the first land cell -> solid blocks.
    expect(source.provider(0, 0, 0)).toBeNull();
    // Chunk coordinates are (cx, cy, cz); chunk (1,*,1) holds the first land cell.
    const landChunk = source.provider(1, 0, 1);
    expect(landChunk).not.toBeNull();
    expect(Array.from(landChunk ?? []).some((id) => id !== 0)).toBe(true);
  });
});
