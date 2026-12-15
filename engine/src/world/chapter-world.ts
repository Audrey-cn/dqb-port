import type { RealDiorama, SpawnRecord } from '../assets/world-format';
import { bgPartFootprint } from '../game/bgpart-geometry';
import { parseStageTable } from '../game/stages';
import { seaSurfaceHeight } from '../render/sea-surface';
import { parseBiomemapSet, parseBiomeTable } from './biomes';
import { CHAPTER_SCALE, localIndex, planChapter, type SiteLayout } from './chapter-layout';
import { createRealLevelSource } from './real-level';
import type { ChapterMap, ChapterSite, SpawnMarker, WorldSource, WorldSourceRequest, WorldSpawn } from './sources';
import { OCEAN_SURFACE_Y, parseCaveRoutes, WORLD_HEIGHT } from './terrain-real';
import { ScaledTerrain } from './terrain-scaled';
import {createMinerals} from './field-minerals';
import { createScatter } from './chapter-wild';

const C=CHAPTER_SCALE, H=WORLD_HEIGHT;

/** Surface treatment from DioramaBlockJob.generate (0x47B810). The polygonal
 * sea in the web client sits outside the generated cells. Shift only above
 * bedrock. The authored silhouette, including air behind the first non-air
 * byte and liquid under an anchor, is authoritative inside the stamp. */
function applyStamp(column: Uint16Array, x:number, z:number, layout:SiteLayout, terrain:ScaledTerrain) {
  const {bounds:b,origin,raw,margin,cave}=layout;
  const dx=Math.max(b.minX-x,0,x-b.maxX+1), dz=Math.max(b.minZ-z,0,z-b.maxZ+1);
  if(dx*dx+dz*dz>margin*margin)return;
  const ground=origin.y+raw.groundHeight;
  if(!cave){
    let top=H;
    while(top>0&&(!column[top-1]||column[top-1]>=249))top--;
    if(top===0){column[0]=1;column[1]=layout.fill;top=2;}
    let target=ground;
    if(dx||dz){
      const distance=Math.hypot(dx,dz),dh=Math.abs(top-ground);
      const n=terrain.perlin.noise2ForId(13,x+100*distance,z+150*distance);
      const t=dh?Math.min(margin,Math.max(0,(n-.5+distance)*(dh+1)/dh)):0;
      target+=Math.trunc((top-ground)*t/margin);
    }
    const shift=target-top;
    if(shift>0){
      column.copyWithin(1+shift,1,top);
      column.fill(layout.fill,1,1+shift);
    }else if(shift<0){
      column.copyWithin(1,1-shift,top);
      column.fill(0,target,top);
    }
  }
  if(dx||dz)return;
  const offset=localIndex(layout,x,z),stride=raw.sizeX*raw.sizeZ;
  let start=0;
  while(start<raw.sizeY&&!raw.cells[offset+stride*start])start++;
  // Don't erase a whole mountain above a small underground room. Expose
  // authored air pockets in the room and supply support under a bare floor.
  if(cave){
    if(start===raw.sizeY)return;
    const floor=Math.min(ground,origin.y+start)-1;
    if(floor>0&&!column[floor])column[floor]=layout.fill;
  }
  for(let y=start;y<raw.sizeY;y++){
    const id=raw.cells[offset+y*stride];
    column[origin.y+y]=id>248&&id!==255?0:id;
  }
}

function worldMarkers(layout:SiteLayout):SpawnMarker[]{
  const markers:SpawnMarker[]=[];
  const {id:dioramaId,level,turn,raw}=layout;
  function add(kind:SpawnMarker['kind'],record:SpawnRecord){
    const point=layout.toWorld(record.x+.5,record.y,record.z+.5);
    markers.push({kind,level,turn,dioramaId,x:Math.floor(point.x),y:point.y,z:Math.floor(point.z),
      id:record.id,dir:(record.dir-turn)&3});
  }
  for(const p of raw.npcs)add('npc',p);
  for(const p of raw.monsters)add('monster',p);
  for(const p of raw.bgParts){
    if(p.x<raw.sizeX&&p.y<raw.sizeY&&p.z<raw.sizeZ)add('bgpart',p);
  }
  return markers;
}

