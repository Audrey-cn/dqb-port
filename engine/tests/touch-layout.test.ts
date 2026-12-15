import { describe, expect, it } from 'vitest';
import {
  BALL_IDS, clampBall, defaultLayout, expandFanRadius, fanRadiusPx, parseLayout, presetLayout,
  ballRadiusPx, MIN_EDGE_GAP, BALL_VISUAL_RATIO, CORNER_VISUAL_CLAMP, VISUAL_CLAMP,
  ballVisualSizePx, ballVisualCss, visualSizePx, type TouchBallId,
  ballBoxes, bottomHotbarRect, rectsOverlap, primaryAnchorPx, edgeInsetPx, PRIMARY_INSET,
} from '../src/ui/touch-layout';

const size = { w: 852, h: 393 };

function centres(layout: ReturnType<typeof presetLayout>) {
  return BALL_IDS.map((id) => ({
    id,
    x: layout.balls[id].cx * size.w,
    y: layout.balls[id].cy * size.h,
    scale: layout.balls[id].scale,
  }));
}

describe('touch layout presets', () => {
  it('places the primary ball and two actions inside the viewport', () => {
    const layout = presetLayout('fan', size.w, size.h);
    for (const id of BALL_IDS) {
      const ball = layout.balls[id];
      expect(ball.cx).toBeGreaterThan(0.02);
      expect(ball.cx).toBeLessThan(0.98);
      expect(ball.cy).toBeGreaterThan(0.02);
      expect(ball.cy).toBeLessThan(0.98);
    }
    expect(layout.balls.swing.cx).toBeGreaterThan(0.75);
    expect(layout.balls.swing.cy).toBeGreaterThan(0.65);
  });

  it('keeps the fan balls separated at 852x393 (no overlap)', () => {
    const points = centres(presetLayout('fan', size.w, size.h));
    const radii: Record<TouchBallId, number> = {
      swing: 47, place: 24, jump: 24,
    };
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i], b = points[j];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const need = (radii[a.id] + radii[b.id]) * 0.9;
        expect(distance, `${a.id}-${b.id}`).toBeGreaterThan(need);
      }
    }
  });

  it('keeps the two satellites on the natural thumb arc (jump above, place upper-left)', () => {
    const layout = presetLayout('fan', size.w, size.h);
    const anchor = { x: layout.balls.swing.cx * size.w, y: layout.balls.swing.cy * size.h };
    const angles = (['place', 'jump'] as const).map((id) => {
      const x = layout.balls[id].cx * size.w - anchor.x;
      const y = anchor.y - layout.balls[id].cy * size.h; // screen y -> maths y
      return Math.atan2(y, x) * 180 / Math.PI;
    });
    // 终版 #2（用户给定角度直接采用）: place θ_math 137.5°, jump θ_math 77.5°.
    expect(angles[0]).toBeCloseTo(137.5, 0);
    expect(angles[1]).toBeCloseTo(77.5, 0);
    // User spec screen bands (φ = 360 − θ, 0°=right, clockwise y-down):
    // 放置 215°–230° (左上方), 跳跃 275°–290° (正上方偏右).
    const phi = (theta: number) => (360 - theta + 360) % 360;
    expect(phi(angles[0])).toBeGreaterThanOrEqual(215);
    expect(phi(angles[0])).toBeLessThanOrEqual(230);
    expect(phi(angles[1])).toBeGreaterThanOrEqual(275);
    expect(phi(angles[1])).toBeLessThanOrEqual(290);
    // Thumb-arc semantics: jump ABOVE the swing ball; place upper-LEFT of it.
    expect(layout.balls.jump.cy).toBeLessThan(layout.balls.swing.cy);
    expect(layout.balls.place.cy).toBeLessThan(layout.balls.swing.cy);
    expect(layout.balls.place.cx).toBeLessThan(layout.balls.swing.cx);
    // 「接近正上方偏右」: the jump ball sits a hair to the right of the swing ball.
    expect(layout.balls.jump.cx).toBeGreaterThan(layout.balls.swing.cx);
  });

  it('orders compact < fan < large scales and radii', () => {
    const compact = presetLayout('compact', size.w, size.h);
    const fan = presetLayout('fan', size.w, size.h);
    const large = presetLayout('large', size.w, size.h);
    expect(compact.balls.swing.scale).toBeLessThan(fan.balls.swing.scale);
    expect(large.balls.swing.scale).toBeGreaterThan(fan.balls.swing.scale);
    const radius = (layout: ReturnType<typeof presetLayout>) =>
      Math.hypot(
        (layout.balls.place.cx - layout.balls.swing.cx) * size.w,
        (layout.balls.place.cy - layout.balls.swing.cy) * size.h,
      );
    expect(radius(compact)).toBeLessThan(radius(fan));
    expect(radius(large)).toBeGreaterThan(radius(fan));
  });

  it('defaults to a floating stick', () => {
    expect(defaultLayout(size.w, size.h).stickMode).toBe('floating');
  });
});

