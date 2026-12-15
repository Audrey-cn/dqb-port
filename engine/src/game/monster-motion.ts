import type { BlockTable } from '../world/blocks';
import { chunkCoord, type ChunkStore } from '../world/chunk-store';

export interface Point { x:number; y:number; z:number; }
interface Walker extends Point {
  definition:{height:number;radius:number;runSpeed:number};
  flying?:boolean;
  event?:string;
}
interface Path { points:Point[]; ttl:number; goal?:Point; }
const EPS=.001;
const neighbours=[[1,0],[0,1],[-1,0],[0,-1]];

/** Shared geometry for incoming and outgoing hits. Probe the same occupied
 * intervals as player collision, including ramps and open/closed door boxes. */
export class MonsterMotion {
  private readonly routes=new WeakMap<Walker,Path>();
  constructor(private readonly store:ChunkStore, private readonly blocks:BlockTable) {}

  private loaded(x:number,y:number,z:number):boolean {
    const size=this.store.size;
    return !!this.store.getChunk(chunkCoord(Math.floor(x),size),chunkCoord(Math.floor(y),size),chunkCoord(Math.floor(z),size));
  }

  visible(actor:Walker,player:Point,ranged=false):boolean {
    const top=actor.y+(actor.flying?2:0);
    if (!ranged && (player.y>top+Math.max(1.25,actor.definition.height) || top>player.y+1.25)) return false;
    const eye=player.y+1.1;
    return this.unobstructed({x:player.x,y:eye,z:player.z},
      {x:actor.x,y:top+Math.min(1.1,actor.definition.height*.7),z:actor.z});
  }

  unobstructed(start:Point,end:Point):boolean {
    const dx=end.x-start.x,dy=end.y-start.y,dz=end.z-start.z;
    const n=Math.max(1,Math.ceil(Math.hypot(dx,dy,dz)*12));
    for (let i=0;i<=n;i++) {
      const x=start.x+dx*i/n, y=start.y+dy*i/n, z=start.z+dz*i/n;
      if (!this.loaded(x,y,z) || this.store.isSolidPoint(x,y,z,this.blocks)) return false;
    }
    return true;
  }

  /** Highest supporting face within one uphill step. Half-steps and narrow
   * BGParts use their actual collision boxes. Do not fall into unloaded cells. */
  floor(actor:Walker,x:number,y:number,z:number,drop=4):number|undefined {
    const width=Math.min(.36,Math.max(.1,actor.definition.radius*.8));
    const height=Math.min(2,Math.max(.5,actor.definition.height));
    const samples=[[x,z],[x-width,z],[x+width,z],[x,z-width],[x,z+width]];
    let floor=-Infinity;
    for (const [sx,sz] of samples) {
      const cx=Math.floor(sx),cz=Math.floor(sz);
      for (let iy=Math.floor(y+1-EPS);iy>=Math.max(0,Math.floor(Math.max(y-drop,floor)-EPS));iy--) {
        if (!this.loaded(cx,iy,cz)) continue;
        const faces=this.store.collisionIntervalsAt(cx,iy,cz,this.blocks,sx,sz);
        if (!faces.length) continue;
        const surface=faces[faces.length-1].maxY;
        if (surface<=y+1+EPS && surface>=y-drop-EPS) floor=Math.max(floor,surface);
        break;
      }
    }
    if (!Number.isFinite(floor)) return;
    for (const [sx,sz] of samples) {
      for (let iy=Math.floor(floor+EPS);iy<floor+height-EPS;iy++) {
        const faces=this.store.collisionIntervalsAt(Math.floor(sx),iy,Math.floor(sz),this.blocks,sx,sz);
        if (faces.some(p=>p.maxY>floor+EPS && p.minY<floor+height-EPS)) return;
      }
    }
    return floor;
  }

