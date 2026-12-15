import { BGPART_DIRS, bgPartModelCentre, type BgPartCellCoord } from './bgpart-geometry';

type Point = BgPartCellCoord;
type Npc = Point & { radius?: number; height?: number };
export type DoorSpec = Readonly<{
  kind: 6 | 10;
  width: number; height: number;
  radius: number; closeRange: number;
  openSe: string; closeSe: string;
  hingeX: number; hingeZ: number;
}>;

// BGPartsAsset -> BlockParamAsset -> BlockGimmickAsset. DoorGimmick.Initialize
// 0x400690, playOpenSE 0x401B30, playCloseSE 0x401980. The radius here is
// the interaction sphere, not the separate automatic opening search fan.
function spec(kind: 6 | 10, width: number, height: number, sound: string): DoorSpec {
  const large = sound === 'gate';
  return {
    kind, width, height, radius: large ? 0.8 : 0.4, closeRange: large ? 3.5 : 2.78,
    openSe: 'se_' + sound + '_open', closeSe: 'se_' + sound + '_close',
    // t018,019,020,071v001/lod; t021,022v001/lod/high/*_left.
    // In the latter two prefabs the right transform is at +width/2.
    hingeX: -width / 2, hingeZ: 0,
  };
}
const ordinary = spec(6, 2, 2, 'door');
const doors = new Map<number, DoorSpec>([
  [69, ordinary], [70, ordinary], [71, spec(6, 1, 2, 'cage')],
  [72, spec(10, 4, 3, 'gate')], [73, spec(10, 2, 2, 'door')], [206, ordinary],
]);
export function doorSpec(id: number): DoorSpec | undefined { return doors.get(id); }

/** LockGimmick.CanExecItemTrigger 0x5F9EB0 and IsHoldingKey 0x5FA8B0.
 * Pair filter in DoorGimmick.OnLocked/OnUnLocked 0x401180/0x401250.
 * Both keys use Action 46, effect 57, type 10: OnEffectAction 0x669AD0
 * debits one on success. OpenLock 0x5FAEF0 plays SE 249 (se_lock). */
export function doorKey(lockId: number, doorId?: number): 35 | 36 | undefined {
  if (lockId === 74 && (doorId === undefined || doorId === 70 || doorId === 71)) return 35;
  if (lockId === 251 && (doorId === undefined || doorId === 72)) return 36;
  return undefined;
}

/** GimmickManager.LockTargetDoors 0x599210 resolves an occupied cell,
 * not necessarily the anchor. Locks 251 point at the second cell of 72. */
export function lockTarget(lock: Point & { dir: number }): Point {
  const {px, pz} = BGPART_DIRS[lock.dir & 3];
  return { x: lock.x - px, y: lock.y, z: lock.z - pz };
}

/** Midpoint of the logical PartsUnit AABB. The closed collider may be
 * smaller, e.g. fence gate 73 has a 1.5-high collider but a 2-high cell. */
export function doorCenter(id: number, anchor: Point, dir: number): Point {
  const d = doors.get(id);
  if (!d) throw new RangeError('Unknown ordinary door ' + id);
  const point = bgPartModelCentre(anchor, { x: d.width, y: d.height, z: 1 }, dir);
  point.y += d.height * 0.5;
  return point;
}

const f = Math.fround;
const STEP = f(0.0109083075);
export const DOOR_MAX_ANGLE = f(1.3962634);

/** DoorGimmick.Update 0x4017E0. Keep this unquantised state. Switch
 * collision and play SE once when the active bit changes, before animation
 * completes (OpenDoorByPlayer 0x4014B0, CloseDoor 0x3FFFF0). */
export function stepDoor(current: number, open: boolean, dt: number): number {
  const delta = f(f(Math.max(dt, 0)) * 10);
  return Math.min(DOOR_MAX_ANGLE, Math.max(0, f(f(current) + (open ? delta : -delta))));
}

/** Return the GLB-local rotation delta about Y, not the Unity absolute
 * pose. 0x400650/660, 0x400550/5E0, ApplySingleDoor 0x68E2A0 and
 * ApplyDoubleDoor 0x68D7E0. Unity uses +a and pi-a. Export reflected Z
 * and baked in the right leaf's closed pi rotation. */
