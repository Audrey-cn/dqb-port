import { BGPART_DIRS } from './bgpart-geometry.ts';
import type { BgPartCellCoord } from './bgpart-geometry';
import type { BgPartDefinition } from './bgparts';
import type { BlockDefinition } from '../world/blocks';

/** DamageRuleBase.RemoveBGPartsInternal (0x3E05C0). Native code switches on
 * the BGParts key, not the block id, placement item, material or growth id.
 * Undo skips this switch. WorldGridAccessor.ExchangeBGParts (0x7BFAC0)
 * preserves the original anchor and direction. */
export function replacementAfterBreak(key: number): number | undefined {
  switch (key) {
    case 29: case 31: return 30;
    case 34: return 35;
    case 38: case 40: return 39;
    default: return undefined;
  }
}

export interface SupportRules {
  dependency: number;
  top: boolean;
  side: boolean;
  desk?: boolean;
}

// W20/W21 shipped the BlockParam key but none of these flags. This compact
// snapshot is checked against *every* original row in harvest.test.ts.
// New packs carry the fields directly and skip the compatibility lookup.
const floor = new Set([17,115,116,117,118,119,120,122,123,124,126,127,129,130,131,132,133,134,135,
  138,139,140,168,192,194,204,205,206,207,211,249,251,252,253,254,255,324,325,339,345,346,360]);
const wall = new Set([121,169,174,176,177,178,179,193,196,198,214,219,225,228,229,230,235,240,245,
  266,282,312,336,337,342,428,429]);
const tabletop = new Set([197,200,201,202,276,277,350,351,352,353,354,355,356,357,358,359]);
const free = new Set([125,297,298,299,495]);
const topParts = new Set([132,161,162,166,167,180,181,182,183,184,185,186,187,215,216,217,286,
  323,348,370,371,372,373,374]);
const sideParts = new Set([161,162,166,175,180,181,182,290,299,319,323,370,371,372,373,374]);
const desks = new Set([204,205,206,207,339,345,346]);
const overwritable = new Set([115,116,117,118,119,120,121,122,123,124,125,126,127,129,133,134,135,138,139,140,282]);

export function legacySupport(param:number): {support:SupportRules; overwrite:boolean} {
  const block = param <= 114 && param !== 17;
  const dependency = floor.has(param) ? 1 : wall.has(param) ? 3 :
    tabletop.has(param) ? 5 : free.has(param) ? 6 : 0;
  const support:SupportRules = {dependency, top:block || topParts.has(param), side:block || sideParts.has(param)};
  if (desks.has(param)) support.desk = true;
  return {support, overwrite:overwritable.has(param)};
}

type Target = BgPartDefinition | BlockDefinition;
type Point = BgPartCellCoord;
export type SupportCell = Point & {dir:number; target:Target};
/** Returns the actual base and direction even for an interior cell of a
 * larger part. Do not include objects which are being overwritten. */
export type SupportLookup = (x:number,y:number,z:number) => SupportCell | null;

function rules(target:Target):SupportRules {
  return target.mining?.support ?? (target.mining ? legacySupport(target.mining.param).support :
    {dependency:0, top:'id' in target && target.putEnableTop !== 0,
      side:'id' in target && target.putEnableSide !== 0});
}

function extent(target:Target, anchor:Point, dir:number) {
  const {x,y,z} = anchor;
  if ('id' in target) return {x,y,z,xx:x+1,yy:y+1,zz:z+1};
  // Same opposite corner as bgPartFootprint, without allocating its volume
  // for every support lookup on a large tabletop or wall.
  const {dx,dz,px,pz}=BGPART_DIRS[dir&3];
  const w=Math.max(0,Math.round(target.cell.x)-1), d=Math.max(0,Math.round(target.cell.z)-1);
  const x2=x+dx*w-px*d, z2=z+dz*w-pz*d;
  return {x:Math.min(x,x2), y, z:Math.min(z,z2),
    xx:Math.max(x,x2)+1, yy:y+Math.max(1,Math.round(target.cell.y)), zz:Math.max(z,z2)+1};
}

function at(read:SupportLookup, x:number, y:number, z:number):SupportCell|null {
  const c = read(x,y,z);
  if (!c) return null;
  if ('id' in c.target) return c.target.id ? c : null;
  // Physical collision can extend beyond the logical cell volume.
  const a = extent(c.target,c,c.dir);
  return x>=a.x && x<a.xx && y>=a.y && y<a.yy && z>=a.z && z<a.zz ? c : null;
}

/** World.CanAddDetailInternal 0x7ADBA0. PutEnableTop and PutEnableSide
 * are properties of the existing support, never of the new object. */
export function supportError(target:Target, anchor:Point, dir:number, read:SupportLookup):string|null {
  const d=rules(target).dependency;
  if (d===6) return null;
  const a=extent(target,anchor,dir);
  const needsFloor=d===1 || d===2 || d===5;
  const needsWall=d===3 || d===4;
  if (!needsWall) {
    for (let x=a.x;x<a.xx;x++) for (let z=a.z;z<a.zz;z++) {
      const below=at(read,x,a.y-1,z)?.target;
      const support=below && rules(below);
      const supported=support?.top || (d===5 && support?.desk);
      if (needsFloor) {
        if (!supported) return '底部需要完整的支撑面';
      } else {
        if (supported) return null;
        const above=at(read,x,a.yy,z)?.target;
        if (above && !('id' in above && above.id===18)) return null;
      }
    }
    if (needsFloor) return null;
  }
  // The back of a dir 0 object is against -Z, dir 1 against -X, etc.
  for (let i=0;i<4;i++) {
    if (needsWall && i!==(dir&3)) continue;
    const {px,pz}=BGPART_DIRS[i];
    const w=px ? a.zz-a.z : a.xx-a.x;
    for (let j=0;j<w;j++) for (let y=a.y;y<a.yy;y++) {
      const x=px ? (px>0 ? a.x-1 : a.xx) : a.x+j;
      const z=pz ? (pz>0 ? a.z-1 : a.zz) : a.z+j;
      const side=at(read,x,y,z)?.target;
      if (side && rules(side).side) {
        if (!needsWall) return null;
      } else if (needsWall) return '背面需要完整的墙壁支撑';
    }
  }
  return needsWall ? null : '请紧贴可支撑的地面、墙壁或顶面放置';
}

/** DamageRuleBase.BreakBlock 0x3D93C0 visits the top of the full AABB
 * and the four sides of the base anchor only. It does not recursively hit
 * the children or spend another tool action. One drop per unique anchor. */
export function breakDependents(target:Target, anchor:Point, dir:number, read:SupportLookup):SupportCell[] {
  const r=rules(target);
  const children=new Map<string,SupportCell>();
  const add=(c:SupportCell) => children.set([c.x,c.y,c.z].join(','),c);
  if (r.top || r.desk) {
    const a=extent(target,anchor,dir);
    for (let x=a.x;x<a.xx;x++) for (let z=a.z;z<a.zz;z++) {
      const c=at(read,x,a.yy,z);
      if (!c) continue;
      const d=rules(c.target).dependency;
      if (d===1 || d===5) add(c);
    }
  }
  if (r.side) {
    for (const [i,{px,pz}] of BGPART_DIRS.entries()) {
      const c=at(read,anchor.x+px,anchor.y,anchor.z+pz);
      if (c && c.dir===i && rules(c.target).dependency===3) add(c);
    }
  }
  return [...children.values()];
}
