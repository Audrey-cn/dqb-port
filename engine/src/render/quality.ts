/**
 * Stage 4A graphics quality tiers (low / medium / high) + day-night atmosphere.
 *
 * This module is the render-policy hub: pure tier matrix, device detection and
 * the day-night palette live here, and the concrete render modules (renderer,
 * block-material, sea-surface, horizon) either import it or register themselves
 * into it. It never imports those modules at runtime, so the dependency graph
 * stays acyclic and every policy function is unit-testable without a GPU.
 *
 * Evidence notes (honesty, AGENTS.md §1):
 *  - Colour weights, fog blending and wave strengths below are rendering
 *    aesthetics (B 近似/适配), not transcribed DQB data. The only original-data
 *    anchors preserved here are FLUID_TOP_LIFT (sea plane lift) and
 *    STONE_EXPOSURE (dark-stone calibration), both kept untouched in their
 *    owning modules.
 *  - dayFraction follows the game clock (`clock.dayFraction`, GameConfig 26-28:
 *    day 0→0.6, evening 0.6→0.7, night 0.7→1 of a 600 s day — see play.ts
 *    `applyTimezone`), so lighting phase names match the existing BGM phases.
 */

import { DirectionalLight } from 'three/webgpu';

export type GraphicsQuality = 'low' | 'medium' | 'high';

/** Hot-swappable user preference; auto (unset) falls back to detectQualityTier. */
export const QUALITY_STORAGE_KEY = 'dqb.graphics.quality.v1';

// ---------------------------------------------------------------------------
// Tier parameter matrix
// ---------------------------------------------------------------------------

export interface QualityParams {
  tier: GraphicsQuality;
  /** Texture anisotropy after clamping to the device max (1 / 4 / min(8, max)). */
  anisotropy: number;
  /** devicePixelRatio ceiling (1.25 / 1.5 / 2.0). */
  dprCap: number;
  /** Soft directional shadows for key entities (high only). */
  shadows: boolean;
  /** Shadow-map resolution; 0 when shadows are off. */
  shadowMapSize: number;
  /** Gentle character/edge fill light (medium + high). */
  rimLight: boolean;
  /** Water shader budget: 0 waves / 1 +Fresnel / 2 +shore layers. */
  waterDetail: number;
}

const TIER_BASE: Record<GraphicsQuality, Omit<QualityParams, 'tier' | 'anisotropy'> & { anisotropy: number }> = {
  low: { anisotropy: 1, dprCap: 1.25, shadows: false, shadowMapSize: 0, rimLight: false, waterDetail: 0 },
  medium: { anisotropy: 4, dprCap: 1.5, shadows: false, shadowMapSize: 0, rimLight: true, waterDetail: 1 },
  high: { anisotropy: 8, dprCap: 2.0, shadows: true, shadowMapSize: 2048, rimLight: true, waterDetail: 2 },
};

/**
 * Pure tier → parameter resolution. `deviceMaxAnisotropy` is what the GPU
 * reports (WebGL `MAX_TEXTURE_MAX_ANISOTROPY` / WebGPU device limit); high
 * takes `min(8, maxAnisotropy)` so mobile GPUs that cap at 2 never crash.
 */
export function qualityParams(tier: GraphicsQuality, deviceMaxAnisotropy = 8): QualityParams {
  const base = TIER_BASE[tier];
  const max = Number.isFinite(deviceMaxAnisotropy) && deviceMaxAnisotropy > 0
    ? Math.floor(deviceMaxAnisotropy)
    : 1;
  // Every tier clamps to the device max; high is exactly min(8, maxAnisotropy).
  const anisotropy = Math.min(base.anisotropy, Math.max(1, max));
  return { ...base, tier, anisotropy };
}

/** DPR ceiling for the active (or given) tier — used by renderer.ts resizes. */
export function dprCapFor(tier: GraphicsQuality = getGraphicsQuality()): number {
  return TIER_BASE[tier].dprCap;
}

