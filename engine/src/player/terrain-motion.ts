import type { Vector3 } from 'three/webgpu';
import type { EngineConfig } from '../core/config';
import type { BlockTable } from '../world/blocks';
import type { ChunkStore } from '../world/chunk-store';
import type { WorldBounds } from '../world/sources';
import { overlapsBodyXZ as overlaps, surfaceAt as top, type PartBox as Face } from '../world/part-collision';

type Climb = {x:number; y:number; z:number; dx:number; dz:number; rise:number; base:number};
const EPS=1e-5;
const FAN_OFFSET=0.01;
const distance = (n:number,min:number,max:number)=>Math.max(min-n,0,n-max);
/** Fixed-step character controller. Native dimensions, jump and climb settings
 * come from GameConfigAsset. The web solver uses a round footprint and a
 * local set of terrain planes, not Unity's general entity physics system. */
export class TerrainMotion {
  private readonly store:ChunkStore;
  private readonly blocks:BlockTable;
  private readonly cfg:EngineConfig;
  private readonly radius:number;
  private readonly faces:Face[]=[];
  private climb:Climb|null=null;
  private justLanded=false;
  private readonly minFanDot:number;
  lifted=false;
  bounds:WorldBounds|null=null;

  constructor(config:EngineConfig,store:ChunkStore,blocks:BlockTable) {
    this.cfg=config;
    this.store=store;
    this.blocks=blocks;
    this.radius=config.playerWidth*0.5;
    // Collision.IntersectAABBFan 0x3C1090 uses half of the full angle.
    this.minFanDot=Math.cos((config.autoClimb?.angle ?? 0)*Math.PI/360);
  }

  reset():void { this.climb=null; this.lifted=false; this.justLanded=false; }

  private supported(p:Vector3):boolean {
    return (this.bounds !== null && Math.abs(p.y-this.bounds.minY)<EPS) ||
      this.faces.some(s=>overlaps(s,p.x,p.z,this.radius) && Math.abs(top(s,p.x,p.z)-p.y)<EPS);
  }

  /** A block or part can disappear between the last landing and this input. */
  canJump(p:Vector3):boolean {
    if(this.climb)return false;
    this.collect(p,0,0,0);
    return this.supported(p);
  }

  /** Avoid snapping the projected shadow back to the cube under a slope
   * or behind a fractional step. Re-sample at the interpolated render pose. */
  shadowHeight(x:number,y:number,z:number):number {
    const bx=Math.floor(x),bz=Math.floor(z);
    for(let level=Math.floor(y+0.01);level>y-4;level--){
      const intervals=this.store.collisionIntervalsAt(bx,level,bz,this.blocks,x,z);
      for(let i=intervals.length-1;i>=0;i--){
        if(intervals[i].maxY<=y+0.01)return intervals[i].maxY;
      }
    }
    return y-3;
  }

  // Only loaded colliders participate. Include the entire swept vertical
  // interval, so a fall can never tunnel through a fractional surface.
  private collect(p:Vector3,dx:number,dy:number,dz:number):void {
    const f=this.faces, r=this.radius;
    f.length=0;
    const loY=Math.floor(p.y+Math.min(dy,-0.2)-EPS);
    const hiY=Math.floor(p.y+this.cfg.playerHeight+Math.max(dy,0.2)+EPS);
    const loX=Math.floor(p.x+Math.min(0,dx)-r),hiX=Math.floor(p.x+Math.max(0,dx)+r);
    const loZ=Math.floor(p.z+Math.min(0,dz)-r),hiZ=Math.floor(p.z+Math.max(0,dz)+r);
    for(let y=loY;y<=hiY;y++)for(let z=loZ;z<=hiZ;z++)for(let x=loX;x<=hiX;x++){
      const faces=this.store.collisionFacesAt(x,y,z,this.blocks);
      if(faces===true) f.push({minX:x,minY:y,minZ:z,maxX:x+1,maxY:y+1,maxZ:z+1});
      else if(faces) for(const box of faces) if(!f.includes(box)) f.push(box);
    }
  }

