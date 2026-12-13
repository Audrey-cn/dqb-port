import type { BgPartCellCoord } from '../game/bgpart-geometry';
import { partShape, type ShapeParams } from './part-shapes';

// A door's state is held by its gameplay instance. Keep a single 255
// marker through both states, including while the leaves are moving.
const autoDoors = new Set([69, 70, 71, 72, 73, 206]);

export function isPassablePart(id: number): boolean {
  return partShape(id)?.key === 0 || autoDoors.has(id);
}

export type PartBox = {
  slope?: number;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
};
export type PartCollider = BgPartCellCoord & {
  id: number; dir: number;
  slope?: number;
  boxes: PartBox[];
};
type RegisteredPart = PartCollider & { cells: string[] };
export type LadderCell = BgPartCellCoord & { id: number; dir: number };
const empty: readonly PartCollider[] = [];

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const keyOf = (x: number, y: number, z: number) => x + ',' + y + ',' + z;

/** Native Utility.BlockRotateAABB 0x7A9160, with the part anchor added.
 * Mirrored axes rotate around the edge at 1, not the world origin.
 * GOP parameters are [width,height,depth,offsetX,offsetY,offsetZ]. */
function worldBox(x: number, y: number, z: number, dir: number, p: ShapeParams): PartBox {
  const [w,h,d,u,v,t] = p.map(Math.fround);
  const a = Math.fround(u+w), b = Math.fround(t+d);
  const minY = y+v, maxY = y+Math.fround(v+h);
  switch (dir & 3) {
    case 0: return { minX:x+u, maxX:x+a, minY, maxY, minZ:z+1-b, maxZ:z+1-t };
    case 1: return { minX:x+1-b, maxX:x+1-t, minY, maxY, minZ:z+1-a, maxZ:z+1-u };
    case 2: return { minX:x+1-a, maxX:x+1-u, minY, maxY, minZ:z+t, maxZ:z+b };
    default: return { minX:x+t, maxX:x+b, minY, maxY, minZ:z+u, maxZ:z+a };
  }
}

/** SlopeAABB.GetSlope 0x69F2A0 uses the high edge at -Z, -X, +Z,
 * +X respectively. Even the visually stepped stone stair uses shape 20. */
export function slopeHeight(dir: number, localX: number, localZ: number): number {
  const t = dir & 1 ? localX : localZ;
  return clamp(dir & 2 ? t : 1 - t, 0, 1);
}

/** Shared by registration and placement. A type-2 sphere is not submitted
 * by CollisionTerrain.FindCandidateBgPartsShape. Keep unknown / dynamic
 * markers on the existing conservative raw voxel fallback. */
export function createPartCollider(id: number, x: number, y: number, z: number,
  dir: number, closed = false): PartCollider | undefined {
  const shape = partShape(id);
  if (!shape || shape.type === 2 || shape.key===0 || (!closed && autoDoors.has(id))) return undefined;
  const boxes = [worldBox(x,y,z,dir,shape.params)];
  if (shape.secondary) boxes.push(worldBox(x,y,z,dir,shape.secondary.params));
  const part: PartCollider = { id,x,y,z,dir:dir&3,boxes };
  if (shape.type === 6) boxes[0].slope = part.slope = dir & 3;
  return part;
}

export function surfaceAt(box: PartBox, x: number, z: number): number {
  return box.slope === undefined ? box.maxY :
    box.minY + slopeHeight(box.slope,x-box.minX,z-box.minZ);
}

/** Test the same circular footprint and contact tolerance used for walking.
 * A shoulder just touching a face or feet resting on a seat are legal. */
export function overlapsBodyXZ(box: PartBox, x: number, z: number, radius: number): boolean {
  const dx = x-clamp(x,box.minX,box.maxX), dz = z-clamp(z,box.minZ,box.maxZ);
  const span = Math.max(0,radius-1e-5);
  return dx*dx + dz*dz < span*span;
}

export function intersectsPartBody(part: PartCollider, feet: BgPartCellCoord, radius: number,
  height: number): boolean {
  return part.boxes.some(box => box.minY < feet.y + height - 1e-5 &&
    surfaceAt(box,feet.x,feet.z) > feet.y + 1e-5 && overlapsBodyXZ(box,feet.x,feet.z,radius));
}

/** A single anchor owns all its secondary and cross-chunk extents. A cell
 * can contain several different owners. A passable marker only suppresses
 * its own 255 voxel, never another object's box. */
export class PartCollision {
  private readonly anchors = new Map<string, RegisteredPart>();
  private readonly cells = new Map<string, PartCollider[]>();
  private readonly soft = new Set<string>();
  private readonly ladders = new Map<string, LadderCell>();

  register(id: number, x: number, y: number, z: number, dir: number, closed = false): void {
    this.remove(x, y, z);
    const key = keyOf(x,y,z);
    // BlockGimmick 64 (type 30) uses a trigger, independent of movement
    // collisions. Both vine variants and ladders remain passable on foot.
    if (id===7 || id===60 || id===168) this.ladders.set(key,{id,x,y,z,dir:dir&3});
    if (isPassablePart(id) && !(closed && autoDoors.has(id))) {
      this.soft.add(key);
      return;
    }
    const collider = createPartCollider(id,x,y,z,dir,closed);
    if (!collider) return;
    const part: RegisteredPart = { ...collider, cells:[] };
    this.anchors.set(key,part);
    for (const box of part.boxes) {
      for (let iy=Math.floor(box.minY); iy<box.maxY; iy++) {
        for (let iz=Math.floor(box.minZ); iz<box.maxZ; iz++) {
          for (let ix=Math.floor(box.minX); ix<box.maxX; ix++) {
            const cell = keyOf(ix,iy,iz);
            const owners = this.cells.get(cell);
            if (!owners) this.cells.set(cell,[part]);
            else if (owners.includes(part)) continue;
            else if (cell === key) owners.unshift(part);
            else owners.push(part);
            part.cells.push(cell);
          }
        }
      }
    }
  }

  remove(x: number, y: number, z: number): void {
    const key = keyOf(x,y,z);
    this.soft.delete(key);
    this.ladders.delete(key);
    const old = this.anchors.get(key);
    if (!old) return;
    this.anchors.delete(key);
    for (const cell of old.cells) {
      const owners = this.cells.get(cell)!;
      if (owners.length === 1) this.cells.delete(cell);
      else owners.splice(owners.indexOf(old),1);
    }
  }

  anchorAt(x: number, y: number, z: number): PartCollider | undefined {
    return this.anchors.get(keyOf(x,y,z));
  }

  ladderAt(x: number, y: number, z: number): LadderCell | undefined {
    if (!this.ladders.size) return undefined;
    return this.ladders.get(keyOf(x,y,z));
  }

  allAt(x: number, y: number, z: number): readonly PartCollider[] {
    if (!this.cells.size) return empty;
    return this.cells.get(keyOf(x,y,z)) ?? empty;
  }

  at(x: number, y: number, z: number): PartCollider | undefined {
    return this.allAt(x,y,z)[0];
  }

  passableAt(x: number, y: number, z: number): boolean {
    return this.soft.has(keyOf(x,y,z));
  }
}
