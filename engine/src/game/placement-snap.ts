/**
 * Near-hole smart snap (v1.5 Stage 5, 2026-12-14 定稿 #2).
 *
 * Problem it solves: aiming at a gap in the ground or a hole in a wall frame
 * used to shoot straight through and highlight the far wall behind it, so the
 * block landed in the wrong cell. The fix keeps the free camera untouched but
 * (a) tightens the effective build ray to {@link BUILD_REACH} around the player
 * body while a placeable is held, and (b) prefers the most enclosed valid empty hole
 * the ray passes through inside {@link SNAP_NEAR} over whatever solid lies
 * beyond it.
 *
 * A "hole" is an empty, unoccupied, non-player cell that has at least one solid
 * neighbour — i.e. a cell a placed block would actually rest on. Everything is
 * pure so `tests/placement-snap.test.ts` can drive it with synthetic worlds.
 */

/** Effective build ray (blocks) while a placeable is held — 2026-12-14 spec ≤3.5. */
export const BUILD_REACH = 3.5;

/** Hole-snap window (blocks) in front of the player — 2026-12-14 spec 1..2.5. */
export const SNAP_NEAR = 2.5;
const SNAP_MIN = 1;

export interface SnapHit {
  x: number;
  y: number;
  z: number;
  /** Face normal pointing back towards the ray origin (same contract as VoxelHit). */
  nx: number;
  ny: number;
  nz: number;
  distance: number;
  /** `hole` = snapped to a near empty cell; `solid` = the ray's first blocking cell. */
  kind: 'hole' | 'solid';
}

export interface SnapWorld {
  /** True when the cell is solid terrain (blocks the ray). */
  isSolid: (x: number, y: number, z: number) => boolean;
  /** True when the cell already holds a BGPart / furniture occupant. */
  isOccupied: (x: number, y: number, z: number) => boolean;
  /** True when the cell overlaps the player's body (never place into it). */
  isPlayerCell: (x: number, y: number, z: number) => boolean;
}

const NEIGHBOURS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

/** A cell a placed block could legally occupy: empty, free, and supported. */
export function isPlaceableHole(x: number, y: number, z: number, world: SnapWorld): boolean {
  if (world.isSolid(x, y, z) || world.isOccupied(x, y, z) || world.isPlayerCell(x, y, z)) return false;
  for (const [dx, dy, dz] of NEIGHBOURS) {
    if (world.isSolid(x + dx, y + dy, z + dz)) return true;
  }
  return false;
}

interface DdaCell {
  x: number;
  y: number;
  z: number;
  /** Face normal of the edge just crossed to enter this cell. */
  nx: number;
  ny: number;
  nz: number;
  distance: number;
}

/** Amanatides & Woo voxel walk, bounded; yields every cell the ray enters. */
function* walkVoxel(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
  maxDistance: number,
): Generator<DdaCell> {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (length === 0 || maxDistance <= 0) return;
  const dx = direction.x / length;
  const dy = direction.y / length;
  const dz = direction.z / length;

  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
  const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
  const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);

  let tMaxX = stepX === 0 ? Infinity : ((stepX > 0 ? x + 1 : x) - origin.x) / dx;
  let tMaxY = stepY === 0 ? Infinity : ((stepY > 0 ? y + 1 : y) - origin.y) / dy;
  let tMaxZ = stepZ === 0 ? Infinity : ((stepZ > 0 ? z + 1 : z) - origin.z) / dz;

  let nx = 0;
  let ny = 0;
  let nz = 0;
  let t = 0;

  for (let i = 0; i < 256; i++) {
    yield { x, y, z, nx, ny, nz, distance: t };
    if (t > maxDistance) return;

    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      x += stepX; t = tMaxX; tMaxX += tDeltaX;
      nx = -stepX; ny = 0; nz = 0;
    } else if (tMaxY <= tMaxZ) {
      y += stepY; t = tMaxY; tMaxY += tDeltaY;
      nx = 0; ny = -stepY; nz = 0;
    } else {
      z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ;
      nx = 0; ny = 0; nz = -stepZ;
    }
    if (t > maxDistance) return;
  }
}

/**
 * Pick the placement target for a free-camera aim.
 *
 * 1. Walk the ray no further than `maxReach`.
 * 2. If an empty, supported hole is crossed within {@link SNAP_NEAR}, snap to it
 *    (the reported hit is the cell just before the hole with the normal pointing
 *    into it, so `hit + normal == hole` and the existing `place()` anchor math
 *    lands exactly on the hole).
 * 3. Otherwise fall back to the first solid cell the ray reaches.
 *
 * Returns `null` when the ray reaches neither a hole nor a solid inside the cap.
 */
export function snapPlacement(
  origin: { x: number; y: number; z: number },
  direction: { x: number; y: number; z: number },
  maxReach: number,
  world: SnapWorld,
): SnapHit | null {
  const reach = Math.min(maxReach, BUILD_REACH);
  if (reach <= 0) return null;

  let firstSolid: SnapHit | null = null;
  let hole: SnapHit | null = null;
  let bestSupport = 1;
  for (const cell of walkVoxel(origin, direction, reach)) {
    const solid = world.isSolid(cell.x, cell.y, cell.z);
    if (solid) {
      if (firstSolid === null) {
        firstSolid = {
          x: cell.x, y: cell.y, z: cell.z,
          nx: cell.nx, ny: cell.ny, nz: cell.nz,
          distance: cell.distance,
          kind: 'solid',
        };
      }
      // The ray is blocked: nothing further can be reached.
      break;
    }
    // A bare floor neighbour is not a cavity. Prefer the most enclosed
    // legal cell; ties keep the nearer one. Never consume a foreground
    // floor-adjacent cell before giving a deeper recess a chance.
    if (cell.distance >= SNAP_MIN && cell.distance <= SNAP_NEAR
        && !world.isOccupied(cell.x, cell.y, cell.z) && !world.isPlayerCell(cell.x, cell.y, cell.z)) {
      let supports = 0;
      for (const [dx, dy, dz] of NEIGHBOURS) {
        if (world.isSolid(cell.x + dx, cell.y + dy, cell.z + dz)) supports++;
      }
      if (supports <= bestSupport) continue;
      bestSupport = supports;
      // Report the entry face so `hit + normal` lands on the hole itself.
      hole = {
        x: cell.x - cell.nx,
        y: cell.y - cell.ny,
        z: cell.z - cell.nz,
        nx: cell.nx, ny: cell.ny, nz: cell.nz,
        distance: cell.distance,
        kind: 'hole',
      };
    }
  }
  return hole ?? firstSolid;
}

/**
 * Placement state for the ghost preview. Consumables never show a preview;
 * placeables do, coloured by whether the anchor is actually free.
 */
export type GhostState = 'placeable' | 'consumable' | 'tool' | 'empty';

export function ghostStateFor(
  hasBlock: boolean,
  hasPart: boolean,
  isConsumable: boolean,
  hasSelection: boolean,
): GhostState {
  if (hasBlock || hasPart) return 'placeable';
  if (isConsumable) return 'consumable';
  return hasSelection ? 'tool' : 'empty';
}
