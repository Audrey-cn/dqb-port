import { describe, expect, it } from 'vitest';
import { Scene } from 'three/webgpu';
import { AssetRegistry } from '../src/assets/registry';
import { ActorTable } from '../src/game/actors';
import { Cast } from '../src/game/cast';
import { actionFor,attackVolume } from '../src/game/melee';
import { MonsterMotion } from '../src/game/monster-motion';
import { MonsterTable } from '../src/game/monsters';
import { ChunkStore } from '../src/world/chunk-store';
import { realBlockTable } from './gameplay-helpers';

const blocks=realBlockTable([{id:2,name:{ja:'土'},hp:6}]);
const monster={
  id:1,hp:100,attack:10,defence:2,radius:.32,height:1.4,walkSpeed:1,runSpeed:3,
  senseRange:10,linkRange:3,cooldown:2,isDaytimeOnly:false,isNightOnly:false,
  name:{ja:null,en:null},glb:null,drops:[],
  clips:{idle:null,walk:null,run:null,attack:null,death:null,damage:null},
};
const monsters=new MonsterTable([monster],[{
  id:1,quest:36,chapter:1,phase:0,bgm:0,rewardItem:0,rewardCount:0,diorama:0,
  cutscene:0,startDirection:0,endDirection:0,levelUp:0,
  phases:[{id:10,type:1,condition:1,args:[1,0],limitTime:0,popPosition:1,minDistance:4,maxDistance:5,
    monsters:[{id:1,count:1,group:0}]}],
}]);
const marker={kind:'monster' as const,id:1,x:2,y:1,z:3,dir:0};
function setup(){
  const store=new ChunkStore(8);
  store.ensureChunk(0,0,0).blocks.fill(2,0,64);
  const scene=new Scene();
  const cast=new Cast({scene,monsters,store,blocks,registry:new AssetRegistry(),actors:new ActorTable([])});
  return {store,cast,scene,motion:new MonsterMotion(store,blocks)};
}

describe('field and event collision',()=>{
  it('follows a one-cell climb and gravity after its support is removed',async()=>{
    const {store,cast}=setup();
    for(let x=3;x<8;x++)store.setBlock(x,1,3,2);
    await cast.spawnRegion([marker]);
    const target={x:6.5,y:2,z:3.5};
    for(let i=0;i<90;i++)cast.update(1/60,target,'day',()=>{});
    const m=cast.monsters[0];
    expect(m.x).toBeGreaterThan(4.9);
    expect(m.y).toBe(2);
    for(let x=3;x<8;x++)store.setBlock(x,1,3,0);
    for(let i=0;i<10;i++)cast.update(1/60,target,'day',()=>{});
    expect(m.y).toBe(1);
    expect(m.scene.position.y).toBe(1);
    cast.dispose();
  });
  it('routes around a solid wall and never clips through it at low frame rates',async()=>{
    const {store,cast}=setup();
    for(let z=2;z<=4;z++)for(let y=1;y<=2;y++)store.setBlock(3,y,z,2);
    await cast.spawnRegion([marker]);
    const target={x:5.5,y:1,z:3.5};
    let hits=0;
    const m=cast.monsters[0];
    for(let i=0;i<60;i++){
      cast.update(.1,target,'day',()=>hits++);
      expect(m.x>=3 && m.x<4 && m.z>=2 && m.z<5).toBe(false);
    }
    expect(hits).toBeGreaterThan(0);
    cast.dispose();
  });
  it('blocks incoming and outgoing attacks across a wall, cliff, or missing chunk',async()=>{
    const {store,cast}=setup();
    await cast.spawnRegion([marker]);
    const m=cast.monsters[0];
    const target={x:4.1,y:1,z:3.5};
    m.x=2.7;
    for(let z=0;z<8;z++)for(let y=1;y<=2;y++)store.setBlock(3,y,z,2);
    let hits=0;
    for(let i=0;i<60;i++)cast.update(1/60,target,'day',()=>hits++);
    expect(hits).toBe(0);
    expect(cast.reachable(m,target,true)).toBe(false);
    const v=attackVolume(actionFor(301,'normal')!.effects[0],target,{x:-1,z:0},0);
    expect(cast.meleeTargets(target,v,1.6)).toEqual([]);
    expect(cast.eventRoute(1,true,m,target)).toBeUndefined();
    store.setBlock(3,1,3,0);store.setBlock(3,2,3,0);
    expect(cast.reachable(m,target)).toBe(true);
    expect(cast.meleeTargets(target,v,1.6)).toEqual([m]);
    expect(cast.reachable(m,{...target,y:4})).toBe(false);
    expect(cast.reachable(m,{...target,x:8.1},true)).toBe(false);
    expect(cast.eventRoute(1,true,m,target)).toBeDefined();
    cast.dispose();
  });
  it('refuses to step off loaded ground, preserves deaths and excludes events from streaming',async()=>{
    const {cast,motion}=setup();
    const a=cast.spawnRegion([marker]);
    const b=cast.spawnRegion([marker]);
    await Promise.all([a,b]);
    expect(cast.monsters).toHaveLength(1);
    const m=cast.monsters[0];
    expect(motion.floor(m,9,1,3)).toBeUndefined();
    const event=await cast.spawnEvent(marker,true);
    cast.damageMonster(m,100);
    cast.unloadRegion([marker]);
    expect(cast.monsters).toEqual([event]);
    expect(cast.deadMonsterKeys()).toEqual([m.key]);
    await cast.spawnRegion([marker]);
    expect(cast.monsters).toEqual([event]);
    cast.dismissEvent(event!);
    expect(cast.monsters).toHaveLength(0);
    cast.dispose();
  });
  it('discards an asynchronous load after unload and permits later re-entry',async()=>{
    const {cast}=setup();
    const pending=cast.spawnRegion([marker]);
    cast.unloadRegion([marker]);
    await pending;
    expect(cast.monsters).toHaveLength(0);
    await cast.spawnRegion([marker]);
    expect(cast.monsters).toHaveLength(1);
    cast.dispose();
  });
});
