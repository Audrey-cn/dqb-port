/**
 * Custom touch-layout model (v1.5, Stage 3F minimal core).
 *
 * Positions are viewport-normalised (0..1 of width/height) so a layout survives
 * rotation, split screen and device-size changes. One record is persisted per
 * orientation in localStorage; presets (fan / compact / large) only rewrite
 * those normalised numbers.
 *
 * Stage 3F (追加需求 2026-12-14 07:50): the resident core shrinks to four
 * balls — 攻击 / 挖掘 / 放置 / 跳跃. The old resident 交谈 (interact) and
 * 步行/飞行 (mode) balls are gone: interact is replaced by the context
 * capsules + world direct-tap (`touch-capsules.ts`, `world-tap.ts`), and the
 * walk/fly toggle is QA-only (普通模式没有飞行) so it leaves the thumb arc.
 *
 * 3-ball minimal core (用户 2026-12-14 定稿, Subagent G): 攻击 and 挖掘 merge
 * into one 挥击 (`swing`) primary — the original DQB1 single swing hits
 * monsters and breaks blocks in the same stroke (W26), with hold-to-charge
 * (0.4s cue / 1.2s full, release by tier). The resident set is exactly three
 * balls: 挥击 (primary) + dynamic 放置/使用 (`place`) + 跳跃 (`jump`).
 * Visual sizes are physical-size clamped (see `VISUAL_CLAMP`); the layout
 * footprint keeps the historical 94/50 px placeholders so every spacing
 * guarantee stays valid — visual size and layout footprint are deliberately
 * decoupled.
 *
 * 终版 #2「拇指黄金落位」(2026-12-14): the primary ball anchors from the
 * physical bottom-right inset (`PRIMARY_INSET`), 跳跃 sits above it (θ 77.5°)
 * and 放置/使用 upper-left (θ 137.5°) — see `FAN_ANGLES` for the screen-angle
 * mapping. `bottomHotbarRect`/`ballBoxes` carry the zero-overlap geometry for
 * the bottom hotbar (hud domain).
 */
export type TouchBallId = 'swing' | 'place' | 'jump';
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

export const BALL_IDS: readonly TouchBallId[] = ['swing', 'place', 'jump'];

/**
 * Fan slots on the natural thumb arc (终版 #2, console-to-touch-ux §Principle 6
 * 「Natural Thumb Arc」, 用户 2026-12-14 给定角度直接采用).
 *
 * Angle convention — the code uses the maths convention (CCW, y-up in screen
 * space): `cy = anchor.y - sin(θ)·r`. The user spec quotes screen angles with
 * 0°=right and clockwise-positive over a y-down axis (CSS-rotate style), where
 * 270°=straight up. Mapping: θ_math = 360° − φ_screen. Per the user text
 * (`~275–290°` = 接近正上方偏右, `~215–230°` = 左上方):
 *
 *   跳跃 jump : φ_screen 275°–290° (up, slightly right) → θ_math 70°–85°  → 77.5°
 *   放置 place: φ_screen 215°–230° (upper-left)        → θ_math 130°–145° → 137.5°
 *
 * (The spec's worked example rounds these to 「数学角 80°–95° / 145°–160°」; the
 * exact conversions above are used and stay inside the quoted screen ranges.)
 * The old Stage 3F 120°/60° slots are gone: `jump` sits above the primary so
 * the thumb flicks upward, `place` sits upper-left; the 180° dig slot stays
 * empty — less button wall.
 */
const FAN_ANGLES: Record<Exclude<TouchBallId, 'swing'>, number> = {
  place: 137.5, jump: 77.5,
};

const PRESET_SCALE: Record<TouchPreset, number> = { fan: 1, compact: 0.85, large: 1.18 };
const PRESET_RADIUS: Record<TouchPreset, number> = { fan: 1, compact: 0.82, large: 1.16 };

/** Minimum edge gap (px) kept between two balls at any scale. */
export const MIN_EDGE_GAP = 8;

