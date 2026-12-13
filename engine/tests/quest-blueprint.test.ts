import { describe, expect, it } from 'vitest';
import { centeringOffsetBlock } from '../src/game/quest-blueprint';

describe('blueprint centering (Utility.CenteringOffsetBlock 0x7a93b0)', () => {
  it('matches the native formula for an 8x7 plan at the cursor origin', () => {
    // sizeX=8 => mid=(8-1)>>1=3; dir0/1 use z-sizeZ+1 / z-mid.
    expect(centeringOffsetBlock(0, 0, 0, 8, 7)).toEqual({ x: -3, z: -6 });
    expect(centeringOffsetBlock(1, 0, 0, 8, 7)).toEqual({ x: 0, z: -3 });
    expect(centeringOffsetBlock(2, 0, 0, 8, 7)).toEqual({ x: -4, z: 0 });
    expect(centeringOffsetBlock(3, 0, 0, 8, 7)).toEqual({ x: -6, z: -4 });
  });

  it('uses the unrotated size, not the rotated extent, for odd widths', () => {
    expect(centeringOffsetBlock(0, 5, 5, 7, 7)).toEqual({ x: 2, z: -1 });
    expect(centeringOffsetBlock(2, 5, 5, 7, 7)).toEqual({ x: 2, z: 5 });
  });
});
