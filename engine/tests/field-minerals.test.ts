import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {createMinerals,gatherCount} from '../src/world/field-minerals';
import {parseBiomeTable,parseBiomemapSet} from '../src/world/biomes';
import {REPLACEABLE} from '../src/game/field-rules';
const table=(n:string)=>JSON.parse(readFileSync('public/assets/real/tables/'+n+'.json','utf8'));
const biomes=parseBiomeTable(table('biomes')),map=parseBiomemapSet(table('biomemaps')).get(1)!;
it('splits a partial final vein using the original minimum and maximum',()=>{
  expect(gatherCount(10,15,7,3)).toBe(7);
  expect(gatherCount(10,15,21,5)).toBe(11);
  expect(gatherCount(10,15,16,1)).toBe(10);
  expect(gatherCount(10,15,29,4)).toBe(14);
});
it('generates stable underground deposits by level area and never consumes bedrock, water, grass, air or anchors',()=>{
  expect([...REPLACEABLE]).toEqual([2,6,7,10,12]);
  const a=createMinerals(1,128,map,biomes),b=createMinerals(1,129,map,biomes);
  const src=new Uint16Array(32*256).fill(2);
  src.fill(1,0,256);src.fill(3,256*21,256*22);src.fill(0,256*22);
  for(let i=257;i<21*256;i+=16)src[i]=[0,255,80,1][(i>>4)%4];
  const found=new Set<number>();let distinct=false;
  for(let i=0;i<map.flags.length;i++){
    if(map.flags[i]!==2)continue;
    const data=src.slice(),again=src.slice(),other=src.slice();
    a(i,data);a(i,again);b(i,other);
    if(!Buffer.from(data.buffer).equals(Buffer.from(other.buffer)))distinct=true;
    expect(Buffer.from(data.buffer).equals(Buffer.from(again.buffer))).toBe(true);
    for(let n=0;n<data.length;n++)if(data[n]!==src[n]){
      if(src[n]!==2)throw Error('damaged host '+src[n]);
      found.add(data[n]);
    }
  }
  expect([...found].sort()).toEqual([62,63,65]);
  expect(distinct).toBe(true);
});
