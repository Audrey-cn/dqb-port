import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {Vector3} from 'three/webgpu';
import {parseChapterTable} from '../src/game/chapters';
import {Inventory} from '../src/game/inventory';
import {areaKey,enterArea,islandKey,resumeLevel} from '../src/game/journey';
import {parseMonsterTable} from '../src/game/monsters';
import {Defence} from '../src/game/defence';
import {SaveStore} from '../src/game/save';
import {boomLength} from '../src/player/chase-camera';

const table = (name:string) => JSON.parse(readFileSync('public/assets/real/tables/' + name + '.json','utf8'));
const chapters = parseChapterTable(table('chapters'));
const ch = chapters.get(1)!;
const player = {x:4,y:5,z:6,pitch:0,yaw:1,mode:'walk' as const};
const inventory = new Inventory().toJSON();
const memory = () => {
  const db = new Map<string,string>();
  return new SaveStore({getItem:k=>db.get(k)??null,setItem:(k,v)=>{db.set(k,v);},removeItem:k=>{db.delete(k);}});
};
describe('area saves and overflow',()=>{
  it('keeps the original start key and namespaces shared maps, islands and stages',()=>{
    expect(areaKey(ch,ch.startLevel)).toBe('real:'+ch.startLevel);
    expect(areaKey(ch,'shared')).not.toBe(areaKey(chapters.get(2)!,'shared'));
    expect(new Set([islandKey(1,1),islandKey(2,1),islandKey(1,16)]).size).toBe(3);
  });
  it('resumes the latest successful save without copying edits or resetting story items',()=>{
    const store=memory();
    const world=areaKey(ch,ch.startLevel);
    const camp=areaKey(ch,ch.townLevel!);
    const a=store.save(world,{chapter:1,inventory,player,savedAt:10,
      edits:[[1,2,3,4]],parts:[[78,2,4,5,3]],deadMonsters:['npc1'],
      journey:{claimed:[],harvested:['1,2,3'],seenItems:[],gates:[],townScore:0}})!;
    const b=store.save(camp,{chapter:1,inventory,player:{...player,x:8},savedAt:12,
      quests:{'1':'completed'},crafted:[[405,2]],time:{day:2,fraction:.5},
      journey:{claimed:['wave:4','room:5'],harvested:['2,4,5'],seenItems:[67],gates:[2],townScore:1790}})!;
    store.rememberArea(b);
    const last=store.lastArea(1);
    expect(resumeLevel(ch,last)).toBe(ch.townLevel);
    expect(store.lastArea(2)).toBeNull();
    const restored=enterArea(world,1,store.load(world),last,player)!;
    expect(restored.player).toEqual(player);
    expect(restored.edits).toEqual(a.edits);
    expect(restored.parts).toEqual(a.parts);
    expect(restored.deadMonsters).toEqual(a.deadMonsters);
    expect(restored.quests).toEqual(b.quests);
    expect(restored.crafted).toEqual(b.crafted);
    expect(restored.time).toEqual(b.time);
    expect(restored.journey).toEqual({...b.journey,harvested:['1,2,3']});
    const next=enterArea('real:1:elsewhere',1,null,last,player)!;
    expect([next.parts,next.edits,next.deadMonsters,next.journey?.harvested]).toEqual([[],[],[],[]]);
    expect(enterArea('real:2:elsewhere',2,null,last,player)).toBeNull();
    expect(enterArea(camp,1,b,a,player)).toBe(b);
  });
  it('allows swapping with a full hotbar and checks repeated materials together',()=>{
    const inv=new Inventory(2);
    for (const item of [6,7,8]) inv.add(item,3);
    expect(inv.equipFromBag(2)).toBe(false);
    inv.select(1);
    expect(inv.equipFromBag(0)).toBe(true);
    expect(inv.selectedSlot?.item).toBe(8);
    expect(inv.overflow).toEqual([{item:7,count:3}]);
    expect(inv.hasAll([{item:7,count:2},{item:7,count:2}])).toBe(false);
    expect(Inventory.fromJSON(inv.toJSON(),inv.size).toJSON()).toEqual(inv.toJSON());
  });
});
describe('defence checkpoints',()=>{
  const monsters=parseMonsterTable(table('monsters'));
  it('all 30 defences can be advanced using only their own spawns',()=>{
    let count=0;
    for(const id of table('monsters').waves.map((w:{id:number})=>w.id)){
      const state=new Defence(monsters.wave(id)!);
      while(!state.complete){
        count++;
        const phaseIndex=state.index;
        if(state.group.target) expect(state.defeated(1)).toBe(false);
        for(const phase of state.group.spawns){
          expect(state.tick(100,true)).toBe(phase);
          expect(state.tick(100,true)).toBeNull();
          state.loading=false;
          for(const m of phase.monsters) for(let i=0;i<m.count && state.index===phaseIndex;i++) state.defeated(m.id);
          if(state.index!==phaseIndex) break;
        }
        expect(state.index).toBe(phaseIndex+1);
      }
    }
    expect(count).toBe(54);
  });
  it('waits while enemies are present and records each objective only once',()=>{
    const state=new Defence(monsters.wave(4)!);
    expect(state.tick(.1,false)).toBeNull();
    expect(state.tick(4.9,false)?.id).toBe(10);
    state.loading=false;
    expect(state.tick(1,true)).toBeNull();
    expect(state.tick(10,true)?.id).toBe(11);
  });
});
it('clips the third-person camera against walls without changing the eye ray',()=>{
  const eye=new Vector3(.5,2.1,.5), back=new Vector3(0,0,1);
  expect(boomLength(eye,back,()=>false)).toBeGreaterThan(4);
  expect(boomLength(eye,back,(_x,_y,z)=>z===2)).toBeLessThan(1.5);
  expect(eye.z).toBe(.5);
});
