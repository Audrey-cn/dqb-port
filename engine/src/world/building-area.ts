/**
 * Free-craft building-area gate.
 *
 * `BuildingAreaManager.CanPutBuildingArea` (0x556A30) only runs its
 * `CheckOthersArea` branch when `GameManager.m_uStageId == 5`
 * (STAGE_ID_FREE_CRAFT; dump.cs TypeDefIndex 4613). Chapter 1-4 placement stays
 * unrestricted. The building-area rectangles themselves are runtime
 * placements, not exported GOP rows, so the Web adapter bounds free-craft
 * builds to the active authored level site (`ChapterSite.bounds`) — a labelled
 * B adaptation, not a claim about the native rectangle list.
 */
import type { WorldBounds } from './sources';

export const FREE_CRAFT_STAGE = 5;

export function insideBounds(bounds: WorldBounds, x: number, y: number, z: number): boolean {
  return x >= bounds.minX && x < bounds.maxX &&
    y >= bounds.minY && y < bounds.maxY &&
    z >= bounds.minZ && z < bounds.maxZ;
}

/** true = allowed. Story stages never gate; free craft needs a real site and
 * every object anchor inside its bounds. */
export function freeCraftAllows(
  stageId: number,
  bounds: WorldBounds | undefined,
  cells: readonly { x: number; y: number; z: number }[],
): boolean {
  if (stageId !== FREE_CRAFT_STAGE) return true;
  if (bounds === undefined) return true;
  return cells.every(cell => insideBounds(bounds, cell.x, cell.y, cell.z));
}
