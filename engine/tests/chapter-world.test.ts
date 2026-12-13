import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { AssetRegistry } from '../src/assets/registry';
import { parseDioramaWorld } from '../src/assets/world-format';
import { parseConfig } from '../src/core/config';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseStageTable } from '../src/game/stages';
import { parseBlockTable } from '../src/world/blocks';
import { createWorldSource, type WorldSource } from '../src/world/sources';
import { ChunkStore } from '../src/world/chunk-store';
import { doorSpec } from '../src/game/door-motion';
import { Player } from '../src/player/player';
import { chapterRules,growthNeighbors } from '../src/world/chapter-rules';
import { siteTransform } from '../src/world/chapter-layout';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import { parseMonsterTable } from '../src/game/monsters';

const read=(path:string)=>JSON.parse(readFileSync('public/assets/real/'+path+'.json','utf8'));
const table=(name:string)=>read('tables/'+name);
const config=parseConfig(table('config'));
const blockTable=parseBlockTable(table('blocks'));
const bgParts=parseBgPartTable(read('bgp/index'));
const stages=parseStageTable(table('stages_all'));
const raw=(name:string)=>parseDioramaWorld(Uint8Array.from(readFileSync('public/assets/real/world/'+name+'.blocks.bin')).buffer);
const registry={table,world:(id:string)=>({format:'real',diorama:raw(id.slice(6))})} as unknown as AssetRegistry;
const starts=['','stage01_01_tutorial01','stage02_01_startpoint','stage03_01_startpoint','stage04_01_startpoint','freecraft_02_house'];
const chapter=(stage:number,chapterSeed:number,level=starts[stage])=>createWorldSource({
  kind:'real',stage,chapterSeed,level,config,registry,blockTable,bgParts,islandDioramas:stages.get(stage)!.dioramas,
});

function stream(source: WorldSource) {
  const n=config.chunkSize;
  const store=new ChunkStore(n);
  const loaded=new Set<string>();
  for(const p of source.markers)if(p.kind==='bgpart')store.parts.register(p.id,p.x,p.y,p.z,p.dir,!!doorSpec(p.id));
  const load=(x:number,z:number)=>{
    const cx=Math.floor(x/n),cz=Math.floor(z/n);
    const key=cx+','+cz;
    if(loaded.has(key))return;
    loaded.add(key);
    for(let cy=0;cy<source.verticalChunks;cy++){
      const cells=source.provider(cx,cy,cz);
      if(cells)store.ensureChunk(cx,cy,cz).blocks.set(cells);
    }
    for(const m of source.chapterMap?.wild?.(cx,cz)??[])if(m.kind==='bgpart')store.parts.register(m.id,m.x,m.y,m.z,m.dir);
  };
  const player=new Player(config,store,blockTable);
  player.setBounds(source.bounds!);
  const tick=(moveY=0)=>{
    player.update({consumeModeToggle:()=>false,consumeJump:()=>false,moveX:0,moveY,sprint:false,
      slowWalk:false} as Parameters<Player['update']>[0],1/config.simulationHz);
  };
  return {player,load,store,tick};
}

it('rotates non-square diorama centres about the DQBW grid including quarter turn 3',()=>{
  const expected=[[13.5,5,23.5],[11.5,5,23.5],[10.5,5,21.5],[13.5,5,20.5]];
  for(let turn=0;turn<4;turn++){
    const world=siteTransform({sizeX:4,sizeZ:5},turn,{x:10,y:3,z:20})(3.5,2,3.5);
    expect([world.x,world.y,world.z]).toEqual(expected[turn]);
  }
});

// Exercise the authored chapter starts, including #882 in free build.
const seeds=process.env.DQB_WORLD_SEEDS
  ?[12345,0,1,0xffffffff,0x80000000,0x14625b81,0xd13b2c17,0xbaadf00d,0x20261213]:[12345];
