import { describe, expect, it } from 'vitest';
import {
  BUILD_REACH, SNAP_NEAR, ghostStateFor, isPlaceableHole, snapPlacement, type SnapWorld,
} from '../src/game/placement-snap';

/**
 * Synthetic worlds for the 2026-12-14 "near-hole smart snap" spec (#2):
 * a ray aimed through a gap in the ground / a hole in a wall frame must land
 * on the nearest legal empty hole instead of shooting through to the far wall.
 */

/** Wall at z=3 with a 1-block hole at (0,2,3); floor at y=0. */
function wallWithHole(): SnapWorld {
  const solid = (x: number, y: number, z: number) => {
    if (y === 0) return true;                       // floor
    if (z === 3 && !(x === 0 && y === 2)) return true;  // wall with a hole
    return false;
  };
  return { isSolid: solid, isOccupied: () => false, isPlayerCell: () => false };
}

/**
 * A solid column immediately ahead of the eye: the ray is blocked before it
 * ever reaches an empty, supported cell, so the result is the solid itself.
 */
function solidRightAhead(): SnapWorld {
  return {
    isSolid: (x, y, z) => y === 0 || (z === 1 && x === 0 && y === 2),
    isOccupied: () => false,
    isPlayerCell: () => false,
  };
}

describe('placement-snap: hole detection', () => {
  it('treats an empty cell with a solid neighbour as a placeable hole', () => {
    const world = wallWithHole();
    // The hole (0,2,3) touches the floor? No (y=2). It touches the wall cells
    // at (±1,2,3) which are solid, so it IS supported.
    expect(isPlaceableHole(0, 2, 3, world)).toBe(true);
  });

  it('rejects solid, occupied and player cells', () => {
    const world: SnapWorld = {
      isSolid: (x, y, z) => (x === 1 && y === 2 && z === 3) || y === 0,
      isOccupied: (x, y, z) => x === 0 && y === 2 && z === 4,
      isPlayerCell: (x, y, z) => x === 0 && y === 2 && z === 5,
    };
    expect(isPlaceableHole(1, 2, 3, world)).toBe(false);  // solid
    expect(isPlaceableHole(0, 2, 4, world)).toBe(false);  // occupied
    expect(isPlaceableHole(0, 2, 5, world)).toBe(false);  // player
  });

  it('rejects a floating empty cell with no solid neighbour', () => {
    const world: SnapWorld = {
      isSolid: (_x, y, z) => y === 0 && z > 20,  // nothing near
      isOccupied: () => false,
      isPlayerCell: () => false,
    };
    expect(isPlaceableHole(0, 5, 5, world)).toBe(false);
  });
});

describe('placement-snap: near-hole snap', () => {
  it('snaps to the hole in the wall instead of the far wall behind it', () => {
    const world = wallWithHole();
    // Eye stands back at z=0, looking straight down +z through the hole at
    // (0,2,3). Without snapping the ray would reach the wall / far side.
    const hit = snapPlacement({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 4.5, world);
    expect(hit).not.toBeNull();
    expect(hit!.kind).toBe('hole');
    // hit + normal must land exactly on the hole cell.
    expect(hit!.x + hit!.nx).toBe(0);
    expect(hit!.y + hit!.ny).toBe(2);
    expect(hit!.z + hit!.nz).toBe(3);
    expect(hit!.distance).toBeLessThanOrEqual(SNAP_NEAR);
  });

  it('falls back to the first solid when the ray is blocked ahead', () => {
    const world = solidRightAhead();
    const hit = snapPlacement({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 4.5, world);
    expect(hit).not.toBeNull();
    expect(hit!.kind).toBe('solid');
    expect(hit!.z).toBe(1);
  });

  it('caps the effective build ray at BUILD_REACH', () => {
    // A wall 5.5 blocks away is outside the 3.5-block build ray: nothing hit.
    const world: SnapWorld = {
      isSolid: (_x, y, z) => y === 0 || z === 6,
      isOccupied: () => false,
      isPlayerCell: () => false,
    };
    const hit = snapPlacement({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 4.5, world);
    expect(hit).toBeNull();
  });

  it('never snaps past SNAP_NEAR even when a hole exists further away', () => {
    // Supported hole at (0,2,4): its entry distance is ~3.5 > SNAP_NEAR (2.5),
    // so it must NOT be snapped to. Nothing else is inside the build ray, so
    // the result is null rather than a late hole grab.
    const world: SnapWorld = {
      isSolid: (x, y, z) => y === 0 || (z === 4 && (y === 1 || (y === 2 && x !== 0))),
      isOccupied: () => false,
      isPlayerCell: () => false,
    };
    expect(isPlaceableHole(0, 2, 4, world)).toBe(true);   // supported hole…
    const hit = snapPlacement({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 4.5, world);
    expect(hit?.kind).not.toBe('hole');                   // …but out of the snap window
    expect(hit).toBeNull();
  });

  it('reports the entry face normal pointing back at the ray origin', () => {
    const world = wallWithHole();
    const hit = snapPlacement({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: 0, z: 1 }, 4.5, world);
    // Travelling +z means the entry normal points -z (back at the origin).
    expect(hit!.nz).toBe(-1);
    expect(hit!.nx).toBe(0);
    expect(hit!.ny).toBe(0);
  });

  it('returns null for a degenerate direction or zero reach', () => {
    const world = wallWithHole();
    expect(snapPlacement({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }, 4.5, world)).toBeNull();
    expect(snapPlacement({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 0, world)).toBeNull();
  });

  it('keeps BUILD_REACH at the spec cap of 3.5 blocks', () => {
    expect(BUILD_REACH).toBe(3.5);
    expect(SNAP_NEAR).toBe(2.5);
  });
});

describe('placement-snap: ghost state', () => {
  it('flags block/part holders as placeable', () => {
    expect(ghostStateFor(true, false, false, true)).toBe('placeable');
    expect(ghostStateFor(false, true, false, true)).toBe('placeable');
  });

  it('flags consumables so the preview hides', () => {
    expect(ghostStateFor(false, false, true, true)).toBe('consumable');
  });

  it('flags bare tools and empty hands', () => {
    expect(ghostStateFor(false, false, false, true)).toBe('tool');
    expect(ghostStateFor(false, false, false, false)).toBe('empty');
  });
});
