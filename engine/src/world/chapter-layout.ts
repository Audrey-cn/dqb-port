import type { RealDiorama } from '../assets/world-format';
import type { StageDiorama } from '../game/stages';
import type { BiomemapStage, BiomeTable } from './biomes';
import type { ChapterSite } from './sources';
import type { ScaledTerrain } from './terrain-scaled';
import { BiomeBorders } from './biome-border';
import { caveCenter } from './cave-sections';
import { chapterRules, type ChapterRule } from './chapter-rules';
import { caveDirFromFlags, cavePosY, makeStateRandom, mixRandom, WORLD_HEIGHT } from './terrain-real';

export const CHAPTER_SCALE = 16;

export interface SiteLayout extends Omit<ChapterSite,'spawn'|'surface'|'markers'> {
  raw: RealDiorama;
  margin: number;
  cave: boolean;
  fill: number;
}

/** Continuous local coordinates. Cell indices are transformed at their centres.
 * ConvertPosition 0x3F8690 uses ROTATED extents for its discrete -1. */
export function siteTransform(raw: Pick<RealDiorama,'sizeX'|'sizeZ'>, turn: number, origin: ChapterSite['origin']) {
  return (x: number, y: number, z: number) => {
    const wx = [x, raw.sizeZ-z, raw.sizeX-x, z][turn];
    const wz = [z, x, raw.sizeZ-z, raw.sizeX-x][turn];
    return { x: origin.x+wx, y: origin.y+y, z: origin.z+wz };
  };
}

/** Inverse of siteTransform for a column within the placed rectangle. */
export function localIndex(s: SiteLayout, worldX: number, worldZ: number): number {
  const {sizeX:w, sizeZ:d} = s.raw;
  const x=worldX-s.origin.x, z=worldZ-s.origin.z;
  switch(s.turn) {
    case 1:return z+w*(d-1-x);
    case 2:return w-1-x+w*(d-1-z);
    case 3:return w-1-z+w*x;
    default:return x+w*z;
  }
}

function region(raw: RealDiorama, toWorld: ChapterSite['toWorld']): ChapterSite['indestructible'] {
  const {min,max}=raw.indestructible;
  if(max.some((n,i)=>n<=min[i]))return undefined;
  // The bounds describe a half-open block volume, not two anchor cells.
  const a=toWorld(...min), b=toWorld(...max);
  return {min:[Math.min(a.x,b.x),a.y,Math.min(a.z,b.z)],max:[Math.max(a.x,b.x),b.y,Math.max(a.z,b.z)]};
}

interface Candidate { x: number; z: number; span: number; fallback?: SiteLayout['fallback'] }
const clamp=(value:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,value));
const popcount=(flags:number)=>{
  let count=0;
  for(;flags;flags&=flags-1)count++;
  return count;
};

/** BiomeMapDioramaJob.Generate 0x476AD0, BiomeMap.MakeDiorama 0x6582A0,
 * RegisterDiorama 0x659EE0 and DioramaArrangeJob.arrange 0x47AB60.
 * Keep the placement pass independent of streamed chunk iteration order. */
