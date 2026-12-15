import {FIRE} from './melee-data';
import type {Point} from './monster-motion';
import type {BlockTable} from '../world/blocks';
import type {ChunkStore} from '../world/chunk-store';

const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(v,b));
const sq=(n:number)=>n*n;

/** ActionObject 444 travels horizontally at 30 cells/sec. Advance in short
 * segments so a delayed frame never steps over a wall or a small enemy.
 * On any death event (including expiry), 445 stays at the contact point. */
export class FireShot {
  readonly point:Point;
  time=0;
  exploded=false;
  get done(){return this.exploded&&this.time>=FIRE.duration-1e-7;}
  constructor(feet:Point,readonly face:Pick<Point,'x'|'z'>){
    this.point={x:feet.x+.25*face.x,y:feet.y+.75,z:feet.z+.25*face.z};
  }
  touches(body:Point&{height:number;radius:number}):boolean{
    const r=Math.min(body.height/2,body.radius);
    const p=this.point,y=clamp(p.y,body.y+r,body.y+body.height-r);
    return sq(p.x-body.x)+sq(p.z-body.z)+sq(p.y-y)<=sq(body.radius+(this.exploded?FIRE.explosion:FIRE.radius))+1e-7;
  }
  blocked(store:ChunkStore,blocks:BlockTable):boolean{
    const {x,y,z}=this.point,r=FIRE.radius;
    for(let i=Math.floor(x-r);i<=x+r;i++)for(let k=Math.floor(z-r);k<=z+r;k++){
      const flat=sq(clamp(x,i,i+1)-x)+sq(clamp(z,k,k+1)-z);
      if(flat>r*r)continue;
      for(let j=Math.floor(y-r);j<=y+r;j++){
        for(const span of store.collisionIntervalsAt(i,j,k,blocks,x,z))
          if(flat+sq(clamp(y,span.minY,span.maxY)-y)<=r*r)return true;
      }
    }
    return false;
  }
  tick(dt:number,collides:(point:Point)=>boolean){
    if(this.exploded){this.time+=dt;return;}
    let remaining=Math.min(dt,FIRE.time-this.time);
    while(remaining>1e-8){
      const step=Math.min(remaining,.05/FIRE.speed);
      this.point.x+=this.face.x*step*FIRE.speed;
      this.point.z+=this.face.z*step*FIRE.speed;
      this.time+=step;
      remaining-=step;
      dt-=step;
      if(this.time>=FIRE.time-1e-7||collides(this.point)){
        this.time=dt;
        this.exploded=true;
        break;
      }
    }
  }
}