  /** Bounded, short-lived route only on contact with a wall. Keep ordinary
   * field actors cheap. Scripted waves can detour around longer town walls. */
  private detour(actor:Walker,player:Point):Point[] {
    type Node=Point & {parent?:Node;cost:number;score:number};
    const first:Node={x:Math.floor(actor.x)+.5,y:actor.y,z:Math.floor(actor.z)+.5,cost:0,score:0};
    const open=[first];
    const visited=new Set([first.x+','+first.z]);
    const limit=actor.event ? 430 : 72;
    let best=first;
    const dist=(p:Point)=>Math.hypot(p.x-player.x,p.z-player.z,p.y-player.y);
    for (let i=0;i<limit && open.length;i++) {
      let j=0;
      for (let k=1;k<open.length;k++) if (open[k].score<open[j].score) j=k;
      const cur=open.splice(j,1)[0];
      if (dist(cur)<dist(best)) best=cur;
      if (dist(cur)<1.1) break;
      for (const [dx,dz] of neighbours) {
        const x=cur.x+dx,z=cur.z+dz,key=x+','+z;
        if (visited.has(key)) continue;
        // A closed door or narrow rail can occupy only the seam. Testing
        // centre cells alone would plan an impossible route through it.
        let y:number|undefined=cur.y;
        for(let i=1;i<=4;i++) {
          y=this.floor(actor,cur.x+dx*i*.25,y,cur.z+dz*i*.25);
          if (y===undefined) break;
        }
        if (y===undefined) continue;
        visited.add(key);
        const cost=cur.cost+1;
        open.push({x,y,z,parent:cur,cost,score:cost+1.3*dist({x,y,z})});
      }
    }
    const points:Point[]=[];
    if (best===first) return points;
    for (let p:Node|undefined=best;p;p=p.parent) points.push({x:p.x,y:p.y,z:p.z});
    return points.reverse();
  }

  /** Authored wave rings can intersect an enclosed ruin or the wrong
   * side of a cliff. Reject those tiles before spawning an objective. */
  approach(actor:Walker,player:Point):Point[]|undefined {
    const floor=this.floor(actor,actor.x,actor.y,actor.z);
    if (floor===undefined || Math.abs(floor-actor.y)>.99) return;
    const route=this.detour(actor,player);
    const end=route.at(-1);
    return end && Math.hypot(end.x-player.x,end.y-player.y,end.z-player.z)<1.1?route:undefined;
  }

  follow(actor:Walker,route:Point[]):void {
    this.routes.set(actor,{points:route,goal:route.at(-1),ttl:route.length/Math.max(1,actor.definition.runSpeed)+3});
  }

  /** Re-evaluate support even while idle. A mined floor must let the
   * monster descend. Waiting for terrain never gives it an airborne hit. */
  settle(actor:Walker,dt:number):boolean {
    const y=this.floor(actor,actor.x,actor.y,actor.z,Math.max(4,actor.y));
    if (y===undefined) return false;
    actor.y=Math.max(y,actor.y-dt*10);
    return actor.y<=y+EPS;
  }

  move(actor:Walker,player:Point,dt:number):boolean {
    const previous=this.routes.get(actor);
    if (previous && ((previous.ttl-=dt)<=0 || (previous.goal &&
      Math.hypot(previous.goal.x-player.x,previous.goal.z-player.z)>2.5))) this.routes.delete(actor);
    let route=this.routes.get(actor);
    if (route && !route.points.length) return false;
    let budget=Math.min(1,dt*actor.definition.runSpeed);
    let moved=false;
    while (budget>EPS) {
      const target=route?.points[0] ?? player;
      const dx=target.x-actor.x,dz=target.z-actor.z,length=Math.hypot(dx,dz);
      if (length<EPS) {
        if (!route?.points.length) break;
        route.points.shift();
        if (!route.points.length) {this.routes.delete(actor);break;}
        continue;
      }
      const step=Math.min(.12,budget,length);
      const x=actor.x+dx*step/length,z=actor.z+dz*step/length;
      const y=this.floor(actor,x,actor.y,z);
      if (y===undefined) {
        if (!route) {
          route={points:this.detour(actor,player),ttl:2.4};
          if (!route.points.length) route.ttl=.6;
          this.routes.set(actor,route);
        } else { route.points=[];route.ttl=.45; }
        break;
      }
      actor.x=x; actor.z=z;
      actor.y=Math.max(actor.y,y);
      budget-=step;
      moved=true;
    }
    return moved;
  }
}