export function doorAngle(current: number, leaf = 0): number {
  const step = Math.trunc(f(f(Math.max(0, current)) / STEP));
  const radians = Math.min(DOOR_MAX_ANGLE, f(step * STEP));
  return leaf === 1 || radians === 0 ? radians : -radians;
}

/** Both manual (CanCollision 0x3FF8F0) and automatic (0x401320) paths
 * check Stage1Internal's native tutorial state, not a scene/event id. */
export function doorAccessAllowed(locked: boolean, tutorialStep = 0): boolean {
  return !locked && (tutorialStep === 0 || tutorialStep >= 53);
}

// Intersect a radial boundary of the movement sector with the door footprint
// expressed relative to the fan origin. The ray length is one block.
function hitsEdge(x: number, z: number, rx: number, rz: number, dx: number, dz: number): boolean {
  if (dx === 0 && Math.abs(x) > rx || dz === 0 && Math.abs(z) > rz) return false;
  const tx = dx === 0 ? -Infinity : (x - Math.sign(dx) * rx) / dx;
  const tz = dz === 0 ? -Infinity : (z - Math.sign(dz) * rz) / dz;
  const ux = dx === 0 ? Infinity : (x + Math.sign(dx) * rx) / dx;
  const uz = dz === 0 ? Infinity : (z + Math.sign(dz) * rz) / dz;
  return Math.max(0, tx, tz) <= Math.min(1, ux, uz);
}

/** DefaultState..ctor 0x3E7AC0 config 630..633, UpdateMove 0x3E56D0,
 * WorldCollisionResolver.CollisionAtFan 0x7BC600, IntersectAABBFan 0x3C1090.
 * Pass the pre-move feet and world-space input direction scaled by stick
 * strength. The union of adjacent door voxels is one axis-aligned box.
 * The caller handles the gameplay state, tutorial and already-active gate. */
export function doorAutoOpen(id: number, center: Point, dir: number, feet: Point,
  move: Pick<Point, 'x' | 'z'>, locked = false, travel = 0.1): boolean {
  const door = doors.get(id);
  if (!door || locked || Math.abs(feet.y + 1 - center.y) > door.height / 2 + 0.25) return false;
  const strength = Math.hypot(move.x, move.z);
  if (!(strength > 0.75)) return false;
  const dx = move.x / strength, dz = move.z / strength;
  const advance = Math.max(0, Math.min(0.1, travel));
  const x = center.x - (feet.x + advance * dx), z = center.z - (feet.z + advance * dz);
  const rx = dir & 1 ? 0.5 : door.width / 2;
  const rz = dir & 1 ? door.width / 2 : 0.5;
  const cx = x - Math.min(rx, Math.max(-rx, x));
  const cz = z - Math.min(rz, Math.max(-rz, z));
  if (cx * cx + cz * cz > 1) return false;
  if (dx * cx + dz * cz >= Math.abs(dx * cz - dz * cx)) return true;
  // The closest point can be outside the +/-45 degree wedge even if
  // another point on a wide leaf lies in its interior.
  const right = (dx - dz) * Math.SQRT1_2, forward = (dx + dz) * Math.SQRT1_2;
  return hitsEdge(x, z, rx, rz, right, forward) || hitsEdge(x, z, rx, rz, forward, -right);
}

/** IsPlayerLeave 0x400F00 and IsNpcLeave 0x400C10. CheckNpcLeave
 * 0x3FFAF0 scans the padded integer cells from NpcMove.GetDoorCheckRange
 * 0x619B00. Parameter rows 159/170 are not distance checks on this path. */
export function doorShouldClose(id: number, center: Point, feet: Point, npcs: readonly Npc[] = [], dir = 0): boolean {
  const d = doors.get(id);
  if (!d) return false;
  const distance = Math.hypot(center.x - feet.x, center.y - 0.5 - feet.y, center.z - feet.z);
  if (f(distance) <= f(d.closeRange)) return false;
  const rx = dir & 1 ? 0.5 : d.width / 2;
  const rz = dir & 1 ? d.width / 2 : 0.5;
  for (const p of npcs) {
    const radius = (p.radius ?? 0.25) + 0.01;
    const height = p.height ?? 1.5;
    if (p.x + radius >= center.x - rx && p.x - radius < center.x + rx &&
        p.z + radius >= center.z - rz && p.z - radius < center.z + rz &&
        p.y + height + 0.01 >= center.y - d.height/2 && p.y - 0.01 < center.y + d.height/2) return false;
  }
  return true;
}
