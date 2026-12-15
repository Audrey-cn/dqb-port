import type {Vector3} from 'three/webgpu';
import type {EngineConfig} from '../core/config';
import type {BlockTable} from '../world/blocks';
import type {ChunkStore} from '../world/chunk-store';
import type {WorldBounds} from '../world/sources';
import {overlapsBodyXZ, surfaceAt, type LadderCell} from '../world/part-collision';

// LadderState.Initialize 0x5F50C0 (GameConfig 319 × .1) and UpdateMove
// 0x5F52D0. Stick Y selects a direction, independent of walking and dash.
const SPEED=2.4, DEAD_ZONE=.25, REUSE=.5, EPS=1e-5;
// Unit vector toward the supporting wall in DQBW axes.
const WALL=[[0,-1],[-1,0],[0,1],[1,0]] as const;

/** Gimmick 64. Keep the narrow contact strip separate from the ordinary
 * collision solver. Only a loaded marker in the player's column or at an
 * exposed upper lip can start a grab. Invalidated grips resume gravity. */
export class LadderMotion {
  private readonly store:ChunkStore;
  private readonly blocks:BlockTable;
  private readonly radius:number;
  private readonly height:number;
  private grip?:LadderCell;
  private recentTop?:LadderCell;
  private cooldown=0;
  private inputSign=1;
  get direction():number|undefined {return this.grip?.dir;}

  constructor(config:EngineConfig,store:ChunkStore,blocks:BlockTable){
    this.store=store;
    this.blocks=blocks;
    this.radius=config.playerWidth/2;
    this.height=config.playerHeight;
  }

  reset():void {
    this.grip=undefined;
    this.recentTop=undefined;
    this.cooldown=0;
  }

  private release(v:Vector3):void {
    this.grip=undefined;
    this.cooldown=REUSE;
    v.y=0;
  }

  private rung(x:number,y:number,z:number):LadderCell|undefined {
    const part=this.store.parts.ladderAt(x,y,z);
    return part && this.store.getBlock(x,y,z)===255 ? part : undefined;
  }

  // Check the entire swept height and actual horizontal footprint. This
  // also catches thin panels and compound boxes above an otherwise empty
  // column. An unloaded chunk is never a valid dismount destination.
  private clear(x:number,z:number,bottom:number,top:number,bounds:WorldBounds|null):boolean {
    const r=this.radius, size=this.store.size;
    if(bounds && (x-r<bounds.minX || x+r>bounds.maxX || z-r<bounds.minZ || z+r>bounds.maxZ ||
      bottom<bounds.minY-EPS || top>bounds.maxY+EPS))return false;
    for(let iy=Math.floor(bottom+EPS);iy<top-EPS;iy++){
      for(let ix=Math.floor(x-r+EPS);ix<x+r-EPS;ix++)for(let iz=Math.floor(z-r+EPS);iz<z+r-EPS;iz++){
        if(!this.store.getChunk(Math.floor(ix/size),Math.floor(iy/size),Math.floor(iz/size)))return false;
        const faces=this.store.collisionFacesAt(ix,iy,iz,this.blocks);
        if(faces===true)return false;
        if(faces)for(const b of faces){
          if(b.minY<top-EPS && surfaceAt(b,x,z)>bottom+EPS && overlapsBodyXZ(b,x,z,r))return false;
        }
      }
    }
    return true;
  }

  private horizontal(p:Vector3,x:number,z:number,y:number,bounds:WorldBounds|null):boolean {
    const steps=Math.max(1,Math.ceil(Math.hypot(x-p.x,z-p.z)/this.radius));
    for(let i=1;i<=steps;i++){
      if(!this.clear(p.x+(x-p.x)*i/steps,p.z+(z-p.z)*i/steps,y,y+this.height,bounds))return false;
    }
    return true;
  }

  // LadderGimmick.GetCollisionShape 0x5EA630 uses a .4-deep strip next
  // to the wall. OnCollision 0x5EAE90 also accepts the cell one level
  // above. Skip tangential travel and require the intended approach.
  private contact(p:Vector3,wx:number,wz:number,above:boolean):LadderCell|undefined {
    const r=this.radius,y=Math.floor(p.y+EPS)-(above?1:0);
    const edge=above?r:0;
    for(let x=Math.floor(p.x-edge);x<=Math.floor(p.x+edge);x++){
      for(let z=Math.floor(p.z-edge);z<=Math.floor(p.z+edge);z++){
        const rung=this.rung(x,y,z);
        if(!rung)continue;
        const [dx,dz]=WALL[rung.dir];
        const along=(p.x-x-.5)*dx+(p.z-z-.5)*dz;
        const side=Math.abs((p.x-x-.5)*dz-(p.z-z-.5)*dx);
        const intent=(wx*dx+wz*dz)*(above?-1:1);
        if(intent<=0 || intent+EPS<Math.abs(wx*dz-wz*dx) || side>.5 ||
          along<.1-r-EPS || along>.5+r+EPS)continue;
        if(above && (p.y>=y+1.5 || this.rung(x,y+1,z)?.dir===rung.dir))continue;
        return rung;
      }
    }
  }

