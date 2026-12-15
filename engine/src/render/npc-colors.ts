import {Color, Mesh, MeshStandardNodeMaterial, Texture, type Material, type Object3D} from 'three/webgpu';
import {texture,uniform,vec3,vec4} from 'three/tsl';

type Trio=readonly [number,number,number];
type Role='h'|'f'|'e';
export interface HeadColors {
  actors:Record<number,Trio>;
  owners:Record<number,Trio>;
  palette:Record<number,number>;
  materials:Record<string,readonly [Role,number]>;
  masks:string[];
}

export function characterColors(table:HeadColors,actorId?:number,owner?:number|null):Trio|undefined {
  return (owner?table.owners[owner]:undefined)??(actorId?table.actors[actorId]:undefined);
}

/** CombinedCharaModel.SetColorHair (0x7D6080), SetColorSkin (0x7D6160)
 * and SetColorEye (0x7D5FD0) write different ColorChange indices depending
 * on the material list. Red on clothing is SKIN, not hair. */
export function colorSlots(role:Role,ids:Trio,palette:HeadColors['palette']):Trio {
  const [hair,skin,eye]=ids.map(i=>palette[i]??0xffffff);
  if(role==='h')return [hair,0xffffff,0xffffff];
  if(role==='e')return [skin,0xffffff,0xffffff];
  return [hair,skin,eye];
}

const decoded=new WeakMap<HeadColors,Map<number,Promise<Texture>>>();
async function decodeMask(bytes:string,slot:number){
  const blob=new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:'image/png'});
  const bitmap=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
  // Match the glTF base image's UV origin. The three channels are blend
  // weights and must be sampled without an sRGB transfer function.
  const map=new Texture(bitmap);
  map.name='npc-mask-'+slot;
  map.flipY=false;
  map.needsUpdate=true;
  return map;
}
function maskTexture(table:HeadColors,index:number){
  let cache=decoded.get(table);
  if(!cache)decoded.set(table,cache=new Map());
  const prior=cache.get(index);
  if(prior)return prior;
  const promise=decodeMask(table.masks[index],index).catch(error=>{cache.delete(index);throw error;});
  cache.set(index,promise);
  return promise;
}

type Standard=Material & {map?:Texture;color:Color;isMeshStandardMaterial?:boolean};
type Copyable=MeshStandardNodeMaterial & {copy(m:Material):MeshStandardNodeMaterial};

export function tintMaterial(source:Material,mask:Texture,slots:Trio):Material {
  const base=source as Standard;
  if(!base.isMeshStandardMaterial||!base.map)return source;
  const mat=(new MeshStandardNodeMaterial() as Copyable).copy(source);
  const albedo=texture(base.map),weights=texture(mask);
  const white=vec3(1,1,1);
  // Unmasked pixels keep their source albedo. Preserve the base alpha
  // for eyelash/costume cutouts and all original PBR maps.
  const tint=slots.reduce((sum,rgb,i)=>sum.add(uniform(new Color(rgb)).sub(white)
    .mul([weights.r,weights.g,weights.b][i])),white);
  mat.colorNode=vec4(albedo.rgb.mul(uniform(base.color)).mul(tint),albedo.a);
  return mat;
}

/** Apply after rebinding the heads. Never alter a cached head material or
 * texture shared between people with the same face and different palettes. */
export async function tintCharacter(body:Object3D,table:HeadColors,ids:Trio):Promise<void>{
  const meshes:Mesh[]=[],pending=new Map<Material,Promise<Material>>();
  body.traverse(node=>{
    if(!(node instanceof Mesh))return;
    meshes.push(node);
    for(const mat of Array.isArray(node.material)?node.material:[node.material]){
      const entry=table.materials[mat.name];
      if(!entry||pending.has(mat))continue;
      const [role,index]=entry;
      const slots=colorSlots(role,ids,table.palette);
      if(slots.every(c=>c===0xffffff))continue;
      pending.set(mat,maskTexture(table,index).then(mask=>tintMaterial(mat,mask,slots)));
    }
  });
  const replacements=new Map(await Promise.all(Array.from(pending,async([base,p])=>[base,await p] as const)));
  const replace=(m:Material)=>replacements.get(m)??m;
  for(const mesh of meshes)mesh.material=Array.isArray(mesh.material)?mesh.material.map(replace):replace(mesh.material);
  if(replacements.size){
    body.userData.npcColors=[...ids];
    body.userData.npcTintCount=replacements.size;
  }
}
