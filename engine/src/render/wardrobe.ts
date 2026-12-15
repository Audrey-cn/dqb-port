import type {Object3D} from 'three/webgpu';
import type {AssetRegistry} from '../assets/registry';
import type {EquipmentLook} from '../game/equipment';
import {bindHeadPart} from '../game/cast';

interface Skin {bones:Object3D[]; clone():Skin; dispose():void}
type BodyPart = Object3D & {isSkinnedMesh?:boolean; skeleton?:Skin; layers:{mask:number}};
type Offset = [number,number,number,number,number,number,number];
type Attachment = {mesh:Object3D; offsets:[Offset,Offset]};

function offsets(registry:AssetRegistry,id:number):[Offset,Offset] {
  const rows=registry.entry('equipment:hand_'+id).meta?.attach;
  if (!Array.isArray(rows) || rows.length!==2 ||
    !rows.every(row=>Array.isArray(row) && row.length===7 && row.every(Number.isFinite) && row[6]>0)) {
    throw Error('Missing WeaponModelAsset attach offsets for '+id);
  }
  return rows as [Offset,Offset];
}

function mount(attachment:Attachment, socket:Object3D, index:0|1):void {
  const {mesh}=attachment;
  const [x,y,z,rx,ry,rz,scale]=attachment.offsets[index];
  // AttachWeaponObject.GetOffsetMatrix uses PMatrix4.rotationZYX in radians.
  // Reflect Unity Z exactly once for the GLB frame. Do not preserve a world
  // matrix from the previous mount, which may be shrinking with a block.
  mesh.position.set(x,y,-z);
  mesh.rotation.set(-rx,-ry,rz,'ZYX');
  mesh.scale.set(scale,scale,scale);
  socket.add(mesh);
}

/** Cutscene copies need independent scene trees and joint palettes. Keep
 * rigid and skinned attachments separate from the cached model template. */
function cloneHand(prefab:Object3D):Object3D {
  const result=prefab.clone(true);
  result.traverse(node=>{
    const mesh=node as BodyPart;
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return;
    mesh.skeleton=mesh.skeleton.clone();
    mesh.skeleton.bones=mesh.skeleton.bones.map(bone=>{
      const joint=result.getObjectByName(bone.name);
      if (!joint) throw Error('Missing hand joint '+bone.name);
      return joint;
    });
  });
  return result;
}

/** Outfits reuse the animated hero skeleton. The base mesh is itself the
 * parent of the skeleton, so hide only its render layer, never its children. */
export class Wardrobe {
  private readonly base:{node:BodyPart;mask:number}[]=[];
  private attached:Object3D[]=[];
  private revision=0;
  private key='';
  private right?:Attachment;
  private readonly hand:Object3D;
  private readonly back:Object3D;
  private readonly shield:Object3D;
  private placing=false;
  constructor(private readonly actor:Object3D, private readonly registry:AssetRegistry, private readonly hero:string) {
    const socket=(name:string)=>{
      const node=actor.getObjectByName(name);
      if (!node) throw Error('Missing player socket '+name);
      return node;
    };
    this.hand=socket('n_buki_r');
    this.back=socket('n_buki_sebo');
    this.shield=socket('n_buki_tate_l');
    actor.traverse(node=>{
      const mesh=node as BodyPart;
      if (mesh.isSkinnedMesh && !mesh.userData.headPart) this.base.push({node:mesh,mask:mesh.layers.mask});
    });
  }
  /** Player.AttachBlock reserves EID 1 for the block and mounts the active
   * item at EID 3 for the duration of that pose, including its blend out. */
  pose(placing:boolean):void {
    if (this.placing===placing) return;
    this.placing=placing;
    this.mountRight();
  }
  private mountRight():void {
    if (this.right) mount(this.right,this.placing?this.back:this.hand,this.placing?1:0);
  }
  async wear(look:EquipmentLook):Promise<void> {
    const female=this.hero.endsWith('c002');
    const body=female?look.female:look.male;
    const key=[body,look.weapon,look.shield].join('/');
    if (key===this.key) return;
    this.key=key;
    const revision=++this.revision;
    const model=async (id:string)=>(await this.registry.model(id)).scene;
    try {
      const [outfit,weapon,shield]=await Promise.all([
        body===(female?81:60)?null:model('equipment:body_'+body),
        look.weapon?model('equipment:hand_'+look.weapon):null,
        look.shield?model('equipment:hand_'+look.shield):null,
      ]);
      if (revision!==this.revision) return;
      const clothes=outfit ? bindHeadPart(this.actor,outfit) : [];
      const right=weapon ? cloneHand(weapon) : null;
      const left=shield ? cloneHand(shield) : null;
      this.detach();
      if (clothes.length) {
        for (const {node} of this.base) node.layers.mask=0;
        for (const part of clothes) {
          part.userData.headPart=false;
          part.userData.outfit=body;
        }
        this.actor.add(...clothes);
        this.attached.push(...clothes);
      }
      if (right) {
        right.userData.weaponModel=look.weapon;
        this.right={mesh:right,offsets:offsets(this.registry,look.weapon)};
        this.mountRight();
        this.attached.push(right);
      }
      if (left) {
        left.userData.shieldModel=look.shield;
        mount({mesh:left,offsets:offsets(this.registry,look.shield)},this.shield,0);
        this.attached.push(left);
      }
      this.actor.userData.equipment=key;
    } catch(error) {
      if (revision!==this.revision) return;
      this.key='';
      this.detach();
      console.warn('[equipment] appearance unavailable',key,error);
    }
  }
  private detach():void {
    for (const part of this.attached) {
      part.parent?.remove(part);
      part.traverse(node=>(node as BodyPart).skeleton?.dispose());
    }
    for (const {node,mask} of this.base) node.layers.mask=mask;
    this.attached=[];
    this.right=undefined;
    delete this.actor.userData.equipment;
  }
  dispose():void {
    this.revision++;
    this.detach();
  }
}
