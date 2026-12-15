import { BGPART_DIRS,bgPartDirForYaw,bgPartFootprint,type BgPartCellCoord } from './bgpart-geometry.ts';
import { supportError,type SupportLookup,type SupportCell } from './harvest.ts';
import type { BgPartTable } from './bgparts';
import type { BlockTable } from '../world/blocks';
import type { ItemTable } from './items';
import type { QuestBlueprint } from './quest-event';

type Point=BgPartCellCoord;
export interface BlueprintWorld {
  items:Pick<ItemTable,'all'|'name'>;
  blocks:Pick<BlockTable,'get'>;
  parts:Pick<BgPartTable,'get'>;
  read:SupportLookup;
  count:(item:number)=>number;
  // Return a reason if the volume cannot be edited (player, protected
  // region, unloaded page, liquid or an unregistered original object).
  blocked:(cell:Point)=>string|undefined;
  /** Native ParameterStorage.IsExistSameBlueprint. */
  blueprintExists?:(blueprintId:number)=>boolean;
  /** Free-craft building-area gate (BuildingAreaManager 0x556A30, stage 5). */
  allowCell?:(x:number,y:number,z:number)=>boolean;
}
export interface PlanObject extends SupportCell {
  item:number;
  existing:boolean;
  local:Point;
  cells:Point[];
}
export interface PlanPreview {
  objects:PlanObject[];
  cost:{item:number;count:number}[];
  reason?:string;
  size:Point;
  origin:Point;
  dir:number;
}
const key=(p:Point)=>[p.x,p.y,p.z].join(',');
function rotate(x:number,z:number,dir:number) {
  const {dx,dz,px,pz}=BGPART_DIRS[dir&3];
  return {x:x*dx+z*px,z:x*dz+z*pz};
}
/** Blueprint frames use the same transposed axes as CenteringOffsetBlock:
 * dir 0/2 keep local u/w, dir 1/3 transpose them. */
export function blueprintRotate(x:number,z:number,dir:number):{x:number;z:number} {
  return (dir&1)?{x:z,z:x}:{x,z};
}
function fits(world:BlueprintWorld,p:Point,code:number,dir:number){
  const c=world.read(p.x,p.y,p.z);
  return !!c&&c.x===p.x&&c.y===p.y&&c.z===p.z&&('id' in c.target?
    c.target.id===code:c.target.key===-code&&c.dir===dir);
}
// A hand-built match is anchored by the first BGPart. Never count loose
// materials at another location, even for a symmetrical room.
export function findBlueprint(plan:QuestBlueprint,anchors:Iterable<SupportCell>,world:BlueprintWorld):boolean {
  const anchor=plan.cells.find(c=>c[3]<0);
  if(!anchor)return false;
  for(const part of anchors){
    if(!('key' in part.target)||part.target.key!==-anchor[3])continue;
    const turn=(part.dir-anchor[4])&3;
    if(plan.cells.every(([x,y,z,code,d])=>{
      const shift=rotate(x-anchor[0],z-anchor[2],turn);
      return fits(world,{x:part.x+shift.x,y:part.y+y-anchor[1],z:part.z+shift.z},code,(turn+d)&3);
    }))return true;
  }
  return false;
}

/** Native Utility.CenteringOffsetBlock RVA 0x7a93b0.
 * `x,z` is the blueprint's bottom-edge centre; sizeX/sizeZ are the unrotated
 * resource dimensions. The caller adds the local plan offsets afterwards. */
export function centeringOffsetBlock(dir:number,x:number,z:number,sizeX:number,sizeZ:number):{x:number;z:number} {
  const mid=(sizeX-1)>>1;
  switch(dir&3){
    case 0: return {x:x-mid,z:(z-sizeZ)+1};
    case 1: return {x,z:z-mid};
    case 2: return {x:x+1+(mid-sizeX),z};
    default: return {x:(x-sizeZ)+1,z:z+1+(mid-sizeX)};
  }
}

