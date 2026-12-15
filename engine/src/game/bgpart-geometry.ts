/**
 * BGParts anchor / footprint / rotation mapping (pure; shared by the renderer
 * and the door resolver).
 *
 * Evidence for the mapping (see README-WAVE6 §D):
 *  - Of 16,126 source origins, 15,977 are byte 255, 124 are submerged,
 *    21 share a terrain block and 4 exceed their cutscene map. Only the
 *    origin is tagged. Interior cells are recovered from the dimensions.
 *  - `dir` is the spec rotation index (`spec/gameplay.md §4.1` dir/perp table):
 *    `dir 0` width runs +x, `dir 1` -z, `dir 2` -x, `dir 3` +z. Three of the
 *    five freecraft doors pass the frame predicate with their raw dir and no
 *    shift, and a 2-wide `dir 3` door occupies exactly the two cells the
 *    exported wall gap has.
 *  - Width = `BGPartsCell.SizeX`; depth = `SizeZ`; height = `SizeY`.
 *    The record is the front corner. Depth extends into the part, opposite
 *    the room's perpendicular direction. In 342 maps this clears all 31
 *    workbenches (145), including the cave bench at (3,5,6), dir 2.
 *  - The GLB prefab origin is the footprint centre in X/Z (door 69 spans
 *    x −1.02..0.99 for a 2-wide cell; camp 81 spans −1.42..1.45 for 3 wide),
 *    so a model is placed at the *centre* of its rotated footprint.
 */
export interface BgPartCell {
  x: number;
  y: number;
  z: number;
}

export interface BgPartDir {
  /** Width axis (local +X after rotation). */
  dx: number;
  dz: number;
  /** Perpendicular axis (local +Z after rotation). */
  px: number;
  pz: number;
}

/** Same table as `spec/gameplay.md §4.1` (StartCheckRoom `.ctor` 0x572300). */
export const BGPART_DIRS: readonly BgPartDir[] = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

export interface BgPartCellCoord {
  x: number;
  y: number;
  z: number;
}

export interface BgPartFootprint {
  /** World footprint cells, anchor cell first, y from the bottom up. */
  cells: BgPartCellCoord[];
  /** Width along `dir` (from SizeX). */
  width: number;
  /** Depth along `perp` (from SizeZ). */
  depth: number;
  /** Height (from SizeY). */
  height: number;
}

/** Rotation about +Y that maps the prefab's local +X onto `dir` and local +Z
 * onto `perp`, i.e. `rotation.y = dir * 90°`. Verified against the dir/perp
 * table: local +X (1,0,0) -> (cos θ, 0, −sin θ) which is +x for 0, −z for 90°,
 * −x for 180°, +z for 270° = dir 3.
 */
export function bgPartRotationY(dir: number): number {
  return (dir & 3) * Math.PI * 0.5;
}

/**
 * Placement rotation from the player's yaw (three.js camera convention: yaw 0
 * looks down −z). The part's width axis is placed along the wall the player
 * faces: facing −z -> dir 0 (+x width), facing −x -> dir 1 (−z width). The depth axis is the direction of travel.
 */
export function bgPartDirForYaw(yaw: number): number {
  return ((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4;
}

/** Cells covered by the part anchored at `anchor` with footprint `cell`. */
export function bgPartFootprint(
  anchor: BgPartCellCoord,
  cell: BgPartCell,
  dir: number,
): BgPartFootprint {
  const axis = BGPART_DIRS[dir & 3] ?? BGPART_DIRS[0];
  const width = Math.max(1, Math.round(cell.x));
  const depth = Math.max(1, Math.round(cell.z));
  const height = Math.max(1, Math.round(cell.y));
  const cells: BgPartCellCoord[] = [];
  for (let k = 0; k < height; k++) {
    for (let j = 0; j < depth; j++) {
      for (let i = 0; i < width; i++) {
        cells.push({
          x: anchor.x + i * axis.dx - j * axis.px,
          y: anchor.y + k,
          z: anchor.z + i * axis.dz - j * axis.pz,
        });
      }
    }
  }
  return { cells, width, depth, height };
}

/**
 * World-space centre of the part's footprint (the point the centred GLB prefab
 * is placed at) plus its base Y.
 */
export function bgPartModelCentre(
  anchor: BgPartCellCoord,
  cell: BgPartCell,
  dir: number,
): { x: number; y: number; z: number } {
  const axis = BGPART_DIRS[dir & 3] ?? BGPART_DIRS[0];
  const width = Math.max(1, Math.round(cell.x));
  const depth = Math.max(1, Math.round(cell.z));
  // Anchor cell centre, then extend from the first cell to the footprint centre.
  const cx = anchor.x + 0.5 + axis.dx * (width / 2 - 0.5) - axis.px * (depth / 2 - 0.5);
  const cz = anchor.z + 0.5 + axis.dz * (width / 2 - 0.5) - axis.pz * (depth / 2 - 0.5);
  return { x: cx, y: anchor.y, z: cz };
}