  /** A shape-20 stair is evaluated under the feet. The cube under the NEXT
   * stair must not create a vertical lip when the front of the body reaches
   * it before the centre. Only the contiguous high edge can be discounted. */
  private ramp(x:number,y:number,z:number,reach:number):Face|undefined {
    for(const s of this.faces){
      if(s.slope===undefined || x<s.minX || x>=s.maxX || z<s.minZ || z>=s.maxZ)continue;
      if(Math.abs(top(s,x,z)-y)<=reach+EPS) return s;
    }
  }

  /** On a side entry the toes reach the tread before the centre. A player
   * already lifted to that precise height can clear the adjoining riser
   * without discounting the same wall when standing below the stair. */
  private sideSupport(x:number,y:number,z:number,alongX:boolean):Face|undefined {
    for(const s of this.faces){
      if(s.slope===undefined || !!(s.slope&1)===alongX)continue;
      if(alongX ? z<s.minZ || z>s.maxZ : x<s.minX || x>s.maxX)continue;
      if(Math.abs(top(s,x,z)-y)<EPS && overlaps(s,x,z,this.radius))return s;
    }
  }

  private lip(s:Face,ramp:Face|undefined):boolean{
    if(!ramp || s===ramp || s.minY>ramp.maxY+EPS) return false;
    if(s.maxY>ramp.maxY+EPS && s.slope!==ramp.slope) return false;
    switch(ramp.slope){
      case 0:if(s.maxZ!==ramp.minZ)return false;break;
      case 1:if(s.maxX!==ramp.minX)return false;break;
      case 2:if(s.minZ!==ramp.maxZ)return false;break;
      case 3:if(s.minX!==ramp.maxX)return false;break;
      default:return false;
    }
    // A round footprint can straddle two lanes. The next riser and its
    // base form one edge across those lanes *only* if both lanes have a
    // matching slope directly under the feet. Never waive a wall beside a
    // lone stair, an opposing stair, or anything above the landing.
    const x=ramp.slope&1 ? ramp.minX : s.minX;
    const z=ramp.slope&1 ? s.minZ : ramp.minZ;
    if(x===ramp.minX && z===ramp.minZ)return true;
    return this.faces.some(f=>f.slope===ramp.slope && f.minY===ramp.minY && f.minX===x && f.minZ===z);
  }

  /** Resolve only newly crossed boundaries. An existing penetration from a
   * save or streamed model must never push the player backwards a full tile. */
  private sweep(p:Vector3,dx:number,dz:number):void{
    const alongX=dx!==0,step=alongX?dx:dz;
    if(!step)return;
    const r=this.radius;
    const start=alongX?p.x:p.z;
    let end=start+step;
    const x=p.x+dx,z=p.z+dz;
    const ramp=this.ramp(x,p.y,z,Math.abs(dx)+Math.abs(dz)+0.1) ?? this.sideSupport(x,p.y,z,alongX);
    const feet=ramp ? top(ramp,x,z) : p.y;
    for(const s of this.faces) {
      if(s.minY>=feet+this.cfg.playerHeight-EPS || top(s,x,z)<=feet+EPS || this.lip(s,ramp))continue;
      const d=alongX?distance(p.z,s.minZ,s.maxZ):distance(p.x,s.minX,s.maxX);
      if(d>=r-EPS)continue;
      const span=Math.sqrt(Math.max(0,r*r-d*d));
      const near=(alongX?s.minX:s.minZ)-span, far=(alongX?s.maxX:s.maxZ)+span;
      if(step>0 && start<=near+EPS)end=Math.min(end,near);
      if(step<0 && start>=far-EPS)end=Math.max(end,far);
    }
    if(alongX)p.x=end;else p.z=end;
  }

