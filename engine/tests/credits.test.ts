import { describe, expect, it } from 'vitest';
import {
  CREDITS_SPEED_PX_PER_SEC,
  CreditsScroll,
  creditsRowFontPx,
  creditsRowHeight,
  type CreditRow,
} from '../src/ui/credits';

function row(text: string, fontSize = 52, height = 64): CreditRow {
  return { text, page: 0, time: 0, height, fontSize, centering: 1 };
}

describe('CreditsScroll', () => {
  const rows = Array.from({ length: 100 }, (_v, index) => row(`line ${index}`));

  it('advances at the configured speed and finishes exactly once', () => {
    const scroll = new CreditsScroll(rows, 46);
    expect(scroll.done).toBe(false);
    scroll.update(10);
    expect(scroll.offset).toBeCloseTo(460, 5);
    expect(scroll.progress).toBeGreaterThan(0);
    // 100 rows * 48 px (real _Height 64 scaled 0.75) + 160 head + 160 tail +
    // 720 viewport travel = 5840 px; 5840 / 46 ≈ 127 s.
    expect(scroll.durationSec).toBeCloseTo(5840 / 46, 3);
    expect(scroll.contentHeight).toBe(5840);
    scroll.skip();
    expect(scroll.done).toBe(true);
    expect(scroll.offset).toBe(scroll.contentHeight);
  });

  it('moves the entire track offscreen on short and tall landscape windows', () => {
    const scroll = new CreditsScroll(rows);
    expect(scroll.trackTop(360)).toBe(360);
    expect(scroll.trackTop(1200)).toBe(1200);
    scroll.update(scroll.durationSec);
    expect(scroll.trackTop(360)).toBeCloseTo(-5120);
    expect(scroll.trackTop(1200)).toBeCloseTo(-5120);
  });

  it('skip jumps to the end and reset rewinds', () => {
    const scroll = new CreditsScroll(rows, CREDITS_SPEED_PX_PER_SEC);
    scroll.skip();
    expect(scroll.done).toBe(true);
    scroll.reset();
    expect(scroll.done).toBe(false);
    expect(scroll.offset).toBe(0);
  });

  it('ignores invalid dt', () => {
    const scroll = new CreditsScroll(rows, 46);
    scroll.update(-1);
    scroll.update(Number.NaN);
    expect(scroll.offset).toBe(0);
  });

  it('uses the real _Height/_FontSize per row instead of one 30 px line', () => {
    expect(creditsRowHeight(row('head', 56, 64))).toBe(48);
    expect(creditsRowHeight(row('name', 52, 56))).toBe(42);
    expect(creditsRowFontPx(row('head', 56))).toBe(25);
    expect(creditsRowFontPx(row('name', 52))).toBe(23);
    expect(creditsRowHeight(row('fallback', 52, 0))).toBe(30);
    expect(creditsRowFontPx(row('fallback', 52, 0))).toBe(23);
  });

  it('keeps the authored text order and mixed heights', () => {
    const mixed = [row('GENERAL DIRECTOR', 52, 56), row('CONGRATULATIONS!', 56, 64), row('LAST', 37, 56)];
    const scroll = new CreditsScroll(mixed, 60);
    expect(scroll.rows.map((value) => value.text)).toEqual([
      'GENERAL DIRECTOR', 'CONGRATULATIONS!', 'LAST',
    ]);
    expect(scroll.rowHeights).toEqual([42, 48, 42]);
    // 160 head + 132 rows + 160 tail + 720 viewport = 1172 px at 60 px/s.
    expect(scroll.durationSec).toBeCloseTo(1172 / 60, 3);
  });
});
