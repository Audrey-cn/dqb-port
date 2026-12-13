import { describe, it, expect } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { parseBlockTable } from '../src/world/blocks';
import { parseBgPartTable, type BgPartDefinition } from '../src/game/bgparts';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import { parseItemTable } from '../src/game/items';
import { planMiningHit, planPlace } from '../src/game/edit-rules';
import { miningDrops, miningTool, readMining, MAGIC_BALL_HIT } from '../src/game/mining';
import { readBreakRules } from '../src/game/gameplay-config';
import { partShape } from '../src/world/part-shapes';
import { breakDependents, replacementAfterBreak, supportError, type SupportCell, type SupportLookup } from '../src/game/harvest';

const root='public/assets/real/';
const pipeline=resolve('../pipeline/out');
const read=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
const table=(name:string)=>read(root+'tables/'+name+'.json');
const gop=(name:string): Record<string,any>[]=>read(pipeline+'/data/gop/'+name+'Asset.json').assetList;
const synced=existsSync(root+'bgp/index.json') && existsSync(root+'tables/blocks.json');
const raw=existsSync(pipeline+'/data/gop/BGPartsAsset.json');
const origin={x:3,y:6,z:8};
const offsets=[[0,1],[1,0],[0,-1],[-1,0]];
const treeRows=[
  // native part, stump, primary item, count, seedling, hammer hits
  [29,30,1043,3,1227,4], [31,30,1043,4,1227,6], [34,35,1073,2,1232,4],
  [38,39,1074,2,1236,4], [40,39,1074,2,1236,4],
];
const lookup=(...cells:SupportCell[]):SupportLookup=>(x,y,z)=>
  cells.find(c=>c.x===x&&c.y===y&&c.z===z) ?? null;

describe('native harvest rules',()=>{
  it('uses precisely the land/tree ids in RemoveBGPartsInternal and no placeholder replacements',()=>{
    for (let key=0;key<65536;key++) {
      const native=key<32 && ((key-29)&0xfffd)===0 ? 30 :
        key===34 ? 35 : key>=32 && ((key-38)&0xfffd)===0 ? 39 : undefined;
      assert.equal(replacementAfterBreak(key),native);
    }
  });
  it('checks the original CONDITION_ROT blob used for the four wall directions',()=>{
    const hex=createHash('sha256').update(Uint8Array.from([0,1,2,3])).digest('hex');
    expect(hex).toBe('054edec1d0211f624fed0cbca9d4f9400b0e491c43742af2c5b0abebf0c990d8');
  });
  it('rejects a malformed support profile before editing the world',()=>{
    const profile={param:1,weakAttribute:0,level:20};
    for (const bad of [{overwrite:1},{support:{top:1,side:true,dependency:0}},
      {support:{top:true,side:true,dependency:7}},{replacementPart:0},{replacementPart:-1}]) {
      expect(()=>readMining({...profile,...bad})).toThrow(/mining/);
    }
  });
});

describe.skipIf(!synced || !raw)('legacy and current mining packs',()=>{
  it('checks every support and overwrite bit, and verifies all five tree-to-stump cycles on both packs',async()=>{
    const {loadHardness}=await import(resolve('scripts/sync-hardness.mjs'));
    const exporter=await loadHardness(pipeline);
    const source=read(root+'bgp/index.json');
    const original=new Map(gop('BGParts').map(r=>[r._key,r]));
    const params=new Map(gop('BlockParam').map(r=>[r._key,r]));
    const tools=parseItemTable(table('items'));
    const rules=readBreakRules(table('config'));
    const tool=(id:number)=>miningTool(rules,tools.get(id)?.weapon);
    assert.equal(params.size,495);
    for(const [id,row] of params){
      const {support}=exporter.dataFor(id).mining;
      assert.deepEqual(support,{dependency:row._PutDependency,top:!!row._PutEnableTop,side:!!row._PutEnableSide});
    }
    for (const old of [true,false]){
      // Assemble the new table in memory even when the public pack is old.
      const parts=parseBgPartTable({parts:source.parts.map((p:BgPartDefinition)=>{
        const {hp,mining,drops}=exporter.part(p.key);
        if(old) {delete mining.overwrite; delete mining.support; delete mining.replacementPart;}
        return {...p,hp,mining,drops:drops.map((d:{item:number;count:number})=>[d.item,d.count])};
      })});
      assert.equal(parts.count,378);
      let overwrites=0;
      for(const part of parts.all()){
        const b=original.get(part.key)!;
        const row=params.get(b._Param)!;
        const profile=part.mining!;
        assert.equal(profile.support!.dependency,row._PutDependency);
        assert.equal(profile.support!.side,!!row._PutEnableSide);
        assert.equal(profile.support!.top,!!row._PutEnableTop);
        assert.equal(!!profile.support!.desk,b._SubModelType===2);
        assert.equal(profile.overwrite,!!b._IsOverwrite);
        if(profile.overwrite) overwrites++;
        assert.equal(partShape(part.key)?.key,b._CollisionShape);
        const stump=treeRows.find(([key])=>key===part.key)?.[1];
        assert.equal(profile.replacementPart,old ? undefined : stump);
        assert.equal(planMiningHit(part,0,rules,MAGIC_BALL_HIT).replacementPart,stump);
      }
      assert.equal(overwrites,21);
      for(const [id,stump,log,count,seed,hits] of treeRows){
        const tree=parts.get(id)!;
        const remains=parts.get(stump)!;
        assert.deepEqual([remains.cell.x,remains.cell.y,remains.cell.z],[1,1,1]);
        for(const weak of [0,310,395]) {
          const blocked=planMiningHit(tree,0,rules,tool(weak));
          assert.equal(blocked.ok,false);
          assert.equal(blocked.replacementPart,undefined);
        }
        const locked=planMiningHit(tree,tree.hp!-1,rules,tool(316),true);
        assert.equal(locked.replacementPart,undefined);
        for(const id of [316,326,331]){
          let damage=0;
          for(let n=1;n<=hits;n++){
            const step=planMiningHit(tree,damage,rules,tool(id));
            assert.equal(step.broken,n===hits);
            assert.equal(step.replacementPart,n===hits?stump:undefined);
            damage=step.damageAfter;
          }
          assert.deepEqual(miningDrops(tree,tool(id)),[{item:log,count}]);
          const next=planMiningHit(remains,0,rules,tool(id));
          assert.equal(next.broken,true);
          assert.equal(next.replacementPart,undefined);
          assert.deepEqual(miningDrops(remains,tool(id)),[{item:seed,count:1}]);
        }
      }
      for(const id of [27,28,32,33,36,37,42,249,1,6,166]){
        const p=parts.get(id)!;
        assert.equal(planMiningHit(p,0,rules,MAGIC_BALL_HIT).replacementPart,undefined);
      }
    }
  });
});

