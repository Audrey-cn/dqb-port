/**
 * Craft-station proximity from the native collision shape.
 *
 * Native `CraftStationGimmick.OnCollision` (RVA 0x3d6470) starts the craft
 * session when the player's interaction probe reaches the station's
 * `_CollisionShape` (BGPartsAsset 147 -> CollisionShapeAsset 107 =
 * AABB 2x0.75x2). The exact shape is already transcribed in
 * `world/part-shapes.ts` (`define(107, [2, 0.75, 2, 0, 0, 0], [...])`), so
 * use `createPartCollider` rather than a larger invented radius.
 *
 * The station body is a solid walking collider; the player cannot overlap it.
 * A small interaction margin stands in for the native action probe and lets
 * `E`/craft work while standing beside the bench.
 */
import { createPartCollider } from '../world/part-collision';
import type { BgPartCellCoord } from './bgpart-geometry';
import type { BgPartDefinition } from './bgparts';

export interface StationAnchor extends BgPartCellCoord {
  dir: number;
  target: BgPartDefinition;
}

/** Extra reach beyond the player radius (native action-probe stand-in). */
export const STATION_INTERACTION_MARGIN = 1.5;

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

/** Player feet vs the exact station collider boxes, with the player cylinder
 * and an interaction margin. Unknown shapes fall back to the part cell. */
export function stationInReach(
  anchor: StationAnchor,
  feet: { x: number; y: number; z: number },
  playerWidth: number,
  playerHeight: number,
  margin = STATION_INTERACTION_MARGIN,
): boolean {
  const collider = createPartCollider(anchor.target.key, anchor.x, anchor.y, anchor.z, anchor.dir);
  if (collider === undefined) return false;
  const radius = playerWidth / 2 + margin;
  for (const box of collider.boxes) {
    const dx = feet.x - clamp(feet.x, box.minX, box.maxX);
    const dz = feet.z - clamp(feet.z, box.minZ, box.maxZ);
    if (dx * dx + dz * dz > radius * radius) continue;
    if (feet.y < box.maxY + 0.35 && feet.y + playerHeight > box.minY - 0.35) return true;
  }
  return false;
}