for(const seed of seeds)it.each([1,2,3,4,5])('loads and stands in every placed diorama of chapter %i seed '+seed,async stage=>{
  const source=await chapter(stage,seed);
  const c=source.chapterMap!,s=stages.get(stage)!;
  expect(c).toBeDefined();
  expect(c.seed).toBe(seed);
  if(stage===4)for(const id of [599,600,601,604,605,606,646,647,658,680])expect(c.sites.some(s=>s.id===id),String(id)).toBe(true);
  expect(c.scale).toBe(16);
  expect(source.bounds).toMatchObject({maxX:1536,maxZ:1536,maxY:32});
  expect(c.sites).toHaveLength([0,48,68,88,63,99][stage]);
  if(process.env.DQB_WORLD_COUNTS)console.log('sites',stage,c.sites.length,source.markers.length,
    'fallback',c.sites.filter(s=>s.fallback).map(s=>[s.id,s.fallback]),
    'omitted',s.dioramas.filter(r=>!c.sites.some(t=>t.id===r.id)).map(r=>r.id));
  expect(c.site(starts[stage])?.spawn).toEqual(source.spawn);
  expect(c.sites.some(p=>p.id===s.townDiorama)).toBe(true);
  const {load,player,tick}=stream(source);
  const cells=new Set<number>();
  const regions=[];
  for(const site of c.sites){
    const rule=chapterRules.get(site.id)!;
    const row=s.dioramas.find(r=>r.id===site.id)!;
    if(rule.dir>=0&&!rule.cave)expect(site.turn).toBe(rule.dir);
    if(row.levelArea!==0)expect(site.levelArea).toBe(row.levelArea);
    if(site.indestructible)regions.push(site.indestructible);
    if(site.markers.some(r=>r.level!==site.level||r.dioramaId!==site.id||r.turn!==site.turn))throw Error(site.level);
    const d=raw(site.level);
    expect(site.markers.length).toBe(d.npcs.length+d.monsters.length+d.bgParts.length);
    for(let j=0;j<site.span;j++)for(let i=0;i<site.span;i++){
      const x=site.cellX+i,z=site.cellZ+j,k=x+z*c.map.width;
      if(!c.map.flags[k]||cells.has(k))throw Error('Invalid reservation '+site.id+' '+[x,z]);
      cells.add(k);
    }
    for(const p of [site.spawn,site.surface]){
      const label=site.id+' '+[p.x,p.y,p.z];
      expect(c.at(p.x,p.z)?.id,label).toBe(site.id);
      expect(p.mode).toBe('walk');
      load(p.x,p.z);
      player.teleport(p.x,p.y,p.z);
      for(let i=0;i<10;i++)tick();
      expect([player.position.x,player.position.y,player.position.z],label).toEqual([p.x,p.y,p.z]);
      expect(player.grounded,label).toBe(true);
    }
  }
  expect(source.indestructible?.regions??[]).toEqual(regions);
});