export function planChapter(
  map: BiomemapStage, biomes: BiomeTable, terrain: ScaledTerrain, seed:number,
  rows: readonly StageDiorama[], levels: ReadonlyMap<string,RealDiorama>,
): SiteLayout[] {
  const {width,height,flags,biome}=map;
  const state=makeStateRandom(seed);
  const caveFlags=terrain.base.caveGraph();
  const borders=new BiomeBorders(map,biomes,terrain.perlin);
  const occupied=new Uint8Array(flags.length);
  const erodes=biome.map(id=>!!biomes.get(id)?.erodeLevel);
  const layouts:SiteLayout[]=[];
  const index=(x:number,z:number)=>x<0||z<0||x>=width||z>=height?-1:x+width*z;
  const land=(i:number)=>i>=0&&flags[i]>0&&flags[i]<20;

  function reserve(row:StageDiorama, raw:RealDiorama, rule:ChapterRule): Candidate | undefined {
    const span=Math.max(2*rule.grid,Math.ceil((Math.max(raw.sizeX,raw.sizeZ)+2*rule.margin)/CHAPTER_SCALE));
    if(span<1)return;
    const fixed=(v:number)=>v>0&&rule.grid?v&~1:v;
    const fx=fixed(row.fixed.x), fz=fixed(row.fixed.z);
    const pinned=fx>=0&&fz>=0;
    // Boss arenas and cutscene sets authored in area 0 are separate maps.
    // Projecting them into normal play would create ocean platforms.
    if(pinned&&!land(index(fx,fz)))return;
    const area=row.levelArea||(pinned?flags[index(fx,fz)]:0);
    const required=rule.cave===1?2:rule.cave===3?1:3;
    function score(x:number,z:number,fallback:boolean){
      if(rule.grid && ((x|z)&1))return 0;
      for(let j=0;j<span;j++)for(let i=0;i<span;i++){
        const n=index(x+i,z+j);
        if(!land(n)||occupied[n]||(area&&flags[n]!==area))return 0;
        if(!fallback&&!erodes[n])return 0;
        if(rule.cave&&!fallback){
          const links=popcount(caveFlags[n]);
          if(span!==1||(rule.cave===2?links<required:links!==required))return 0;
        }
      }
      const want=row.biome||biome[index(x+(span>>1),z+(span>>1))];
      let nearCave=false,edge=false,mixed=false,matches=0;
      for(let j=-1;j<=span;j++)for(let i=-1;i<=span;i++){
        const n=index(x+i,z+j);
        if(!rule.cave&&caveFlags[n])nearCave=true;
        if(!erodes[n])edge=true;
        if(biome[n]===want)matches++;
        else if(i>=0&&j>=0&&i<span&&j<span)mixed=true;
      }
      return matches+(nearCave?10000:edge?20000:mixed?30000:40000);
    }
    function scan(fallback:boolean): Candidate|undefined {
      let best=0,ties=0,result:Candidate|undefined;
      const x0=!fallback&&fx>=0?fx:0, x1=!fallback&&fx>=0?fx:width-span;
      const z0=!fallback&&fz>=0?fz:0, z1=!fallback&&fz>=0?fz:height-span;
      for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
        let q=score(x,z,fallback);
        if(!q)continue;
        if(fallback&&pinned)q+=100000*(width+height-Math.abs(x-fx)-Math.abs(z-fz));
        if(q<best)continue;
        if(q===best){
          const random=mixRandom(state+((row.id*96+z)*1536+x)*16-0x2b13060f);
          if(random%++ties)continue;
        }else {best=q;ties=1;}
        result={x,z,span};
        if(fallback)result.fallback=pinned?'relocated':'surface';
      }
      return result;
    }
    // The current cave graph can run out of eligible junctions. Keep the
    // reward in its own level area, report the explicit fallback and never
    // overwrite an occupied cell or the sea.
    const result=scan(false)??scan(true);
    if(result)for(let j=0;j<span;j++)occupied.fill(1,index(result.x,result.z+j),index(result.x,result.z+j)+span);
    return result;
  }

  // Do not let a procedural landmark claim a fixed site before its owner.
  const fixed=(r:StageDiorama)=>Number(r.fixed.x>=0||r.fixed.z>=0);
  for(const row of [...rows].sort((a,b)=>fixed(b)-fixed(a)||a.id-b.id)){
    if(!row.level||!row.levelPresent)continue;
    const raw=levels.get(row.level), rule=chapterRules.get(row.id);
    if(!raw||!rule)continue;
    const chosen=reserve(row,raw,rule);
    if(!chosen)continue;
    const {x,z,span,fallback}=chosen;
    const cx=x*16+span*8, cz=z*16+span*8;
    const centre=index(x+(span>>1),z+(span>>1));
    const cave=!!rule.cave&&!fallback;
    const base=state+cz*1536+cx;
    let turn=rule.dir<0?mixRandom(base+0x73a1a1fc)&3:rule.dir;
    if(cave){
      const direction=caveDirFromFlags(caveFlags[index(x,z)]);
      if(direction!==255){
        let choice=0,count=0;
        for(let i=0;i<4;i++){
          if(![[4,5,6],[0,6,7],[0,1,2],[2,3,4]][i].includes(direction))continue;
          if(!(mixRandom(base+i*1536*1536-0x7a51d43d)%++count))choice=i;
        }
        turn=(turn+choice)&3;
      }
    }
    const w=turn&1?raw.sizeZ:raw.sizeX,d=turn&1?raw.sizeX:raw.sizeZ;
    const m=rule.margin, sx=w+m*2, sz=d+m*2;
    function noErosion(x0:number,z0:number,nx:number,nz:number){
      for(let j=0;j<nz;j++)for(let i=0;i<nx;i++)if(!erodes[index(x0+i,z0+j)])return 7;
      return 0;
    }
    let ox:number,oz:number,level:number;
    if(cave){
      const [lx,lz]=caveCenter(borders.caveTable(x,z));
      ox=clamp(x*16+lx-8-(sx>>1),x*16,(x+span)*16-sx)+m;
      oz=clamp(z*16+lz-8-(sz>>1),z*16,(z+span)*16-sz)+m;
      const limits=biomes.caveParams;
      level=cavePosY(terrain.perlin,x,z,lx,lz,limits.yMin,limits.yMax);
    }else{
      const minX=x*16+m+noErosion(x-1,z-1,1,span+2);
      const minZ=z*16+m+noErosion(x-1,z-1,span+2,1);
      const maxX=(x+span)*16-sx-m-noErosion(x+span,z-1,1,span+2);
      const maxZ=(z+span)*16-sz-m-noErosion(x-1,z+span,span+2,1);
      if(rule.grid||maxX<minX||maxZ<minZ){
        ox=cx-(sx>>1)+m;oz=cz-(sz>>1)+m;
      }else{
        const salt=base+row.id*1536*1536;
        ox=minX+m+(maxX===minX?0:mixRandom(salt+0x2ba7e47a)%(maxX-minX));
        oz=minZ+m+(maxZ===minZ?0:mixRandom(salt+0x0d0db3a4)%(maxZ-minZ));
      }
      const column=terrain.columnAt(cx,cz);
      level=column.length;
      while(level>0&&(!column[level-1]||column[level-1]>=249))level--;
      const constraint=biomes.get(row.biome);
      if(row.biome&&constraint)level=clamp(level,constraint.heightMin,constraint.heightMax);
    }
    if(raw.hasFluid)level=3;
    const oy=clamp(Math.max(3,level)-raw.groundHeight,1,WORLD_HEIGHT-raw.sizeY);
    const origin={x:ox,y:oy,z:oz}, toWorld=siteTransform(raw,turn,origin);
    const bounds={minX:ox,minY:oy,minZ:oz,maxX:ox+w,maxY:oy+raw.sizeY,maxZ:oz+d};
    layouts.push({
      id:row.id,level:row.level,levelArea:flags[centre],biome:biome[centre],turn,origin,bounds,
      cellX:x,cellZ:z,span,fallback,toWorld,indestructible:region(raw,toWorld),
      raw,margin:m,cave,fill:biomes.get(biome[centre])?.dioramaBlock||2,
    });
  }
  return layouts.sort((a,b)=>a.id-b.id);
}