/**
 * Stage 3F visual slimming (精巧通透): balls are drawn smaller than their
 * spacing footprint. `ballRadiusPx` keeps the historical 94/50 px footprint so
 * every layout guarantee (120% no-graze, chord gaps) holds with extra air.
 * The 3-ball core sizes visuals with `VISUAL_CLAMP` instead of this ratio;
 * the constant documents that footprint > visual invariant.
 */
export const BALL_VISUAL_RATIO = 0.84;

/** Physical-size clamp triple for a ball: [min, preferred(vmin), max] in px. */
export interface VisualClamp {
  minPx: number;
  /** Preferred size as percent of the smaller viewport side (CSS `vmin`). */
  preferredVmin: number;
  maxPx: number;
}

/**
 * User-given physical-size clamps (2026-12-14 定稿, 直接采用):
 *   主键 挥击 `clamp(58px, 14vmin, 72px)`
 *   副键 放置/使用、跳跃 `clamp(44px, 10.5vmin, 56px)`
 * The per-ball `scale` multiplies the preferred term only; the min/max bounds
 * are absolute physical sizes so buttons neither vanish on small screens nor
 * balloon on large ones.
 */
export const VISUAL_CLAMP: Record<TouchBallId, VisualClamp> = {
  swing: { minPx: 58, preferredVmin: 14, maxPx: 72 },
  place: { minPx: 44, preferredVmin: 10.5, maxPx: 56 },
  jump: { minPx: 44, preferredVmin: 10.5, maxPx: 56 },
};

/** Top-corner icon clamp (全屏/键位): `clamp(34px, 8vmin, 42px)`. */
export const CORNER_VISUAL_CLAMP: VisualClamp = { minPx: 34, preferredVmin: 8, maxPx: 42 };

/** Numeric mirror of `ballVisualCss` (tests, font sizing). */
export function visualSizePx(clamp: VisualClamp, scale: number, vminPx: number): number {
  const s = Math.min(1.4, Math.max(0.75, finite(scale)));
  const preferred = (clamp.preferredVmin / 100) * Math.max(0, vminPx) * s;
  return Math.min(clamp.maxPx, Math.max(clamp.minPx, preferred));
}

export function ballVisualSizePx(id: TouchBallId, scale: number, vminPx: number): number {
  return visualSizePx(VISUAL_CLAMP[id], scale, vminPx);
}

/**
 * Inline `clamp(...)` CSS for a ball's width/height. At scale 1.0 this is the
 * user formula verbatim, e.g. `clamp(58px, calc(14vmin * 1.000), 72px)`.
 */
export function ballVisualCss(id: TouchBallId, scale: number): string {
  return visualCss(VISUAL_CLAMP[id], scale);
}

export function cornerVisualCss(): string {
  return visualCss(CORNER_VISUAL_CLAMP, 1);
}

function visualCss(clamp: VisualClamp, scale: number): string {
  const s = Math.min(1.4, Math.max(0.75, finite(scale)));
  return `clamp(${clamp.minPx}px, calc(${clamp.preferredVmin}vmin * ${s.toFixed(3)}), ${clamp.maxPx}px)`;
}

/** Spacing footprint radius (px) of a ball; used for layout guarantees. */
export function ballRadiusPx(id: TouchBallId, scale: number): number {
  const clamped = Math.min(1.4, Math.max(0.75, finite(scale)));
  return ((id === 'swing' ? 94 : 50) * clamped) / 2;
}

/**
 * Physical edge-inset spec for the primary ball (终版 #2 「拇指黄金落位」,
 * console-to-touch-ux §Principle 6): the 挥击 ball is inset from the physical
 * bottom-right corner — right `clamp(26px, 5vw, 44px)`, bottom
 * `clamp(22px, 6vh, 38px)` — instead of a viewport ratio anchor.
 */
export interface EdgeInsetSpec {
  minPx: number;
  /** Preferred term as percent of the matching viewport axis (5vw / 6vh). */
  percent: number;
  maxPx: number;
}

export const PRIMARY_INSET: { readonly right: EdgeInsetSpec; readonly bottom: EdgeInsetSpec } = {
  right: { minPx: 26, percent: 5, maxPx: 44 },
  bottom: { minPx: 22, percent: 6, maxPx: 38 },
};