  private stepHeight(c:Climb,p:Vector3,autoClimb:boolean,dx:number,dz:number):number{
    const {store,blocks}=this;
    const faces=store.collisionFacesAt(c.x,c.y,c.z,blocks);
    if(!faces)return 0;
    if(faces===true){
      const id=store.getBlock(c.x,c.y,c.z);
      // Compare against the launch surface, not the partially raised feet.
      // A half-height approach remains usable with full-block climbing off.
      // CollisionAtFan 0x7BC600 selects raw ids below 0xf9 for mask 0x10000.
      if(id===18 || id>=249 || (!autoClimb && c.y+1-c.base>0.5+EPS))return 0;
      // IsSlopeBlockDir allows an aligned stair directly above the cube.
      // Use walking bearing for the avatar's facing in free movement.
      const slope=store.slopeAt(c.x,c.y+1,c.z);
      if(slope!==undefined){
        const forward=slope===0?-dz:slope===1?-dx:slope===2?dz:dx;
        if(forward<Math.hypot(dx,dz)*Math.SQRT1_2-1e-10)return 0;
      }
    }
    // A side entry meets a ramp at the contact point, while boxes may
    // start above the floor. Only step onto a surface connected to the
    // base. Never climb an overhead branch or ignore it as headroom.
    const spans=store.collisionIntervalsAt(c.x,c.y,c.z,blocks,p.x,p.z);
    if(!spans.length || spans[0].minY>c.y+EPS)return 0;
    const height=spans[0].maxY-c.y;
    if(faces!==true && height>0.5+EPS && store.slopeAt(c.x,c.y,c.z)===undefined)return 0;
    const headY=spans[0].maxY+this.cfg.playerHeight-EPS;
    if(spans.length>1 && spans[1].minY<headY)return 0;
    for(let y=c.y+1;y<headY;y++){
      if(store.collisionIntervalsAt(c.x,y,c.z,blocks,p.x,p.z).some(i=>i.minY<headY))return 0;
    }
    return height;
  }

  // Native checkAutoClimb probes again on every tick. Continuing just
  // because the next input is roughly forward can lift a foot over a void.
  private targetsStep(c:Climb,p:Vector3,dx:number,dz:number):boolean {
    const cfg=this.cfg.autoClimb;
    const length=Math.hypot(dx,dz);
    if(!cfg || !length)return false;
    const toward=(c.dx*dx+c.dz*dz)/length;
    if(toward<=0)return false;
    const along=(c.dx ? dz : dx)/length;
    // The fan begins a centimetre ahead. On the near face of this
    // neighbour, clip the available segment by the probe radius, then
    // choose the point closest in angle to the movement direction.
    const gap=(c.dx ? (c.dx>0 ? c.x-p.x : p.x-c.x-1) : (c.dz>0 ? c.z-p.z : p.z-c.z-1))
      - FAN_OFFSET*toward;
    if(gap<0 || gap>cfg.reach)return false;
    const side=(c.dx ? p.z-c.z : p.x-c.x)+FAN_OFFSET*along;
    const radius=Math.sqrt(Math.max(0,cfg.reach*cfg.reach-gap*gap));
    const low=Math.max(-side,-radius), high=Math.min(1-side,radius);
    if(low>high)return false;
    const tangent=Math.min(high, Math.max(low,gap*along/toward));
    return gap*toward+tangent*along>=Math.hypot(gap,tangent)*this.minFanDot-1e-10;
  }

  // The ordinary broad phase only scans one tick of vertical motion.
  // Test the full rise over the round footprint before spending any lift.
  private headroom(p:Vector3,delta:number,px:number,pz:number):boolean {
    const head=p.y+this.cfg.playerHeight, limit=head+delta;
    if(this.bounds && limit>this.bounds.maxY+EPS)return false;
    const r=this.radius;
    for(let y=Math.floor(head);y<limit-EPS;y++){
      for(let x=Math.floor(px-r);x<px+r;x++)for(let z=Math.floor(pz-r);z<pz+r;z++){
        const faces=this.store.collisionFacesAt(x,y,z,this.blocks);
        if(faces===true){
          if(Math.hypot(distance(px,x,x+1),distance(pz,z,z+1))<r-EPS)return false;
        } else if(faces)for(const s of faces){
          if(s.minY<limit-EPS && top(s,px,pz)>head+EPS && overlaps(s,px,pz,r))return false;
        }
      }
    }
    return true;
  }

