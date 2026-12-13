import { describe, expect, it } from 'vitest';
import {
  BALL_IDS, clampBall, defaultLayout, parseLayout, presetLayout, type TouchBallId,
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
  it('places the primary ball and five actions inside the viewport', () => {
    const layout = presetLayout('fan', size.w, size.h);
    for (const id of BALL_IDS) {
      const ball = layout.balls[id];
      expect(ball.cx).toBeGreaterThan(0.02);
      expect(ball.cx).toBeLessThan(0.98);
      expect(ball.cy).toBeGreaterThan(0.02);
      expect(ball.cy).toBeLessThan(0.98);
    }
    expect(layout.balls.attack.cx).toBeGreaterThan(0.75);
    expect(layout.balls.attack.cy).toBeGreaterThan(0.65);
  });

  it('keeps the fan balls separated at 852x393 (no overlap)', () => {
    const points = centres(presetLayout('fan', size.w, size.h));
    const radii: Record<TouchBallId, number> = {
      attack: 47, dig: 24, place: 24, jump: 24, interact: 24, mode: 24,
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

  it('spreads the secondary balls across roughly a 120 degree arc', () => {
    const layout = presetLayout('fan', size.w, size.h);
    const anchor = { x: layout.balls.attack.cx * size.w, y: layout.balls.attack.cy * size.h };
    const angles = (['dig', 'place', 'jump', 'interact', 'mode'] as const).map((id) => {
      const x = layout.balls[id].cx * size.w - anchor.x;
      const y = anchor.y - layout.balls[id].cy * size.h; // screen y -> maths y
      return Math.atan2(y, x) * 180 / Math.PI;
    });
    const span = Math.max(...angles) - Math.min(...angles);
    expect(span).toBeGreaterThan(110);
    expect(span).toBeLessThan(130);
  });

  it('orders compact < fan < large scales and radii', () => {
    const compact = presetLayout('compact', size.w, size.h);
    const fan = presetLayout('fan', size.w, size.h);
    const large = presetLayout('large', size.w, size.h);
    expect(compact.balls.attack.scale).toBeLessThan(fan.balls.attack.scale);
    expect(large.balls.attack.scale).toBeGreaterThan(fan.balls.attack.scale);
    const radius = (layout: ReturnType<typeof presetLayout>) =>
      Math.hypot(
        (layout.balls.dig.cx - layout.balls.attack.cx) * size.w,
        (layout.balls.dig.cy - layout.balls.attack.cy) * size.h,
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
      balls: { attack: { cx: 0.7, cy: 0.6, scale: 1.2, opacity: 0.6 } },
    }), fallback);
    expect(custom.preset).toBe('custom');
    expect(custom.stickMode).toBe('fixed');
    expect(custom.balls.attack.cx).toBe(0.7);
    expect(custom.balls.dig.cx).toBe(fallback.balls.dig.cx);
  });
});