function populate(
  layout:SiteLayout,request:WorldSourceRequest,columnAt:(x:number,z:number)=>Uint16Array,
):ChapterSite{
  const {raw,margin,cave,fill,...site}=layout;
  const {turn,toWorld,origin,bounds}=site;
  const markers=worldMarkers(layout);
  const {blockTable,config,bgParts}=request;
  const blocked=new Set<number>();
  const key=(x:number,y:number,z:number)=>(x*2048+z)*64+y;
  for(const p of markers){
    if(p.kind==='bgpart'){
      const part=bgParts?.get(p.id);
      const cells=part?bgPartFootprint(p,part.cell,p.dir).cells:[p];
      for(const c of cells)blocked.add(key(c.x,c.y,c.z));
    }else if(p.kind==='monster'||(p.id>20&&(p.id<33||p.id>49))){
      const r=p.kind==='monster'?1:0;
      for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++)for(let h=-1;h<3;h++)blocked.add(key(p.x+i,p.y+h,p.z+j));
    }
  }
  const local=createRealLevelSource(raw,site.level,config.chunkSize,bgParts,blockTable).spawn;
  const preferred=toWorld(local.x,local.y,local.z);
  const yaw=local.yaw-turn*Math.PI/2;
  const find=(px:number,py:number,pz:number,above:boolean):WorldSpawn=>{
    const x0=Math.floor(px),z0=Math.floor(pz);
    const limit=Math.max(bounds.maxX-origin.x,bounds.maxZ-origin.z)+6;
    for(let r=0;r<=limit;r++){
      for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){
        if(Math.max(Math.abs(i),Math.abs(j))!==r)continue;
        const x=x0+i,z=z0+j;
        if(x<0||z<0||x>=1536||z>=1536)continue;
        const col=columnAt(x,z);
        let y=H;
        while(y&&!col[y-1])y--;
        if(!above&&!r)y=py;
        if(y<1||y>H-2||!blockTable.isSolid(col[y-1])||blockTable.isFluid(col[y-1])||
          col[y-1]===255||col[y]||col[y+1]||blocked.has(key(x,y,z))||blocked.has(key(x,y+1,z)))continue;
        return {x:x+.5,y,z:z+.5,yaw,pitch:local.pitch,mode:'walk'};
      }
    }
    throw Error('chapter: no safe entrance for '+site.level);
  };
  const spawn=find(preferred.x,preferred.y,preferred.z,false);
  const exit=site.id===7&&markers.find(p=>p.kind==='npc'&&p.id===8);
  const surface=exit?{...find(exit.x+.5,exit.y,exit.z+.5,false),yaw:exit.dir*Math.PI/2}:
    find(spawn.x,spawn.y,spawn.z,true);
  return {...site,markers,spawn,surface};
}

/** The same chunk provider serves the main play path, map previews and tests.
 * An absent chapter result means a cinematic or battle set which has its own
 * standalone world. A missing asset of the actual stage is always an error. */
