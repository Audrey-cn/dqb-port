import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {Vector3} from 'three/webgpu';
import {parseConfig} from '../src/core/config';
import {parseWorldFile} from '../src/assets/world-format';
import {boomLength} from '../src/player/chase-camera';
import {Player} from '../src/player/player';
import {parseBlockTable} from '../src/world/blocks';
import {ChunkStore} from '../src/world/chunk-store';
import {createPartCollider, intersectsPartBody} from '../src/world/part-collision';
import {createRealLevelSource} from '../src/world/real-level';

const assets='public/assets/';
const json=(path:string)=>JSON.parse(readFileSync(assets+'real/'+path+'.json','utf8'));
const config=parseConfig(json('tables/config'));
const blocks=parseBlockTable(json('tables/blocks'));
const name='stage02_01_startpoint';
function diorama(path:string){
  const world=parseWorldFile(Uint8Array.from(readFileSync(assets+path)).buffer);
  if(world.format!=='real')throw Error(path);
  return world.diorama;
}

function driver(store:ChunkStore,flight=false){
  const player=new Player(config,store,blocks,flight);
  const tick=(moveX=0,moveY=0,jump=false,toggle=false,vertical=0)=>player.update({
    consumeModeToggle:()=>toggle, consumeJump:()=>jump, moveX,moveY,sprint:false,vertical,
  } as Parameters<Player['update']>[0],1/config.simulationHz);
  return {player,tick,p:player.position};
}

function swamp(){
  const d=diorama('real/world/'+name+'.blocks.bin');
  const source=createRealLevelSource(d,name,16,null,blocks);
  const store=new ChunkStore(16);
  store.ensureChunk(0,0,0).blocks.set(source.provider(0,0,0)!);
  for(const {id,x,y,z,dir} of d.bgParts)store.parts.register(id,x,y,z,dir);
  const controls=driver(store);
  controls.player.setBounds(source.bounds!);
  return {...controls,store};
}

it('tracks every DQBW anchor including liquids without indexing past any level boundary',()=>{
  const manifest=json('manifest') as {kind:string;path:string;id:string}[];
  const counts={levels:0,total:0,marker:0,fluid:0,solid:0,fluidBody:0,activeBody:0,branches:0,trees:0};
  const outside:string[]=[];
  for(const entry of manifest.filter(e=>e.kind==='world')){
    const d=diorama(entry.path);
    counts.levels++;
    const source=createRealLevelSource(d,entry.id.slice(6),16,null,blocks);
    const store=new ChunkStore(16);
    for(const {x,y,z,id,dir} of d.bgParts){
      counts.total++;
      if(x<0||x>=d.sizeX||y<0||y>=d.sizeY||z<0||z>=d.sizeZ){
        outside.push([entry.id,x,y,z].join(','));
        continue;
      }
      const chunk=[x>>4,y>>4,z>>4] as const;
      if(!store.getChunk(...chunk))store.ensureChunk(...chunk).blocks.set(source.provider(...chunk)!);
      store.parts.register(id,x,y,z,dir);
      const raw=store.getBlock(x,y,z);
      if(raw===255)counts.marker++;
      else if(blocks.isFluid(raw))counts.fluid++;
      else {
        expect(raw).toBe(61);
        counts.solid++;
      }
      if(id===221 || id===253){
        counts.branches++;
        expect(store.isSolidAt(x,y,z,blocks)).toBe(false);
      }
      const part=store.parts.anchorAt(x,y,z);
      if(!part)continue;
      const active=store.isPartActive(part,blocks);
      if(active)counts.activeBody++;
      if(blocks.isFluid(raw) && active)counts.fluidBody++;
      if(id===22||id===23){
        counts.trees++;
        expect(active).toBe(true);
        expect(store.isSolidPoint(x+0.5,y+1.55,z+0.5,blocks)).toBe(true);
      }
    }
  }
  expect(counts).toEqual({levels:342,total:16126,marker:15977,fluid:124,solid:21,
    fluidBody:116,activeBody:7296,branches:338,trees:86});
  expect(outside).toEqual(['10,1,32','14,1,32','14,2,32','19,1,32'].map(s=>'world:stage01_cutscene_03,'+s));
});

it('keeps the hanging trunk and walkable gap in all four original rotations',()=>{
  const expected=[
    [[0,1.5,-1,1],[1,4,-1,1]], [[-1,1,-.5,1],[-1,1,-3,0]],
    [[-.5,1,0,2],[-3,0,0,2]], [[0,2,0,1.5],[0,2,1,4]],
  ];
  for(const dir of [0,1,2,3]){
    const part=createPartCollider(23,0,0,0,dir)!;
    expect(part.boxes.map(b=>[b.minX,b.maxX,b.minZ,b.maxZ])).toEqual(expected[dir]);
    const b=part.boxes[1], x=(b.minX+b.maxX)/2,z=(b.minZ+b.maxZ)/2;
    expect(b.minY).toBeCloseTo(1.7);
    expect(b.maxY).toBeCloseTo(2.7);
    const hit=(y:number)=>intersectsPartBody(part,{x,y,z},.25,1.5);
    expect(hit(.2)).toBe(false);
    expect(hit(.21)).toBe(true);
    expect(hit(2.7)).toBe(false);
    expect(intersectsPartBody(part,{x:.5,y:0,z:.5},.25,1.5)).toBe(true);
  }
});

function shared(){
  const store=new ChunkStore(16);
  for(const x of [0,1])store.ensureChunk(x,0,0).blocks.fill(2,0,256);
  const put=(id:number,x:number,y:number,z:number,raw=255)=>{
    store.setBlock(x,y,z,raw);
    store.parts.register(id,x,y,z,0);
  };
  put(23,14,1,9,16); // Branch spans x=15..18 across the chunk boundary.
  return {store,put};
}

