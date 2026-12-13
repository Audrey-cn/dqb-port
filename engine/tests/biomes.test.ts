import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseBiomeTable,
  parseBiomemapSet,
  parseDioramaStamps,
  type BiomemapStage,
} from '../src/world/biomes';
import { createBiomapIslandSource, valueNoise3 } from '../src/world/biomap-island';
import { takeLoadBatch } from '../src/world/load-batch';
import { testConfig, tinyBlockTable } from './helpers';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'biomes.json')) && existsSync(join(REAL, 'biomemaps.json'));

describe.skipIf(!hasReal)('real biome tables', () => {
  const biomes = parseBiomeTable(JSON.parse(readFileSync(join(REAL, 'biomes.json'), 'utf8')));
  const maps = parseBiomemapSet(JSON.parse(readFileSync(join(REAL, 'biomemaps.json'), 'utf8')));
  const dioramas = parseDioramaStamps(JSON.parse(readFileSync(join(REAL, 'dioramas.json'), 'utf8')));

  it('resolves BiomeAsset _Blocks into BiomeBlockAsset rule sets', () => {
    expect(biomes.count).toBe(255);
    const plains = biomes.rulesForBiome(1).map((entry) => entry.rule);
    expect(plains.map((rule) => rule.block)).toContain(3); // grass top
    expect(plains.map((rule) => rule.block)).toContain(2); // soil
    expect(plains.map((rule) => rule.block)).toContain(80); // water
    const desert = biomes.rulesForBiome(2).map((entry) => entry.rule);
    expect(desert.map((rule) => rule.block)).toContain(11); // sand
  });

  it('selects the real surface/filler/water blocks per biome', () => {
    expect(biomes.pickBlock(1, 'surface', () => 0.5)).toBe(3);
    expect(biomes.pickBlock(1, 'filler', () => 0.5)).toBe(2);
    expect([80, 1]).toContain(biomes.pickBlock(1, 'bedrock', () => 0.5));
    expect(biomes.pickBlock(1, 'water', () => 0.5)).toBe(80); // 水 row, not the bedrock row
    expect(biomes.pickBlock(1, 'bedrock', () => 0.5)).toBe(1); // 絶対岩盤 row
    expect([11, 13]).toContain(biomes.pickBlock(2, "surface", () => 0.5));
    expect(biomes.pickBlock(7, 'surface', () => 0.5)).toBe(0); // sea row: air
  });

  it('reads the real biomap low bytes as BiomeAsset ids and recomposes cells', () => {
    const stage = maps.get(1);
    if (stage === undefined) throw new Error('stage 1 missing');
    expect(stage.real).toBe(true);
    expect(stage.width).toBe(96);
    expect(stage.height).toBe(96);
    expect(stage.biome.length).toBe(stage.width * stage.height);
    expect(stage.flags.length).toBe(stage.width * stage.height);
    // 7 = 海 is the dominant real id on stage 1 (~79.7 %).
    const sea = stage.biome.filter((id) => id === 7).length;
    expect(sea / stage.biome.length).toBeCloseTo(0.7967, 3);
    for (let i = 0; i < stage.cells.length; i++) {
      expect(stage.cells[i]).toBe(((stage.flags[i] << 8) | stage.biome[i]) & 0xffff);
    }
    const landIds = [...new Set(stage.biome)].filter((id) => id !== 7 && id !== 0);
    expect(landIds.length).toBe(51); // stage 1 distinct non-sea ids
    expect(landIds.every((id) => biomes.rulesForBiome(id).length > 0)).toBe(true);
  });

  it('has landmark dioramas for biome 1 (hidden treasure tree)', () => {
    const biome1 = dioramas.forBiome(1);
    expect(biome1.length).toBeGreaterThan(0);
    expect(biome1.some((placement) => placement.level === 'freecraft_hiddenbox_tree')).toBe(true);
  });

  it('cave noise is deterministic', () => {
    const a = valueNoise3(1.2, 3.4, 5.6, 77);
    const b = valueNoise3(1.2, 3.4, 5.6, 77);
    expect(a).toBe(b);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
  });
});

