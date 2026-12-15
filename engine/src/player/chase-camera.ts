import { AnimationMixer, CanvasTexture, LoopOnce, LoopRepeat, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three/webgpu';
import type { AnimationAction, AnimationClip, Object3D, Scene } from 'three/webgpu';
import { attachHead } from '../game/cast';
import { Wardrobe } from '../render/wardrobe';
import type { EquipmentLook } from '../game/equipment';
import type { AssetRegistry } from '../assets/registry';
import { ACTIONS, gait, heroPose, movingPose, strikePose, strikeTrack, type HeroAction } from './gait';
import type { Player } from './player';

import type { CollisionFaces } from '../world/chunk-store';

type TerrainProbe = (x:number,y:number,z:number)=>CollisionFaces;
const MAX_BOOM=4.25;
const MARGIN=0.14;
const PAD=0.58;
const near = (eye:number,dir:number,min:number,max:number) => dir===0 ? -Infinity :
  ((dir>0?min-MARGIN:max+MARGIN)-eye)/dir;

function shorten(eye:Vector3,back:Vector3,best:number,minX:number,minY:number,minZ:number,
  maxX:number,maxY:number,maxZ:number,slope?:number):number {
  let entry=Math.max(near(eye.x,back.x,minX,maxX),near(eye.y,back.y,minY,maxY),
    near(eye.z,back.z,minZ,maxZ));
  // Clip the stair's bounding cube by its inclined half-space. Signed
  // distances use the plane's unit normal so the near-plane margin stays
  // the same for both vertical and inclined surfaces.
  let plane=-Infinity,rate=0;
  if(slope!==undefined) {
    const axis=slope&1 ? eye.x-minX : eye.z-minZ;
    const sign=slope&2 ? 1 : -1;
    plane=(eye.y-minY-(sign>0 ? axis : 1-axis))*Math.SQRT1_2;
    rate=(back.y-sign*(slope&1 ? back.x : back.z))*Math.SQRT1_2;
    if(rate<0)entry=Math.max(entry,(MARGIN-plane)/rate);
  }
  if(entry>best+0.04)return best;
  const t=Math.max(0,entry);
  const x=eye.x+t*back.x,y=eye.y+t*back.y,z=eye.z+t*back.z;
  const miss=Math.max(minX-x,x-maxX,minY-y,y-maxY,minZ-z,z-maxZ,plane+rate*t)-MARGIN;
  if(miss>PAD-MARGIN || (entry<=0 && miss>0))return best;
  const clearance=Math.max(0,miss)/(PAD-MARGIN);
  const weight=Math.min(1,clearance*Math.max(1,1.75/(t+0.1)));
  return Math.min(best,Math.max(0,t-0.04)+weight*(MAX_BOOM-t+0.04));
}

/** Continuous clearance from the eye to the camera near plane. The old
 * point marcher quantized every contact to 0.12 m. For a grazing edge we
 * also score near misses so a tiny lateral motion cannot change the whole
 * boom length at once. Actual contacts always bound the result. */
export function boomLength(eye: Vector3, back: Vector3, solid: TerrainProbe): number {
  let best=MAX_BOOM;
  const pad=PAD;
  const x2=eye.x+MAX_BOOM*back.x,y2=eye.y+MAX_BOOM*back.y,z2=eye.z+MAX_BOOM*back.z;
  const minX=Math.floor(Math.min(eye.x,x2)-pad),maxX=Math.floor(Math.max(eye.x,x2)+pad);
  const minY=Math.floor(Math.min(eye.y,y2)-pad),maxY=Math.floor(Math.max(eye.y,y2)+pad);
  const minZ=Math.floor(Math.min(eye.z,z2)-pad),maxZ=Math.floor(Math.max(eye.z,z2)+pad);
  for(let y=minY;y<=maxY;y++)for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
    const faces=solid(x,y,z);
    if(faces===true)best=shorten(eye,back,best,x,y,z,x+1,y+1,z+1);
    else if(faces)for(const b of faces){
      best=shorten(eye,back,best,b.minX,b.minY,b.minZ,b.maxX,b.maxY,b.maxZ,b.slope);
    }
    if(!best)return 0;
  }
  return best;
}

export class ChaseCamera {
  private look?:EquipmentLook;
  private female=false;
  private wornKey?:string;
  private wornWeapon=0;
  private strikeInAir?:boolean;
  private timeline=0;
  private strikeYaw?:number;
  private elapsed=0;
  private wardrobe?:Wardrobe;
  private preview=false;
  private beforePreview?:number;