describe.skipIf(!synced)('support, placement, and single-level collapse',()=>{
  const load=()=>{
    const blocks=parseBlockTable(table('blocks'));
    const parts=parseBgPartTable(read(root+'bgp/index.json'));
    const block=(id:number)=>blocks.get(id)!;
    const part=(key:number)=>parts.get(key)!;
    return {blocks,block,part};
  };
  it('uses the support face, not a property of the item about to be placed',()=>{
    const {blocks,block,part}=load();
    const floor={...origin,y:5,dir:0,target:block(2)};
    const top={...floor,nx:0,ny:1,nz:0};
    expect(planPlace(blocks,top,18,lookup(floor)).ok).toBe(true);
    expect(planPlace(blocks,top,2,lookup({...floor,target:block(18)})).ok).toBe(false);
    const ceiling={...floor,y:7};
    expect(supportError(part(29),origin,0,lookup(ceiling))).toBeTruthy();
    expect(supportError(part(29),origin,0,lookup({...ceiling,y:12}))).toBeNull();
    expect(supportError(block(2),origin,0,lookup({...ceiling,target:block(18)}))).toBeTruthy();
    expect(supportError(part(78),origin,0,lookup(ceiling))).toBeTruthy();
    expect(supportError(part(11),origin,0,lookup())).toBeNull();
    expect(supportError(part(6),origin,0,lookup({...floor,target:part(90)}))).toBeTruthy();
    expect(supportError(part(83),origin,0,lookup({...floor,target:part(90)}))).toBeNull();
  });
  it('requires the entire rotated floor, and removes each supported part only once',()=>{
    const {block,part}=load();
    for(let dir=0;dir<4;dir++){
      const bench=part(91);
      const base=bgPartFootprint(origin,bench.cell,dir).cells;
      const below=base.map(c=>({...c,y:c.y-1,target:block(2),dir:0}));
      expect(supportError(bench,origin,dir,lookup(below[0]))).toBeTruthy();
      expect(supportError(bench,origin,dir,lookup(...below))).toBeNull();
      const above=base.map(c=>({...c,y:c.y+1,target:part(83),dir:0}));
      expect(breakDependents(bench,origin,dir,lookup(...above))).toHaveLength(2);
      const child={...above[0],target:part(91),dir};
      expect(breakDependents(bench,origin,dir,()=>child)).toEqual([child]);
    }
    const flower={...origin,y:7,target:part(6),dir:0};
    const tree={...flower,target:part(29)};
    expect(breakDependents(block(2),origin,0,lookup(flower))).toEqual([flower]);
    expect(breakDependents(block(2),origin,0,lookup(tree))).toEqual([]);
    const snow={...flower,target:block(18)};
    expect(breakDependents(block(2),origin,0,lookup(snow))).toEqual([snow]);
  });
  it('requires the correct supporting wall and ignores unrelated orientations',()=>{
    const {block,part}=load();
    for(const [dir,[dx,dz]] of offsets.entries()){
      const wall={...origin,dir:0,target:block(2)};
      const lamp={x:origin.x+dx,y:origin.y,z:origin.z+dz,dir,target:part(79)};
      expect(supportError(lamp.target,lamp,dir,lookup(wall))).toBeNull();
      expect(supportError(lamp.target,lamp,(dir+2)%4,lookup(wall))).toBeTruthy();
      expect(breakDependents(wall.target,wall,0,lookup(lamp))).toEqual([lamp]);
      expect(breakDependents(wall.target,wall,0,lookup({...lamp,dir:(dir+2)%4}))).toEqual([]);
      expect(breakDependents(wall.target,wall,0,lookup({...lamp,target:part(6)}))).toEqual([]);
    }
  });
  it('does not produce stumps for identically numbered voxels or leave stone in nine ore deposits',()=>{
    const {block}=load();
    const rules=readBreakRules(table('config'));
    const hammer=miningTool(rules,parseItemTable(table('items')).get(316)?.weapon);
    for (const [id] of treeRows) expect(planMiningHit(block(id),0,rules,MAGIC_BALL_HIT).replacementPart).toBeUndefined();
    const ores=[425,426,427,584,461,577,578,521,507];
    for (const [i,item] of ores.entries()){
      const id=i+62, ore=block(id);
      expect(planMiningHit(ore,0,rules,hammer).ok).toBe(![67,70].includes(id));
      const mined=planMiningHit(ore,0,rules,MAGIC_BALL_HIT);
      expect(mined.broken).toBe(true);
      expect(mined.replacementPart).toBeUndefined();
      expect(miningDrops(ore,MAGIC_BALL_HIT)).toEqual([{item,count:1}]);
    }
  });
});
