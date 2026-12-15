import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  QUALITY_STORAGE_KEY,
  applyRendererQuality,
  computeDayNight,
  detectQualityTier,
  dprCapFor,
  getGraphicsQuality,
  getRenderTelemetry,
  qualityParams,
  resetQualityForTests,
  setGraphicsQuality,
  setRenderEye,
  updateRenderFrame,
  type GraphicsQuality,
} from '../src/render/quality';
import { buildSeaSurfaceMeshData, SHORE_BAND_CELLS, type SeaSurfaceSpec } from '../src/render/sea-surface';
import { STONE_EXPOSURE } from '../src/render/block-material';

const TIERS: GraphicsQuality[] = ['low', 'medium', 'high'];

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => map,
  };
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

const seaSource = readFileSync(new URL('../src/render/sea-surface.ts', import.meta.url), 'utf8');
const blockSource = readFileSync(new URL('../src/render/block-material.ts', import.meta.url), 'utf8');

describe('graphics quality tier matrix', () => {
  it('resolves monotonic anisotropy / DPR caps per tier', () => {
    const aniso = TIERS.map((t) => qualityParams(t, 16).anisotropy);
    const dpr = TIERS.map((t) => qualityParams(t, 16).dprCap);
    expect(aniso).toEqual([1, 4, 8]);
    expect(dpr).toEqual([1.25, 1.5, 2.0]);
    expect(aniso[0]).toBeLessThan(aniso[1]);
    expect(aniso[1]).toBeLessThan(aniso[2]);
    expect(dpr[0]).toBeLessThan(dpr[1]);
    expect(dpr[1]).toBeLessThan(dpr[2]);
  });

  it('clamps high-tier anisotropy to min(8, device max)', () => {
    expect(qualityParams('high', 2).anisotropy).toBe(2);
    expect(qualityParams('high', 16).anisotropy).toBe(8);
    expect(qualityParams('high', 64).anisotropy).toBe(8);
    expect(qualityParams('high', 0.5).anisotropy).toBe(1);
    for (const tier of TIERS) {
      expect(qualityParams(tier, 2).anisotropy).toBeLessThanOrEqual(2);
    }
  });

  it('turns shadows on only for high, with a 2048 map (monotonic)', () => {
    const shadows = TIERS.map((t) => qualityParams(t).shadows);
    const maps = TIERS.map((t) => qualityParams(t).shadowMapSize);
    expect(shadows).toEqual([false, false, true]);
    expect(maps).toEqual([0, 0, 2048]);
    expect(maps[0]).toBeLessThanOrEqual(maps[1]);
    expect(maps[1]).toBeLessThanOrEqual(maps[2]);
  });

  it('scales lighting rim and water detail monotonically', () => {
    const rim = TIERS.map((t) => qualityParams(t).rimLight);
    const water = TIERS.map((t) => qualityParams(t).waterDetail);
    expect(rim).toEqual([false, true, true]);
    expect(water).toEqual([0, 1, 2]);
    expect(water[0]).toBeLessThan(water[1]);
    expect(water[1]).toBeLessThan(water[2]);
  });

  it('exposes the tier dpr cap through dprCapFor', () => {
    expect(dprCapFor('low')).toBe(1.25);
    expect(dprCapFor('medium')).toBe(1.5);
    expect(dprCapFor('high')).toBe(2.0);
    expect(dprCapFor()).toBe(qualityParams(getGraphicsQuality()).dprCap);
  });
});