export function previewBlueprint(plan:QuestBlueprint,player:Point,yaw:number,world:BlueprintWorld):PlanPreview {
  // Native CanPutGimmick only calls BuildingAreaManager.CheckOthersArea when
  // GameManager.m_uStageId == 5 (STAGE_ID_FREE_CRAFT; dump.cs TypeDefIndex
  // 4613). Story chapters 1–4 therefore do not reject a blueprint for leaving
  // another building area.
  // Camera forward is (-sin yaw, -cos yaw). bgPartDirForYaw(yaw) maps
  // 0=north, 1=west, 2=south, 3=east, so the blueprint formula dir
  // (0=north,1=east,2=south,3=west) is [0,3,2,1] of that value.
  const partDir=bgPartDirForYaw(yaw);
  const dir=[0,3,2,1][partDir];
  const ext=plan.cells.map(([x,y,z,code,d])=>{
    const part=code<0?world.parts.get(-code):undefined;
    return part?bgPartFootprint({x,y,z},part.cell,d).cells:[{x,y,z}];
  }).flat();
  const xs=ext.map(p=>p.x),zs=ext.map(p=>p.z);
  const size={x:Math.max(...xs)-Math.min(...xs)+1,y:1+Math.max(...ext.map(p=>p.y)),z:Math.max(...zs)-Math.min(...zs)+1};
  // The plan is 2 cells ahead of the player; CenteringOffsetBlock uses the
  // unrotated resource extents.
  const sizeX=Math.max(...plan.cells.map(c=>c[0]))-Math.min(...plan.cells.map(c=>c[0]))+1;
  const sizeZ=Math.max(...plan.cells.map(c=>c[2]))-Math.min(...plan.cells.map(c=>c[2]))+1;
  const forward=[[0,-1],[1,0],[0,1],[-1,0]][dir];
  const cx=Math.floor(player.x)+forward[0]*2, cz=Math.floor(player.z)+forward[1]*2;
  const offset=centeringOffsetBlock(dir,cx,cz,sizeX,sizeZ);
  // Cells use a BGPART rotation, while CenteringOffsetBlock returns the
  // rotated AABB corner. Shift the origin so the rotated cell extents land
  // exactly on that AABB (no double offset).
  // Match CenteringOffsetBlock's own frame: the blueprint formula dir is
  // [0,3,2,1] of the camera-facing partDir, so use the same partDir rotation
  // for the cell frame (not an extra 90° turn).
  const rotDir=partDir;
  const rotated=plan.cells.map(([u,,w])=>rotate(u,w,rotDir));
  const minU=Math.min(...rotated.map(p=>p.x)), minW=Math.min(...rotated.map(p=>p.z));
  const origin={x:offset.x-minU,y:Math.floor(player.y+.001),z:offset.z-minW};
  const result:PlanPreview={objects:[],cost:[],size,origin,dir};
  if (world.blueprintExists?.(plan.id)) result.reason ??= '已有相同设计图';
  if (origin.y < 0) result.reason ??= '高度不足';
  const occupied=new Map<string,PlanObject>();
  const counts=new Map<number,number>();
  const supply=new Map<number,number>();
  for(const i of world.items.all()){
    const code=i.block||-i.bgPart;
    if(code&&!supply.has(code))supply.set(code,i.id);
  }
  for(const [u,v,w,code,d] of plan.cells){
    // dir 0/2 keep plan u/w; dir 1/3 transpose so CenteringOffsetBlock's
    // rotated AABB and the local plan offsets stay in one coordinate frame.
    const shift=rotate(u,w,rotDir);
    const p={x:origin.x+shift.x,y:origin.y+v,z:origin.z+shift.z};
    const facing=(rotDir+d)&3;
    const target=code<0?world.parts.get(-code):world.blocks.get(code);
    const item=supply.get(code);
    if(!target||!item)throw Error('Missing blueprint component '+code);
    const cells='key' in target?[...bgPartFootprint(p,target.cell,facing).cells]:[p];
    const existing=fits(world,p,code,facing);
    const object:PlanObject={...p,dir:facing,target,cells,local:{x:u-Math.min(...xs),y:v,z:w-Math.min(...zs)},item,existing};
    result.objects.push(object);
    for(const c of cells){
      if(occupied.has(key(c)))throw Error('Overlapping blueprint object '+key(c));
      occupied.set(key(c),object);
      if(existing)continue;
      if(world.allowCell&&!world.allowCell(c.x,c.y,c.z))result.reason??='建筑区域外';
      const reason=world.read(c.x,c.y,c.z)?'已有物件或地形':world.blocked(c);
      if(reason)result.reason??=reason+'（'+key(c)+'）';
    }
    if(!existing){
      // A rake turns soil into tilled earth for the farm. The rake is not
      // consumed. Seeds are placed as their full-grown parts in this adapter.
      const material=code===5&&world.count(1004)<(counts.get(1004)??0)+1?1001:item;
      if(code===5&&material===1001&&!world.count(29))result.reason??='耕地需要耙子';
      counts.set(material,(counts.get(material)??0)+1);
    }
  }
  const read:SupportLookup=(x,y,z)=>occupied.get(key({x,y,z}))??world.read(x,y,z);
  for(const object of result.objects){
    if(object.existing)continue;
    const reason=supportError(object.target,object,object.dir,read);
    if(reason)result.reason??=world.items.name(object.item)+' · '+reason+'（'+key(object)+'）';
    // Disallow hanging a whole room in mid-air. The floor underneath
    // each footprint at ground height has to be load bearing.
    if(object.local.y===0&&object.cells.some(p=>p.y===origin.y&&!read(p.x,p.y-1,p.z)))
      result.reason??='需要平坦地面（'+key(object)+'）';
  }
  // Native CanPutGimmick checks the four corners of the range for ground.
  // A missing corner support is PUT_RESULT_ERROR_HEIGHT.
  const base=result.objects.filter(o=>o.local.y===0);
  if(base.length){
    const cells=base.flatMap(o=>o.cells);
    const minX=Math.min(...cells.map(c=>c.x)),maxX=Math.max(...cells.map(c=>c.x));
    const minZ=Math.min(...cells.map(c=>c.z)),maxZ=Math.max(...cells.map(c=>c.z));
    for(const [x,z] of [[minX,minZ],[maxX,minZ],[minX,maxZ],[maxX,maxZ]]){
      if(!world.read(x,origin.y-1,z)){ result.reason??='四角地面不足（'+key({x,y:origin.y,z})+ '）'; break; }
    }
  }
  // Native CanPutGimmick rejects sea cells for every base-layer object.
  for(const object of result.objects){
    if(object.local.y!==0)continue;
    for(const c of object.cells){
      const below=world.read(c.x,c.y-1,c.z);
      if(below&&'id' in below.target&&world.blocks.get(below.target.id)?.fluid){
        result.reason??='海面无法施工（'+key(c)+'）';
        break;
      }
    }
  }
  for(const [item,count] of counts){
    result.cost.push({item,count});
    if(world.count(item)<count)result.reason??='材料不足';
  }
  return result;
}

// Apply only to known-empty anchor cells. Stage the writes first, then
// debit the validated stack list once. The caller journals, mounts and
// displays the objects only on success. There are no awaits in this step.
export function commitBlueprint(plan:PlanPreview,write:(c:Point,id:number)=>boolean,
  spend:(items:PlanPreview['cost'])=>boolean):boolean {
  if(plan.reason)return false;
  const writes:PlanObject[]=[];
  for(const o of plan.objects){
    if(o.existing)continue;
    if(!write(o,'id' in o.target?o.target.id:255)){
      for(const cell of writes)write(cell,0);
      return false;
    }
    writes.push(o);
  }
  if(spend(plan.cost))return true;
  for(const cell of writes)write(cell,0);
  return false;
}
