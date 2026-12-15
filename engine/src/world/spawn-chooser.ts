/**
 * Safe spawn-cell chooser for exported dioramas (W10).
 *
 * The W8 rule (first NPC record, else `groundHeight + 2`) puts the camera in
 * geometry when a level has no NPC and its centre column is occupied by a
 * monster/bgPart footprint (reported on `pub03_1`: camera inside a knight).
 *
 * The rule implemented here is deliberately simple and testable:
 *
 * 1. For the preferred column (first NPC cell, else the level centre) find the
 *    **highest solid block**, then place the feet one cell above it so there
 *    are `playerHeight` (default 2) air cells above the surface.
 * 2. Reject a candidate without suitable support, with obstructed feet/head,
 *    or inside a cast member or bgPart footprint.
 * 3. If the preferred column is not safe, walk the nearest cells (Manhattan
 *    rings) and take the first safe one, clamped to the level bounds.
 * 4. If every cell is occupied/solid (degenerate level), fall back to the
 *    preferred column lifted above its highest solid so the camera is never
 *    embedded in blocks.
 *
 * Block access is supplied by callbacks, so this unit-tests without a world.
 */

export interface SpawnOccupancy {
  /** Anchor cell (level-local). */
  x: number;
  y: number;
  z: number;
  /** Chebyshev footprint radius in X/Z (default 1 = 3×3 cells). */
  radiusX?: number;
  radiusZ?: number;
  /** Occupied height in cells (default 2). */
  height?: number;
}

export interface SpawnCellInput {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  /** Preferred column (cell coordinates; fractional values are floored). */
  preferredX: number;
  preferredZ: number;
  /** Prefer the same elevation as the actor when breaking distance ties. */
  preferredY?: number;
  /** Blocked for spawning (includes fluids and bgPart anchor cells). */
  isSolid(x: number, y: number, z: number): boolean;
  /** When supplied, a walking start must have a valid floor under both feet. */
  supportsFeet?(x: number, y: number, z: number): boolean;
  /** Cast and bgPart footprints that must not contain the player AABB. */
  occupancy?: readonly SpawnOccupancy[];
  /** Air cells required above the surface (default 2). */
  playerHeight?: number;
  /** Feet Y used when a column has no solid block (default groundHeight + 1). */
  fallbackY?: number;
  /** Search radius around the preferred column (default all columns). */
  maxRadius?: number;
}

export interface SpawnCell {
  /** Feet position: integer cell coordinates (the runtime adds 0.5 to x/z). */
  x: number;
  y: number;
  z: number;
  /** Distance in Manhattan rings from the preferred column. */
  distance: number;
  /** False when no column satisfied the occupancy/air rule. */
  safe: boolean;
}

const DEFAULT_BODY_HEIGHT = 2;
const DEFAULT_OCCUPANCY_RADIUS = 1;
const DEFAULT_OCCUPANCY_HEIGHT = 2;

/** Feet for a column, or null when the column cannot hold the player. */
export function columnSpawnY(
  input: Pick<SpawnCellInput, 'sizeY' | 'isSolid' | 'supportsFeet' | 'playerHeight' | 'fallbackY'>,
  x: number,
  z: number,
): number | null {
  const height = Math.max(1, Math.floor(input.playerHeight ?? DEFAULT_BODY_HEIGHT));
  if (input.sizeY < height) return null;

  // Highest solid block in the column (top-down; first hit wins).
  let top = -1;
  for (let y = input.sizeY - 1; y >= 0; y--) {
    if (input.isSolid(x, y, z)) {
      top = y;
      break;
    }
  }

  if (input.supportsFeet && (top < 0 || !input.supportsFeet(x, top, z))) return null;
  let feet = top >= 0 ? top + 1 : Math.floor(input.fallbackY ?? 1);
  if (feet < 0) feet = 0;
  if (feet + height > input.sizeY) feet = input.sizeY - height;

  for (let y = feet; y < feet + height; y++) {
    if (input.isSolid(x, y, z)) return null;
  }
  return feet;
}

/** True when the player AABB at (x,feet,z) overlaps an occupancy footprint. */
export function overlapsOccupancy(
  occupancy: readonly SpawnOccupancy[] | undefined,
  x: number,
  feet: number,
  z: number,
  playerHeight: number,
): boolean {
  if (occupancy === undefined) return false;
  const head = feet + playerHeight - 1;
  for (const record of occupancy) {
    const radiusX = record.radiusX ?? DEFAULT_OCCUPANCY_RADIUS;
    const radiusZ = record.radiusZ ?? DEFAULT_OCCUPANCY_RADIUS;
    const height = Math.max(1, Math.floor(record.height ?? DEFAULT_OCCUPANCY_HEIGHT));
    if (Math.abs(x - record.x) > radiusX) continue;
    if (Math.abs(z - record.z) > radiusZ) continue;
    const bottom = record.y;
    const top = record.y + height - 1;
    if (feet <= top && head >= bottom) return true;
  }
  return false;
}

/** Chooses a safe feet cell nearest to the preferred column. Pure. */
export function chooseSpawnCell(input: SpawnCellInput): SpawnCell {
  const playerHeight = Math.max(1, Math.floor(input.playerHeight ?? DEFAULT_BODY_HEIGHT));
  const sizeX = Math.max(1, Math.floor(input.sizeX));
  const sizeZ = Math.max(1, Math.floor(input.sizeZ));
  const preferredX = clamp(Math.floor(input.preferredX), 0, sizeX - 1);
  const preferredZ = clamp(Math.floor(input.preferredZ), 0, sizeZ - 1);
  const farthest = Math.max(preferredX, sizeX - 1 - preferredX) + Math.max(preferredZ, sizeZ - 1 - preferredZ);
  const maxRadius = clamp(Math.floor(input.maxRadius ?? farthest), 0, farthest);

  const occupied = (x: number, feet: number, z: number): boolean =>
    overlapsOccupancy(input.occupancy, x, feet, z, playerHeight);

  // Visit the rim only, so a complete search stays linear in the number of cells.
  // Within a ring prefer the actor's elevation, then dx and dz in ascending order.
  for (let ring = 0; ring <= maxRadius; ring++) {
    let best: SpawnCell | null = null;
    let bestRise = Infinity;
    for (let dx = Math.max(-preferredX, -ring); dx <= Math.min(sizeX - 1 - preferredX, ring); dx++) {
      const extent = ring - Math.abs(dx);
      for (const dz of extent === 0 ? [0] : [-extent, extent]) {
        const x = preferredX + dx;
        const z = preferredZ + dz;
        if (z < 0 || z >= sizeZ) continue;
        const feet = columnSpawnY(input, x, z);
        if (feet === null) continue;
        if (occupied(x, feet, z)) continue;
        const rise = Math.abs(feet - (input.preferredY ?? feet));
        if (rise >= bestRise) continue;
        best = { x, y: feet, z, distance: ring, safe: true };
        bestRise = rise;
        if (rise === 0) return best;
      }
    }
    if (best !== null) return best;
  }

  // Unsupported or fully occupied level. Start flying above any obstacles.
  let feet = columnSpawnY(
    { sizeY: input.sizeY, isSolid: input.isSolid, playerHeight, fallbackY: input.fallbackY },
    preferredX,
    preferredZ,
  );
  if (feet === null) {
    feet = Math.max(0, Math.min(input.sizeY - playerHeight, (input.fallbackY ?? 1)));
  }
  while (feet + playerHeight < input.sizeY && occupied(preferredX, feet, preferredZ)) feet++;
  return { x: preferredX, y: feet, z: preferredZ, distance: 0, safe: false };
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