  equip(value:EquipmentLook):void {
    if (this.look?.weapon!==value.weapon && this.gesture==='attack') this.gesture=null;
    if (value.preview && !this.preview) this.beforePreview=this.initialized ? this.facing : undefined;
    if (!value.preview && this.preview) {
      if (this.beforePreview===undefined) this.initialized=false;
      else this.facing=this.beforePreview;
    }
    this.look=value;
    this.preview=value.preview===true;
    void this.wardrobe?.wear(value);
  }
  enabled = true;
  private actor: Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private readonly actions = new Map<string,AnimationAction>();
  private active: AnimationAction | null = null;
  private gesture: HeroAction | null = null;
  private remaining = 0;
  private shadow: Mesh | null = null;
  private wasGrounded = true;
  private landing = 0;
  private initialized = false;
  get clip(): string | null { return this.active?.getClip().name ?? null; }

  act(name:HeroAction,timeline=0,yaw?:number): void {
    this.gesture = name;
    this.timeline=timeline;
    this.strikeYaw=yaw;
    this.elapsed=0;
    this.strikeInAir=undefined;
    this.remaining = strikeTrack(timeline)?.duration ?? ACTIONS[name].duration;
    // Repeated hits should restart even while the previous swing is fading.
    if (name!=='attack' && this.clip === ACTIONS[name].clip) this.active = null;
  }
  private requested = false;
  private back = new Vector3();
  private distance = 0;
  private facing = 0;
  private release = 0;

  get needsLoad(): boolean { return this.enabled && !this.requested; }