// ---------------------------------------------------------------------------
// Device detection (pure; auto tier)
// ---------------------------------------------------------------------------

export interface QualityEnv {
  devicePixelRatio?: number;
  hardwareConcurrency?: number;
  /** Chrome-only device memory hint in GB. */
  deviceMemory?: number;
  screenWidth?: number;
  screenHeight?: number;
}

function hostEnv(): QualityEnv {
  const env: QualityEnv = {};
  if (typeof window !== 'undefined') {
    env.devicePixelRatio = window.devicePixelRatio || 1;
    env.screenWidth = window.screen?.width ?? window.innerWidth;
    env.screenHeight = window.screen?.height ?? window.innerHeight;
  }
  if (typeof navigator !== 'undefined') {
    if (typeof navigator.hardwareConcurrency === 'number') {
      env.hardwareConcurrency = navigator.hardwareConcurrency;
    }
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof memory === 'number') env.deviceMemory = memory;
  }
  return env;
}

/**
 * Auto tier from device signals. Deterministic rules, in order:
 *  1. known deviceMemory <= 2 GB            → low
 *  2. hardwareConcurrency <= 4              → low
 *  3. hardwareConcurrency <= 6              → medium
 *  4. devicePixelRatio >= 3 or long side < 1100 CSS px → medium
 *  5. otherwise                             → high
 * Missing signals use conservative desktop defaults (6 cores, dpr 1, 1920x1080)
 * so an unknown host lands on medium rather than low.
 */
export function detectQualityTier(env: QualityEnv = {}): GraphicsQuality {
  const merged = { ...hostEnv(), ...env };
  const cores = merged.hardwareConcurrency ?? 6;
  if (merged.deviceMemory !== undefined && merged.deviceMemory <= 2) return 'low';
  if (cores <= 4) return 'low';
  if (cores <= 6) return 'medium';
  const dpr = merged.devicePixelRatio ?? 1;
  const longSide = Math.max(merged.screenWidth ?? 1920, merged.screenHeight ?? 1080);
  if (dpr >= 3 || longSide < 1100) return 'medium';
  return 'high';
}

// ---------------------------------------------------------------------------
// Tier state + persistence
// ---------------------------------------------------------------------------

function readStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage denied (private mode / disabled)
  }
}

function loadStoredTier(): GraphicsQuality | null {
  try {
    const raw = readStorage()?.getItem(QUALITY_STORAGE_KEY) ?? null;
    return raw === 'low' || raw === 'medium' || raw === 'high' ? raw : null;
  } catch {
    return null; // storage denied mid-read
  }
}

let currentTier: GraphicsQuality | null = null;

/** Current tier: saved preference, else device auto-detect (not persisted). */
export function getGraphicsQuality(): GraphicsQuality {
  if (currentTier === null) currentTier = loadStoredTier() ?? detectQualityTier();
  return currentTier;
}

/**
 * Switch tier at runtime (settings UI). Persists to QUALITY_STORAGE_KEY and
 * re-applies to whatever context `applyRendererQuality` last saw — no reload.
 */
export function setGraphicsQuality(tier: GraphicsQuality): void {
  if (tier !== 'low' && tier !== 'medium' && tier !== 'high') {
    throw new Error(`unknown graphics quality tier: ${String(tier)}`);
  }
  currentTier = tier;
  try {
    readStorage()?.setItem(QUALITY_STORAGE_KEY, tier);
  } catch { /* storage denied */ }
  if (lastContext !== null) applyRendererQuality(lastContext);
}

// ---------------------------------------------------------------------------
// Day-night atmosphere (pure palette)
// ---------------------------------------------------------------------------

export type Rgb = readonly [number, number, number];

export interface DayNightState {
  /** Unit vector pointing toward the key light (sun by day, moon at night). */
  sunDirection: Rgb;
  sunColor: Rgb;
  skyColor: Rgb;
  groundColor: Rgb;
  fogColor: Rgb;
  rimColor: Rgb;
  /** 0 day .. 1 night, for cheap single-scale tweaks. */
  night: number;
}

