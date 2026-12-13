/**
 * Footstep material lookup + step pacing (contract/av/PLAYBACK.md §5).
 *
 * `FootstepsAsset` has 13 material rows (土 石 砂利 草 木 鉄 砂 雪 沼 溶岩 絨毯
 * 浅い水 深い水); each row maps six SE ids. Walking follows the original
 * BlockAsset -> BlockParamAsset._Footsteps. Name heuristics are retained for
 * fixtures, digging and breaking, which do not share those bindings.
 */
import { IDLE_SPEED, LANDING_SECONDS } from '../player/gait';

export const FOOTSTEP_WALK_ROLE = 'FootstepsSe';
export const FOOTSTEP_LAND_ROLE = 'LandSe';

/** Non-stone exceptions in BlockAsset._SelfId -> _Param -> _Footsteps.
 * Param 0 (including all placeholder ids) specifies stone, row 2. */
export function footstepForBlock(id: number, fallback?: FootstepBlock): number {
  if (id < 1 || id > 255 || !Number.isInteger(id)) return footstepMaterialFor(fallback);
  if ((id >= 2 && id <= 7) || id === 17 || (id >= 74 && id <= 108 && id !== 80 && id !== 89)
    || (id >= 117 && id <= 121)) return 1;
  if (id === 9) return 3;
  if (id >= 43 && id <= 48 && id !== 45) return 5;
  if ((id >= 62 && id <= 70) || id === 72 || id === 89) return 6;
  if (id === 11 || id === 13) return 7;
  if (id === 18 || id === 19) return 8;
  if (id === 16) return 9;
  if (id === 24) return 10;
  if (id === 51 || id === 52) return 11;
  if (id === 80) return 13;
  return 2;
}

/** `FootstepsAsset` material row ids, in table order. */
export const FOOTSTEP_MATERIALS = [
  { id: 1, ja: '土' }, { id: 2, ja: '石' }, { id: 3, ja: '砂利' }, { id: 4, ja: '草' },
  { id: 5, ja: '木' }, { id: 6, ja: '鉄' }, { id: 7, ja: '砂' }, { id: 8, ja: '雪' },
  { id: 9, ja: '沼' }, { id: 10, ja: '溶岩' }, { id: 11, ja: '絨毯' }, { id: 12, ja: '浅い水' },
  { id: 13, ja: '深い水' },
] as const;

export interface FootstepBlock {
  /** BlockAsset Japanese name (the runtime's `BlockDefinition.name`). */
  name?: string | null;
  /** BlockAsset `_MaterialId`. */
  materialId?: number;
  /** Derived fluid classification (water / magma / poison swamp). */
  fluid?: boolean;
}

// Order matters: fluids and compounds are matched before their root words
// (深い水 before 水, 砂利 before 砂, 溶岩 before 岩, 草 before 土).
const PATTERNS: readonly { material: number; pattern: RegExp }[] = [
  { material: 13, pattern: /深い水|深水/ },
  { material: 10, pattern: /溶岩|マグマ/ },
  { material: 9, pattern: /沼|毒/ },
  { material: 11, pattern: /じゅうたん|絨毯|カーペット|ラグ/ },
  { material: 8, pattern: /雪|氷/ },
  { material: 3, pattern: /砂利/ },
  { material: 12, pattern: /水|水面|泉/ },
  { material: 7, pattern: /砂/ },
  { material: 4, pattern: /草|芝|くさ/ },
  { material: 5, pattern: /木|原木|わら|ログ|板/ },
  { material: 6, pattern: /鉄|金属|鋼|銅|金物/ },
  { material: 1, pattern: /土|粘土|畑|苔|泥/ },
  { material: 2, pattern: /岩|石|レンガ|カベ|壁|城|ほこら|石垣|床石/ },
];

/**
 * Material row id for a block. Real `_MaterialId` values seen in this dump:
 * 0 earth, 1 stone, 2 colour block, 3 snow, 4 lava.
 */
export function footstepMaterialFor(block: FootstepBlock | undefined | null): number {
  if (block === undefined || block === null) return 1;
  const name = block.name ?? '';
  for (const { material, pattern } of PATTERNS) {
    if (pattern.test(name)) return material;
  }
  switch (block.materialId) {
    case 3: return 8;
    case 4: return 10;
    case 1: return 2;
    case 2: return 2;
    default: return block.fluid === true ? 12 : 1;
  }
}

// ---------------------------------------------------------------------------
// step pacing
// ---------------------------------------------------------------------------

