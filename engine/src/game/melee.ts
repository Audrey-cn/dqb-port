import {ACTIONS,BODIES,COMBOS,EFFECTS,ITEM_COMBO} from './melee-data.ts';
import type {PartBox} from '../world/part-collision';

type Point={x:number;y:number;z:number};
type Facing=Pick<Point,'x'|'z'>;
export type Direction=-1|0|1;
export type StrikeMode='normal'|'jump'|'charge';
export type Contact=(typeof EFFECTS)[keyof typeof EFFECTS] & {at:number};
export interface Attack {
  id:number;timeline:number;lock:number;move:number;armor:number;fire:number;buffer:number;end:number;effects:readonly Contact[];
}
function resolve(id:keyof typeof ACTIONS):Attack{
  const {events,...rest}=ACTIONS[id];
  return {id,...rest,effects:events.map(([at,e])=>({...EFFECTS[e],at}))};
}
const sets=Object.fromEntries(Object.entries(COMBOS).map(([id,c])=>[id,{
  normal:c.normal.map(resolve), jump:resolve(c.jump), charge:c.charge?resolve(c.charge):undefined,repeat:c.repeat,
}]));
export function meleeSet(item:number){
  return sets[ITEM_COMBO[item as keyof typeof ITEM_COMBO]??0];
}
export function actionFor(item:number,mode:StrikeMode,index=0):Attack|undefined{
  const set=meleeSet(item);
  return mode==='normal'?set.normal[index%set.normal.length]:set[mode];
}

type Actor=Point & {monsterId:number;flying?:boolean;frozen?:boolean;definition:{height:number;radius:number}};
/** BossHellCondor.BossActionDown.Update halves the collision pillar while
 * down. The render scale and floating offset remain unchanged. */
export function monsterBody(m:Actor) {
  const shape=BODIES[m.monsterId],scale=shape?.[0]??1;
  const size=m.monsterId===90&&m.frozen&&!m.flying?scale*.5:scale;
  return {x:m.x,y:m.y+(m.flying?2:(shape?.[1]??0)*scale),z:m.z,
    height:m.definition.height*size,radius:m.definition.radius*size};
}
const EPS=1e-5;
export type Volume=ReturnType<typeof attackVolume>;
/** Offset is in character space. FaceDirection is an explicit button state,
 * independent of camera pitch. The caller passes zero for a sword spin. */
export function attackVolume(fx:Contact,feet:Point,face:Facing,level:Direction){
  const [a,b,c]=fx.size,fan=fx.shape==='fan';
  const x=feet.x+fx.forward*face.x,y=feet.y+.1+fx.up+level,z=feet.z+fx.forward*face.z;
  const w=fx.shape==='box'?a/2:a,h=fan?c/2:fx.shape==='box'?b/2:a,d=fx.shape==='box'?c/2:a;
  return {x,y,z,w,h,d,face,shape:fx.shape,cos:fan?Math.cos(b*Math.PI/360):-1};
}
const sq=(x:number)=>x*x;
const nearest=(x:number,lo:number,hi:number)=>Math.max(lo,Math.min(x,hi));
const within=(v:Volume,x:number,z:number)=>x*v.face.x+z*v.face.z+EPS>=Math.hypot(x,z)*v.cos;

/** Player.getFrontBlockPos. Resolve eight compass directions in the
 * selected tile's local frame, including diagonals near a seam. */
export function frontCell(feet:Point,face:Facing,level:Direction,occupied=false) {
  const x=Math.floor(feet.x),y=Math.floor(feet.y+.5001)+level,z=Math.floor(feet.z);
  const angle=Math.round(Math.atan2(face.x,-face.z)/(Math.PI/4))*(Math.PI/4);
  const fx=Math.sin(angle),fz=-Math.cos(angle),dx=feet.x-x-.5,dz=feet.z-z-.5;
  const forward=dx*fx+dz*fz,right=-dx*fz+dz*fx;
  const sx=Math.round(fx),sz=Math.round(fz),diagonal=sx!==0&&sz!==0;
  if(occupied&&forward< -EPS&&(!diagonal||Math.abs(right)<=-forward+EPS))return {x,y,z};
  if(diagonal&&forward+EPS<Math.abs(right)){
    const alongX=right>EPS?sx===-sz:sx===sz;
    return {x:x+(alongX?sx:0),y,z:z+(alongX?0:sz)};
  }
  return {x:x+sx,y,z:z+sz};
}

/** Collision.IntersectPillarFan. Radius expands radial reach only. Test the
 * centre angle, including a coincident centre, and closed height intervals. */
export function intersectsBody(v:Volume,body:Point & {radius:number;height:number}){
  const dx=body.x-v.x,dz=body.z-v.z;
  if(body.y>v.y+v.h+EPS||body.y+body.height<v.y-v.h-EPS)return false;
  if(v.shape==='box')return sq(Math.max(0,Math.abs(dx)-v.w))+sq(Math.max(0,Math.abs(dz)-v.d))<=sq(body.radius+EPS);
  return dx*dx+dz*dz<=sq(v.w+body.radius+EPS)&&within(v,dx,dz);
}