it('retains both colliders, separate vertical intervals and a foreign box at a soft marker',()=>{
  for(const removeTrunk of [true,false]){
    const {store:s,put}=shared();
    put(94,16,2,9);
    put(221,17,2,9);
    expect(s.parts.allAt(15,2,9)).toHaveLength(1); // Main and sub belong to one part.
    expect(s.parts.allAt(16,2,9).map(p=>p.id)).toEqual([94,23]);
    expect(s.collisionIntervalsAt(16,2,9,blocks)).toEqual([
      {minY:2,maxY:2.5},{minY:1+Math.fround(1.7),maxY:3}]);
    expect(s.isSolidPoint(16.5,2.6,9.5,blocks)).toBe(false);
    expect(s.isSolidPoint(17.5,2.6,9.5,blocks)).toBe(false);
    expect(s.isSolidPoint(17.5,2.8,9.5,blocks)).toBe(true);
    if(removeTrunk)s.parts.remove(14,1,9);
    else s.setBlock(16,2,9,0);
    expect(s.parts.allAt(16,2,9).map(p=>p.id)).toEqual(removeTrunk?[94]:[23]);
    expect(s.isSolidPoint(16.5,2.2,9.5,blocks)).toBe(removeTrunk);
    expect(s.isSolidPoint(16.5,2.8,9.5,blocks)).toBe(!removeTrunk);
    expect(s.getBlock(14,1,9)).toBe(16);
  }
});

it('suspends a streamed-out owner and removes all extents on a changed liquid voxel',()=>{
  const {store:s}=shared();
  s.deleteChunk(0,0,0);
  expect(s.isSolidPoint(17.5,2.8,9.5,blocks)).toBe(false);
  s.ensureChunk(0,0,0);
  s.setBlock(14,1,9,16);
  expect(s.isSolidPoint(17.5,2.8,9.5,blocks)).toBe(true);
  s.setBlock(14,1,9,2);
  expect(s.parts.allAt(17,2,9)).toHaveLength(0);
  s.setBlock(14,1,9,16);
  expect(s.isSolidPoint(17.5,2.8,9.5,blocks)).toBe(false);
});

it('walks below the actual swamp tree, strikes the branch on jump and lands on it from above',()=>{
  const {player,p,tick,store}=swamp();
  expect(store.getBlock(3,0,6)).toBe(16);
  player.teleport(.5,0,4.5);
  tick();
  for(let i=0;i<30;i++)tick(1);
  expect(p.x).toBeCloseTo(.5+30*config.playerSpeed/config.simulationHz);
  expect(p.y).toBe(0);
  expect(player.grounded).toBe(true);
  let apex=0;
  for(let i=0;i<45;i++){
    tick(0,0,i===0);
    apex=Math.max(apex,p.y);
  }
  expect(apex).toBeCloseTo(.2,5);
  expect(player.grounded).toBe(true);
  for(let i=0;i<30;i++)tick(0,-1);
  expect(p.z).toBeCloseTo(5.5-config.playerWidth/2);
  expect(p.y).toBe(0);
  player.teleport(2.5,5,4.5);
  for(let i=0;i<60;i++)tick();
  expect(player.grounded).toBe(true);
  expect(p.y).toBeCloseTo(2.7,5);
});

it('allows only a short enough step under the live overhang',()=>{
  for(const id of [183,94]){
    const {store,put}=shared();
    put(id,16,1,9);
    const {player,p,tick}=driver(store);
    player.teleport(16.5,1,8.5);
    tick();
    for(let i=0;i<12;i++)tick(0,-1);
    if(id===183)expect(p.z).toBeGreaterThan(9);
    else expect(p.z).toBeCloseTo(9-config.playerWidth/2);
    expect(p.y).toBeCloseTo(id===183 ? 1.01 : 1);
  }
});

it('keeps the world floor walkable after flying at a nonzero lower bound',()=>{
  const {player,p,tick}=driver(new ChunkStore(16),true);
  player.setBounds({minX:-4,minY:-3,minZ:-4,maxX:4,maxY:4,maxZ:4});
  player.teleport(0,-3,0);
  tick(0,0,false,true,-1);
  expect(p.y).toBe(-3);
  expect(player.grounded).toBe(false);
  tick(0,0,false,true);
  expect(player.grounded).toBe(true);
  tick(0,0,true);
  expect(p.y).toBeGreaterThan(-3);
  expect(player.grounded).toBe(false);
});

it('clips the camera to branches, thin faces and the inclined stair plane',()=>{
  const {store:s}=swamp();
  const faces=(x:number,y:number,z:number)=>s.collisionFacesAt(x,y,z,blocks);
  const eye=new Vector3(2.5,1.35,4.5);
  expect(boomLength(eye,new Vector3(0,0,-1),faces)).toBeCloseTo(4.25);
  expect(boomLength(eye,new Vector3(0,0,1),faces)).toBeCloseTo(.82);
  expect(boomLength(eye,new Vector3(0,1,0),faces)).toBeCloseTo(.17);
  const {store,put}=shared();
  const probe=(x:number,y:number,z:number)=>store.collisionFacesAt(x,y,z,blocks);
  const back=new Vector3(0,0,-1);
  put(255,8,3,6);
  expect(boomLength(new Vector3(8.5,3.5,8.5),back,probe)).toBeCloseTo(2.12);
  put(61,8,3,6);
  expect(boomLength(new Vector3(8.5,3.75,8.5),back,probe)).toBeCloseTo(2.25-.14*Math.SQRT2-.04);
});