describe('touch layout persistence parsing', () => {
  it('clamps scale/opacity and keeps custom values', () => {
    expect(clampBall({ cx: 0.5, cy: 0.5, scale: 0.2, opacity: 0.1 })).toMatchObject({ scale: 0.75, opacity: 0.3 });
    expect(clampBall({ cx: -1, cy: 9, scale: 9, opacity: 9 })).toMatchObject({ cx: 0.02, cy: 0.98, scale: 1.4, opacity: 1 });
  });

  it('accepts a saved custom layout and rejects garbage', () => {
    const fallback = presetLayout('fan', size.w, size.h);
    expect(parseLayout('not json', fallback)).toBe(fallback);
    const custom = parseLayout(JSON.stringify({
      preset: 'nope', stickMode: 'fixed', stickCx: 0.3, stickCy: 0.7,
      balls: { swing: { cx: 0.7, cy: 0.6, scale: 1.2, opacity: 0.6 } },
    }), fallback);
    expect(custom.preset).toBe('custom');
    expect(custom.stickMode).toBe('fixed');
    expect(custom.balls.swing.cx).toBe(0.7);
    expect(custom.balls.place.cx).toBe(fallback.balls.place.cx);
  });
});

function edgeGap(a: TouchBallId, as: number, b: TouchBallId, bs: number, dist: number) {
  return dist - ballRadiusPx(a, as) - ballRadiusPx(b, bs);
}

