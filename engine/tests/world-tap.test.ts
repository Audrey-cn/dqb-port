import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  shouldTreatAsTap, tapRayDirection, WorldTap, TAP_MAX_MOVE_PX, TAP_MAX_DURATION_MS,
} from '../src/core/input/world-tap';

describe('shouldTreatAsTap (drag vs light tap)', () => {
  it('treats a short press with small displacement as a tap', () => {
    expect(shouldTreatAsTap(0, 0, 120)).toBe(true);
    expect(shouldTreatAsTap(4, -3, 250)).toBe(true);
    expect(shouldTreatAsTap(0, 11, TAP_MAX_DURATION_MS)).toBe(true);
  });

  it('treats a big displacement as a camera drag', () => {
    expect(shouldTreatAsTap(13, 0, 120)).toBe(false);
    expect(shouldTreatAsTap(0, -20, 120)).toBe(false);
    expect(shouldTreatAsTap(9, 9, 80)).toBe(false); // hypot 12.7 > 12
  });

  it('treats a long press as a drag even without movement', () => {
    expect(shouldTreatAsTap(0, 0, TAP_MAX_DURATION_MS + 1)).toBe(false);
    expect(shouldTreatAsTap(2, 2, 400)).toBe(false);
  });

  it('rejects negative or non-finite inputs', () => {
    expect(shouldTreatAsTap(0, 0, -1)).toBe(false);
    expect(shouldTreatAsTap(Number.NaN, 0, 100)).toBe(false);
    expect(shouldTreatAsTap(0, Number.POSITIVE_INFINITY, 100)).toBe(false);
    expect(shouldTreatAsTap(0, 0, Number.NaN)).toBe(false);
  });

  it('boundary values count as taps (inclusive thresholds)', () => {
    expect(shouldTreatAsTap(TAP_MAX_MOVE_PX, 0, 0)).toBe(true);
    expect(shouldTreatAsTap(0, 0, TAP_MAX_DURATION_MS)).toBe(true);
    expect(shouldTreatAsTap(TAP_MAX_MOVE_PX + 0.01, 0, 0)).toBe(false);
  });
});

describe('WorldTap pointer wiring', () => {
  let el: EventTarget & { clientSize?: number };
  let taps: number[][];
  let tap: WorldTap;

  function fire(type: string, pointerId: number, x: number, y: number): void {
    el.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX: x, clientY: y }));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    el = new EventTarget();
    taps = [];
    tap = new WorldTap();
    tap.attach(el as unknown as HTMLElement);
    tap.on((x, y) => taps.push([x, y]));
  });

  afterEach(() => {
    tap.detach();
    vi.useRealTimers();
  });

  it('fires the callback with the release point on a light tap', () => {
    fire('pointerdown', 1, 100, 200);
    fire('pointerup', 1, 103, 202);
    expect(taps).toEqual([[103, 202]]);
  });

  it('ignores drags (camera look owns them)', () => {
    fire('pointerdown', 1, 100, 200);
    fire('pointerup', 1, 180, 200);
    fire('pointerdown', 1, 50, 50);
    fire('pointermove', 1, 90, 70);
    fire('pointerup', 1, 90, 70);
    expect(taps).toEqual([]);
  });

  it('ignores long presses', () => {
    fire('pointerdown', 1, 100, 200);
    vi.advanceTimersByTime(TAP_MAX_DURATION_MS + 40);
    fire('pointerup', 1, 100, 200);
    expect(taps).toEqual([]);
  });

  it('ignores cancelled gestures and detached listeners', () => {
    fire('pointerdown', 1, 100, 200);
    fire('pointercancel', 1, 100, 200);
    fire('pointerup', 1, 100, 200);
    expect(taps).toEqual([]);
    tap.detach();
    fire('pointerdown', 1, 100, 200);
    fire('pointerup', 1, 100, 200);
    expect(taps).toEqual([]);
  });

  it('tracks only the first active pointer (multi-touch safe)', () => {
    fire('pointerdown', 1, 100, 200);
    fire('pointerdown', 2, 300, 300);
    fire('pointerup', 2, 300, 300);
    expect(taps).toEqual([]);
    fire('pointerup', 1, 101, 201);
    expect(taps).toEqual([[101, 201]]);
  });
});

describe('tapRayDirection (screen point → aim ray)', () => {
  it('maps the screen centre to the camera forward direction', () => {
    const dir = tapRayDirection(0, 0, 426, 196.5, 852, 393, 60);
    expect(dir.x).toBeCloseTo(0, 5);
    expect(dir.y).toBeCloseTo(0, 5);
    expect(dir.z).toBeCloseTo(-1, 5);
  });

  it('stays unit length and spreads toward the tapped side', () => {
    const dir = tapRayDirection(0, 0, 852, 196.5, 852, 393, 60);
    expect(Math.hypot(dir.x, dir.y, dir.z)).toBeCloseTo(1, 5);
    expect(dir.x).toBeGreaterThan(0.2); // right half → +x at yaw 0
    const up = tapRayDirection(0, 0, 426, 0, 852, 393, 60);
    expect(up.y).toBeGreaterThan(0.2); // top half → +y
  });

  it('follows yaw/pitch rotation', () => {
    const forward = tapRayDirection(0, 0, 426, 196.5, 852, 393, 60);
    const turned = tapRayDirection(Math.PI / 2, 0, 426, 196.5, 852, 393, 60);
    expect(turned.x).toBeCloseTo(forward.z, 5); // yaw 90°: -Z forward → -X
  });
});