  async load(scene: Scene, registry: AssetRegistry, id='character:hero_c001'): Promise<void> {
    if (this.requested || !this.enabled) return;
    this.requested = true;
    try {
      const model = await registry.model(id);
      this.female=id.endsWith('c002');
      const ok = await attachHead(registry,model.scene,id);
      if (!ok) throw new Error('missing head');
      this.wardrobe=new Wardrobe(model.scene,registry,id);
      if (this.look) await this.wardrobe.wear(this.look);
      this.mixer = new AnimationMixer(model.scene);
      for (const clip of model.animations as AnimationClip[]) this.actions.set(clip.name, this.mixer.clipAction(clip));
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      const ctx = canvas.getContext('2d')!;
      const gradient = ctx.createRadialGradient(48,48,0,48,48,48);
      gradient.addColorStop(0,'rgba(20,14,22,0.55)');
      gradient.addColorStop(1,'rgba(20,14,22,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0,0,96,96);
      this.shadow = new Mesh(new PlaneGeometry(1.16,0.86),new MeshBasicMaterial({
        map:new CanvasTexture(canvas),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,
      }));
      this.shadow.rotation.x = -Math.PI / 2;
      this.shadow.visible = false;
      scene.add(this.shadow);
      this.actor = model.scene;
      this.actor.visible = false;
      scene.add(this.actor);
    } catch (e) {
      this.enabled = false;
      console.warn('Player model unavailable, using first person',e);
    }
  }

  hide(): void {
    if (this.actor) this.actor.visible = false;
    if (this.shadow) this.shadow.visible = false;
  }

  update(eye:Vector3, player:Player, eyeHeight:number, solid:TerrainProbe, dt:number, paused=false): void {
    if (!this.actor || !this.mixer || !this.enabled) return this.hide();
    const {yaw,pitch,velocity} = player;
    const horizontal = Math.cos(pitch);
    this.back.set(Math.sin(yaw)*horizontal,-Math.sin(pitch),Math.cos(yaw)*horizontal);
    const target = boomLength(eye,this.back,solid);
    // Contract immediately to prevent clipping. Extend smoothly, keeping the
    // physical camera on its boom even when the head leaves the near plane.
    // Short occlusion gaps between adjacent blocks must not pump the view.
    if (!this.initialized || target < this.distance) {
      if (this.distance-target > 0.045) this.release=0.075;
      this.distance=target;
    } else {
      this.release=Math.max(0,this.release-dt);
      if (!this.release) this.distance+=(target-this.distance)*(1-Math.exp(-dt*9));
    }
    this.actor.position.copy(eye);
    this.actor.position.y -= eyeHeight;
    const visible = this.actor.visible;
    this.actor.visible = this.distance > (visible ? 0.83 : 1.05) && pitch < (visible ? 0.97 : 0.88);
    eye.x += this.back.x*this.distance;
    eye.y += this.back.y*this.distance;
    eye.z += this.back.z*this.distance;
    const speed = paused || player.mode !== 'walk' ? 0 : player.groundSpeed;
    const ladder=player.ladderDirection;
    if(this.gesture==='attack'&&this.timeline&&player.grounded&&speed>.03&&this.elapsed>.16){
      this.gesture=null; // walking resumed after the authored movement lock
    }
    const angle = this.preview ? yaw + Math.PI : this.gesture==='attack'&&this.strikeYaw!==undefined
      ? this.strikeYaw : ladder!==undefined ? ladder*Math.PI/2 : speed > 0.03 && !this.gesture
      ? Math.atan2(-velocity.x,-velocity.z) : this.initialized && !this.gesture ? this.facing : yaw;
    if (!this.initialized || (this.gesture==='attack'&&this.strikeYaw!==undefined)) this.facing = angle;
    this.initialized = true;
    const turn = angle-this.facing;
    this.facing += Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-dt*18));
    this.actor.rotation.y = this.facing;
    if (this.shadow) {
      const {x,y,z} = this.actor.position;
      const floor=player.shadowHeight(x,y,z);
      this.shadow.visible = this.actor.visible && floor > y-3;
      this.shadow.position.set(x,floor+0.012,z);
      (this.shadow.material as MeshBasicMaterial).opacity = Math.max(0,1-(y-floor)*0.4);
    }
    const grounded = paused || player.grounded || player.mode === 'fly' || ladder!==undefined;
    if (grounded && !this.wasGrounded) this.landing = 0.13;
    this.wasGrounded = grounded;
    const gesture = this.gesture ? ACTIONS[this.gesture] : null;
    // Decide at takeoff/impact once. Landing during a jump strike must not
    // replace its second half with the beginning of a grounded stroke.
    // Wardrobe publishes its body/hand/shield key only after the models
    // finish loading. Use what is on screen during a slow equipment swap.
    const key=this.actor.userData.equipment as string|undefined;
    if (key!==this.wornKey) {
      this.wornKey=key;
      this.wornWeapon=Number(key?.split('/')[1]) || 0;
      // Never apply a two-handed shovel slide to an incoming short grip.
      const shovel=this.actions.get('cbbm_shovel');
      if (this.wornWeapon!==35 && shovel && this.weights.delete(shovel)) {
        shovel.stop();
        if (this.active===shovel) this.active=null;
      }
    }
    const weapon=this.wornWeapon;
    const startingStrike=this.gesture==='attack' && this.strikeInAir===undefined;
    if (startingStrike) this.strikeInAir=!grounded;
    const climb=velocity.y>0?'cbnm_ladder_up':velocity.y<0?'cbnm_ladder_down':'cbnm_ladder_id';
    const track=this.gesture==='attack'?strikeTrack(this.timeline,this.elapsed):undefined;
    const name = ladder!==undefined ? (this.actions.has(climb)?climb:'cbbm_id0') :
      this.gesture==='attack' ? track?.clip??strikePose(weapon,!!this.strikeInAir)
      : gesture?.clip ?? (this.landing > 0 && grounded ? 'cbbm_jump_a_3' :
        heroPose(grounded,velocity.y,speed,player.runThreshold,!weapon,this.female));
    const action = this.actions.get(name) ?? this.actions.get('cbbm_id0');
    if (!action) return;
    const moving = movingPose(name);
    const loop = moving || ladder!==undefined || name === 'cbbm_id0' || name === 'cbbm_lid0';
    if (action !== this.active || startingStrike) {
      const last = this.active;
      const phase = last && moving && movingPose(last.getClip().name)
        ? last.time / last.getClip().duration : 0;
      action.reset().setLoop(loop ? LoopRepeat : LoopOnce,loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      action.time = action.getClip().duration * phase;
      if (!this.weights.has(action)) this.weights.set(action, last ? 0 : 1);
      action.play();
      this.active = action;
    }
    const duration = action.getClip().duration;
    action.setEffectiveTimeScale(ladder!==undefined || track ? 1 : moving ? duration * speed / (2 * gait(speed,player.runThreshold).step)
      : gesture ? duration / gesture.duration : name === 'cbbm_jump_a_3' ? duration / 0.18
      : !grounded ? duration / 0.39 : 1);
    const mix = 1 - Math.exp(-dt*28);
    let climbing=ladder!==undefined;
    for (const [a,weight] of this.weights) {
      const next = weight + ((a === action ? 1 : 0)-weight)*mix;
      if (a !== action && next < 0.002) { a.stop(); this.weights.delete(a); }
      else {
        a.setEffectiveWeight(next);
        this.weights.set(a,next);
        if(a.getClip().name.startsWith('cbnm_ladder_'))climbing=true;
      }
    }
    this.mixer.update(dt);
    // The outgoing placement clip still animates a block-sized socket while
    // fading. Switch back only after the mixer has completely released it.
    const placement=this.actions.get(ACTIONS.place.clip);
    this.wardrobe?.pose(climbing || (!!placement && this.weights.has(placement)));
    this.landing -= dt;
    this.elapsed += dt;
    this.remaining -= dt;
    if (this.remaining <= 0) this.gesture = null;
  }

  private weights = new Map<AnimationAction,number>();
}
