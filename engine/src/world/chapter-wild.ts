import type { WorldSourceRequest, SpawnMarker } from './sources';
import type { BiomemapStage, BiomeTable } from './biomes';
import { bgPartFootprint } from '../game/bgpart-geometry';
import { supportError } from '../game/harvest';
import { makeStateRandom, mixRandom, WORLD_HEIGHT } from './terrain-real';
import {growthNeighbors} from './chapter-rules';

type Growth = [
  key:number, part:number, rotation:number, space:number, same:number, rate:number,
  min:number, max:number, shape:number, radius:number, countMin:number, countMax:number,
  condition:number, floor:number[],
];
type Leader = [monster:number,weight:number,searchType:number];
interface Outdoor {
  flora: Record<number,Growth[]>;
  weights: Record<number,number[]>;
  day: Record<string,Leader[]>;
}

const N=16, AREA=N*N, LIMIT=24;
const range=(min:number,max:number,word:number)=>min+Math.trunc(((max||min)-min+1)*(word%10000)/10000);

/** BiomeBGPartsJob.getBiomeBGPartsId 0x475550, generate 0x472AB0,
 * GetRandomByBlockAndIndex 0x46C430. The web pass confines groups to a
 * streaming cell. Never create a prop if its support or footprint would
 * depend on generation order, an authored landmark or a neighbour chunk. */
