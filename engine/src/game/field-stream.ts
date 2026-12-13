import type {ChapterMap,ChapterSite,SpawnMarker} from '../world/sources';
import {siteDistance} from './chapter-field';
import type {Cast} from './cast';
import type {BgPartRenderer} from './bgparts';

const anchor=(m:SpawnMarker)=>[m.x,m.y,m.z].join(',');

/** Collision is registered from the compact marker list once. Only nearby
 * actors, animations and prop meshes live in the scene. Never unload the
 * player's own replacement at an already harvested anchor. */
export class FieldStream {
  private active=new Set<ChapterSite>();
  private loading=new Map<ChapterSite,Promise<void>>();
  private asleep=new Set<string>();
  private wilderness=new Map<number,SpawnMarker[]>();
  private lastX=Infinity;
  private lastZ=Infinity;
  constructor(private map:ChapterMap,private cast:Cast,private art:BgPartRenderer,
    private harvested:ReadonlySet<string>,initial:ChapterSite|undefined,off:readonly string[]=[],
    private bodies?:(m:SpawnMarker,add:boolean)=>boolean){
    if(initial)this.active.add(initial);
    for(const key of off)this.asleep.add(key);
    if(initial)this.applyLights(initial);
  }
  private applyLights(site:ChapterSite){
    for(const m of site.markers)if(m.kind==='bgpart'){
      const key=anchor(m);
      if(this.asleep.delete(key))this.art.setLight(key,false);
    }
  }
  get offLights(){return [...new Set([...this.asleep,...this.art.offLights])];}
  load(site:ChapterSite):Promise<void>{
    if(this.active.has(site))return this.loading.get(site)??Promise.resolve();
    this.active.add(site);
    const parts=site.markers.filter(m=>m.kind==='bgpart'&&!this.harvested.has(anchor(m)));
    const job=Promise.all([this.art.renderMarkers(parts),this.cast.spawnRegion(site.markers)])
      .then(()=>this.applyLights(site)).finally(()=>this.loading.delete(site));
    this.loading.set(site,job);
    return job;
  }
  private updateWild(x:number,z:number){
    const {wild,scale,map}=this.map;
    if(!wild || !this.bodies)return;
    const cx=Math.floor(x/scale),cz=Math.floor(z/scale);
    for(const [index,markers] of this.wilderness){
      if(Math.abs(index%map.width-cx)<=3 && Math.abs(Math.floor(index/map.width)-cz)<=3)continue;
      this.cast.unloadRegion(markers);
      for(const m of markers)if(m.kind==='bgpart'&&!this.harvested.has(anchor(m))){
        if(this.bodies(m,false))this.art.removeAt(anchor(m));
      }
      this.wilderness.delete(index);
    }
    const parts:SpawnMarker[]=[],actors:SpawnMarker[]=[];
    for(let r=0;r<=2;r++)for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
      const a=cx+dx,b=cz+dz,index=a+b*map.width;
      if(a<0||b<0||a>=map.width||b>=map.height||this.wilderness.has(index))continue;
      const markers:SpawnMarker[]=[];
      for(const m of wild(a,b)){
        if(m.kind==='bgpart'){
          if(this.harvested.has(anchor(m))||!this.bodies(m,true))continue;
          parts.push(m);
        }else actors.push(m);
        markers.push(m);
      }
      this.wilderness.set(index,markers);
    }
    if(parts.length)void this.art.renderMarkers(parts).catch(e=>console.warn('[field] vegetation',e));
    if(actors.length)void this.cast.spawnRegion(actors).catch(e=>console.warn('[field] encounters',e));
  }
  update(x:number,z:number,force=false):void{
    if(!force && Math.abs(x-this.lastX)+Math.abs(z-this.lastZ)<4)return;
    this.lastX=x;this.lastZ=z;
    this.updateWild(x,z);
    const off=new Set(this.art.offLights);
    for(const site of this.active){
      if(this.loading.has(site)||siteDistance(site,x,z)<64)continue;
      this.active.delete(site);
      this.cast.unloadRegion(site.markers);
      for(const m of site.markers)if(m.kind==='bgpart'){
        const key=anchor(m);
        if(this.harvested.has(key))continue;
        if(off.has(key))this.asleep.add(key);
        this.art.removeAt(key);
      }
    }
    // Haze ends at 42. Keep one 16-block reserve for crossing back and
    // forth over a streaming boundary, not a whole second ring of sites.
    const near=this.map.sites.filter(s=>!this.active.has(s)&&siteDistance(s,x,z)<48);
    near.sort((a,b)=>siteDistance(a,x,z)-siteDistance(b,x,z));
    for(const s of near)void this.load(s).catch(e=>console.warn('[field]',s.level,e));
  }
}
