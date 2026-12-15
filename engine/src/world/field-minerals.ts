import {AREAS,REPLACEABLE,VEINS} from '../game/field-rules';
import type {BiomemapStage,BiomeTable} from './biomes';
import {makeStateRandom,mixRandom} from './terrain-real';

/** BiomeResourcesJob.getGatherNum (0x47a480). When the last group
 * would be too small, leave room for the smallest legal next group. */
export function gatherCount(min:number,max:number,left:number,score:number){
  const pick=min+score%(max-min+1);
  if(pick>left)return left;
  if(left-pick>=min)return pick;
  return Math.min(left,left>max?Math.min(max,Math.max(min,left-min)):max);
}

/** 0x479c60 allocates by uneroded mean height minus two. Generation uses
 * stable per-cell entropy so the order of chunk loads cannot change ore.
 * The original jobs have a 32-block halo and a global cave pass. The Web
 * flood stays within its own 16-wide tile and prefers nearby cave walls. */
export function createMinerals(stage:number,seed:number,map:BiomemapStage,biomes:BiomeTable){
  const state=makeStateRandom(seed);
  const weights=new Uint16Array(map.flags.length),totals=new Map<number,number>();
  for(let i=0;i<weights.length;i++){
    const area=map.flags[i],b=biomes.get(map.biome[i]);
    if(!area||!b?.erodeLevel)continue;
    const h=Math.max(0,Math.trunc((b.heightMin+(b.heightMax||b.heightMin))/2)-2);
    weights[i]=h;
    totals.set(area,(totals.get(area)??0)+h);
  }
  return (index:number,slab:Uint16Array)=>{
    const area=map.flags[index],weight=weights[index];
    const rows=VEINS.get(AREAS.get(area)?.[stage]??0);
    if(!weight||!rows)return;
    const cx=index%map.width,cz=Math.floor(index/map.width);
    const center=state+cx*16+8+(cz*16+8)*1536;
    const plans:number[][]=[];
    for(let n=0;n<rows.length;n++){
      const [id,amount,min,max,cmin,cmax]=rows[n];
      const divisor=totals.get(area)!*((min+max)>>1);
      const groups=Math.floor((amount*weight+mixRandom(center+n*3*1536*1536+0x82db09ff)%divisor)/divisor);
      if(groups || cmin)plans.push([id,amount,min,max,groups,cmin,cmax]);
    }
    if(!plans.length)return;
    const interior:number[]=[],cave:number[]=[];
    for(let k=0;k<256;k++){
      let sky=true,y=slab.length-256+k;
      while(y>=256){
        const block=slab[y];
        if(block && block!==255){
          if(!sky && REPLACEABLE.has(block)){
            interior.push(y);
            if(!slab[y+256]||!slab[y-256])cave.push(y);
          }
          sky=false;
        }
        y-=256;
      }
    }
    if(!interior.length)return;
    for(const [id,amount,min,max,groups,cmin,cmax] of plans){
      const base=center+id*1536*1536;
      const extra=(cave.length>=8&&cmin)?cmin+mixRandom(base)%Math.max(1,cmax+1-cmin):0;
      let left=amount;
      for(let n=0;n<groups+extra && left>0;n++){
        const random=mixRandom(base+n*1536*1536-0x5f6a240d);
        const pool=n<extra?cave:interior;
        const goal=gatherCount(min,max,left,random);
        const start=pool[mixRandom(random)%pool.length];
        const queue=[start];
        let filled=0;
        while(queue.length&&filled<goal){
          const i=queue.pop()!;
          if(!REPLACEABLE.has(slab[i])||!slab[i+256]&&!slab[i+512])continue;
          slab[i]=id;
          filled++;
          const x=i&15,z=(i>>4)&15;
          const dirs=[x>0?-1:0,x<15?1:0,z>0?-16:0,z<15?16:0,-256,256];
          const offset=mixRandom(random+i)%6;
          for(let j=0;j<6;j++){
            const d=dirs[(offset+j)%6];
            if(d&&i+d>=256&&REPLACEABLE.has(slab[i+d]))queue.push(i+d);
          }
        }
        left-=filled;
      }
    }
  };
}