  // Project the same footprint to the leading edge. A low block just
  // beside the destination can still overlap the head on a narrow ledge.
  private stepClear(c:Climb,p:Vector3,delta:number,dx:number,dz:number):boolean {
    if(delta< -EPS || !this.headroom(p,delta,p.x,p.z))return false;
    // targetsStep has already checked the component toward this face.
    const t=c.dx ? (c.x+(c.dx<0?1:0)-p.x)/dx : (c.z+(c.dz<0?1:0)-p.z)/dz;
    return this.headroom(p,delta,p.x+dx*t,p.z+dz*t);
  }

  private findStep(p:Vector3,dx:number,dz:number,strength:number,lift:number,autoClimb:boolean):Climb|null{
    const cfg=this.cfg.autoClimb;
    if(!cfg || strength<cfg.input)return null;
    if(!dx && !dz)return null;
    const x=Math.floor(p.x),y=Math.floor(p.y+EPS),z=Math.floor(p.z);
    if(this.store.slopeAt(x,y,z)!==undefined)return null;
    // A half-height box is a valid launch surface. Avoid rounding the
    // foot up into the next voxel or treating an interrupted lift as one.
    if(p.y>y+EPS && !this.store.collisionIntervalsAt(x,y,z,this.blocks,p.x,p.z)
      .some(i=>Math.abs(i.maxY-p.y)<=EPS))return null;
    // Both orthogonal neighbours can intersect the sector near a corner.
    // The native resolver visits smaller X first. Never admit a diagonal.
    for(let i=0;i<2;i++){
      const alongX=i===(dx<0?0:1);
      const nx=alongX?Math.sign(dx):0, nz=alongX?0:Math.sign(dz);
      if(!nx && !nz)continue;
      const candidate={x:x+nx,y,z:z+nz,dx:nx,dz:nz,rise:0,base:p.y};
      if(!this.targetsStep(candidate,p,dx,dz))continue;
      candidate.rise=this.stepHeight(candidate,p,autoClimb,dx,dz);
      const delta=y+candidate.rise-p.y;
      if(delta<=EPS || delta>cfg.height)continue;
      // Do not finish a narrow step while the feet are still over empty space.
      const gap=nx?(nx>0?x+1-p.x:p.x-x):(nz>0?z+1-p.z:p.z-z);
      if(gap>this.radius+Math.abs(alongX?dx:dz)*delta/lift)continue;
      if(this.supported(p) && this.stepClear(candidate,p,delta,dx,dz))return candidate;
    }
    return null;
  }