describe('diorama stamping and incremental loading', () => {
  it('stamps the k-th diorama of a biome onto the k-th biome cell', () => {
    const width = 8;
    const height = 8;
    const biomeCells = new Array(width * height).fill(1);
    const map: BiomemapStage = {
      width, height, seaCluster: 7, seaFraction: 0, real: true,
      clusters: [], paletteByCluster: [], cells: new Array(width * height).fill(0),
      biome: biomeCells, flags: new Array(width * height).fill(1),
    };
    const biomes = buildSyntheticBiomes();
    const stampTable = parseDioramaStamps({
      placements: [{ biome: 1, dioramaId: 1, label: 'landmark', resource: 1, level: 'stamp', bytes: 1 }],
    });
    const stampGrids = new Map([
      ['stamp', {
        sizeX: 2, sizeY: 2, sizeZ: 2, groundHeight: 1, hasFluid: false,
        cells: [61, 61, 61, 61, 61, 61, 61, 61],
      }],
    ]);
    const source = createBiomapIslandSource(
      map, biomes, tinyBlockTable(), testConfig(), 16, 1, stampTable, stampGrids,
    );
    expect(source.detail).toContain('1 diorama stamp');
    const chunk = source.provider(0, 0, 0);
    expect(chunk).not.toBeNull();
    if (chunk === null) throw new Error('chunk null');
    expect(Array.from(chunk).includes(61)).toBe(true);
    // Deterministic: a re-provided chunk must be byte-identical.
    expect(Array.from(source.provider(0, 0, 0) ?? [])).toEqual(Array.from(chunk));
  });

  it('falls back to the nearest rule-bearing biome id when a real id has no rules', () => {
    const biomes = buildSyntheticBiomes();
    expect(biomes.resolveId(1)).toBe(1);
    expect(biomes.resolveId(9)).toBe(1); // only id 1 carries a rule set
    expect(biomes.resolve(9)?.id).toBe(1);
    expect(biomes.pickBlock(9, 'surface', () => 0.5)).toBe(3);
    expect(biomes.rulesForBiome(9).length).toBe(3);
  });

  it('parses a real per-stage export and derives the sea fraction', () => {
    const stage4 = JSON.parse(readFileSync(join(REAL, 'biomap_stage4.json'), 'utf8'));
    const parsed = parseBiomemapSet({ stages: { 4: stage4 } }).get(4);
    if (parsed === undefined) throw new Error('stage 4 missing');
    expect(parsed.real).toBe(true);
    expect(parsed.seaFraction).toBeCloseTo(stage4.biome.filter((id: number) => id === 7).length / 9216, 6);
    expect(parsed.flags.some((flag) => flag > 8)).toBe(true); // stage 4 carries flags 16/17
  });

  it('loads at most the per-frame budget, further capped by maxLoadedChunks', () => {
    const queue = [1, 2, 3, 4, 5];
    expect(takeLoadBatch(queue, 2, 0, 100)).toEqual([1, 2]);
    expect(queue).toEqual([3, 4, 5]);
    expect(takeLoadBatch(queue, 5, 4, 5)).toEqual([3]); // max cap allows 1
    expect(takeLoadBatch(queue, 5, 5, 5)).toEqual([]);
    expect(takeLoadBatch([], 2, 0, 100)).toEqual([]);
  });
});

function buildSyntheticBiomes() {
  const base = {
    type: 1, erodeLevel: 0, waterErode: 0, dioramaBlock: 0, coast: 0,
    lakeSurface: 0, lakeUnderground: 0, mapSwapEnable: 0, caveType: 0,
    cliffBlockNoise: 0, cliffBlockNoiseRate: 0, cliffBlockUpper: 0, cliffBlockLower: 0,
    bgParts: [],
  };
  return parseBiomeTable({
    caveParams: { widthMin: 3, widthMax: 5, heightMin: 2, heightMax: 5, yMin: 3, yMax: 7 },
    biomes: [
      { ...base, id: 1, label: 'plains', heightMin: 2, heightMax: 4, noise: 1, blocks: [1], blockRates: [100] },
    ],
    rules: [
      { id: 1, label: 'plains', block: 2, rangeCondition: 1, rangeArgs: [0, 100], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
      { id: 2, label: null, block: 3, rangeCondition: 3, rangeArgs: [0, 100], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
      { id: 3, label: null, block: 1, rangeCondition: 2, rangeArgs: [0, 0], settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100 },
    ],
  });
}