export async function createChapterSource(request:WorldSourceRequest):Promise<WorldSource|undefined>{
  const {registry,level,stage=1,config,chapterSeed:seed}=request;
  if(seed===undefined||!level||stage<1||stage>5)return;
  const rows=request.islandDioramas??parseStageTable(await registry.table('stages_all')).get(stage)?.dioramas;
  if(!rows?.some(r=>r.level===level))return;
  const [mapsRaw,biomesRaw,cavesRaw,outdoorRaw]=await Promise.all([
    registry.table('biomemaps'),registry.table('biomes'),registry.table('cave_routes'),registry.table('monsters'),
  ]);
  const map=parseBiomemapSet(mapsRaw).get(stage);
  if(!map)throw Error('chapter: missing biomemap '+stage);
  const names=new Set<string>();
  for(const row of rows){
    if(!row.level||!row.levelPresent)continue;
    const {x,z}=row.fixed;
    if(x>=0&&z>=0&&!map.flags[x+map.width*z])continue;
    names.add(row.level);
  }
  if(!names.has(level))return;
  const biomes=parseBiomeTable(biomesRaw);
  const terrain=new ScaledTerrain(map,biomes,{seed,seaLevel:config.world.seaLevel,scale:C,
    chunkSize:config.chunkSize,caveRoutes:parseCaveRoutes(cavesRaw,stage)});
  const levels=new Map<string,RealDiorama>();
  await Promise.all(Array.from(names,async name=>{
    const data=await registry.world('world:'+name);
    if(data.format!=='real')throw Error('chapter: not a diorama '+name);
    levels.set(name,data.diorama);
  }));
  const layouts=planChapter(map,biomes,terrain,seed,rows,levels);
  if(!layouts.some(l=>l.level===level))return;
  const width=map.width*C,depth=map.height*C;
  const byCell=new Map<number,SiteLayout>();
  for(const s of layouts)for(let j=0;j<s.span;j++)for(let i=0;i<s.span;i++){
    byCell.set(s.cellX+i+(s.cellZ+j)*map.width,s);
  }
  const cell=(x:number,z:number)=>Math.floor(x/C)+Math.floor(z/C)*map.width;
  const columnAt=(x:number,z:number)=>{
    const column=terrain.columnAt(x,z);
    for(let y=1;y<H;y++)if(column[y]&&terrain.isCaveAir(x,y,z))column[y]=0;
    const stamp=byCell.get(cell(x,z));
    if(stamp)applyStamp(column,x,z,stamp,terrain);
    return column;
  };
  const sites=layouts.map(s=>populate(s,request,columnAt));
  const byId=new Map(sites.map(s=>[s.id,s]));
  const chapterMap:ChapterMap={
    seed,map,scale:C,sites,
    biomeLabel:id=>biomes.get(id)?.label??undefined,
    site:name=>sites.find(s=>s.level===name),
    at(x,z){
      if(x<0||x>=width||z<0||z>=depth)return;
      const s=byCell.get(cell(x,z));
      return s?byId.get(s.id):undefined;
    },
  };
  const start=chapterMap.site(level)!;
  const regions=sites.flatMap(s=>s.indestructible?[s.indestructible]:[]);
  const size=config.chunkSize,area=size*size,volume=area*size;
  const verticalChunks=Math.ceil(H/size),chunksX=Math.ceil(width/size),chunksZ=Math.ceil(depth/size);
  // Neighbour rebuilds and the two Y chunks share the same generated columns.
  // Return copies because a caller can edit the loaded chunk before eviction.
  const minerals=createMinerals(stage,seed,map,biomes);
  const scatter=createScatter(request,map,biomes,outdoorRaw);
  const cache=new Map<number,{slab:Uint16Array;wild:SpawnMarker[]}>();
  const cellData=(cx:number,cz:number)=>{
    if(cx<0||cx>=chunksX||cz<0||cz>=chunksZ)return;
    const k=cx+chunksX*cz;
    let data=cache.get(k);
    if(!data){
      const slab=new Uint16Array(verticalChunks*volume);
      for(let z=0;z<size;z++)for(let x=0;x<size;x++){
        const wx=cx*size+x,wz=cz*size+z;
        if(wx>=width||wz>=depth||!map.flags[cell(wx,wz)])continue;
        const col=columnAt(wx,wz);
        for(let y=0;y<H;y++)slab[x+z*size+y*area]=col[y];
      }
      if(size===C&&!byCell.has(k))minerals(k,slab);
      const wild=size===C&&!byCell.has(k)?scatter(cx,cz,slab):[];
      data={slab,wild};
      if(cache.size>=100)cache.delete(cache.keys().next().value!);
      cache.set(k,data);
    }
    return data;
  };
  chapterMap.wild=(cx,cz)=>cellData(cx,cz)?.wild??[];
  const provider:WorldSource['provider']=(cx,cy,cz)=>{
    if(cy<0||cy>=verticalChunks)return null;
    return cellData(cx,cz)?.slab.slice(cy*volume,(cy+1)*volume)??null;
  };
  const markers=sites.flatMap(s=>s.markers);
  // Radius four is a disc of 49 columns, two 16³ slices apiece. In the
  // worst diagonal direction the first omitted column starts 45 cells
  // away, just beyond the chapter haze.
  const loadRadius=Math.max(4,config.chunkLoadRadius);
  return {
    kind:'real',label:'chapter '+stage+' · '+level,
    detail:width+'×'+depth+' · '+sites.length+' dioramas · seed '+seed,
    chapterMap,provider,markers,spawn:{...start.spawn},
    indestructible:regions.length?{...regions[0],regions}:undefined,
    bounds:{minX:0,minY:0,minZ:0,maxX:width,maxY:H,maxZ:depth},
    loadRadius,verticalChunks,maxLoadedChunks:Math.max(config.maxLoadedChunks,(2*loadRadius+1)**2*verticalChunks),
    approximate:true,
    seaSurface:{cellsX:map.width,cellsZ:map.height,cellSize:C,surfaceY:seaSurfaceHeight(OCEAN_SURFACE_Y),
      mask:Uint8Array.from(map.flags,n=>n?0:1)},
    debugStamps:sites.map(s=>({x:s.surface.x,y:s.surface.y,z:s.surface.z,label:s.level})),
  };
}
