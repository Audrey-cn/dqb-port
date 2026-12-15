import { createPartCollider, type PartBox } from '../world/part-collision';
import type { Occupant, PartOccupancy } from './part-occupancy';
import { raycastVoxel, type Vec3Like, type VoxelHit } from './voxel-raycast';

const cached = new WeakMap<Occupant, readonly PartBox[]>();

/** Player.raycastAccessTarget (0x670680) uses condition 0x80.
 * FindCandidateBgPartsShape (0x3CC660) uses physical boxes for solids and
 * BlockDependency's alternate target for items with no walking collision.
 * Restrict wall targets to the owner's cells so the wall stays targetable. */
export function partAimBoxes(p:Occupant): readonly PartBox[] {
  const existing = cached.get(p);
  if (existing) return existing;
  const collider = createPartCollider(p.target.key,p.x,p.y,p.z,p.dir,true);
  if (collider) {
    cached.set(p,collider.boxes);
    return collider.boxes;
  }
  const far = p.cells[p.cells.length-1];
  const box = {
    minX:Math.min(p.x,far.x), minY:p.y, minZ:Math.min(p.z,far.z),
    maxX:Math.max(p.x,far.x)+1, maxY:far.y+1, maxZ:Math.max(p.z,far.z)+1,
  };
  const dep = p.target.mining?.support?.dependency;
  if (dep===1 || dep===2 || dep===5) box.maxY = p.y + p.target.cell.y * .25;
  if (dep===3 || dep===4) {
    switch (p.dir) {
      case 0: box.maxZ -= .75; break;
      case 1: box.maxX -= .75; break;
      case 2: box.minZ += .75; break;
      case 3: box.minX += .75; break;
    }
  }
  const boxes = [box];
  cached.set(p,boxes);
  return boxes;
}

/** Clip a ray against box faces and, for stairs, the inclined top plane.
 * A ray starting inside a volume has no entering face. */
function intersect(b:PartBox, o:Vec3Like, d:Vec3Like, limit:number): VoxelHit | null {
  let enter = -Infinity, leave = limit;
  let nx=0, ny=0, nz=0;
  function plane(gap:number, speed:number, x:number, y:number, z:number): boolean {
    if (Math.abs(speed)<1e-10) return gap>=0;
    const t=gap/speed;
    if (speed>0) leave=Math.min(leave,t);
    else if (t>enter) { enter=t; nx=x; ny=y; nz=z; }
    return enter<=leave;
  }
  if (!plane(o.x-b.minX,-d.x,-1,0,0) || !plane(b.maxX-o.x,d.x,1,0,0) ||
      !plane(o.y-b.minY,-d.y,0,-1,0) || !plane(b.maxY-o.y,d.y,0,1,0) ||
      !plane(o.z-b.minZ,-d.z,0,0,-1) || !plane(b.maxZ-o.z,d.z,0,0,1)) return null;
  if (b.slope!==undefined) {
    const t=b.slope&1 ? o.x-b.minX : o.z-b.minZ;
    const v=b.slope&1 ? d.x : d.z;
    const up=!!(b.slope&2);
    if (!plane(b.minY+(up?t:1-t)-o.y,d.y+(up?-v:v),0,1,0)) return null;
  }
  if (enter<0 || leave<=0) return null;
  const t=enter+1e-6;
  return {x:Math.floor(o.x+d.x*t),y:Math.floor(o.y+d.y*t),z:Math.floor(o.z+d.z*t),
    nx,ny,nz,distance:enter};
}

/** Use DDA as broad phase only. Preserve the face and cell actually hit
 * for placement, then resolve its unique anchor when applying damage. */
export function raycastScene(index:PartOccupancy, eye:Vec3Like, direction:Vec3Like,
  reach:number, solid:(x:number,y:number,z:number)=>boolean,
  ignore?:(owner:Occupant)=>boolean): VoxelHit | null {
  const length=Math.hypot(direction.x,direction.y,direction.z);
  if (!length || reach<=0) return null;
  const d={x:direction.x/length,y:direction.y/length,z:direction.z/length};
  let target:VoxelHit | null=null;
  const terrain=raycastVoxel(eye,d,reach,(x,y,z)=>{
    if (solid(x,y,z)) return 1;
    const p=index.at(x,y,z);
    if (p && !ignore?.(p)) for (const box of partAimBoxes(p)) {
      const h=intersect(box,eye,d,target?.distance ?? reach);
      if (h && h.x===x && h.y===y && h.z===z) target=h;
    }
    return 0;
  },Boolean);
  return closest(terrain,target);
}
function closest(a:VoxelHit|null,b:VoxelHit|null):VoxelHit|null {
  return a && (!b || a.distance<=b.distance) ? a : b;
}