/** A fan against a voxel, including grazes by either boundary ray.
 * All shipped terrain fans are convex or full circles. Use the nearest
 * point first, then test both boundary segments against the rectangle. */
export function intersectsBox(v:Volume,b:PartBox):boolean{
  const dy=nearest(v.y,b.minY,b.maxY)-v.y;
  if(Math.abs(dy)>v.h+EPS)return false;
  const x0=b.minX-v.x,x1=b.maxX-v.x,z0=b.minZ-v.z,z1=b.maxZ-v.z;
  const x=nearest(0,x0,x1),z=nearest(0,z0,z1);
  if(v.shape==='box')return Math.abs(x)<=v.w+EPS && Math.abs(z)<=v.d+EPS;
  if(x*x+z*z+(v.shape==='sphere'?dy*dy:0)>sq(v.w+EPS))return false;
  if(v.shape==='sphere'||v.cos<=-1||within(v,x,z))return true;
  // If the closest point is outside, an entering ray crosses a slab face.
  const s=Math.sqrt(1-v.cos*v.cos);
  for(const sign of [-1,1]){
    const dx=v.face.x*v.cos+v.face.z*s*sign,dz=v.face.z*v.cos-v.face.x*s*sign;
    let lo=0,hi=v.w;
    if(Math.abs(dx)<EPS){if(x0>EPS||x1< -EPS)continue;}
    else {lo=Math.max(lo,(dx>0?x0:x1)/dx);hi=Math.min(hi,(dx>0?x1:x0)/dx);}
    if(Math.abs(dz)<EPS){if(z0>EPS||z1< -EPS)continue;}
    else {lo=Math.max(lo,(dz>0?z0:z1)/dz);hi=Math.min(hi,(dz>0?z1:z0)/dz);}
    if(lo<=hi+EPS)return true;
  }
  return false;
}
export function cellsIn(v:Volume):Point[]{
  const hits:Point[]=[];
  for(let x=Math.floor(v.x-v.w);x<=v.x+v.w;x++)
    for(let z=Math.floor(v.z-v.d);z<=v.z+v.d;z++)
      for(let y=Math.floor(v.y-v.h+.0001);y<=v.y+v.h+.0001;y++){
        if(intersectsBox(v,{minX:x,minY:y,minZ:z,maxX:x+1,maxY:y+1,maxZ:z+1}))hits.push({x,y,z});
      }
  return hits;
}

type Intent={item:number;mode:StrikeMode;level:Direction;precise:boolean;target?:Point};
export type Strike=Intent & {action:Attack;index:number;time:number};
type Start=(s:Strike)=>void;
type Impact=(s:Strike,fx:Contact)=>void;
/** Only one queued input per authored reception window. A long-lived actor
 * volume can catch later arrivals. Terrain fires once, even at a low FPS. */
export class StrikeQueue {
  private active?:Strike;
  private pending?:Intent;
  private fired=new Set<Contact>();
  get current(){return this.active;}
  get busy(){return !!(this.active&&this.active.time<this.active.action.lock-EPS);}
  clear(){this.active=this.pending=undefined;this.fired.clear();}
  request(item:number,mode:StrikeMode,level:Direction,precise:boolean,target?:Point):boolean{
    const a=this.active;
    if(this.pending||!actionFor(item,mode))return false;
    if(a&&this.busy&&(a.mode!=='normal'||mode!=='normal'||a.time<a.action.buffer-EPS||a.time>a.action.end+EPS))return false;
    this.pending={item,mode,target,level:mode==='charge'&&actionFor(item,mode)?.timeline!==761?0:level,precise};
    return true;
  }
  private begin(start:Start){
    const p=this.pending!,a=this.active;
    const combo=p.mode==='normal'&&a?.mode==='normal'&&p.item===a.item&&a.time<=a.action.end+EPS;
    const index=combo?(a.index+1)%meleeSet(p.item).normal.length:0;
    this.pending=undefined;this.fired.clear();
    this.active={...p,action:actionFor(p.item,p.mode,index)!,time:0,index};
    start(this.active);
  }
  tick(dt:number,held:boolean,start:Start,impact:Impact,level?:Direction){
    if(this.pending&&!this.busy)this.begin(start);
    const a=this.active;
    if(!a||!dt)return;
    a.time+=dt;
    for(const fx of a.action.effects){
      if(a.time+EPS<fx.at)continue;
      if(this.fired.has(fx)&&a.time>=fx.at+fx.life-EPS)continue;
      this.fired.add(fx);
      impact(a,fx);
      if(this.active!==a)return;
    }
    if(this.busy)return;
    if(!this.pending&&held&&a.mode==='normal'&&!a.precise&&meleeSet(a.item).repeat){
      this.pending={item:a.item,mode:a.mode,level:level??a.level,precise:false};
    }
    if(this.pending)this.begin(start);
    else if(a.time>=a.action.end)this.active=undefined;
  }
}