interface PaletteKey {
  at: number;
  sun: Rgb;
  sunColor: Rgb;
  skyColor: Rgb;
  groundColor: Rgb;
  fogColor: Rgb;
  rimColor: Rgb;
}

/**
 * Keyframes over `clock.dayFraction`. Anchors: 0 清晨暖金 (timezone 0 =
 * daytime), 0.30 正午明亮粉彩, 0.62 黄昏橘红 (evening begins 0.6), 0.78 夜晚冷月光
 * (night begins 0.7), 1.0 wraps exactly to 0.0 for a seamless dawn. Values are
 * aesthetic (B), tuned so noon luminance stays close to the previous fixed-sun
 * shading (0.55 + 0.45·N·L) while gaining sky/ground separation.
 */
const PALETTE: readonly PaletteKey[] = [
  {
    at: 0.0,
    sun: [0.85, 0.42, 0.30],
    sunColor: [1.02, 0.82, 0.55],
    skyColor: [0.62, 0.66, 0.78],
    groundColor: [0.44, 0.38, 0.31],
    fogColor: [0.86, 0.82, 0.74],
    rimColor: [0.35, 0.30, 0.24],
  },
  {
    at: 0.30,
    sun: [0.38, 0.92, 0.22],
    sunColor: [1.05, 1.00, 0.92],
    skyColor: [0.62, 0.68, 0.80],
    groundColor: [0.46, 0.42, 0.37],
    fogColor: [0.78, 0.84, 0.88],
    rimColor: [0.28, 0.30, 0.34],
  },
  {
    at: 0.62,
    sun: [-0.72, 0.30, -0.36],
    sunColor: [1.15, 0.52, 0.28],
    skyColor: [0.58, 0.42, 0.48],
    groundColor: [0.40, 0.28, 0.26],
    fogColor: [0.82, 0.55, 0.42],
    rimColor: [0.42, 0.22, 0.16],
  },
  {
    at: 0.78,
    sun: [-0.30, 0.78, -0.48],
    sunColor: [0.38, 0.48, 0.78],
    skyColor: [0.16, 0.22, 0.38],
    groundColor: [0.10, 0.12, 0.20],
    fogColor: [0.14, 0.18, 0.30],
    rimColor: [0.16, 0.20, 0.32],
  },
  {
    at: 0.92,
    sun: [0.10, 0.55, -0.62],
    sunColor: [0.42, 0.46, 0.66],
    skyColor: [0.22, 0.26, 0.38],
    groundColor: [0.14, 0.15, 0.22],
    fogColor: [0.24, 0.28, 0.38],
    rimColor: [0.18, 0.20, 0.28],
  },
  {
    // Wrap key: identical to 0.0 so the day boundary is seamless.
    at: 1.0,
    sun: [0.85, 0.42, 0.30],
    sunColor: [1.02, 0.82, 0.55],
    skyColor: [0.62, 0.66, 0.78],
    groundColor: [0.44, 0.38, 0.31],
    fogColor: [0.86, 0.82, 0.74],
    rimColor: [0.35, 0.30, 0.24],
  },
] as const;