describe('adaptive fan arc radius (120% primary fix)', () => {
  it('keeps the historical fan radius at the default scale', () => {
    // 852x393: 0.30 * 393 = 117.9 px. The default layout must not move.
    expect(fanRadiusPx(852, 393, 1)).toBeCloseTo(117.9, 1);
    const layout = presetLayout('fan', 852, 393);
    const dx = (layout.balls.place.cx - layout.balls.swing.cx) * 852;
    const dy = (layout.balls.place.cy - layout.balls.swing.cy) * 393;
    expect(Math.hypot(dx, dy)).toBeCloseTo(117.9, 1);
  });

  it('opens the arc when the primary is scaled to 120%', () => {
    const layout = defaultLayout(size.w, size.h);
    layout.balls.swing.scale = 1.2;
    const expanded = expandFanRadius(layout, size.w, size.h);
    const ax = expanded.balls.swing.cx * size.w;
    const ay = expanded.balls.swing.cy * size.h;
    const px = expanded.balls.place.cx * size.w;
    const py = expanded.balls.place.cy * size.h;
    const dist = Math.hypot(px - ax, py - ay);
    expect(edgeGap('swing', 1.2, 'place', expanded.balls.place.scale, dist))
      .toBeGreaterThanOrEqual(MIN_EDGE_GAP - 0.01);
    // Primary stays put; only the arc opens.
    expect(expanded.balls.swing.cx).toBeCloseTo(layout.balls.swing.cx, 6);
    expect(expanded.balls.swing.cy).toBeCloseTo(layout.balls.swing.cy, 6);
  });

  it('keeps adjacent satellites apart at 120% (place-jump chord)', () => {
    const layout = defaultLayout(size.w, size.h);
    for (const id of BALL_IDS) layout.balls[id].scale = 1.2;
    const expanded = expandFanRadius(layout, size.w, size.h);
    const dx = (expanded.balls.place.cx - expanded.balls.jump.cx) * size.w;
    const dy = (expanded.balls.place.cy - expanded.balls.jump.cy) * size.h;
    expect(edgeGap('place', 1.2, 'jump', 1.2, Math.hypot(dx, dy)))
      .toBeGreaterThanOrEqual(MIN_EDGE_GAP - 0.01);
  });

  it('preserves custom satellite angles and only pushes outward', () => {
    const layout = defaultLayout(size.w, size.h);
    layout.balls.place.cx = 0.78;
    layout.balls.place.cy = 0.60;
    const before = Math.hypot(
      (layout.balls.place.cx - layout.balls.swing.cx) * size.w,
      (layout.balls.place.cy - layout.balls.swing.cy) * size.h,
    );
    layout.balls.swing.scale = 1.4;
    const expanded = expandFanRadius(layout, size.w, size.h);
    const after = Math.hypot(
      (expanded.balls.place.cx - expanded.balls.swing.cx) * size.w,
      (expanded.balls.place.cy - expanded.balls.swing.cy) * size.h,
    );
    expect(after).toBeGreaterThanOrEqual(before - 0.01);
    // Direction is preserved (radial push only).
    const bAngle = Math.atan2(
      layout.balls.swing.cy * size.h - layout.balls.place.cy * size.h,
      layout.balls.place.cx * size.w - layout.balls.swing.cx * size.w,
    );
    const aAngle = Math.atan2(
      expanded.balls.swing.cy * size.h - expanded.balls.place.cy * size.h,
      expanded.balls.place.cx * size.w - expanded.balls.swing.cx * size.w,
    );
    expect(Math.abs(aAngle - bAngle)).toBeLessThan(0.02);
  });

  it('fanRadiusPx grows monotonically with scale', () => {
    const r1 = fanRadiusPx(852, 393, 1);
    const r12 = fanRadiusPx(852, 393, 1.2);
    const r14 = fanRadiusPx(852, 393, 1.4);
    expect(r12).toBeGreaterThan(r1);
    expect(r14).toBeGreaterThan(r12);
    expect(r14).toBeGreaterThanOrEqual(150);
  });
});

describe('3-ball minimal resident core (挥击/放置·使用/跳跃)', () => {
  it('BALL_IDS is exactly three balls: swing/place/jump (no interact/mode/attack+dig)', () => {
    expect([...BALL_IDS]).toEqual(['swing', 'place', 'jump']);
    expect(BALL_IDS).toHaveLength(3);
    for (const gone of ['interact', 'mode', 'attack', 'dig']) {
      expect(BALL_IDS).not.toContain(gone);
    }
    // 视觉小于占位：clamp 上限 72 < 94 占位直径（视觉/占位解耦但留空气感）。
    expect(BALL_VISUAL_RATIO).toBeLessThan(1);
    expect(VISUAL_CLAMP.swing.maxPx).toBeLessThan(94);
  });

  it('keeps every pair clear at 120% on the new ball set (expandFanRadius)', () => {
    const layout = defaultLayout(size.w, size.h);
    for (const id of BALL_IDS) layout.balls[id].scale = 1.2;
    const expanded = expandFanRadius(layout, size.w, size.h);
    for (let i = 0; i < BALL_IDS.length; i++) {
      for (let j = i + 1; j < BALL_IDS.length; j++) {
        const a = BALL_IDS[i];
        const b = BALL_IDS[j];
        const dist = Math.hypot(
          (expanded.balls[a].cx - expanded.balls[b].cx) * size.w,
          (expanded.balls[a].cy - expanded.balls[b].cy) * size.h,
        );
        expect(edgeGap(a, expanded.balls[a].scale, b, expanded.balls[b].scale, dist), `${a}-${b}`)
          .toBeGreaterThanOrEqual(MIN_EDGE_GAP - 0.01);
      }
    }
    // Primary anchor is untouched by the expansion.
    expect(expanded.balls.swing.cx).toBeCloseTo(layout.balls.swing.cx, 6);
    expect(expanded.balls.swing.cy).toBeCloseTo(layout.balls.swing.cy, 6);
  });

  it('legacy 4/6-ball saved layouts still parse (extra keys ignored, attack anchor kept)', () => {
    const fallback = presetLayout('fan', size.w, size.h);
    const legacy = parseLayout(JSON.stringify({
      preset: 'fan', stickMode: 'floating', stickCx: 0.14, stickCy: 0.8,
      balls: {
        attack: { cx: 0.8, cy: 0.7, scale: 1, opacity: 1 },
        dig: { cx: 0.7, cy: 0.6, scale: 1, opacity: 1 },
        place: { cx: 0.75, cy: 0.5, scale: 1, opacity: 1 },
        jump: { cx: 0.8, cy: 0.45, scale: 1, opacity: 1 },
        interact: { cx: 0.9, cy: 0.4, scale: 1, opacity: 1 },
        mode: { cx: 0.95, cy: 0.5, scale: 1, opacity: 1 },
      },
    }), fallback);
    // The merged 挥击 ball inherits the legacy attack anchor.
    expect(legacy.balls.swing.cx).toBe(0.8);
    expect(legacy.balls.swing.cy).toBe(0.7);
    expect(legacy.balls.jump.cx).toBe(0.8);
    expect(Object.keys(legacy.balls).sort()).toEqual(['jump', 'place', 'swing']);
  });
});

