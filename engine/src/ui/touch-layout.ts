/**
 * Custom touch-layout model (v1.5).
 *
 * Positions are viewport-normalised (0..1 of width/height) so a layout survives
 * rotation, split screen and device-size changes. One record is persisted per
 * orientation in localStorage; presets (fan / compact / large) only rewrite
 * those normalised numbers.
 */
export type TouchBallId = 'attack' | 'dig' | 'place' | 'jump' | 'interact' | 'mode';
export type TouchPreset = 'fan' | 'compact' | 'large';
export type StickMode = 'floating' | 'fixed';

export interface TouchBall {
  /** Centre in viewport fractions, measured from the left/top edge. */
  cx: number;
  cy: number;
  /** 0.75..1.40 */
  scale: number;
  /** 0.30..1.00 */
  opacity: number;
}

export interface TouchLayout {
  preset: TouchPreset | 'custom';
  stickMode: StickMode;
  stickCx: number;
  stickCy: number;
  balls: Record<TouchBallId, TouchBall>;
}

export const BALL_IDS: readonly TouchBallId[] = ['attack', 'dig', 'place', 'jump', 'interact', 'mode'];

/** Fan order across the 120° thumb arc (screen space: left → up → up-right). */
const FAN_ANGLES: Record<Exclude<TouchBallId, 'attack'>, number> = {
  dig: 180, place: 150, jump: 120, interact: 90, mode: 60,
};

const PRESET_SCALE: Record<TouchPreset, number> = { fan: 1, compact: 0.85, large: 1.18 };
const PRESET_RADIUS: Record<TouchPreset, number> = { fan: 1, compact: 0.82, large: 1.16 };

export function clampBall(ball: TouchBall): TouchBall {
  return {
    cx: Math.min(0.98, Math.max(0.02, finite(ball.cx))),
    cy: Math.min(0.98, Math.max(0.02, finite(ball.cy))),
    scale: Math.min(1.4, Math.max(0.75, finite(ball.scale))),
    opacity: Math.min(1, Math.max(0.3, finite(ball.opacity))),
  };
}

/** Runtime projection of a stored ball (clamped, never mutated in place). */
export function applyBall(ball: TouchBall): TouchBall {
  return clampBall(ball);
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0.5;
}

/** Builds a preset for the current viewport (positions become normalised). */
export function presetLayout(preset: TouchPreset, width: number, height: number): TouchLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = PRESET_SCALE[preset];
  const anchor = {
    x: w * (preset === 'large' ? 0.80 : 0.855),
    y: h * (preset === 'large' ? 0.68 : 0.705),
  };
  const radius = Math.max(64, Math.min(0.30 * Math.min(w, h), 132)) * PRESET_RADIUS[preset];
  const balls = {} as Record<TouchBallId, TouchBall>;
  balls.attack = { cx: anchor.x / w, cy: anchor.y / h, scale, opacity: 1 };
  for (const id of BALL_IDS) {
    if (id === 'attack') continue;
    const angle = (FAN_ANGLES[id as Exclude<TouchBallId, 'attack'>] * Math.PI) / 180;
    balls[id] = {
      cx: (anchor.x + Math.cos(angle) * radius) / w,
      cy: (anchor.y - Math.sin(angle) * radius) / h,
      scale: scale * 0.96,
      opacity: 1,
    };
  }
  return {
    preset,
    stickMode: 'floating',
    stickCx: 0.14,
    stickCy: 0.80,
    balls,
  };
}

export function defaultLayout(width: number, height: number): TouchLayout {
  return presetLayout('fan', width, height);
}

export function layoutKey(orientation: 'landscape' | 'portrait'): string {
  return `dqb.touch.layout.${orientation}.v1`;
}

export function currentOrientation(): 'landscape' | 'portrait' {
  return window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait';
}

export function parseLayout(raw: string | null, fallback: TouchLayout): TouchLayout {
  if (raw === null || raw === '') return fallback;
  try {
    const value = JSON.parse(raw) as Partial<TouchLayout> & { balls?: Partial<Record<TouchBallId, TouchBall>> };
    const balls = {} as Record<TouchBallId, TouchBall>;
    for (const id of BALL_IDS) {
      const source = value.balls?.[id];
      balls[id] = clampBall({ ...fallback.balls[id], ...(source ?? {}) });
    }
    return {
      preset: value.preset === 'fan' || value.preset === 'compact' || value.preset === 'large' ? value.preset : 'custom',
      stickMode: value.stickMode === 'fixed' ? 'fixed' : 'floating',
      stickCx: Math.min(0.98, Math.max(0.02, finite(value.stickCx ?? fallback.stickCx))),
      stickCy: Math.min(0.98, Math.max(0.02, finite(value.stickCy ?? fallback.stickCy))),
      balls,
    };
  } catch {
    return fallback;
  }
}

export function loadLayout(orientation: 'landscape' | 'portrait' = currentOrientation()): TouchLayout {
  const fallback = defaultLayout(window.innerWidth, window.innerHeight);
  let raw: string | null = null;
  try { raw = localStorage.getItem(layoutKey(orientation)); } catch { raw = null; }
  return parseLayout(raw, fallback);
}

export function saveLayout(layout: TouchLayout, orientation: 'landscape' | 'portrait' = currentOrientation()): void {
  try { localStorage.setItem(layoutKey(orientation), JSON.stringify(layout)); } catch { /* storage denied */ }
}

export function clearLayout(orientation: 'landscape' | 'portrait' = currentOrientation()): void {
  try { localStorage.removeItem(layoutKey(orientation)); } catch { /* storage denied */ }
}