describe('detectQualityTier (pure device rules)', () => {
  it('picks low for weak CPUs and tiny heaps', () => {
    expect(detectQualityTier({ hardwareConcurrency: 4 })).toBe('low');
    expect(detectQualityTier({ hardwareConcurrency: 2 })).toBe('low');
    expect(detectQualityTier({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe('low');
    expect(detectQualityTier({ hardwareConcurrency: 8, deviceMemory: 1 })).toBe('low');
  });

  it('picks medium for mid CPUs, ultra-high DPR and narrow viewports', () => {
    expect(detectQualityTier({ hardwareConcurrency: 6, screenWidth: 2400, screenHeight: 1080 })).toBe('medium');
    expect(detectQualityTier({ hardwareConcurrency: 12, devicePixelRatio: 3.5, screenWidth: 1920, screenHeight: 1080 })).toBe('medium');
    expect(detectQualityTier({ hardwareConcurrency: 12, screenWidth: 852, screenHeight: 393 })).toBe('medium');
    expect(detectQualityTier({ hardwareConcurrency: 12, screenWidth: 1024, screenHeight: 768 })).toBe('medium');
  });

  it('picks high for strong desktop-class signals', () => {
    expect(detectQualityTier({
      hardwareConcurrency: 8, devicePixelRatio: 2, screenWidth: 1920, screenHeight: 1080,
    })).toBe('high');
    expect(detectQualityTier({
      hardwareConcurrency: 12, devicePixelRatio: 1, screenWidth: 2560, screenHeight: 1440, deviceMemory: 8,
    })).toBe('high');
  });

  it('is monotonic in hardwareConcurrency for a large desktop viewport', () => {
    const env = { screenWidth: 1920, screenHeight: 1080, devicePixelRatio: 1 };
    const ranks: Record<GraphicsQuality, number> = { low: 0, medium: 1, high: 2 };
    const samples = [2, 4, 6, 8, 12, 16].map((c) => ranks[detectQualityTier({ ...env, hardwareConcurrency: c })]);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i], `cores ${[2, 4, 6, 8, 12, 16][i]}`).toBeGreaterThanOrEqual(samples[i - 1]);
    }
    expect(samples).toEqual([0, 0, 1, 2, 2, 2]);
  });
});

describe('quality persistence (localStorage key dqb.graphics.quality.v1)', () => {
  it('persists an explicit tier and restores it after a reload', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    try {
      resetQualityForTests();
      setGraphicsQuality('high');
      expect(storage.getItem(QUALITY_STORAGE_KEY)).toBe('high');
      expect(getGraphicsQuality()).toBe('high');

      // Simulated reload: module state cleared, storage survives.
      resetQualityForTests();
      expect(getGraphicsQuality()).toBe('high');

      setGraphicsQuality('low');
      expect(storage.getItem(QUALITY_STORAGE_KEY)).toBe('low');
      resetQualityForTests();
      expect(getGraphicsQuality()).toBe('low');
    } finally {
      vi.unstubAllGlobals();
      resetQualityForTests();
    }
  });

  it('falls back to auto-detect for corrupt values and hostile storage', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    // Pin the host signals: Node 22+ exposes a real navigator, so detection
    // would otherwise depend on the machine's core count.
    vi.stubGlobal('navigator', { hardwareConcurrency: 6 });
    try {
      storage.setItem(QUALITY_STORAGE_KEY, 'ultra');
      resetQualityForTests();
      expect(getGraphicsQuality()).toBe('medium');

      const hostile = {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
        removeItem: () => {
          throw new Error('denied');
        },
      };
      vi.stubGlobal('localStorage', hostile);
      resetQualityForTests();
      expect(() => setGraphicsQuality('medium')).not.toThrow();
      expect(getGraphicsQuality()).toBe('medium');
    } finally {
      vi.unstubAllGlobals();
      resetQualityForTests();
    }
  });

  it('rejects unknown tiers', () => {
    expect(() => setGraphicsQuality('ultra' as GraphicsQuality)).toThrow();
    resetQualityForTests();
  });
});