describe('physical-size clamp (clamp() 物理尺寸上下限)', () => {
  it('clamps the primary ball into [58, 72] px', () => {
    // vmin very small -> floor; vmin very large -> ceiling.
    expect(ballVisualSizePx('swing', 1, 1)).toBe(58);
    expect(ballVisualSizePx('swing', 1, 10000)).toBe(72);
    // Mid range passes through: 14vmin at 500px vmin = 70px.
    expect(ballVisualSizePx('swing', 1, 500)).toBeCloseTo(70, 5);
  });

  it('clamps the secondary balls into [44, 56] px', () => {
    for (const id of ['place', 'jump'] as const) {
      expect(ballVisualSizePx(id, 1, 1)).toBe(44);
      expect(ballVisualSizePx(id, 1, 10000)).toBe(56);
      expect(ballVisualSizePx(id, 1, 500)).toBeCloseTo(52.5, 5);
    }
  });

  it('clamps the corner icons into [34, 42] px', () => {
    expect(visualSizePx(CORNER_VISUAL_CLAMP, 1, 1)).toBe(34);
    expect(visualSizePx(CORNER_VISUAL_CLAMP, 1, 10000)).toBe(42);
    expect(visualSizePx(CORNER_VISUAL_CLAMP, 1, 500)).toBeCloseTo(40, 5);
  });

  it('emits the user clamp() formulas as inline CSS (scale 1 = verbatim)', () => {
    expect(ballVisualCss('swing', 1)).toBe('clamp(58px, calc(14vmin * 1.000), 72px)');
    expect(ballVisualCss('place', 1)).toBe('clamp(44px, calc(10.5vmin * 1.000), 56px)');
    expect(ballVisualCss('jump', 1)).toBe('clamp(44px, calc(10.5vmin * 1.000), 56px)');
    // Scale only grows the preferred term; the bounds never move.
    expect(ballVisualCss('swing', 1.2)).toBe('clamp(58px, calc(14vmin * 1.200), 72px)');
  });

  it('scale pushes the preferred term but stays inside the absolute bounds', () => {
    // Floor: 14% * 300px vmin = 42px -> clamped up to 58.
    expect(ballVisualSizePx('swing', 1, 300)).toBe(58);
    // Ceiling: 14% * 2000px vmin * 1.4 = 392px -> clamped down to 72.
    expect(ballVisualSizePx('swing', 1.4, 2000)).toBe(72);
    // Preferred term really scales: 14% * 400 * 1.2 = 67.2 px (inside bounds).
    expect(ballVisualSizePx('swing', 1.2, 400)).toBeCloseTo(67.2, 5);
  });
});