it('repeats the authored chapter 1 tomb walk after rotation and passage edits',async()=>{
  const source=await chapter(1,12345);
  const site=source.chapterMap!.site(starts[1])!;
  expect(site.turn).toBe(3);
  const {store,player,tick,load}=stream(source);
  const point=site.toWorld;
  for(let j=0;j<site.span;j++)for(let i=0;i<site.span;i++)load(16*(site.cellX+i),16*(site.cellZ+j));
  const d=raw(site.level);
  let checked=0;
  for(let z=0;z<d.sizeZ;z++)for(let x=0;x<d.sizeX;x++){
    const world=point(x+.5,0,z+.5);
    let started=false;
    for(let y=0;y<d.sizeY;y++){
      const id=d.cells[x+d.sizeX*(z+y*d.sizeZ)];
      if(!id&&!started)continue;
      started=true;
      if(id!==store.getBlock(Math.floor(world.x),world.y+y,Math.floor(world.z)))throw Error('corrupt '+[x,y,z]);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(20000);
  expect(site.spawn).toMatchObject(point(16.5,1,15.5));
  expect(site.surface).toMatchObject(point(16.5,18,4.5));
  expect(site.indestructible).toEqual({min:[1222,1,852],max:[1225,5,855]});
  const p=player.position;
  player.teleport(source.spawn.x,source.spawn.y,source.spawn.z);
  tick();
  function walk(x:number,y:number,z:number){
    const goal=point(x,y,z);
    player.yaw=Math.atan2(p.x-goal.x,p.z-goal.z);
    for(let i=0;i<600&&Math.hypot(p.x-goal.x,p.z-goal.z)>.055;i++)tick(1);
    for(let i=0;i<30&&!player.grounded;i++)tick();
    expect(Math.hypot(p.x-goal.x,p.y-goal.y,p.z-goal.z),String([x,y,z,p.x,p.y,p.z])).toBeLessThan(.08);
  }
  function fill(id:number){
    const m=site.markers.find(v=>v.kind==='npc'&&v.id===id)!;
    expect(store.getBlock(m.x,m.y,m.z)).toBe(0);
    expect(store.setBlock(m.x,m.y,m.z,2)).toBe(true);
  }
  walk(16.5,3,5.5);walk(6,5,5.5);walk(4.5,5,5.5);walk(6.5,5,5.5);walk(4.5,5,5.5);
  walk(4.5,5,6.5);walk(26.5,5,6.5);walk(26.5,3,19.5);fill(5);
  walk(26.5,10,27.5);walk(4.5,12,27.5);walk(4.5,12,24.5);walk(3.5,12,24.5);fill(6);
  walk(3.5,18,10.5);walk(5.5,18,10.5);
  const gate=site.markers.find(m=>m.kind==='bgpart'&&m.id===71)!;
  player.yaw=Math.PI/2;
  for(let i=0;i<30;i++)tick(1);
  expect(p.x).toBeCloseTo(gate.x+1.25);
  store.parts.register(71,gate.x,gate.y,gate.z,gate.dir,false);
  walk(5.5,18,7.5);
});

// A static, cardinal surface search. This verifies the existence of a
// continuous terrain route; it does not simulate combat or prop animation.
function traceField(source:WorldSource){
  const c=source.chapterMap!;
  const from=c.at(source.spawn.x,source.spawn.z)!.surface;
  const goal=c.sites.find(s=>[38,201,401,601].includes(s.id))!.surface;
  const {load,store}=stream(source);
  const heights=new Map<number,number>(), stride=1536;
  const k=(x:number,z:number)=>Math.floor(x)+stride*Math.floor(z);
  const start=k(from.x,from.z),end=k(goal.x,goal.z);
  const minX=Math.min(from.x,goal.x)-22,maxX=Math.max(from.x,goal.x)+22;
  const minZ=Math.min(from.z,goal.z)-22,maxZ=Math.max(from.z,goal.z)+22;
  function height(cell:number){
    const known=heights.get(cell);
    if(known!==undefined)return known;
    const x=cell%stride,z=Math.floor(cell/stride);
    if(x<minX||x>maxX||z<minZ||z>maxZ)return -1;
    load(x,z);
    let y=32;
    while(y>0&&!store.isSolidAt(x,y-1,z,blockTable))y--;
    const support=store.getBlock(x,y-1,z);
    const valid=support!==255&&blockTable.isSolid(support)&&!blockTable.isFluid(support)&&
      !store.collisionIntervalsAt(x,y,z,blockTable).length&&!store.collisionIntervalsAt(x,y+1,z,blockTable).length;
    const result=valid?y:-1;
    heights.set(cell,result);
    return result;
  }
  const visited=new Map([[start,0]]);
  const q=[start];
  let near=1e9,nearest=0;
  for(let i=0;i<q.length;i++){
    const a=q[i],h=height(a);
    if(a===end)break;
    for(const offset of [-1,1,-stride,stride]){
      const b=a+offset;if(visited.has(b))continue;
      const bh=height(b);
      if(bh<1||bh>h+1.01)continue;
      const d=Math.hypot(b%stride-end%stride,Math.floor(b/stride)-Math.floor(end/stride));
      if(d<near){near=d;nearest=b;}
      q.push(b);visited.set(b,a);
    }
  }
  return {from,goal,valid:visited.has(end),start:height(start),end:height(end),near,nearest:[nearest%stride,Math.floor(nearest/stride)],visited:visited.size};
}

for(const seed of seeds)it.each([1,2,3,4])('traces an outdoor path in chapter %i seed '+seed,async stage=>{
  const report=traceField(await chapter(stage,seed));
  expect(report.valid,JSON.stringify(report)).toBe(true);
});

it('reproduces layouts in any chunk order, supports seed zero and accepts distinct 32-bit seeds',async()=>{
  const a=await chapter(1,0),b=await chapter(1,0),c=await chapter(1,0xffffffff);
  const snapshot=(s:WorldSource)=>s.chapterMap!.sites.map(t=>[t.id,t.origin,t.turn,t.spawn]);
  expect(snapshot(a)).toEqual(snapshot(b));
  expect(snapshot(a)).not.toEqual(snapshot(c));
  expect(a.chapterMap!.seed).toBe(0);
  expect(c.chapterMap!.seed).toBe(0xffffffff);
  for(const source of [a,c]){
    const report=traceField(source);
    expect(report.valid,JSON.stringify(report)).toBe(true);
  }
  const one=a.chapterMap!.map;
  const cells=one.flags.flatMap((v,i)=>v&&!a.chapterMap?.at(i%96*16,Math.floor(i/96)*16)?[i]:[]).slice(0,108);
  const sample=(s:WorldSource,k:number)=>{
    const x=k%96,z=Math.floor(k/96);
    const data=s.provider(x,0,z)!;
    let digest=0;
    for(const byte of data)digest=(Math.imul(digest,31)+byte)|0;
    return [digest,s.chapterMap!.wild!(x,z)];
  };
  const expected=cells.map(k=>sample(a,k));
  expect(cells.slice().reverse().map(k=>sample(b,k)).reverse()).toEqual(expected);
  expect(sample(a,cells[0])).toEqual(expected[0]);
  const x=cells[0]%96,z=Math.floor(cells[0]/96);
  a.provider(x,0,z)!.fill(255);
  expect(sample(a,cells[0])).toEqual(expected[0]);
  expect(cells.slice(0,5).map(k=>sample(c,k))).not.toEqual(expected.slice(0,5));
});

it.each([1,2,3,4,5])('places supported, harvestable parts and actual daytime leaders in chapter %i',async stage=>{
  const source=await chapter(stage,12345);
  const c=source.chapterMap!,map=c.map;
  const monsters=parseMonsterTable(table('monsters'));
  const {store,load}=stream(source);
  let props=0,actors=0,checked=0;
  const occupied=new Set<number>();
  const key=(x:number,z:number)=>x+1536*z;
  for(let i=0;i<map.flags.length;i++){
    const k=(i*211)%map.flags.length;
    if(!map.flags[k])continue;
    const x=k%map.width,z=Math.floor(k/map.width);
    if(c.at(x*16,z*16)){expect(c.wild!(x,z)).toHaveLength(0);continue;}
    expect(c.biomeLabel!(map.biome[k])).toBeDefined();
    load(x*16,z*16);
    for(const m of c.wild!(x,z)){
      expect(m.level).toBe('@field');
      expect(c.at(m.x,m.z)).toBeUndefined();
      expect(store.isSolidAt(m.x,m.y-1,m.z,blockTable)).toBe(true);
      if(m.kind==='monster'){
        actors++;
        expect(monsters.get(m.id)?.glb).toBeTruthy();
        expect(store.getBlock(m.x,m.y,m.z)).toBe(0);
        continue;
      }
      props++;
      expect(store.getBlock(m.x,m.y,m.z)).toBe(255);
      const part=bgParts.get(m.id)!;
      const footprint=bgPartFootprint(m,part.cell,m.dir).cells;
      for(const p of footprint)if(p.y===m.y){
        if((p.x>>4)!==x||(p.z>>4)!==z||!store.isSolidAt(p.x,p.y-1,p.z,blockTable)||occupied.has(key(p.x,p.z))){
          throw Error('Unsupported or overlapping '+JSON.stringify(m));
        }
        occupied.add(key(p.x,p.z));
      }
    }
    if(++checked>=64)break;
  }
  if(process.env.DQB_WORLD_COUNTS)console.log('wild',stage,props,actors);
  expect(props).toBeGreaterThan(0);
  expect(actors).toBeGreaterThan(0);
});

it('keeps a stage-bound cinematic room in its own local coordinate system',async()=>{
  const level='stage01_cutscene_01';
  const source=await chapter(1,42,level);
  expect(source.chapterMap).toBeUndefined();
  expect(source.bounds?.maxX).toBe(raw(level).sizeX);
});

it('matches the compact location rules and daytime leader chain against the supplied GOP tables',()=>{
  const byId=(name:string)=>new Map<number,Record<string,number>>(JSON.parse(readFileSync(
    '../pipeline/out/data/gop/'+name+'Asset.json','utf8')).assetList.map((r:{_key:number})=>[r._key,r]));
  const rows=byId('Diorama');
  expect(chapterRules.size).toBe(415);
  for(const [id,rule] of chapterRules){
    const r=rows.get(id)!;
    expect(rule).toEqual({dir:r._FixedDir,grid:r._NecessaryGrid,margin:r._HeightCorrectionRange,cave:r._Cave,underground:r._Underground});
  }
  const {outdoor}=table('monsters');
  for(const [key,r] of byId('BiomeBGParts')){
    if(r._Condition===1)expect(growthNeighbors.get(key)).toEqual(r._ConditionArgs);
    else expect(growthNeighbors.has(key)).toBe(false);
  }
  const group=byId('MonsterGroup').get(100)!;
  const id=byId('MonsterPopData').get(group._LeadMonster)!._MonsterID;
  expect(group._LeadMonster).toBe(90);
  expect(id).toBe(150);
  expect(outdoor.day['1,1,1'][0][0]).toBe(id);
  const monsters=parseMonsterTable(table('monsters'));
  const leaders=new Set<number>();
  for(const pairs of Object.values(outdoor.day) as number[][][]){
    for(const [key] of pairs){
      leaders.add(key);
      expect(monsters.get(key)?.glb).toBeTruthy();
    }
  }
  expect(leaders.size).toBe(115);
});

it('scatters fruit and branches around trees in chapter one, never in an empty field',async()=>{
  const c=(await chapter(1,12345)).chapterMap!;
  let fruit=0,twigs=0,empty=0,visited=0;
  for(let k=0;k<c.map.biome.length&&visited<130;k++){
    const cx=k%96,cz=Math.floor(k/96);
    if(c.map.biome[k]!==c.map.biome[73+96*53]||c.at(cx*16,cz*16))continue;
    const markers=c.wild!(cx,cz).filter(m=>m.kind==='bgpart');
    const trees=markers.filter(m=>m.id===31);
    if(!trees.length)empty++;
    for(const m of markers){
      if(m.id!==137&&m.id!==221)continue;
      if(m.id===137)fruit++;else twigs++;
      const radius=m.id===137?3:5;
      expect(trees.some(t=>Math.hypot(t.x-m.x,t.z-m.z)<=radius),JSON.stringify(m)).toBe(true);
    }
    visited++;
  }
  expect(fruit).toBeGreaterThan(0);
  expect(twigs).toBeGreaterThan(0);
  expect(empty).toBeGreaterThan(0);
});