export function createScatter(request:WorldSourceRequest,map:BiomemapStage,biomes:BiomeTable,raw:unknown){
  const {bgParts,blockTable,chapterSeed:seed=0,stage=1}=request;
  const outdoor=(raw as {outdoor?:Outdoor}|undefined)?.outdoor;
  const state=makeStateRandom(seed);
  return function scatter(cx:number,cz:number,slab:Uint16Array):SpawnMarker[]{
    const index=cx+cz*map.width;
    const levelArea=map.flags[index],biome=biomes.get(map.biome[index]);
    if(!outdoor||!bgParts||!biome||!levelArea||biome.id===7)return [];
    const ox=cx*N, oz=cz*N;
    const base=state+oz*1536+ox;
    const random=(x:number,z:number,i:number,salt:number)=>mixRandom(base+(i*1536+z)*1536+x+salt);
    const weights=outdoor.weights[biome.id]??[100];
    let pick=mixRandom(base-0x704aa510)%weights.reduce((a,b)=>a+b,0),head=0;
    for(let i=0;i<weights.length;i++){
      if(pick<weights[i]){head=biome.bgParts[i];break;}
      pick-=weights[i];
    }
    const rules=outdoor.flora[head]??[];
    const leaders=outdoor.day[[stage,levelArea,biome.type].join(',')];
    if(!rules.length&&!leaders?.length)return [];
    const markers:SpawnMarker[]=[];
    const heights=new Uint8Array(AREA),surfaces=new Uint16Array(AREA),used=new Uint8Array(AREA);
    for(let i=0;i<AREA;i++){
      let y=WORLD_HEIGHT;
      while(y&&!slab[i+(y-1)*AREA])y--;
      const floor=slab[i+(y-1)*AREA];
      if(y<1||y>=WORLD_HEIGHT||!blockTable.isSolid(floor)||blockTable.isFluid(floor)||floor>=249)continue;
      heights[i]=y;
      surfaces[i]=floor;
    }

    // Surface rules only. Check every cell touched by the actual rotated
    // footprint and the same dependency table used for player placement.
    function put(rule:Growth,i:number):boolean{
      const [key,id,rotation,space,same]=rule;
      const target=bgParts!.get(id);
      if(!target||used[i]||!heights[i])return false;
      const x=i&15,z=i>>4,y=heights[i];
      const dir=rotation>=0&&rotation<4?rotation:random(x,z,key,0x704fad17)&3;
      const anchor={x:x+ox,y,z:z+oz,dir,id};
      const cells=bgPartFootprint(anchor,target.cell,dir).cells;
      for(const c of cells){
        const lx=c.x-ox,lz=c.z-oz,n=lx+lz*N;
        if(lx<0||lz<0||lx>=N||lz>=N||c.y>=WORLD_HEIGHT||used[n]||heights[n]!==y)return false;
      }
      const r=Math.min(3,space);
      for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
        if((space===2||space===3)&&Math.abs(dx)+Math.abs(dz)>r)continue;
        const n=i+dx+dz*N;
        if(x+dx<0||x+dx>=N||z+dz<0||z+dz>=N||used[n])return false;
        if(same&&(heights[n]!==y||surfaces[n]!==surfaces[i]))return false;
      }
      if(supportError(target,anchor,dir,(px,py,pz)=>{
        if(px<ox||pz<oz||px>=ox+N||pz>=oz+N||py<0||py>=WORLD_HEIGHT)return null;
        const block=blockTable.get(slab[px-ox+(pz-oz)*N+py*AREA]);
        return block?{x:px,y:py,z:pz,dir:0,target:block}:null;
      }))return false;
      for(const c of cells)used[c.x-ox+(c.z-oz)*N]=1;
      slab[i+AREA*y]=255;
      markers.push({...anchor,kind:'bgpart',level:'@field'});
      return true;
    }
    for(const rule of rules){
      const [key,,,,,rate,min,max,shape,radius,countMin,countMax,condition,allowed]=rule;
      if(markers.length>=LIMIT)break;
      if(random(0,0,key,-0x13b2788d)%100>=rate)continue;
      const density=range(min,max,random(0,0,key,0x55db55));
      // 0x472AB0: condition 1 clears all candidates outside a closed
      // circle around a prior part of the specified type. Fruit and
      // branches require trees, and flowers require a patch of grass.
      let near:Uint8Array|undefined;
      if(condition===1){
        const neighbor=growthNeighbors.get(key);
        if(!neighbor)continue;
        const [id,r]=neighbor;
        for(const anchor of markers){
          if(anchor.id!==id)continue;
          near??=new Uint8Array(AREA);
          const ax=anchor.x-ox,az=anchor.z-oz;
          for(let z=Math.max(0,az-r);z<=Math.min(15,az+r);z++)
            for(let x=Math.max(0,ax-r);x<=Math.min(15,ax+r);x++)
              if((ax-x)**2+(az-z)**2<=r*r)near[x+z*N]=1;
        }
        if(!near)continue;
      }
      const suitable=(i:number)=>!!heights[i]&&!used[i]&&(!near||near[i])&&(!allowed.length||allowed.includes(surfaces[i]));
      for(let i=0;i<AREA&&markers.length<LIMIT;i++){
        if(!suitable(i))continue;
        const x=i&15,z=i>>4;
        if(random(x,z,key,0x699bfb29)%25600>=density)continue;
        let count=range(countMin,countMax,random(x,z,key,0xfc9f880b));
        if(!count)continue;
        const candidates:number[]=[];
        for(let j=Math.max(0,z-radius);j<=Math.min(15,z+radius);j++)for(let k=Math.max(0,x-radius);k<=Math.min(15,x+radius);k++){
          if(shape===1&&Math.hypot(x-k,z-j)>radius)continue;
          if(shape===2&&Math.abs(x-k)+Math.abs(z-j)>radius)continue;
          if(suitable(k+j*N))candidates.push(k+j*N);
        }
        for(let j=0;j<candidates.length&&count>0&&markers.length<LIMIT;j++){
          const cell=candidates[j];
          if(random(cell&15,cell>>4,key,0x62a66d94)%(candidates.length-j)<count&&put(rule,cell))count--;
        }
      }
    }
    // The authored table selects the lead monster. Density and the distance
    // to surrounding props are conservative desktop streaming limits.
    if(leaders?.length&&mixRandom(base+0x25ad1823)%3===0){
      let roll=mixRandom(base+0x291df807)%leaders.reduce((n,row)=>n+row[1],0);
      const selected=leaders.find(([,weight])=>{roll-=weight;return roll<0;});
      if(selected){
        const first=mixRandom(base+0x5a20e249)&255;
        for(let j=0;j<AREA;j++){
          const i=(first+j)&255, x=i&15,z=i>>4,y=heights[i];
          if(!y||y>WORLD_HEIGHT-4||x<2||x>13||z<2||z>13)continue;
          if([0,1,-1,15,-15,16,-16,17,-17].some(d=>used[i+d]||heights[i+d]!==y))continue;
          markers.push({kind:'monster',level:'@field',id:selected[0],dir:random(x,z,selected[0],0x704fad17)&3,x:ox+x,y,z:oz+z});
          break;
        }
      }
    }
    return markers;
  };
}