describe('primary physical bottom-right inset (拇指黄金落位)', () => {
  const sizes: [number, number][] = [[852, 393], [915, 412], [1280, 720]];

  it('clamps the edge insets to clamp(26px, 5vw, 44px) / clamp(22px, 6vh, 38px)', () => {
    // 5vw term: floor below 520px wide, cap above 880px wide.
    expect(edgeInsetPx(PRIMARY_INSET.right, 400)).toBe(26);
    expect(edgeInsetPx(PRIMARY_INSET.right, 852)).toBeCloseTo(42.6, 3);
    expect(edgeInsetPx(PRIMARY_INSET.right, 1280)).toBe(44);
    // 6vh term: floor below 366.7px tall, cap above 633.3px tall.
    expect(edgeInsetPx(PRIMARY_INSET.bottom, 300)).toBe(22);
    expect(edgeInsetPx(PRIMARY_INSET.bottom, 393)).toBeCloseTo(23.58, 3);
    expect(edgeInsetPx(PRIMARY_INSET.bottom, 1280)).toBe(38);
  });

  it('insets the swing ball EDGE from the physical corner (not a ratio anchor)', () => {
    for (const [w, h] of sizes) {
      const swing = ballBoxes(w, h, presetLayout('fan', w, h)).find((box) => box.id === 'swing');
      expect(swing, `${w}x${h}`).toBeDefined();
      const rightInset = edgeInsetPx(PRIMARY_INSET.right, w);
      const bottomInset = edgeInsetPx(PRIMARY_INSET.bottom, h);
      expect(swing!.right, `${w}x${h} right gap`).toBeCloseTo(w - rightInset, 3);
      expect(swing!.bottom, `${w}x${h} bottom gap`).toBeCloseTo(h - bottomInset, 3);
      // The anchor is a pure function of the insets and the visual size.
      const anchor = primaryAnchorPx(w, h, 1);
      expect(anchor.x).toBeCloseTo(swing!.cx, 3);
      expect(anchor.y).toBeCloseTo(swing!.cy, 3);
    }
  });

  it('keeps every ball clear of the bottom hotbar reserve at the three QA sizes', () => {
    // 终版 #2 hotbar spec (J owns the live bar): height clamp(42px,11vh,54px),
    // max-width min(56vw,460px), bottom centred. Assert against both the
    // flush-bottom rect and the historically floated (+62px) rect.
    for (const [w, h] of sizes) {
      const boxes = ballBoxes(w, h, presetLayout('fan', w, h));
      for (const offset of [0, 62]) {
        const hotbar = bottomHotbarRect(w, h, offset);
        for (const box of boxes) {
          expect(
            rectsOverlap(box, hotbar),
            `${w}x${h} ${box.id} vs hotbar@bottom${offset} (box ${box.left.toFixed(1)}..${box.right.toFixed(1)}x${box.top.toFixed(1)}..${box.bottom.toFixed(1)} hotbar ${hotbar.left.toFixed(1)}..${hotbar.right.toFixed(1)}x${hotbar.top.toFixed(1)}..${hotbar.bottom.toFixed(1)})`,
          ).toBe(false);
        }
      }
      // All three visual boxes stay inside the viewport.
      for (const box of boxes) {
        expect(box.left, `${w}x${h} ${box.id} left`).toBeGreaterThanOrEqual(0);
        expect(box.top, `${w}x${h} ${box.id} top`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${w}x${h} ${box.id} right`).toBeLessThanOrEqual(w);
        expect(box.bottom, `${w}x${h} ${box.id} bottom`).toBeLessThanOrEqual(h);
      }
    }
  });

  it('keeps the place ball left edge right of the hotbar at 852x393 (tightest size)', () => {
    // Horizontal separation is the robust guarantee: the ball cluster lives in
    // the right region, the centred hotbar's right edge is (W + min(56vw,460))/2.
    const w = 852;
    const h = 393;
    const place = ballBoxes(w, h, presetLayout('fan', w, h)).find((box) => box.id === 'place');
    const hotbar = bottomHotbarRect(w, h);
    expect(place!.left - hotbar.right).toBeGreaterThan(0);
  });
});