/** Numeric mirror of `clamp(minPx, percent%, maxPx)` for one edge inset. */
export function edgeInsetPx(spec: EdgeInsetSpec, viewportPx: number): number {
  const preferred = (spec.percent / 100) * Math.max(0, viewportPx);
  return Math.min(spec.maxPx, Math.max(spec.minPx, preferred));
}

/**
 * Primary-ball centre from the physical bottom-right inset: the ball's visual
 * edge sits `right`/`bottom` clamped px from the screen edges, so the centre
 * is `viewport − inset − visual/2` (visual size = `ballVisualSizePx`).
 */
export function primaryAnchorPx(width: number, height: number, scale: number): { x: number; y: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const size = ballVisualSizePx('swing', scale, Math.min(w, h));
  return {
    x: w - edgeInsetPx(PRIMARY_INSET.right, w) - size / 2,
    y: h - edgeInsetPx(PRIMARY_INSET.bottom, h) - size / 2,
  };
}

/** Visual bounding box of one ball (px, viewport coordinates). */
export interface BallBox {
  id: TouchBallId;
  /** Centre in px. */
  cx: number;
  cy: number;
  /** Visual diameter in px (clamp-sized, NOT the 94/50 spacing footprint). */
  size: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Axis-aligned rect in px (viewport coordinates). */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Visual bounding boxes of the three balls — the 「3 球包围盒公式」 handed to
 * the main session / J for hotbar zero-overlap assertions:
 *   box(id) = (cx·W ± visual/2) × (cy·H ± visual/2), visual = clamp-sized.
 */
export function ballBoxes(width: number, height: number, layout: TouchLayout): BallBox[] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const vmin = Math.min(w, h);
  return BALL_IDS.map((id) => {
    const ball = applyBall(layout.balls[id]);
    const size = ballVisualSizePx(id, ball.scale, vmin);
    const cx = ball.cx * w;
    const cy = ball.cy * h;
    return {
      id, cx, cy, size,
      left: cx - size / 2,
      top: cy - size / 2,
      right: cx + size / 2,
      bottom: cy + size / 2,
    };
  });
}

/**
 * Bottom hotbar reserve (终版 #2 spec, implemented in hud/styles by J):
 * `height: clamp(42px, 11vh, 54px); max-width: min(56vw, 460px)`, bottom
 * centred. `bottomOffsetPx` models the float above the safe-area bottom
 * (styles.css historically `+62px`; 0 = flush bottom, the geometric worst
 * case for a bar riding up under the balls). Used only for zero-overlap
 * assertions — the live bar belongs to the HUD domain.
 */
export function bottomHotbarRect(width: number, height: number, bottomOffsetPx = 0): Rect {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const barWidth = Math.min(0.56 * w, 460);
  const barHeight = Math.min(54, Math.max(42, 0.11 * h));
  const bottom = h - Math.max(0, bottomOffsetPx);
  return {
    left: (w - barWidth) / 2,
    top: bottom - barHeight,
    right: (w + barWidth) / 2,
    bottom,
  };
}

/** True when two axis-aligned rects overlap (edges touching count as clear). */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Fan arc radius (px) that keeps every ball edge apart at `scale`.
 *
 * The binding case is the chord between two adjacent satellites 30° apart:
 * chord = 2·R·sin(15°) must exceed the two satellite radii plus MIN_EDGE_GAP.
 * The default 3-satellite layout spaces 60° apart, but the 30° floor stays as a
 * conservative invariant for custom/editor layouts (users may drag satellites
 * closer together in angle). At the default fan scale this equals the
 * historical 0.30·min(w,h) radius on 852×393, so the presets are unchanged;
 * at 120–140% the arc opens up.
 */
