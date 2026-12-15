import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { AssetRegistry } from '../src/assets/registry';
import { parseDioramaWorld } from '../src/assets/world-format';
import { parseConfig } from '../src/core/config';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseStageTable } from '../src/game/stages';
import { parseBlockTable } from '../src/world/blocks';
import { createWorldSource } from '../src/world/sources';

const read=(path:string)=>JSON.parse(readFileSync('public/assets/real/'+path+'.json','utf8'));
const table=(name:string)=>read('tables/'+name);
const config=parseConfig(table('config'));
const blockTable=parseBlockTable(table('blocks'));
const bgParts=parseBgPartTable(read('bgp/index'));
const stages=parseStageTable(table('stages_all'));
const raw=(name:string)=>parseDioramaWorld(Uint8Array.from(readFileSync('public/assets/real/world/'+name+'.blocks.bin')).buffer);
const registry={table,world:(id:string)=>({format:'real',diorama:raw(id.slice(6))})} as unknown as AssetRegistry;
const starts=['','stage01_01_tutorial01','stage02_01_startpoint','stage03_01_startpoint','stage04_01_startpoint'];

it('checks white petal and medicinal leaf drops before counting plants',()=>{
  expect(bgParts.get(3)?.drops).toEqual([{item:565,count:1}]);
  expect(bgParts.get(6)?.drops).toEqual([{item:406,count:1}]);
  for(const id of [3,6])expect(bgParts.get(id)?.mining?.level).toBe(10);
});
it.skipIf(!process.env.DQB_RECOVERY).each([1,2,3,4])('scans all eligible wild cells in chapter %i',async stage=>{
  const source=await createWorldSource({kind:'real',stage,chapterSeed:12345,level:starts[stage],
    config,registry,blockTable,bgParts,islandDioramas:stages.get(stage)!.dioramas});
  const c=source.chapterMap!,map=c.map,town=c.site(starts[stage])!.spawn;
  const fixed=source.markers.filter(m=>m.kind==='bgpart' && (m.id===3 || m.id===6));
  let count=0;
  const resources=new Map([3,6].map(id=>[id,{count:0,near:0,nearest:Infinity,x:0,z:0}]));
  for(let k=0;k<map.flags.length;k++){
    if(!map.flags[k])continue;
    const cx=k%map.width,cz=Math.floor(k/map.width);
    if(c.at(cx*16,cz*16))continue;
    count++;
    for(const m of c.wild!(cx,cz)){
      if(m.kind!=='bgpart')continue;
      const resource=resources.get(m.id);
      if(!resource)continue;
      resource.count++;
      const distance=Math.round(Math.hypot(town.x-m.x,town.z-m.z));
      if(distance<128)resource.near++;
      if(distance<resource.nearest)Object.assign(resource,{nearest:distance,x:m.x,z:m.z});
    }
  }
  console.log(stage,count,fixed.length,JSON.stringify(Object.fromEntries(resources)));
  const stock=[...resources.values()].reduce((n,r)=>n+r.count,0);
  if(stage!==4) expect(stock).toBeGreaterThan(0);
  else {
    const rows=table('quests_all');
    // Chapter four starts on blighted land. Whether or not the wilderness
    // rolled a plant, the fixed event and chest stock must remain available.
    let herbs=0,salves=0,seeds=0;
    const add=(id:number,count:number)=>{if(id===2)herbs+=count;if(id===1)salves+=count;if(id===13)seeds+=count;};
    for(const q of rows.quests.filter((q:{stage:number})=>q.stage===stage)){
      add(q.rewardItem,q.rewardCount);
      for(const item of rows.grants['q:'+q.id+':turnIn']??[])add(item.item,item.count);
    }
    for(const name of Object.keys(rows.grants).filter(k=>k.startsWith('f:4:')))for(const item of rows.grants[name])add(item.item,item.count);
    expect({herbs,salves,seeds}).toEqual({herbs:38,salves:10,seeds:13});
  }
},120000);