  /** Returns true while a continuous support or an auto-step carries the
   * feet. The slope component is not a jump or an audio landing event. */
  move(p:Vector3,v:Vector3,grounded:boolean,dt:number,strength:number,sprint:boolean,autoClimb=true):boolean{
    this.lifted=false;
    if(!(dt>0))return grounded;
    const cfg=this.cfg, dx=v.x*dt,dz=v.z*dt;
    const justLanded=this.justLanded;
    this.justLanded=false;
    const travel=Math.hypot(dx,dz);
    const before=p.y, oldX=p.x,oldZ=p.z;
    const next=Math.max(-(cfg.terminalVelocity??Infinity),v.y-cfg.gravity*dt);
    const dy=(v.y+next)*0.5*dt;
    this.collect(p,dx,dy,dz);
    const rule=cfg.autoClimb;
    // DefaultState.checkDownBlock probes ahead by the collision radius
    // and checks the two cells below. Full keyboard input is unaffected.
    if(rule && grounded && strength<rule.cliffInput && travel>0.001 && !this.climb){
      const x=Math.floor(p.x+dx*(1+this.radius/travel)),z=Math.floor(p.z+dz*(1+this.radius/travel));
      const y=Math.floor(p.y+0.49);
      if(!this.store.isSolidAt(x,y-1,z,this.blocks) && !this.store.isSolidAt(x,y-2,z,this.blocks) &&
          this.faces.some(s=>overlaps(s,p.x,p.z,this.radius) && Math.abs(top(s,p.x,p.z)-before)<EPS)){
        v.set(0,0,0);return true;
      }
    }
    const lift=rule ? rule.height/rule.seconds*dt*strength*(sprint?rule.dashRate:1) : 0;
    if(this.climb){
      const rise=this.stepHeight(this.climb,p,autoClimb,dx,dz);
      if(!grounded || strength<(rule?.input??1) ||
        !this.targetsStep(this.climb,p,dx,dz) || !rise || rise>(rule?.height??0) ||
        !this.stepClear(this.climb,p,this.climb.y+rise-p.y,dx,dz)) this.climb=null;
      else this.climb.rise=rise;
    }
    if(!this.climb && grounded && !justLanded && dy<=0)this.climb=this.findStep(p,dx,dz,strength,lift,autoClimb);
    if(this.climb && rule){
      p.y=Math.min(this.climb.y+this.climb.rise,p.y+lift);
      this.lifted=p.y>before;
    }
    this.sweep(p,dx,0);
    this.sweep(p,0,dz);
    const previousRamp=this.ramp(oldX,before,oldZ,grounded ? EPS : travel);
    // A descending foot may be close enough to the *next* tile's raised
    // base to hit it first. Include the radius when finding the underlying
    // plane, but require the old foot to have been above that plane.
    const active=this.ramp(p.x,p.y,p.z,Math.max(-dy,0)+travel+(grounded ? EPS : this.radius));
    let floor=-Infinity, ceiling=Infinity, landing=false;
    for(const s of this.faces){
      if(!overlaps(s,p.x,p.z,this.radius) || this.lip(s,active))continue;
      const surface=top(s,p.x,p.z);
      // A sprint jump can meet an ascending plane before the jump apex.
      // Compare foot and surface at both endpoints in relative motion;
      // testing only the sign of world-space vertical velocity tunnels.
      const incline=s===active || s===previousRamp;
      const crosses=incline && !grounded && surface>=before+dy-EPS &&
        surface<=before+travel+EPS && (top(s,oldX,oldZ)<=before+EPS ||
          (previousRamp && this.lip(s,previousRamp) && top(previousRamp,oldX,oldZ)<=before+EPS));
      if(crosses)landing=true;
      if(surface<=p.y+EPS || crosses || (incline && grounded && surface<=p.y+travel+EPS)) {
        floor=Math.max(floor,surface);
      }else if(s.minY>=before+cfg.playerHeight-EPS){
        ceiling=Math.min(ceiling,s.minY-cfg.playerHeight);
      }
    }
    if(this.climb && p.y>=this.climb.y+this.climb.rise-EPS && floor>=p.y-EPS)this.climb=null;
    if(this.climb && (p.y>ceiling+EPS ||
      Math.abs(this.climb.dx?p.z-this.climb.z-0.5:p.x-this.climb.x-0.5)>0.5+this.radius)){
      this.climb=null;
      p.y=before;
    }
    v.x=(p.x-oldX)/dt; v.z=(p.z-oldZ)/dt;
    if(this.climb){ v.y=0; return true; }
    const follow=grounded && (active || previousRamp) ? travel+EPS : EPS;
    if(landing || (dy<=0 && floor>=p.y+Math.min(dy,-follow))){
      if(floor>ceiling+EPS) {
        p.set(oldX,before,oldZ);
        v.x=v.z=0;
      } else p.y=floor;
      // InitializeCollisionWork 0x60E900 snapshots the preceding airborne
      // state, and checkAutoClimb rejects the first tick after landing.
      this.justLanded=!grounded && v.y<0;
      v.y=0;
      return true;
    }
    p.y=Math.min(p.y+dy,ceiling);
    v.y=p.y>=ceiling-EPS?Math.min(0,next):next;
    return false;
  }
}
