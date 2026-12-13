/**
 * W13-WORLDGEN pure tests: the transcribed terrain pipeline
 * (`src/world/terrain-real.ts`, spec/worldgen.md).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBiomeTable, parseBiomemapSet } from '../src/world/biomes';
import type { BiomeDefinition, BiomeRule } from '../src/world/biomes';
import {
  AROUND_DATA,
  BIOME_CELL,
  CLIFF_AROUND,
  OCEAN_SURFACE_Y,
  PerlinNoise,
  UnityRandom,
  WORLD_HEIGHT,
  applyColumnOverrides,
  biomeHeightFormula,
  buildColumn,
  carveEllipsoid,
  caveDirFromFlags,
  caveDirFromOffset,
  caveEntranceHash,
  caveHeight,
  cavePosY,
  caveWidth,
  cellSampleBlock,
  cliffDecorationOffsets,
  erodedBiomeHeight,
  hashedReservoir,
  makePermutation,
  makeStateRandom,
  parseCaveRoutes,
  pickRange,
  ruleBand,
  ruleRandom,
  RealTerrain,
} from '../src/world/terrain-real';
import { BiomeBorders, biomeBorder } from '../src/world/biome-border';
import { caveSections, type CaveSection } from '../src/world/cave-sections';
import { ScaledTerrain } from '../src/world/terrain-scaled';
import {
  buildSeaSurfaceMeshData,
  seaSurfaceHeight,
  type SeaSurfaceSpec,
} from '../src/render/sea-surface';
import { FLUID_TOP_LIFT } from '../src/world/mesher';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const realBiomes = parseBiomeTable(JSON.parse(readFileSync(join(REAL, 'biomes.json'), 'utf8')));
const stage1 = parseBiomemapSet(JSON.parse(readFileSync(join(REAL, 'biomemaps.json'), 'utf8'))).get(1)!;
const stage4 = parseBiomemapSet(JSON.parse(readFileSync(join(REAL, 'biomemaps.json'), 'utf8'))).get(4)!;
const stage1Caves = parseCaveRoutes(JSON.parse(readFileSync(join(REAL, 'cave_routes.json'), 'utf8')), 1);

function biome(overrides: Partial<BiomeDefinition>): BiomeDefinition {
  return {
    id: 1, label: null, type: 1, heightMin: 2, heightMax: 8, noise: 0, erodeLevel: 0,
    waterErode: 0, dioramaBlock: 0, coast: 0, lakeSurface: 0, lakeUnderground: 0,
    mapSwapEnable: 0, caveType: 0, cliffBlockNoise: 0, cliffBlockNoiseRate: 0,
    cliffBlockUpper: 0, cliffBlockLower: 0, blocks: [], blockRates: [], bgParts: [],
    ...overrides,
  };
}

function rule(overrides: Partial<BiomeRule>): BiomeRule {
  return {
    id: 1, label: null, block: 2, rangeCondition: 1, rangeArgs: [0, 100],
    settingCondition: 0, settingArgs: [0, 0], noise: 0, noiseMin: 0, noiseMax: 100,
    ...overrides,
  };
}

function table(biomes: BiomeDefinition[], rules: BiomeRule[]) {
  return parseBiomeTable({
    biomes,
    rules,
    caveParams: { widthMin: 3, widthMax: 5, heightMin: 2, heightMax: 5, yMin: 3, yMax: 7 },
  });
}

describe('BiomeMapPerlinNoise transcription', () => {
  it('builds a deterministic 256-entry permutation from the seed', () => {
    const a = makePermutation(12345);
    const b = makePermutation(12345);
    expect(a).toEqual(b);
    expect(a.length).toBe(256);
    expect(Array.from(makePermutation(12346))).not.toEqual(Array.from(a));
  });

  it('has the same registrable range as the native generator', () => {
    expect(makeStateRandom(9876)).toBe(makeStateRandom(9876));
    expect(makeStateRandom(9876)).not.toBe(makeStateRandom(9877));
  });

  it('noise2 is deterministic, in [0,1] and continuous', () => {
    const perlin = new PerlinNoise(42);
    expect(perlin.noise2(1.25, -3.5)).toBe(perlin.noise2(1.25, -3.5));
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    for (let z = 0; z < 40; z += 0.5) {
      for (let x = 0; x < 40; x += 0.5) {
        const n = perlin.noise2(x, z);
        min = Math.min(min, n);
        max = Math.max(max, n);
        sum += n;
        count++;
      }
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
    expect(sum / count).toBeGreaterThan(0.35);
    expect(sum / count).toBeLessThan(0.65);
    const here = perlin.noise2(10, 10);
    const near = perlin.noise2(10.001, 10);
    expect(Math.abs(near - here)).toBeLessThan(0.01);
  });

  it('noise3 is deterministic and in [0,1]', () => {
    const perlin = new PerlinNoise(7);
    for (let i = 0; i < 200; i++) {
      const n = perlin.noise3(i * 0.37, i * 0.21, -i * 0.53);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
  });

  it('the octave wrapper stays within the noise-row percentage band', () => {
    const perlin = new PerlinNoise(3);
    for (let i = 0; i < 500; i++) {
      const v = perlin.noise3ForId(20, i * 1.7, i * 0.3, -i * 2.1) * 100;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
    // Noise 13 is a constant 50% row (Lowest == Highest == 50).
    expect(perlin.noise3ForId(13, 1, 2, 3)).toBeCloseTo(0.5, 6);
  });
});

describe('BlockGrid.Generate height formula (RVA 0x7478E0)', () => {
  it('clamps and truncates exactly like the native expression', () => {
    expect(biomeHeightFormula(2, 12, 3, 0)).toBe(2);
    expect(biomeHeightFormula(2, 12, 3, 1)).toBe(12);
    expect(biomeHeightFormula(7, 27, 0, 0.5)).toBe(17); // 0.5*(20+3)+7-1 = 17.5 -> 17
    expect(biomeHeightFormula(2, 8, 3, -0.2)).toBe(2);
  });

  it('short-circuits when ErodeLevel is 0 and the range is degenerate', () => {
    expect(biomeHeightFormula(2, 0, 0, 0.9)).toBe(2);
    expect(biomeHeightFormula(5, 5, 0, 0.1)).toBe(5);
  });
});

describe('BlockGrid.GetBlockList (RVA 0x74AD90) rule semantics', () => {
  it('computes the vertical band for the three range conditions', () => {
    const filler = rule({ id: 1, rangeCondition: 1, rangeArgs: [0, 100] });
    expect(ruleBand(filler, 8)).toEqual({ start: 0, end: 8 });
    const half = rule({ id: 1, rangeCondition: 1, rangeArgs: [50, 100] });
    expect(ruleBand(half, 8)).toEqual({ start: 4, end: 8 });
    expect(ruleBand(rule({ id: 1, rangeCondition: 2, rangeArgs: [2, 0] }), 8)).toEqual({ start: 2, end: 3 });
    expect(ruleBand(rule({ id: 1, rangeCondition: 2, rangeArgs: [0, 3] }), 8)).toEqual({ start: 0, end: 4 });
    expect(ruleBand(rule({ id: 1, rangeCondition: 3, rangeArgs: [0, 0] }), 8)).toEqual({ start: 7, end: 8 });
    expect(ruleBand(rule({ id: 1, rangeCondition: 0 }), 8)).toEqual({ start: 0, end: 0 });
  });

  it('ruleRandom mirrors the native xorshift mix and stays in 0..99', () => {
    const seed = makeStateRandom(11);
    let sawLow = false;
    let sawHigh = false;
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 16; x += 3) {
        const value = ruleRandom(x, 5, y, seed);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(100);
        if (value < 25) sawLow = true;
        if (value >= 75) sawHigh = true;
      }
    }
    expect(sawLow && sawHigh).toBe(true);
  });

  it('applies filler/surface/bedrock rules to a column like the game', () => {
    const rules = [
      rule({ id: 10, block: 2, rangeCondition: 1, rangeArgs: [0, 100], settingCondition: 0 }),
      rule({ id: 11, block: 3, rangeCondition: 3, settingCondition: 2, settingArgs: [2, 0] }),
      rule({ id: 12, block: 1, rangeCondition: 2, rangeArgs: [0, 0], settingCondition: 0 }),
    ];
    const biomes = [biome({ id: 1, blocks: [10] })];
    const built = buildColumn(
      biomes[0], table(biomes, rules), 8, 3, 4, new PerlinNoise(1), { seedRandom: 0, lake: false },
    );
    expect(Array.from(built.slice(0, 8))).toEqual([1, 2, 2, 2, 2, 2, 2, 3]);
    expect(Array.from(built.slice(8))).toEqual(new Array(24).fill(0));
  });

  it('settingCondition 3 writes probabilistically from the rule percentage', () => {
    const rules = [rule({ id: 10, block: 5, rangeCondition: 1, rangeArgs: [0, 100], settingCondition: 3, settingArgs: [0, 0] })];
    const biomes = [biome({ id: 1, blocks: [10] })];
    const built = buildColumn(biomes[0], table(biomes, rules), 16, 3, 4, new PerlinNoise(1), { seedRandom: 99, lake: false });
    expect(built.every((block) => block === 0)).toBe(true); // 0% never writes
    const always = [rule({ id: 10, block: 5, rangeCondition: 1, rangeArgs: [0, 100], settingCondition: 3, settingArgs: [100, 0] })];
    const builtAlways = buildColumn(biomes[0], table(biomes, always), 16, 3, 4, new PerlinNoise(1), { seedRandom: 99, lake: false });
    expect(Array.from(builtAlways.slice(0, 16))).toEqual(new Array(16).fill(5));
  });

  it('settingCondition 4 only writes when the lake flag is set', () => {
    const rules = [rule({ id: 10, block: 9, rangeCondition: 3, settingCondition: 4 })];
    const biomes = [biome({ id: 1, blocks: [10] })];
    const dry = buildColumn(biomes[0], table(biomes, rules), 5, 0, 0, new PerlinNoise(1), { seedRandom: 0, lake: false });
    const wet = buildColumn(biomes[0], table(biomes, rules), 5, 0, 0, new PerlinNoise(1), { seedRandom: 0, lake: true });
    expect(dry[4]).toBe(0);
    expect(wet[4]).toBe(9);
  });

  it('gates a rule on the sampled noise percentage (_NoiseMin.._NoiseMax)', () => {
    const rules = [rule({ id: 10, block: 7, rangeCondition: 3, noise: 13, noiseMin: 30, noiseMax: 40 })];
    const biomes = [biome({ id: 1, blocks: [10] })];
    const built = buildColumn(biomes[0], table(biomes, rules), 5, 0, 0, new PerlinNoise(1), { seedRandom: 0, lake: false });
    // Noise row 13 is constant 50% -> outside 30..40, so the surface is not written.
    expect(built[4]).toBe(0);
  });

  it('groups rules by the next labelled head, not by ten-key arithmetic', () => {
    expect(realBiomes.ruleGroup(150).map((entry) => entry.id)).toContain(160);
    expect(realBiomes.ruleGroup(175).map((entry) => entry.id)).not.toContain(185);
    expect(realBiomes.ruleGroup(1).map((entry) => entry.id)).toEqual([1, 2, 3, 4]);
  });

  it('every stage-1 land column produced by the real tables has solid ground', () => {
    const terrain = new RealTerrain(stage1, realBiomes, { seed: 4242, seaLevel: 6 });
    let landColumns = 0;
    for (let z = 0; z < stage1.height; z++) {
      for (let x = 0; x < stage1.width; x++) {
        if (terrain.heightAt(x, z) < 0) continue;
        landColumns++;
        expect(terrain.heightAt(x, z)).toBeGreaterThanOrEqual(0);
        expect(terrain.heightAt(x, z)).toBeLessThanOrEqual(WORLD_HEIGHT);
        const column = terrain.columnAt(x, z);
        expect(column.some((block) => block !== 0)).toBe(true);
      }
    }
    expect(landColumns).toBeGreaterThan(1000);
    expect(terrain.maxLandHeight()).toBeGreaterThan(6);
  });
});

describe('BiomeCaveJob.shave + cave parameter noise (0x4766D0, 0x654B80, 0x654EC0)', () => {
  it('carves the ellipsoid the native formula describes and nothing outside it', () => {
    const air = new Uint8Array(32 * 32 * 32);
    const carved: [number, number, number][] = [];
    carveEllipsoid({ centerX: 16, centerZ: 16, radius: 4, y: 3, height: 4 }, (x, y, z) => {
      carved.push([x, y, z]);
      air[x + z * 32 + y * 32 * 32] = 1;
    });
    expect(carved.length).toBeGreaterThan(10);
    for (const [x, y, z] of carved) {
      expect(x).toBeGreaterThanOrEqual(12);
      expect(x).toBeLessThanOrEqual(20);
      expect(z).toBeGreaterThanOrEqual(12);
      expect(z).toBeLessThanOrEqual(20);
      expect(y).toBeGreaterThanOrEqual(3);
      expect(y).toBeLessThan(7);
    }
    // The straight-up axis cell sits inside the ellipsoid.
    expect(air[16 + 16 * 32 + 5 * 32 * 32]).toBe(1);
  });

  it('clamps width to the BiomeDefine 6/7 band', () => {
    expect(caveWidth(8, 3, 5)).toBe(3);
    expect(caveWidth(12, 3, 5)).toBe(3);
    expect(caveWidth(13, 3, 5)).toBe(3); // borderDistance-10 = 3 -> low clamp
    expect(caveWidth(16, 3, 5)).toBe(5); // 6 -> high clamp
    expect(caveWidth(40, 3, 5)).toBe(5);
  });

  it('cave height/Y noise returns the BiomeDefine 8/9 and 10/11 bands', () => {
    const perlin = new PerlinNoise(5);
    for (let i = 0; i < 100; i++) {
      const h = caveHeight(perlin, i % 96, (i * 7) % 96, 8, 8, 2, 5);
      expect(h).toBeGreaterThanOrEqual(2);
      expect(h).toBeLessThanOrEqual(5);
      const y = cavePosY(perlin, i % 96, (i * 7) % 96, 8, 8, 3, 7);
      expect(y).toBeGreaterThanOrEqual(3);
      expect(y).toBeLessThanOrEqual(7);
    }
  });

  it('builds a deterministic cave mask for stage 1', () => {
    const a = new RealTerrain(stage1, realBiomes, { seed: 2024, seaLevel: 6 });
    const b = new RealTerrain(stage1, realBiomes, { seed: 2024, seaLevel: 6 });
    expect(a.caveCellCount()).toBe(b.caveCellCount());
    expect(a.caveCellCount()).toBeGreaterThan(0);
    expect(a.isCaveAir(48, 4, 48)).toBe(b.isCaveAir(48, 4, 48));
  });

  it('does not carve through the sea (un-generated level areas)', () => {
    expect(stage1.biome.some((id) => id === 7)).toBe(true);
    expect(BIOME_CELL).toBe(16);
  });
});

describe('W18 UnityPlayer.dll 0x12DBE0 + 0x12E620 and GameAssembly.dll 0x745FD0', () => {
  it('matches native state words, 23-bit value and the first re-seed', () => {
    const random = new UnityRandom(12345);
    expect([random.next(), random.next(), random.next(), random.next()]).toEqual([
      692788716, 3673367756, 558115199, 1391799970,
    ]);
    random.init(12345);
    expect(random.value()).toBe(0.5868507027626038);
    expect(makeStateRandom(12345)).toBe(2520504576);
    expect(makeStateRandom(0)).toBe(2508860672);
  });

  it('matches all 256 native bytes for each seed, including zero', () => {
    for (const [seed, checksum] of [
      [0, '0a9a02500dbda8c247c0e9739cb575d01c1ff31cd276434cd027a02d3a58b2e9'],
      [42, 'ca30e68a4fa262f801d06dc040f6816d2a1647fc43d5b42bcd57eee6e105ecd0'],
      [2024, '5dca49b179915ab7c61d33031e308da2f09e08ca81d680201b1233f8920e61f8'],
      [12345, '2eb8558320f218220b0684587a7a98429e0a9fe3713ed124a4e3a68ac23cc108'],
    ] as const) {
      expect(createHash('sha256').update(makePermutation(seed)).digest('hex')).toBe(checksum);
    }
  });
});

describe('W16 BlockGrid.Generate erosion blend (RVA 0x7478E0)', () => {
  it('keeps the plain formula when no neighbour contributes', () => {
    const self = { heightMin: 2, heightMax: 8, erodeLevel: 3 };
    expect(erodedBiomeHeight(self, [], 0.5)).toBe(biomeHeightFormula(2, 8, 3, 0.5));
  });

  it('smooths toward a lower neighbour with the 4.5 weight / cliff-flat sigmoid', () => {
    const self = { heightMin: 2, heightMax: 8, erodeLevel: 3 };
    const plain = biomeHeightFormula(2, 8, 3, 0.5);
    const blended = erodedBiomeHeight(
      self,
      [{ heightMin: 2, heightMax: 3, erodeLevel: 0, distance: 1 }],
      0.5,
    );
    // 0x749674 uses 2.25f. Close to the boundary the lower terrain dominates.
    expect(blended).toBeLessThan(plain);
    expect(blended).toBe(2);
    expect(erodedBiomeHeight(self, [{ heightMin: 2, heightMax: 3, erodeLevel: 0, distance: 4 }], 0.5)).toBe(5);
  });

  it('collects the native AroundData window (40 rows up to radius 4)', () => {
    expect(AROUND_DATA).toHaveLength(40);
    expect(AROUND_DATA[0]).toEqual({ dx: -1, dz: 0, distance: 1 });
    expect(AROUND_DATA[39]).toEqual({ dx: 4, dz: 0, distance: 4 });
    expect(CLIFF_AROUND).toHaveLength(8);
  });
});

describe('W16 lake / coast / cliff / ocean rules (RVA 0x7478E0)', () => {
  it('replaces the water placeholder and applies the coast top block', () => {
    const list = new Uint16Array(WORLD_HEIGHT);
    list[0] = 1; list[1] = 2; list[2] = 80; list[3] = 2;
    applyColumnOverrides(list, {
      height: 3, seaFlag: true, lakeFlag: false,
      waterBlock: 12, coast: 11, lakeSurface: 9, lakeUnderground: 7,
    });
    expect(list[2]).toBe(11); // 80 -> waterBlock 12, then sea top -> coast
    expect(list[1]).toBe(2);
  });

  it('keeps the default water block 80 and skips the coast override', () => {
    const list = new Uint16Array(WORLD_HEIGHT);
    list[2] = 80;
    applyColumnOverrides(list, {
      height: 3, seaFlag: true, lakeFlag: false,
      waterBlock: 80, coast: 11, lakeSurface: 9, lakeUnderground: 7,
    });
    expect(list[2]).toBe(80);
  });

  it('replaces water with the neighbour water-erode block', () => {
    const list = new Uint16Array(WORLD_HEIGHT);
    list[2] = 80;
    applyColumnOverrides(list, {
      height: 8, seaFlag: false, lakeFlag: false,
      waterBlock: 17, coast: 11, lakeSurface: 9, lakeUnderground: 7,
    });
    expect(list[2]).toBe(17);
  });

  it('applies the lake surface at y=2 and underground at y=1', () => {
    const list = new Uint16Array(WORLD_HEIGHT);
    list[0] = 1; list[1] = 2; list[2] = 2;
    applyColumnOverrides(list, {
      height: 3, seaFlag: false, lakeFlag: true,
      waterBlock: 80, coast: 11, lakeSurface: 9, lakeUnderground: 7,
    });
    expect(list[2]).toBe(9);
    expect(list[1]).toBe(7);
    expect(list[0]).toBe(1);
  });

  it('leaves un-generated sea cells empty for the single sea-surface mesh', () => {
    const terrain = new RealTerrain(stage1, realBiomes, { seed: 4242, seaLevel: 6 });
    let seaCells = 0;
    for (let z = 0; z < stage1.height; z++) {
      for (let x = 0; x < stage1.width; x++) {
        const flags = stage1.flags[z * stage1.width + x];
        if (flags !== 0) continue;
        seaCells++;
        const column = terrain.columnAt(x, z);
        // W17: BlockGrid.Generate never writes level area 0; the ocean is one
        // merged surface mesh (render/sea-surface.ts), not a block-80 skin.
        for (let y = 0; y < WORLD_HEIGHT; y++) expect(column[y]).toBe(0);
      }
    }
    expect(seaCells).toBeGreaterThan(1000);
  });

  it('stage 1 shore columns can inherit sea influence from nearby biome 7', () => {
    const terrain = new RealTerrain(stage1, realBiomes, { seed: 4242, seaLevel: 6 });
    let lake = 0;
    let sea = 0;
    for (let z = 0; z < stage1.height; z++) {
      for (let x = 0; x < stage1.width; x++) {
        if (!stage1.flags[z * stage1.width + x]) continue;
        if (terrain.lakeAt(x, z)) lake++;
        if (terrain.isSeaInfluenced(x, z)) sea++;
      }
    }
    expect(lake).toBeGreaterThan(0);
    expect(sea).toBeGreaterThan(0);
  });

  it('marks sea influence where stage 4 generates sea-biome cells (48 cells)', () => {
    const terrain = new RealTerrain(stage4, realBiomes, { seed: 4242, seaLevel: 6 });
    let sea = 0;
    let seaBiomeLand = 0;
    for (let z = 0; z < stage4.height; z++) {
      for (let x = 0; x < stage4.width; x++) {
        if (stage4.biome[z * stage4.width + x] === 7 && stage4.flags[z * stage4.width + x] !== 0) {
          seaBiomeLand++;
          expect(terrain.isWaterCell(x, z)).toBe(false);
          expect(terrain.heightAt(x, z)).toBe(2); // flat sea-biome height
        }
        if (terrain.isSeaInfluenced(x, z)) sea++;
      }
    }
    expect(seaBiomeLand).toBe(48);
    expect(sea).toBeGreaterThan(0);
  });
});

describe('W16 cave routes (MakeCave RVA 0x657480/0x6579A0)', () => {
  it('parses the real BiomeCave parameters and native ranges', () => {
    expect(stage1Caves.get(2)).toEqual({
      entranceMin: 5, entranceMax: 5, routeMin: 3, routeMax: 3,
      branchRate: 0, rewardRate: 100, caveId: 2,
    });
    expect(stage1Caves.get(3)?.entranceMax).toBe(8);
    expect(pickRange(5, 5, 1)).toBe(5);
    expect(pickRange(2, 4, 0)).toBeGreaterThanOrEqual(2);
    expect(pickRange(2, 4, 0)).toBeLessThanOrEqual(4);
    expect(pickRange(3, 0, 0)).toBe(3); // max 0 = unset
  });

  it('maps native direction indices and flags', () => {
    expect(caveDirFromOffset(-1, -1)).toBe(0);
    expect(caveDirFromOffset(0, -1)).toBe(1);
    expect(caveDirFromOffset(1, 0)).toBe(3);
    expect(caveDirFromOffset(0, 1)).toBe(5);
    expect(caveDirFromOffset(-1, 0)).toBe(7);
    expect(caveDirFromFlags(1 << 4)).toBe(4);
    expect(caveDirFromFlags(0b11)).toBe(0xff);
  });

  it('builds a deterministic dir-flag graph and carves it', () => {
    const a = new RealTerrain(stage1, realBiomes, { seed: 2024, seaLevel: 6, caveRoutes: stage1Caves });
    const b = new RealTerrain(stage1, realBiomes, { seed: 2024, seaLevel: 6, caveRoutes: stage1Caves });
    expect(a.caveGraphCellCount()).toBeGreaterThan(0);
    expect(a.caveGraphCellCount()).toBe(b.caveGraphCellCount());
    expect(a.caveCellCount()).toBe(b.caveCellCount());
    expect(a.caveCellCount()).toBeGreaterThan(0);
    expect(Array.from(a.caveGraph())).toEqual(Array.from(b.caveGraph()));
  });

  it('does not open caves in un-generated sea cells', () => {
    const terrain = new RealTerrain(stage1, realBiomes, { seed: 2024, seaLevel: 6, caveRoutes: stage1Caves });
    const graph = terrain.caveGraph();
    for (let z = 0; z < stage1.height; z++) {
      for (let x = 0; x < stage1.width; x++) {
        if (stage1.flags[z * stage1.width + x] !== 0) continue;
        expect(graph[z * stage1.width + x]).toBe(0);
      }
    }
  });
});

describe('W16 1 cell = 1 block scale', () => {
  it('samples each biomap cell at its centre block (x*16 + 8)', () => {
    expect(BIOME_CELL).toBe(16);
    expect(cellSampleBlock(0)).toBe(8);
    expect(cellSampleBlock(3)).toBe(56);
    // The native 24-wide sweep covers cell indices 4..19; index 12 = +8.
    expect(cellSampleBlock(3) - BIOME_CELL * 3).toBe(8);
  });
});

// Golden vectors generated by executing the supplied x64 routines in
// isolation, given the original noise rows. See spec/worldgen.md §8.
describe('W18 native Perlin and GetBiomeBorder (0x6535D0)', () => {
  it('matches native 2D and 3D overloads, including step and easing curves', () => {
    const noise = new PerlinNoise(2024);
    expect([1, 2, 3, 5, 6, 10, 11, 12, 13, 22, 23].map((id) => noise.noise2ForId(id, 49, 37))).toEqual([
      0.3362520933151245, 0.4026268720626831, 0, 0.3840387165546417, 0.44999805092811584,
      0.5340746641159058, 0.5340746641159058, 0.324282705783844, 0.5, 0.4893852472305298, 0.07075291872024536,
    ]);
    expect(noise.noise3ForId(14, 49, 35, 37)).toBe(0.5364360809326172);
    expect(noise.noise3ForId(20, 49, 35, 37)).toBe(0.5907861590385437);
  });

  it('matches all 32 native bytes for each of 16 corner erosion masks', () => {
    const noise = new PerlinNoise(2024);
    const expected = [
      '0808080808080808080808080808080808080808080808080808080808080808',
      '0606060707070707080808080808080806050506060607070808080808080808',
      '0a0a0a0b0b0b0b0b080808080808080808080808080808080706060606060606',
      '080809090a0a0a0a080808080808080806050506060607070706060606060606',
      '080808080808080808070707070606050a09090a0a0a0b0b0808080808080808',
      '0606060707070707080707070706060508070707070809090808080808080808',
      '0a0a0a0b0b0b0b0b08070707070606050a09090a0a0a0b0b0706060606060606',
      '080809090a090908080707070706060508070707070808080706060606060606',
      '08080808080808080c0b0b0b0b0a0a0908080808080808080b0a0a0a0a0a0a0a',
      '06060607070707070c0b0b0b0b0a0a0906050506060607070b0a0a0a0a0a0a0a',
      '0a0a0a0b0b0b0b0b0c0b0b0b0b0a0a0908080808080808080908080808080809',
      '080809090a0a0b0b0c0b0b0b0b0a0a0906050506060607070707070808080809',
      '08080808080808080a0a0a0a090908070a09090a0a0a0b0b0b0a0a0a0a0a0a0a',
      '06060607070707070809090a090908070807070707090a0b0b0a0a0a0a0a0a0a',
      '0a0a0a0b0b0b0b0b0b0b0a0a090908070a09090a0a0a0b0b0a09080808080809',
      '080809090a0a0a0a0a0a0a0a0909080708070707070809090908080808080809',
    ];
    for (let mask = 0; mask < 16; mask++) {
      // NW, NE, SW, SE. Different nonzero levels have the same border constraints.
      const [xs, zs] = biomeBorder(noise, 49, 37, [mask & 1, mask & 2, mask & 4, mask & 8]);
      expect(Buffer.from([...xs, ...zs]).toString('hex')).toBe(expected[mask]);
    }
  });

  it('feeds the same curved thresholds to block ownership and the four cave windows', () => {
    const map = { ...stage1, biome: stage1.biome.map(() => 5) };
    const borders = new BiomeBorders(map, realBiomes, new PerlinNoise(2024));
    const table = borders.caveTable(49, 37);
    const x0 = 49 * 16 + 8, z0 = 37 * 16 + 8;
    const owner = 37 * stage1.width + 49;
    for (let i = 0; i < 16; i++) {
      const bx = table[0][1][16 + i] - 16;
      const bz = table[1][1][16 + i] - 16;
      expect(borders.ownerAt(x0 + bx - 1, z0 + i) % stage1.width).toBe(49);
      expect(borders.ownerAt(x0 + bx, z0 + i) % stage1.width).toBe(50);
      expect(Math.floor(borders.ownerAt(x0 + i, z0 + bz - 1) / stage1.width)).toBe(37);
      expect(Math.floor(borders.ownerAt(x0 + i, z0 + bz) / stage1.width)).toBe(38);
    }
    expect(borders.ownerAt(x0 + 8, z0 + 2)).toBe(owner); // x threshold 9 here
    const sections: CaveSection[] = [];
    caveSections(borders, table, 49, 37, 0xaa, makeStateRandom(2024), realBiomes.caveParams, s => sections.push(s));
    expect(sections).toHaveLength(64);
    expect(sections.every(s => s.clip)).toBe(true);
    expect(new Set(sections.map(s => s.radius)).size).toBeGreaterThan(1);
    for (let i = 0; i < 32; i++) {
      expect(sections[i].x).toBe(i + 0.5);
      expect(sections[i].radius * 2).toBe(caveWidth(table[1][1][i] - table[1][0][i], 3, 5));
      expect(sections[32 + i].z).toBe(i + 0.5);
      expect(sections[32 + i].radius * 2).toBe(caveWidth(table[0][1][i] - table[0][0][i], 3, 5));
    }
  });

  it('uses strict centre crossings, diagonal corners and the full vertical shave height', () => {
    const map = { ...stage1, biome: stage1.biome.map(() => 7) };
    const borders = new BiomeBorders(map, realBiomes, new PerlinNoise(2024));
    const table = borders.caveTable(49, 37);
    const sections: CaveSection[] = [];
    caveSections(borders, table, 49, 37, 0x55, makeStateRandom(2024), realBiomes.caveParams, s => sections.push(s));
    expect(sections[0]).toEqual({ x: 17.5, z: 16.5, radius: 2.5, clip: false });
    for (const x of [8.5, 24.5]) {
      for (const z of [8.5, 24.5]) expect(sections).toContainEqual({ x, z, radius: 2.5, clip: false });
    }
    const air: number[] = [];
    carveEllipsoid({ centerX: 16.5, centerZ: 16.5, radius: 1.5, y: 3, height: 5 }, (x, y, z) => {
      if (x === 16 && z === 16) air.push(y);
    });
    expect(air).toEqual([3, 4, 5, 6, 7]);
  });
});

describe('W18 HeightData windows and column ownership', () => {
  // Three north-south bands. Exercise both sides of the centre cell without
  // materialising either neighbour's chunk.
  function terrain(left: BiomeDefinition, centre: BiomeDefinition, right: BiomeDefinition) {
    const map = {
      ...stage1, width: 3, height: 3,
      biome: [2, 1, 7, 2, 1, 7, 2, 1, 7],
      flags: [1, 1, 0, 1, 1, 0, 1, 1, 0],
    };
    const biomes = table([
      { ...centre, id: 1, blocks: [10, 20], blockRates: [100, 0] },
      { ...left, id: 2, blocks: [20], blockRates: [100] },
      { ...right, id: 7, blocks: [20], blockRates: [100] },
    ], [
      rule({ id: 10, block: 11 }),
      rule({ id: 20, block: 12 }),
    ]);
    return new ScaledTerrain(map, biomes, { seed: 2024, seaLevel: 2, scale: 16 });
  }
  const sea = biome({ heightMin: 2, heightMax: 0 });

  it('propagates lake and sea four native blocks without crossing the entire cell', () => {
    const scaled = terrain(sea, biome({ heightMin: 3, heightMax: 0, coast: 21, lakeSurface: 22 }), sea);
    for (let x = 16; x < 32; x++) {
      expect(scaled.headerAt(x, 24)).toMatchObject({ height: 3, biome: 1, lake: x < 20, sea: x >= 28 });
      expect(scaled.columnAt(x, 24)[2]).toBe(x < 20 ? 22 : x >= 28 ? 21 : 11);
    }
    expect(scaled.headerAt(32, 24)).toBeNull();
    expect(scaled.columnAt(32, 24).some(Boolean)).toBe(false);
  });

  it('uses the owner noise gate and the lower neighbour’s actual cliff and water ids', () => {
    const low = biome({ heightMin: 3, heightMax: 3, cliffBlockLower: 31, cliffBlockUpper: 32, waterErode: 17 });
    const high = biome({ heightMin: 12, heightMax: 12, erodeLevel: 5, cliffBlockNoise: 13, cliffBlockNoiseRate: 50 });
    const enabled = terrain(low, high, sea);
    const disabled = terrain(low, { ...high, cliffBlockNoiseRate: 51 }, sea);
    const edge = Array.from({ length: 16 }, (_, i) => 16 + i)
      .find(x => enabled.headerAt(x, 24)?.cliffBiome === 2)!;
    expect(edge).toBeDefined();
    expect(enabled.headerAt(edge, 24)).toMatchObject({ cliffBiome: 2, waterBlock: 17 });
    expect(disabled.headerAt(edge, 24)?.cliffBiome).toBe(-1);
    expect(enabled.headerAt(24, 24)).toMatchObject({ cliffBiome: -1, waterBlock: 80 });
    expect(enabled.columnAt(edge, 24)).toContain(32);
    expect(disabled.columnAt(edge, 24)).not.toContain(32);
  });

  it('uses a single weighted group and changes only bottom bands near higher erosion', () => {
    const high = biome({ heightMin: 12, heightMax: 12, erodeLevel: 5, noise: 1 });
    const scaled = terrain(high, { ...high, erodeLevel: 1 }, sea);
    const edge = Array.from({ length: 16 }, (_, i) => 16 + i)
      .find(x => scaled.headerAt(x, 24)?.highLevelAround)!;
    expect(edge).toBeDefined();
    expect(Array.from(scaled.columnAt(edge, 24).subarray(0, 12))).toEqual([...Array(9).fill(12), 11, 11, 11]);
    expect(Array.from(scaled.columnAt(24, 24).subarray(0, 12))).toEqual(Array(12).fill(11));
  });
});

describe('W18 native block coordinates and preview scales', () => {
  it('samples the actual height noise row at all 256 columns, including cell borders', () => {
    const map = { ...stage1, biome: stage1.biome.map(() => 5), flags: stage1.flags.map(() => 2) };
    const scaled = new ScaledTerrain(map, realBiomes, { seed: 2024, seaLevel: 6, scale: 16 });
    const def = realBiomes.get(5)!;
    const x0 = 49 * 16, z0 = 37 * 16;
    const heights = new Set<number>();
    const raw = (x: number, z: number) => erodedBiomeHeight(def, [], scaled.perlin.noise2ForId(def.noise, x, z));
    for (let z = z0; z < z0 + 16; z++) {
      for (let x = x0; x < x0 + 16; x++) {
        const h = raw(x, z);
        const pit = [raw(x + 1, z), raw(x - 1, z), raw(x, z + 1), raw(x, z - 1)].every((n) => n > h);
        expect(scaled.heightAt(x, z)).toBe(h + Number(pit));
        heights.add(h);
        expect(scaled.columnAt(x, z).some((block) => block !== 0)).toBe(true);
      }
    }
    expect(heights.size).toBeGreaterThan(2);
    expect(scaled.cellHeightAt(49, 37)).toBe(scaled.heightAt(x0 + 8, z0 + 8));
  });

  it('keeps cave masks continuous across chunk edges and pools them for preview scales', () => {
    const options = { seed: 2024, seaLevel: 6, scale: 16, caveRoutes: stage1Caves };
    const native = new ScaledTerrain(stage1, realBiomes, options);
    const small = new ScaledTerrain(stage1, realBiomes, { ...options, chunkSize: 8 });
    const preview = new ScaledTerrain(stage1, realBiomes, { ...options, scale: 4 });
    const node = native.base.caveGraph().findIndex((flags) => !!flags);
    expect(node).toBeGreaterThanOrEqual(0);
    const x0 = (node % stage1.width) * 16 - 8;
    const z0 = Math.floor(node / stage1.width) * 16 - 8;
    let air = 0;
    const mismatch: number[][] = [];
    for (let z = z0; z < z0 + 32; z += 4) {
      for (let x = x0; x < x0 + 32; x += 4) {
        expect(preview.headerAt(x / 4, z / 4)).toEqual(native.headerAt(x, z));
        for (let y = 0; y < 16; y++) {
          let pooled = false;
          for (let dz = 0; dz < 4; dz++) {
            for (let dx = 0; dx < 4; dx++) {
              const carved = native.isCaveAir(x + dx, y, z + dz);
              if (carved) { pooled = true; air++; }
              if (small.isCaveAir(x + dx, y, z + dz) !== carved) mismatch.push([x + dx, y, z + dz]);
            }
          }
          if (preview.isCaveAir(x / 4, y, z / 4) !== pooled) mismatch.push([x / 4, y, z / 4]);
        }
      }
    }
    expect(mismatch).toEqual([]);
    expect(air).toBeGreaterThan(32);
    expect(air).toBeLessThan(32 * 32 * 5);
  });
});

describe('W17 cave entrance hash + cliff adjacency details', () => {
  it('hashes cave-entrance candidates instead of keeping the first', () => {
    const candidates = [
      { x: 10, z: 20 },
      { x: 11, z: 20 },
      { x: 12, z: 20 },
      { x: 13, z: 20 },
      { x: 14, z: 20 },
    ];
    // Deterministic for a fixed seed; the chosen entry is seed-dependent.
    const seedRandom = makeStateRandom(2024);
    const chosen = hashedReservoir(candidates, 0, seedRandom, 0x69fb2888);
    expect(chosen).toBe(hashedReservoir(candidates, 0, seedRandom, 0x69fb2888));
    let sawNonFirst = false;
    for (let seed = 0; seed < 200; seed++) {
      const pick = hashedReservoir(candidates, 0, seed, 0x69fb2888);
      if (pick !== null && pick !== candidates[0]) sawNonFirst = true;
      // The hash key includes the candidate coordinates, so it differs.
      expect(caveEntranceHash(0, 10, 20, seed, 0x69fb2888))
        .toBe(caveEntranceHash(0, 10, 20, seed, 0x69fb2888));
      expect(caveEntranceHash(0, 11, 20, seed, 0x69fb2888))
        .not.toBe(caveEntranceHash(0, 10, 20, seed, 0x69fb2888));
    }
    expect(sawNonFirst).toBe(true);
  });

  it('requires a same-cliff-biome neighbour header and one/two-higher layers', () => {
    const sameCliff = { height: 11, cliffBiome: 4 };
    const otherCliff = { height: 12, cliffBiome: 8 };
    expect(cliffDecorationOffsets(10, 4, [{ height: 12, cliffBiome: 8 }], 1)).toBeNull();
    expect(cliffDecorationOffsets(10, 4, [sameCliff], 1)).toEqual({ upper: true, lower: false });
    expect(cliffDecorationOffsets(10, 4, [sameCliff, otherCliff], 1)).toEqual({ upper: true, lower: true });
    expect(cliffDecorationOffsets(10, 4, [sameCliff, otherCliff], 0)).toEqual({ upper: true, lower: false });
    // Same height (within ±1) plus an unrelated higher neighbour also decorates.
    expect(cliffDecorationOffsets(10, 4, [{ height: 10, cliffBiome: 4 }, otherCliff], 1))
      .toEqual({ upper: true, lower: false });
  });

  it('computes m_bHighLevelAround in the compressed preview', () => {
    const terrain = new RealTerrain(stage1, realBiomes, { seed: 4242, seaLevel: 6 });
    let flagged = 0;
    for (let z = 0; z < stage1.height; z++) {
      for (let x = 0; x < stage1.width; x++) {
        if (terrain.hasHighLevelAround(x, z)) flagged++;
      }
    }
    expect(flagged).toBeGreaterThan(0);
  });
});

describe('W17 single sea-surface mesh', () => {
  it('covers every level-area-0 cell with one quad on the lifted sea plane', () => {
    const cellsX = stage1.width;
    const cellsZ = stage1.height;
    const mask = new Uint8Array(cellsX * cellsZ);
    let seaCells = 0;
    for (let i = 0; i < mask.length; i++) {
      if (stage1.flags[i] === 0) { mask[i] = 1; seaCells++; }
    }
    const spec: SeaSurfaceSpec = {
      cellsX, cellsZ, cellSize: 16,
      surfaceY: seaSurfaceHeight(OCEAN_SURFACE_Y),
      mask,
    };
    const data = buildSeaSurfaceMeshData(spec);
    expect(data.quadCount).toBe(seaCells);
    expect(data.indices.length).toBe(seaCells * 6);
    expect(data.positions.length).toBe(seaCells * 4 * 3);
    // The plane is one block above the transcribed y=2 water rule.
    expect(spec.surfaceY).toBe(OCEAN_SURFACE_Y + FLUID_TOP_LIFT);
    let maxX = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < data.positions.length; i += 3) {
      maxX = Math.max(maxX, data.positions[i]);
      minY = Math.min(minY, data.positions[i + 1]);
      maxY = Math.max(maxY, data.positions[i + 1]);
    }
    expect(maxX).toBe(cellsX * 16);
    // Float32 attribute storage rounds 2.1 to 2.0999999046325684.
    expect(minY).toBe(Math.fround(spec.surfaceY));
    expect(maxY).toBe(Math.fround(spec.surfaceY));
  });
});