/** Metres per step (engine convention; no GOP row defines it). */
export const STEP_LENGTH = 1.65;
/** Below this horizontal speed the player counts as standing. */
export const MIN_STEP_SPEED = IDLE_SPEED;

export interface StepTracker {
  travelled: number;
  /** Keep normalized phase across a walk <-> run blend. */
  stride?: number;
  contactPlayed?: boolean;
  /** 0/1 alternates the `playMode: select` variant (left/right step). */
  parity: 0 | 1;
}

export function createStepTracker(): StepTracker {
  return { travelled: 0, parity: 0 };
}

export interface StepAdvance {
  tracker: StepTracker;
  step: boolean;
  material?: never;
}

/**
 * Accumulate the same half-cycle distance as ChaseCamera. A contact marker
 * is emitted once per half-cycle, also when a gait change shifts its phase.
 * Without an explicit marker, preserve the legacy distance-only API.
 */
export function advanceStep(
  tracker: StepTracker,
  dtSeconds: number,
  speed: number,
  stepLength: number = STEP_LENGTH,
  contact?: number,
): StepAdvance {
  if (speed <= MIN_STEP_SPEED || dtSeconds <= 0 || !(stepLength > 0)) {
    return { tracker: { travelled: 0, parity: tracker.parity }, step: false };
  }
  const phase = tracker.travelled / (tracker.stride ?? stepLength) + speed * dtSeconds / stepLength;
  const cycles = Math.floor(phase + 1e-9);
  const fraction = Math.max(0, phase - cycles);
  const played = contact !== undefined && fraction + 1e-9 >= contact;
  const step = contact === undefined ? cycles > 0 : played && (cycles > 0 || !tracker.contactPlayed);
  const parity = contact !== undefined && tracker.stride === undefined ? 0
    : cycles % 2 === 0 ? tracker.parity : tracker.parity === 0 ? 1 : 0;
  return {
    tracker: { travelled: fraction * stepLength, stride: stepLength, parity,
      contactPlayed: played || (!cycles && tracker.contactPlayed === true) },
    step,
  };
}

/** Compare physics contacts, never keyboard edges. Pausing preserves the
 * previous airborne state. Flight and spawn have no preceding takeoff. */
export class FootContacts {
  private grounded = false;
  private armed = false;
  private vy = 0;
  private landing = 0;

  update(dt: number, grounded: boolean, vy: number | null, paused: boolean) {
    if (paused) return {jump: false, land: false, stride: false};
    const jump = this.armed && this.grounded && !grounded && vy !== null && vy > 0;
    const land = this.armed && !this.grounded && grounded && vy !== null && this.vy < -2;
    if (vy === null) this.armed = false;
    else if (grounded) this.armed = true;
    if (grounded && !this.grounded && this.vy < 0) this.landing = LANDING_SECONDS;
    if (!grounded) this.landing = 0;
    this.grounded = grounded;
    this.vy = vy ?? 0;
    const stride = grounded && this.landing <= 0;
    this.landing = Math.max(0, this.landing - dt);
    return {jump, land, stride};
  }
}

/** Variant index for a `playMode: select` cue (order0/order1 left-right). */
export function footstepVariant(parity: 0 | 1, variantCount: number): number {
  if (variantCount <= 0) return 0;
  return parity % variantCount;
}

// ---------------------------------------------------------------------------
// dig / break SE by material (SEAsset names the loop triggers)
// ---------------------------------------------------------------------------

const HIT_CUES: Record<number, string> = {
  1: 'se_hit_soil', 2: 'se_hit_stone', 3: 'se_hit_sand', 4: 'se_hit_soil',
  5: 'se_hit_wood', 6: 'se_hit_metal', 7: 'se_hit_sand', 8: 'se_hit_soil',
  9: 'se_hit_soil', 10: 'se_hit_stone', 11: 'se_hit_soil', 12: 'se_hit_soil',
  13: 'se_hit_soil',
};

const BREAK_CUES: Record<number, string> = {
  1: 'se_break_soil', 2: 'se_break_stone', 3: 'se_break_sand', 4: 'se_break_grass',
  5: 'se_break_wood', 6: 'se_break_metal', 7: 'se_break_sand', 8: 'se_break_soil',
  9: 'se_break_soil', 10: 'se_break_stone', 11: 'se_break_soil', 12: 'se_break_soil',
  13: 'se_break_soil',
};

/** SE cue for a partially damaged block of the given material. */
export function hitCueFor(material: number): string {
  return HIT_CUES[material] ?? 'se_hit_soil';
}

/** SE cue for a destroyed block of the given material. */
export function breakCueFor(material: number): string {
  return BREAK_CUES[material] ?? 'se_break_soil';
}