function smoothstep01(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function lerp3(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function normalize3(v: Rgb): Rgb {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Day-night atmosphere for a game-clock fraction in [0, 1]. Pure: no DOM, no
 * three objects — unit tests assert palette warmth/coolness and wrap-around.
 */
export function computeDayNight(dayFraction: number): DayNightState {
  const f = Number.isFinite(dayFraction) ? ((dayFraction % 1) + 1) % 1 : 0;
  let a = PALETTE[0];
  let b = PALETTE[1];
  for (let i = 0; i < PALETTE.length - 1; i++) {
    if (f >= PALETTE[i].at && f <= PALETTE[i + 1].at) {
      a = PALETTE[i];
      b = PALETTE[i + 1];
      break;
    }
  }
  const span = b.at - a.at || 1;
  const t = smoothstep01((f - a.at) / span);
  const night =
    smoothstep01((f - 0.60) / 0.12) * (1 - smoothstep01((f - 0.88) / 0.12));
  return {
    sunDirection: normalize3(lerp3(a.sun, b.sun, t)),
    sunColor: lerp3(a.sunColor, b.sunColor, t),
    skyColor: lerp3(a.skyColor, b.skyColor, t),
    groundColor: lerp3(a.groundColor, b.groundColor, t),
    fogColor: lerp3(a.fogColor, b.fogColor, t),
    rimColor: lerp3(a.rimColor, b.rimColor, t),
    night,
  };
}

// ---------------------------------------------------------------------------
// Frame registry + apply
// ---------------------------------------------------------------------------

/**
 * Anything that wants per-frame atmosphere (sea material, future post FX).
 * `createSeaMaterial` registers one of these so chunk-manager needs no wiring.
 */
export interface RenderUpdatable {
  tick(dtSeconds: number, state: DayNightState, params: QualityParams): void;
}

const updatables = new Set<RenderUpdatable>();

/** Register a per-frame updatable; returns an unregister function. */
export function registerRenderUpdatable(updatable: RenderUpdatable): () => void {
  updatables.add(updatable);
  return () => {
    updatables.delete(updatable);
  };
}

// Structural types (three r187 shim stays untouched; mocks in tests are trivial).
interface TextureLike {
  anisotropy: number;
  needsUpdate?: boolean;
}

interface Vec3Like {
  set(x: number, y: number, z: number): unknown;
  setRGB?(r: number, g: number, b: number): unknown;
}

interface ColorLike {
  setRGB(r: number, g: number, b: number): unknown;
  r?: number;
  g?: number;
  b?: number;
}

interface ShadowLike {
  mapSize?: { set(x: number, y: number): unknown };
  bias?: number;
  normalBias?: number;
  camera?: {
    left: number; right: number; top: number; bottom: number; near: number; far: number;
    updateProjectionMatrix?: () => void;
  };
}

interface LightLike {
  isDirectionalLight?: boolean;
  isAmbientLight?: boolean;
  castShadow?: boolean;
  color?: ColorLike;
  intensity?: number;
  position?: Vec3Like;
  shadow?: ShadowLike;
}

interface MaterialLike {
  isMeshBasicMaterial?: boolean;
  isMeshBasicNodeMaterial?: boolean;
  map?: TextureLike | null;
  color?: ColorLike;
}

interface MeshLike {
  isMesh?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  material?: MaterialLike | MaterialLike[];
}

interface Object3DLike {
  traverse?: (cb: (object: unknown) => void) => void;
  add?: (...objects: unknown[]) => unknown;
}

interface SceneLike extends Object3DLike {
  fog?: { color: ColorLike; near: number; far: number } | null;
}

interface RendererLike {
  setPixelRatio?: (value: number) => void;
  setSize?: (width: number, height: number, updateStyle?: boolean) => void;
  getPixelRatio?: () => number;
  /** RendererHandle hook: re-apply size + DPR watcher after a tier switch. */
  refreshSize?: () => void;
  capabilities?: { getMaxAnisotropy?: () => number };
  shadowMap?: { enabled?: boolean; type?: number; needsUpdate?: boolean };
  info?: { render?: { drawCalls?: number } };
  backend?: { isWebGPUBackend?: boolean };
}

export interface QualityApplyContext {
  renderer?: RendererLike;
  scene?: SceneLike;
  /** Explicit textures (block atlas / BGParts / character atlases). */
  textures?: TextureLike[];
  /** Optional direct handle to createBlockMaterials() (auto-registered too). */
  blockMaterials?: { setDayNight?(state: DayNightState): void };
  horizon?: { setQuality?(params: QualityParams): void };
  /** Overrides the device max when the renderer cannot report it. */
  maxAnisotropy?: number;
}

const state = {
  dayFraction: 0.3, // noon until the game clock drives us
  night: 0,
  lastContext: null as QualityApplyContext | null,
  fps: 0,
  frames: 0,
  elapsed: 0,
  lastDpr: 1,
  backend: 'unknown' as string,
  drawCalls: 0,
  eye: [0, 12, 8] as [number, number, number],
  rimLights: [] as LightLike[],
  keyLight: null as LightLike | null,
  ambientLight: null as LightLike | null,
};

/**
 * Camera world position for view-dependent shading (Fresnel water, rim fill).
 * Published automatically by block-material's `updateLighting` so the main
 * session needs no extra per-frame call.
 */
export function setRenderEye(x: number, y: number, z: number): void {
  state.eye = [x, y, z];
}

/** Latest published eye position (sea-surface Fresnel reads this). */
export function getRenderEye(): Rgb {
  return state.eye;
}

let lastContext: QualityApplyContext | null = null;

function deviceMaxAnisotropy(ctx: QualityApplyContext): number {
  if (typeof ctx.maxAnisotropy === 'number') return ctx.maxAnisotropy;
  const max = ctx.renderer?.capabilities?.getMaxAnisotropy?.();
  return typeof max === 'number' && max > 0 ? max : 8;
}

function eachSceneObject(scene: SceneLike | undefined, visit: (object: unknown) => void): void {
  if (!scene?.traverse) return;
  scene.traverse(visit);
}

function collectTextures(ctx: QualityApplyContext): TextureLike[] {
  const out: TextureLike[] = [...(ctx.textures ?? [])];
  const seen = new Set<TextureLike>();
  for (const tex of out) seen.add(tex);
  eachSceneObject(ctx.scene, (object) => {
    const material = (object as MeshLike).material;
    const list = Array.isArray(material) ? material : material ? [material] : [];
    for (const mat of list) {
      const map = mat?.map;
      if (map && !seen.has(map)) {
        seen.add(map);
        out.push(map);
      }
    }
  });
  return out;
}

function configureKeyLights(ctx: QualityApplyContext): void {
  const directional: LightLike[] = [];
  const ambient: LightLike[] = [];
  eachSceneObject(ctx.scene, (object) => {
    const light = object as LightLike;
    if (light?.isDirectionalLight) directional.push(light);
    else if (light?.isAmbientLight) ambient.push(light);
  });
  state.keyLight = directional[0] ?? null;
  state.ambientLight = ambient[0] ?? null;
  const params = qualityParams(getGraphicsQuality(), deviceMaxAnisotropy(ctx));
  if (state.keyLight) {
    // Soft directional shadows, anti-acne: small negative bias + normalBias in
    // world units (block scale ≈ 1 unit) remove shadow acne without detaching
    // contact shadows. Map size comes from the tier (0 = shadows off).
    state.keyLight.castShadow = params.shadows;
    const shadow = state.keyLight.shadow;
    if (shadow) {
      if (params.shadows) shadow.mapSize?.set(params.shadowMapSize, params.shadowMapSize);
      shadow.bias = -0.0004;
      shadow.normalBias = 0.035;
      const cam = shadow.camera;
      if (cam) {
        cam.left = -28; cam.right = 28; cam.top = 28; cam.bottom = -28;
        cam.near = 1; cam.far = 140;
        cam.updateProjectionMatrix?.();
      }
    }
    if (ctx.renderer?.shadowMap) {
      ctx.renderer.shadowMap.enabled = params.shadows;
      if (params.shadows) ctx.renderer.shadowMap.needsUpdate = true;
    }
  }
  // Soft cool edge-fill from the camera-opposite side (medium/high). Created
  // once and toggled per tier so switching to low leaves zero extra lights.
  if (params.rimLight && state.rimLights.length === 0 && ctx.scene?.add) {
    const rim = new DirectionalLight(0x9fb6d8, 0.55);
    rim.name = 'quality-rim-fill';
    ctx.scene.add(rim);
    state.rimLights = [rim as unknown as LightLike];
  }
  for (const rim of state.rimLights) {
    if (typeof rim.intensity === 'number') rim.intensity = params.rimLight ? 0.55 : 0;
    if (rim.color) rim.color.setRGB(0.62, 0.71, 0.85);
  }
}

function applyAtmosphere(stateIn: DayNightState, params: QualityParams): void {
  // Key light follows the palette (GLTF characters / buildings).
  if (state.keyLight?.position && state.keyLight.color) {
    const d = stateIn.sunDirection;
    state.keyLight.position.set(d[0] * 60, d[1] * 60 + 10, d[2] * 60);
    state.keyLight.color.setRGB(stateIn.sunColor[0], stateIn.sunColor[1], stateIn.sunColor[2]);
    if (typeof state.keyLight.intensity === 'number') {
      state.keyLight.intensity = 0.55 + stateIn.sunColor[0] * 0.75;
    }
  }
  if (state.ambientLight?.color) {
    state.ambientLight.color.setRGB(
      (stateIn.skyColor[0] + stateIn.groundColor[0]) * 0.5,
      (stateIn.skyColor[1] + stateIn.groundColor[1]) * 0.5,
      (stateIn.skyColor[2] + stateIn.groundColor[2]) * 0.5,
    );
    if (typeof state.ambientLight.intensity === 'number') {
      state.ambientLight.intensity = 0.85 + (1 - stateIn.night) * 0.55;
    }
  }
  for (const rim of state.rimLights) {
    if (rim.color) {
      rim.color.setRGB(stateIn.rimColor[0] + 0.08, stateIn.rimColor[1] + 0.10, stateIn.rimColor[2] + 0.14);
    }
    if (typeof rim.intensity === 'number') rim.intensity = params.rimLight ? 0.55 : 0;
    if (rim.position && state.keyLight?.position) {
      const d = stateIn.sunDirection;
      rim.position.set(-d[0] * 50, d[1] * 25 + 18, -d[2] * 50);
    }
  }
}

function applyFog(stateIn: DayNightState, inWeather: boolean): void {
  const fog = state.lastContext?.scene?.fog;
  if (!fog || inWeather) return; // weather/cutscene owns the fog while active
  fog.color.setRGB(stateIn.fogColor[0], stateIn.fogColor[1], stateIn.fogColor[2]);
}

/**
 * Land the current tier on renderer / textures / shadows / lights / horizon.
 * Safe to call repeatedly; `setGraphicsQuality` re-applies the last context so
 * a settings-UI switch is hot (no reload).
 */
export function applyRendererQuality(ctx: QualityApplyContext): void {
  lastContext = ctx;
  state.lastContext = ctx;
  const tier = getGraphicsQuality();
  const params = qualityParams(tier, deviceMaxAnisotropy(ctx));

  // 1. DPR cap (renderer.ts also reads dprCapFor() for window resizes).
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const capped = Math.min(dpr, params.dprCap);
  state.lastDpr = capped;
  if (ctx.renderer?.refreshSize) {
    ctx.renderer.refreshSize();
  } else {
    ctx.renderer?.setPixelRatio?.(capped);
    if (typeof window !== 'undefined' && ctx.renderer?.setSize) {
      ctx.renderer.setSize(window.innerWidth, window.innerHeight, true);
    }
  }

  // 2. Anisotropy on every known texture (explicit list + material.map walk).
  for (const texture of collectTextures(ctx)) {
    texture.anisotropy = params.anisotropy;
    if (texture.needsUpdate !== undefined) texture.needsUpdate = true;
  }

  // 3. Shadows / key lights.
  configureKeyLights(ctx);

  // 4. Block materials + horizon handles.
  ctx.blockMaterials?.setDayNight?.(computeDayNight(state.dayFraction));
  ctx.horizon?.setQuality?.(params);

  // 5. Telemetry backend.
  const isWebGPU = ctx.renderer?.backend?.isWebGPUBackend === true;
  state.backend = ctx.renderer?.backend
    ? (isWebGPU ? 'webgpu' : 'webgl2')
    : 'unknown';

  applyAtmosphere(computeDayNight(state.dayFraction), params);
  // Push the fresh tier + atmosphere to registered modules immediately so a
  // settings-UI switch is visible before the next frame.
  const atmosphere = computeDayNight(state.dayFraction);
  for (const updatable of updatables) updatable.tick(0, atmosphere, params);
}

/**
 * Drive the day-night atmosphere from the game clock (see play.ts / main.ts).
 * Call once per frame (or whenever `clock.dayFraction` changes). `inWeather`
 * suspends fog-colour writes so CUT_SET_WEATHER / scene weather keeps control.
 */
export function setDayNight(dayFraction: number, inWeather = false): void {
  state.dayFraction = Number.isFinite(dayFraction)
    ? ((dayFraction % 1) + 1) % 1
    : 0;
  const atmosphere = computeDayNight(state.dayFraction);
  state.night = atmosphere.night;
  const params = qualityParams(getGraphicsQuality(), deviceMaxAnisotropy(lastContext ?? {}));
  applyAtmosphere(atmosphere, params);
  applyFog(atmosphere, inWeather);
  lastContext?.blockMaterials?.setDayNight?.(atmosphere);
  for (const updatable of updatables) updatable.tick(0, atmosphere, params);
}

/**
 * Per-frame entry: advances atmosphere + water animation time and samples fps.
 * `dayFraction` is optional so worlds without a clock still animate water.
 */
export function updateRenderFrame(dt: number, dayFraction?: number, inWeather = false): void {
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  if (dayFraction !== undefined) {
    state.dayFraction = Number.isFinite(dayFraction)
      ? ((dayFraction % 1) + 1) % 1
      : state.dayFraction;
  }
  const atmosphere = computeDayNight(state.dayFraction);
  state.night = atmosphere.night;
  const params = qualityParams(getGraphicsQuality(), deviceMaxAnisotropy(lastContext ?? {}));
  applyAtmosphere(atmosphere, params);
  applyFog(atmosphere, inWeather);
  lastContext?.blockMaterials?.setDayNight?.(atmosphere);
  for (const updatable of updatables) updatable.tick(safeDt, atmosphere, params);

  // fps EMA (same smoothing as main.ts's overlay loop).
  if (safeDt > 0) {
    const instant = 1 / safeDt;
    state.fps = state.fps === 0 ? instant : state.fps * 0.9 + instant * 0.1;
    state.frames++;
    state.elapsed += safeDt;
  }
  const draw = lastContext?.renderer?.info?.render?.drawCalls;
  if (typeof draw === 'number') state.drawCalls = draw;
}

export interface RenderTelemetry {
  backend: string;
  dpr: number;
  fps: number;
  drawCalls: number;
}

/** Live render telemetry for the QA overlay / settings panel. */
export function getRenderTelemetry(): RenderTelemetry {
  return {
    backend: state.backend,
    dpr: state.lastDpr,
    fps: Math.round(state.fps * 10) / 10,
    drawCalls: state.drawCalls,
  };
}

/** Test-only: clear module state (tier, registry, telemetry) between cases. */
export function resetQualityForTests(): void {
  currentTier = null;
  lastContext = null;
  updatables.clear();
  state.dayFraction = 0.3;
  state.night = 0;
  state.lastContext = null;
  state.fps = 0;
  state.frames = 0;
  state.elapsed = 0;
  state.lastDpr = 1;
  state.backend = 'unknown';
  state.drawCalls = 0;
  state.eye = [0, 12, 8];
  state.rimLights = [];
  state.keyLight = null;
  state.ambientLight = null;
}