  private grab(p:Vector3,wx:number,wz:number,inputY:number,bounds:WorldBounds|null):boolean {
    const lower=this.contact(p,wx,wz,false);
    const rung=lower??this.contact(p,wx,wz,true);
    if(!rung)return false;
    // LadderController.Update 0x5E9410 places the hands at the centre
    // of the cell and the feet .3 above its base on first contact.
    const x=rung.x+.5,z=rung.z+.5,y=rung.y+.3;
    if(!this.horizontal(p,x,z,p.y,bounds) ||
      !this.clear(x,z,Math.min(y,p.y),Math.max(y,p.y)+this.height,bounds))return false;
    p.set(x,y,z);
    this.grip=rung;
    // Allow approaching a ledge with the camera looking out over it.
    // Continuing the same input should then descend rather than reverse.
    this.inputSign=(lower?1:-1)*Math.sign(inputY);
    return true;
  }

  private stand(p:Vector3,cell:LadderCell,bounds:WorldBounds|null):boolean {
    const [dx,dz]=WALL[cell.dir];
    const x=cell.x+dx,z=cell.z+dz,y=cell.y+1;
    // CanStandTop 0x5E7B80 permits a low obstruction strictly below .5.
    // A detached upper end has no safe ledge. Keep the grip until the
    // player descends or cancels instead of dropping into empty space.
    if(this.store.collisionHeightAt(x,y-1,z,this.blocks)<1-EPS)return false;
    const extra=this.store.collisionHeightAt(x,y,z,this.blocks);
    if(extra>=.5 || !this.clear(p.x,p.z,p.y,y+extra+this.height,bounds) ||
      !this.horizontal(p,x+.5,z+.5,y+extra,bounds))return false;
    p.set(x+.5,y+extra,z+.5);
    return true;
  }

  /** undefined delegates this tick to TerrainMotion. Otherwise the ladder
   * owns the position and the result indicates a supported dismount. */
  move(p:Vector3,v:Vector3,wx:number,wz:number,inputY:number,jump:boolean,dt:number,
    bounds:WorldBounds|null):boolean|undefined {
    this.cooldown=Math.max(0,this.cooldown-dt);
    if(jump || this.cooldown<=EPS)this.recentTop=undefined;
    if(this.grip && (jump || this.rung(this.grip.x,this.grip.y,this.grip.z)!==this.grip)){
      this.release(v);
      return undefined;
    }
    if(!this.grip){
      if(jump || Math.abs(inputY)<DEAD_ZONE || !(dt>0))return undefined;
      if(this.cooldown>EPS){
        // Turning straight back at the top would walk past the trigger
        // during the native half-second cooldown. Brake at the lip while
        // it expires, only for this same rung and an intact landing.
        const last=this.recentTop;
        if(last && v.y===0 && this.contact(p,wx,wz,true)===last){
          const [dx,dz]=WALL[last.dir];
          if(this.store.collisionHeightAt(last.x+dx,last.y,last.z+dz,this.blocks)>=1-EPS){
            v.set(0,0,0);
            return true;
          }
        }
        return undefined;
      }
      if(!this.grab(p,wx,wz,inputY,bounds))return undefined;
      v.set(0,0,0);
      return false;
    }
    v.set(0,0,0);
    const cell=this.grip;
    if(Math.abs(inputY)<DEAD_ZONE || !(dt>0))return false;
    const sign=Math.sign(inputY)*this.inputSign;
    const y=p.y+sign*SPEED*dt;
    if(sign>0 && y>=cell.y+.5-EPS && this.rung(cell.x,cell.y+1,cell.z)?.dir!==cell.dir){
      if(this.stand(p,cell,bounds)){
        this.release(v);
        this.recentTop=cell;
        return true;
      }
      return false;
    }
    const next=this.rung(cell.x,Math.floor(y+EPS),cell.z);
    const bottom=sign<0 && next?.dir!==cell.dir;
    const target=bottom?cell.y:y;
    if(!this.clear(p.x,p.z,Math.min(p.y,target),Math.max(p.y,target)+this.height,bounds))return false;
    if(bottom){
      p.y=target;
      this.release(v);
      return target===bounds?.minY || this.store.collisionHeightAt(cell.x,target-1,cell.z,this.blocks)>=1-EPS;
    }
    this.grip=next;
    p.y=target;
    v.y=sign*SPEED;
    return false;
  }
}