describe('day-night palette (computeDayNight)', () => {
  it('wraps the day boundary seamlessly', () => {
    const dawn = computeDayNight(0);
    const wrapped = computeDayNight(1);
    expect(wrapped.sunColor).toEqual(dawn.sunColor);
    expect(wrapped.fogColor).toEqual(dawn.fogColor);
  });

  it('keeps sunDirection unit-length across the cycle', () => {
    for (let f = 0; f < 1; f += 0.05) {
      const d = computeDayNight(f).sunDirection;
      const len = Math.hypot(d[0], d[1], d[2]);
      expect(len, `fraction ${f}`).toBeGreaterThan(0.99);
      expect(len, `fraction ${f}`).toBeLessThan(1.01);
    }
  });

  it('separates 清晨暖金 / 正午粉彩 / 黄昏橘红 / 夜晚冷月光', () => {
    const morning = computeDayNight(0.02);
    const noon = computeDayNight(0.3);
    const dusk = computeDayNight(0.62);
    const night = computeDayNight(0.85);

    // Morning: warm gold — red channel leads blue.
    expect(morning.sunColor[0]).toBeGreaterThan(morning.sunColor[2]);
    // Noon: brightest key light of the day.
    expect(noon.sunColor[0]).toBeGreaterThan(morning.sunColor[0]);
    // Dusk: orange-red fog — red leads blue by a wide margin.
    expect(dusk.fogColor[0]).toBeGreaterThan(dusk.fogColor[2] + 0.2);
    // Night: cool moonlight — blue leads red, key light is dim.
    expect(night.fogColor[2]).toBeGreaterThan(night.fogColor[0]);
    expect(night.sunColor[0]).toBeLessThan(noon.sunColor[0] * 0.6);
    // Night factor is dominant after 0.7 (GameConfig night segment).
    expect(night.night).toBeGreaterThan(0.8);
    expect(noon.night).toBeLessThan(0.05);
  });

  it('ramps night in for the evening segment and back out before dawn', () => {
    expect(computeDayNight(0.55).night).toBeLessThan(0.2);
    expect(computeDayNight(0.68).night).toBeGreaterThan(0.4);
    expect(computeDayNight(0.95).night).toBeLessThan(0.5);
    expect(computeDayNight(0.99).night).toBeLessThan(0.15);
  });
});

describe('W15 / W10 invariants (source guards)', () => {
  it('sea-surface still uses FLUID_TOP_LIFT and never sets polygonOffset', () => {
    expect(seaSource).toContain("import { FLUID_TOP_LIFT } from '../world/mesher'");
    expect(seaSource).toMatch(/surfaceYZero \+ FLUID_TOP_LIFT/);
    // Comments must keep the W15 warning; executable code must not enable it.
    expect(stripComments(seaSource)).not.toContain('polygonOffset');
  });

  it('block-material keeps STONE_EXPOSURE and never sets polygonOffset', () => {
    expect(blockSource).toContain('export const STONE_EXPOSURE');
    expect(blockSource).toMatch(/stoneExposure\(grid\)/);
    // The day-night gains must layer on, not replace, the stone calibration.
    expect(blockSource).toMatch(/light\.add\(stoneExposure\(grid\)\)/);
    expect(stripComments(blockSource)).not.toContain('polygonOffset');
    // Ranges survive with their verified ids / gains.
    expect(STONE_EXPOSURE.map((r) => r.id)).toEqual([1, 10, 23]);
    expect(STONE_EXPOSURE.map((r) => r.gain)).toEqual([1.65, 1.22, 2.75]);
  });
});

describe('sea shore openness (pure geometry)', () => {
  const spec = (mask: number[][], cellSize = 1): SeaSurfaceSpec => ({
    cellsX: mask[0].length,
    cellsZ: mask.length,
    cellSize,
    surfaceY: 2.1,
    mask: Uint8Array.from(mask.flat()),
  });

  it('marks land-adjacent sea cells as shore and steps inland toward deep', () => {
    // 5x5: a plus-shaped sea area surrounded by land.
    const data = buildSeaSurfaceMeshData(spec([
      [0, 0, 0, 0, 0],
      [0, 0, 1, 0, 0],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 0, 0],
      [0, 0, 0, 0, 0],
    ]));
    expect(data.quadCount).toBe(5);
    expect(data.shore.length).toBe(5 * 4);
    // The four arm cells touch land → openness 0 (4 verts each).
    // The centre cell is one more step out → (2-1)/SHORE_BAND_CELLS.
    const zeros = Array.from(data.shore).filter((v) => v === 0).length;
    const centre = (2 - 1) / SHORE_BAND_CELLS;
    const step = Array.from(data.shore).filter((v) => Math.abs(v - centre) < 1e-6).length;
    expect(zeros).toBe(4 * 4);
    expect(step).toBe(4);
  });

  it('ramps openness to 1 beyond SHORE_BAND_CELLS from land', () => {
    // One sea row against a single land column: distance grows with cx.
    const width = SHORE_BAND_CELLS + 8;
    const data = buildSeaSurfaceMeshData(spec([
      [0, ...Array.from({ length: width - 1 }, () => 1)],
    ], 16));
    expect(data.quadCount).toBe(width - 1);
    // First sea cell (cx=1) is land-adjacent → openness 0; the far end is open.
    const firstCell = data.shore[0];
    const lastCell = data.shore[(width - 2) * 4];
    expect(firstCell).toBe(0);
    expect(lastCell).toBe(1);
    // All four vertices of one quad share the cell openness.
    expect(data.shore[1]).toBe(firstCell);
    // Distance SHORE_BAND_CELLS + 1 steps from land is exactly fully open.
    const mid = data.shore[SHORE_BAND_CELLS * 4];
    expect(mid).toBe(1);
  });
});