export function fanRadiusPx(width: number, height: number, scale: number, presetRadius = 1): number {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const base = Math.max(64, Math.min(0.30 * Math.min(w, h), 132)) * presetRadius;
  const clamped = Math.min(1.4, Math.max(0.75, finite(scale)));
  const satellite = 25 * clamped;
  const chordNeed = (2 * satellite + MIN_EDGE_GAP) / (2 * Math.sin(Math.PI / 12));
  const primaryNeed = ballRadiusPx('swing', clamped) + satellite + MIN_EDGE_GAP;
  return Math.max(base, chordNeed, primaryNeed);
}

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
  // 终版 #2「拇指黄金落位」: the primary anchors from the physical bottom-right
  // inset (right clamp(26px,5vw,44px) / bottom clamp(22px,6vh,38px)) for every
  // preset — no viewport-ratio anchor (0.855W/0.705H) any more.
  const anchor = primaryAnchorPx(w, h, scale);
  const radius = fanRadiusPx(w, h, scale, PRESET_RADIUS[preset]);
  const balls = {} as Record<TouchBallId, TouchBall>;
  // Stage 3F: translucent defaults so the balls stop reading as a button wall.
  balls.swing = { cx: anchor.x / w, cy: anchor.y / h, scale, opacity: 0.92 };
  for (const id of BALL_IDS) {
    if (id === 'swing') continue;
    const angle = (FAN_ANGLES[id as Exclude<TouchBallId, 'swing'>] * Math.PI) / 180;
    balls[id] = {
      cx: (anchor.x + Math.cos(angle) * radius) / w,
      cy: (anchor.y - Math.sin(angle) * radius) / h,
      scale: scale * 0.96,
      opacity: 0.84,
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

/**
 * Adaptive fan-arc expansion (Stage 2 review fix).
 *
 * Scale is per-ball, so growing the primary button to 120–140% used to close
 * the edge gap against `place` until they brushed. Open the arc radially —
 * satellites keep their angles and only move outward — until the swing ball
 * clears every satellite by MIN_EDGE_GAP and the arc radius also satisfies the
 * adjacent-satellite chord at the largest live scale.
 */
export function expandFanRadius(layout: TouchLayout, width: number, height: number): TouchLayout {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const swing = clampBall(layout.balls.swing);
  const ax = swing.cx * w;
  const ay = swing.cy * h;
  let maxScale = swing.scale;
  for (const id of BALL_IDS) if (id !== 'swing') maxScale = Math.max(maxScale, layout.balls[id].scale);
  const need = fanRadiusPx(w, h, maxScale);
  const balls: Record<TouchBallId, TouchBall> = { ...layout.balls, swing };
  for (const id of BALL_IDS) {
    if (id === 'swing') continue;
    const ball = clampBall(layout.balls[id]);
    const dx = ball.cx * w - ax;
    const dy = ball.cy * h - ay;
    const distance = Math.hypot(dx, dy);
    // Pairwise floor: primary edge must clear this satellite's edge.
    const pairNeed = ballRadiusPx('swing', swing.scale) + ballRadiusPx(id, ball.scale) + MIN_EDGE_GAP;
    const target = Math.max(need, pairNeed);
    if (distance >= target) {
      balls[id] = ball;
      continue;
    }
    let nx: number;
    let ny: number;
    if (distance > 0.5) {
      nx = ax + (dx / distance) * target;
      ny = ay + (dy / distance) * target;
    } else {
      const angle = (FAN_ANGLES[id as Exclude<TouchBallId, 'swing'>] * Math.PI) / 180;
      nx = ax + Math.cos(angle) * target;
      ny = ay - Math.sin(angle) * target;
    }
    balls[id] = clampBall({ ...ball, cx: nx / w, cy: ny / h });
  }
  return { ...layout, balls };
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
    const value = JSON.parse(raw) as Partial<TouchLayout> & {
      balls?: Partial<Record<TouchBallId | 'attack' | 'dig' | 'interact' | 'mode', TouchBall>>;
    };
    const balls = {} as Record<TouchBallId, TouchBall>;
    for (const id of BALL_IDS) {
      // Legacy 4/6-ball saves keep their primary slot: the merged 挥击 ball
      // inherits the old `attack` anchor; obsolete keys are ignored.
      const legacy = id === 'swing' ? value.balls?.attack : undefined;
      const source = value.balls?.[id] ?? legacy;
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