describe('applyRendererQuality + telemetry', () => {
  it('applies anisotropy / DPR cap / shadows and reports telemetry', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    try {
      resetQualityForTests();
      setGraphicsQuality('high');
      const setPixelRatio = vi.fn();
      const setSize = vi.fn();
      const shadowMap = { enabled: false, needsUpdate: false };
      const mapSet = vi.fn();
      const keyLight = {
        isDirectionalLight: true,
        castShadow: false,
        intensity: 1,
        position: { set: vi.fn() },
        color: { setRGB: vi.fn() },
        shadow: { mapSize: { set: mapSet }, bias: 0, normalBias: 0, camera: { left: 0, right: 0, top: 0, bottom: 0, near: 0, far: 0 } },
      };
      const mapped = { anisotropy: 1, needsUpdate: false };
      const explicit = { anisotropy: 1, needsUpdate: false };
      const fogColor = { setRGB: vi.fn() };
      const scene = {
        fog: { color: fogColor, near: 45, far: 170 },
        traverse: (cb: (o: unknown) => void) => {
          cb(keyLight);
          cb({ isMesh: true, material: { isMeshBasicNodeMaterial: true, map: mapped } });
        },
      };
      const renderer = {
        setPixelRatio,
        setSize,
        shadowMap,
        capabilities: { getMaxAnisotropy: () => 16 },
        info: { render: { drawCalls: 42 } },
        backend: { isWebGPUBackend: true },
      };
      const horizonSet = vi.fn();
      applyRendererQuality({
        renderer,
        scene,
        textures: [explicit],
        horizon: { setQuality: horizonSet },
        maxAnisotropy: 16,
      });

      // high = min(8, 16) anisotropy on explicit + scene-discovered textures
      expect(explicit.anisotropy).toBe(8);
      expect(mapped.anisotropy).toBe(8);
      expect(setPixelRatio).toHaveBeenCalled();
      expect(shadowMap.enabled).toBe(true);
      expect(keyLight.castShadow).toBe(true);
      expect(mapSet).toHaveBeenCalledWith(2048, 2048);
      expect(horizonSet).toHaveBeenCalled();

      updateRenderFrame(0.02, 0.3);
      setRenderEye(3, 4, 5);
      const telemetry = getRenderTelemetry();
      expect(telemetry.backend).toBe('webgpu');
      expect(telemetry.drawCalls).toBe(42);
      expect(telemetry.fps).toBeGreaterThan(0);
      expect(fogColor.setRGB).toHaveBeenCalled();

      // Hot switch to low: shadows off, anisotropy 1, no re-persist needed.
      setGraphicsQuality('low');
      expect(explicit.anisotropy).toBe(1);
      expect(shadowMap.enabled).toBe(false);
      expect(keyLight.castShadow).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      resetQualityForTests();
    }
  });

  it('drives night fog on the scene and freezes it during weather', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    try {
      resetQualityForTests();
      setGraphicsQuality('medium');
      const setRGB = vi.fn();
      const scene = { fog: { color: { setRGB }, near: 45, far: 170 }, traverse: () => {} };
      applyRendererQuality({ scene, maxAnisotropy: 8 });
      setRGB.mockClear();
      updateRenderFrame(0.016, 0.85); // night
      expect(setRGB).toHaveBeenCalled();
      const nightColour = setRGB.mock.calls.at(-1) as [number, number, number];
      expect(nightColour[2]).toBeGreaterThan(nightColour[0]);

      setRGB.mockClear();
      updateRenderFrame(0.016, 0.3, true); // weather owns the fog
      expect(setRGB).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      resetQualityForTests();
    }
  });
});

describe('real-table smoke (optional assets)', () => {
  it('keeps the dark-stone exposure table aligned when real blocks exist', () => {
    const base = 'public/assets/real/tables/';
    if (!existsSync(base + 'blocks.json')) return;
    expect(STONE_EXPOSURE.length).toBe(3);
  });
});
