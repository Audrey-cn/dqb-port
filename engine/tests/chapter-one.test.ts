import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BANNER_BASE, BANNER_CLAIM, BANNER_ITEM, BANNER_PART, PIPPA_ARRIVAL, PIPPA_OWNER,
  REPAIR_CLAIM, TOWN_ONE, bannerSet, pippaArrival, pippaLines, pippaSpots, plantBanner, recoverBanner,
  repairProgress,
} from '../src/game/chapter-one';
import type { SpawnMarker } from '../src/world/sources';
import { Inventory } from '../src/game/inventory';
import { parseItemTable } from '../src/game/items';
import { enterArea } from '../src/game/journey';
import { parseQuestBook, type QuestContext, type QuestPhases } from '../src/game/quests';
import { parseRecipeBook } from '../src/game/recipes';
import { parseBlockTable } from '../src/world/blocks';
import { parseBgPartTable } from '../src/game/bgparts';
import { previewBlueprint } from '../src/game/quest-blueprint';
import { SaveStore } from '../src/game/save';
import { placementCue } from '../src/game/impact-audio';

const base: SpawnMarker = {kind:'bgpart',id:BANNER_BASE,x:18,y:3,z:16,dir:1};
const markers: SpawnMarker[] = [[6,3,10],[4,3,7],[4,2,7],[9,3,3],[11,3,5]]
  .map(([x,y,z],i)=>({kind:'npc',id:i+1,x,y,z,dir:0}));
const player={x:17.5,y:3,z:15.5,yaw:0,pitch:0,mode:'walk' as const};

describe('chapter-one town',()=>{
  it('only consumes the owned banner at the pedestal, once, then persists the pending arrival',()=>{
    const bag = new Inventory(), claimed = new Set<string>(), phases: QuestPhases = new Map();
    const plant = (level:string|null, part:number) => plantBanner(level,part,bag,claimed,phases);
    expect(plant(TOWN_ONE,BANNER_BASE)).toBe(false);
    bag.add(BANNER_ITEM,1);
    expect(plant('stage01_01_tutorial01',BANNER_BASE)).toBe(false);
    expect(plant(null,BANNER_BASE)).toBe(false);
    expect(plant(TOWN_ONE,BANNER_PART)).toBe(false);
    expect(bag.count(BANNER_ITEM)).toBe(1);
    expect(claimed.size).toBe(0);
    expect(plant(TOWN_ONE,BANNER_BASE)).toBe(true);
    expect(bag.count(BANNER_ITEM)).toBe(0);
    expect(claimed).toEqual(new Set([BANNER_CLAIM,PIPPA_ARRIVAL]));
    const db = new Map<string,string>();
    const store = new SaveStore({getItem:k=>db.get(k)??null,setItem:(k,v)=>{db.set(k,v);},removeItem:k=>db.delete(k)});
    const saved=store.save('real:1:'+TOWN_ONE,{chapter:1,inventory:bag.toJSON(),player,savedAt:1,
      journey:{claimed:[...claimed],seenItems:[1403],gates:[],harvested:[],townScore:0}})!;
    store.rememberArea(saved);
    const arrived = enterArea('real:stage01_01_tutorial01',1,null,store.lastArea(1),player)!;
    const flags=new Set(arrived.journey!.claimed);
    expect(flags.has(PIPPA_ARRIVAL)).toBe(true);
    flags.delete(PIPPA_ARRIVAL);
    expect(bannerSet(flags,phases)).toBe(true);
    expect(recoverBanner(bag,new Set([1403]),flags,phases)).toBe(false);
    bag.add(BANNER_ITEM,1);
    expect(plantBanner(TOWN_ONE,BANNER_BASE,bag,flags,phases)).toBe(false);
    expect(bag.count(BANNER_ITEM)).toBe(1);
  });

  it('repairs only the recorded, lost W23 banner, and honours existing quest progress',()=>{
    const bag=new Inventory(), seen=new Set<number>(), claimed=new Set<string>(), phases:QuestPhases=new Map();
    const recover=()=>recoverBanner(bag,seen,claimed,phases);
    expect(recover()).toBe(false);
    seen.add(BANNER_ITEM);
    phases.set(1,'available');
    expect(recover()).toBe(true);
    expect(recover()).toBe(false);
    expect(bag.count(1403)).toBe(1);
    bag.remove(1403,1);
    for (const id of [1,2,3,5]) for (const phase of ['active','ready','completed'] as const) {
      phases.clear();
      phases.set(id,phase);
      expect(bannerSet(claimed,phases)).toBe(true);
      expect(recover()).toBe(false);
    }
    expect(bag.count(1403)).toBe(0);
  });

  it('places Pippa around the actual rotated flag centre at GameConfig 422 / 100',()=>{
    expect(pippaSpots({...base,id:205})).toEqual([]);
    const spots=pippaSpots(base);
    expect(spots[0]).toMatchObject({kind:'npc',id:28,x:19,y:3,z:15,dir:3});
    expect(new Set(spots.map(p=>p.dir)).size).toBe(4);
    for (const {x,z} of spots) expect(Math.hypot(x+.5-player.x,z+.5-player.z)).toBe(2);
    expect(pippaArrival(base,{x:17.5,z:12.56},()=>true)).toMatchObject({x:17,z:13});
    expect(pippaArrival(base,{x:17.5,z:13.5},()=>true)).toMatchObject({x:19,z:15});
    expect(pippaArrival(base,player,m=>m.x!==19)?.x).not.toBe(19);
    expect(pippaArrival(base,player,()=>false)).toBeUndefined();
  });

  it('uses all five marker ids and exactly block ids 1 to 248, never room score, empty or parts',()=>{
    const cells=[...markers,{...base,id:1}];
    for (let block=0;block<=255;block++) {
      const correct = block >= 1 && block <= 248;
      expect(repairProgress(cells,()=>block,markers[0])).toEqual({correct,count:correct?5:0});
    }
    expect(repairProgress(cells,()=>2,base)).toEqual({count:5,correct:false});
    expect(repairProgress(cells.slice(1),()=>2,markers[0])).toEqual({count:4,correct:false});
    const {correct}=repairProgress(cells,(_,y)=>y===2?2:0,markers[2]);
    expect(placementCue({id:2},{correct})).toBe('se_locate_correct');
  });
});

const root='public/assets/real/';
const gopDir='../pipeline/out/data/gop/';
const json=(path:string)=>JSON.parse(readFileSync(path+'.json','utf8'));
const table=(name:string)=>json(root+'tables/'+name);
type SourceRow={_key:number;_Arg:number;_Command:number;_Text:string;_Param:number};
const raw=(name:string,key:number):SourceRow=>json(gopDir+name).assetList.find((r:SourceRow)=>r._key===key);

describe.skipIf(!existsSync(root+'tables/quests_all.json'))('chapter one real tables',()=>{
  it('matches the actual five NPC markers, pedestal, workbench and Pippa model',()=>{
    const town=json(root+'world/'+TOWN_ONE+'.header');
    for (const {id,x,y,z} of markers) {
      expect(town.npcs).toContainEqual(expect.objectContaining({npcId:id,posX:x,posY:y,posZ:z}));
    }
    expect(town.bgParts).toContainEqual({bgPartsId:BANNER_BASE,posX:base.x,posY:base.y,posZ:base.z,dir:base.dir});
    expect(town.bgParts).toContainEqual({bgPartsId:147,posX:23,posY:3,posZ:21,dir:2});
    expect(town.bgParts.filter((r:{bgPartsId:number})=>r.bgPartsId===2)).toHaveLength(7);
    expect(table('actors').actors).toContainEqual(expect.objectContaining({
      id:28,townNpcKey:PIPPA_OWNER,glb:'character:npc_c004_e008',
    }));
    expect(table('npc_heads').owners[PIPPA_OWNER]).toEqual(['head:45','head:14']);
  });

  it.skipIf(!existsSync(gopDir+'DioramaContentsStage1Asset.json'))('checks commands, NPC pop and lines against local GOP',()=>{
    for (let id=1;id<=5;id++) {
      expect(raw('DioramaContentsStage1Asset',10090+id)).toMatchObject({_Command:23,_Arg:id});
    }
    expect(raw('EventScene1AssetCH',14225)).toMatchObject({_Command:14,_Args:[1403,1]});
    expect(raw('TownNpcAsset',PIPPA_OWNER)).toMatchObject({_Stage:1,_PopFlagLevel:1,_PopTownLevel:0,_TalkScene:1});
    expect(raw('TownNpcTalkAsset',1)).toMatchObject({_TownInScene:10030});
    for (const lang of ['CH','EN']) {
      const lines=[10030,10031,10032].map(id=>raw('EventScene1Asset'+lang,id)._Text
        .replace(/^(?:＊「|\*: )/,'').replace('<key>','').replace('<br>　','\n'));
      expect(pippaLines(lang==='CH')).toEqual(lines);
    }
    const grass=raw('BGPartsAsset',2);
    expect(raw('BlockParamAsset',grass._Param)).toMatchObject({_DropItems:[405,0],_DropCounts:[1,1]});
  });

  it('requires the banner, gives five earth and exactly one torch batch, then gates an enclosed room and two beds',()=>{
    const items=parseItemTable(table('items'));
    const book=parseQuestBook(table('quests_all'));
    const recipes=parseRecipeBook(table('recipes'),table('stations'),items);
    const bag=new Inventory(), flags=new Set<string>(), phases:QuestPhases=new Map();
    let made=0;
    const crafted=new Map<number,number>();
    const ctx:QuestContext={
      inventoryCount:id=>bag.count(id),craftedCount:id=>crafted.get(id)??0,
      deliver:(id,n)=>bag.remove(id,n),
      achievedDiorama:id=>flags.has('diorama:'+id),lenientRoom:false,
      roomEnclosed:false,roomMatchId:null,townLevel:1,bannerRaised:false,
    };
    const accept=(id:number)=>{
      const q=book.get(id)!;
      expect(q.owner).toBe(PIPPA_OWNER);
      expect(book.accept(q,phases,ctx)).toBe(true);
      for (const grant of book.grants(id,'begin')) bag.add(grant.item,grant.count);
      expect(book.accept(q,phases,ctx)).toBe(false);
    };
    const acceptAny=(id:number)=>{
      const q=book.get(id)!;
      expect(book.accept(q,phases,ctx)).toBe(true);
      for (const grant of book.grants(id,'begin')) bag.add(grant.item,grant.count);
    };
    const deliver=(id:number)=>{
      const q=book.get(id)!;
      const result=book.turnIn(q,phases,ctx);
      expect(result).not.toBeNull();
      if(result?.reward) bag.add(result.reward.item,result.reward.count);
      expect(book.turnIn(q,phases,ctx)).toBeNull();
    };
    const craft=(id:number)=>{
      const result=recipes.craft(recipes.get(id)!,bag,{
        stage:1,requireStation:true,stationAvailable:s=>items.get(s.item)?.bgPart===147,
      });
      if(result.ok) crafted.set(id,(crafted.get(id)??0)+1);
      return result;
    };
    bag.add(1403,1);
    expect(book.accept(book.get(1)!,phases,ctx)).toBe(false);
    expect(plantBanner(TOWN_ONE,189,bag,flags,phases)).toBe(true);
    ctx.bannerRaised=bannerSet(flags,phases);
    accept(1);
    expect(bag.count(1001)).toBe(5);
    ctx.roomEnclosed=true;
    expect(book.evaluate(book.get(1)!,phases,ctx)).toBe('active');
    ctx.roomEnclosed=false;
    expect(bag.remove(1001,5)).toBe(true);
    flags.add(REPAIR_CLAIM);
    deliver(1);
    accept(2);
    expect([bag.count(701),bag.count(438)]).toEqual([1,1]);
    expect(craft(4).ok).toBe(true);
    expect([bag.count(701),bag.count(438),bag.count(1278)]).toEqual([0,0,5]);
    expect(book.evaluate(book.get(2)!,phases,ctx)).toBe('ready');
    made++;
    deliver(2);
    accept(3);
    expect(book.evaluate(book.get(3)!,phases,ctx)).toBe('active');
    expect(bag.remove(1278,1)).toBe(true);
    ctx.roomEnclosed=true;
    ctx.roomMatchId=1;
    deliver(3);
    accept(5);
    expect(book.evaluate(book.get(5)!,phases,ctx)).toBe('active');
    bag.add(405,6);
    for(let i=0;i<2;i++) expect(craft(44).ok).toBe(true);
    expect([bag.count(405),bag.count(1297)]).toEqual([0,2]);
    ctx.roomMatchId=5;
    deliver(5);
    expect(book.phaseOf(book.get(6)!,phases,ctx)).toBe('available');
    accept(6);
    expect(book.evaluate(book.get(6)!,phases,ctx)).toBe('active');
    bag.add(124,5);
    expect(book.evaluate(book.get(6)!,phases,ctx)).toBe('ready');
    deliver(6);
    expect([bag.count(124),book.phaseOf(book.get(9)!,phases,ctx)]).toEqual([3,'available']);
    accept(9);
    const branchBefore=bag.count(438);
    bag.add(438,3);
    expect(craft(49).ok).toBe(true);
    expect(bag.count(438)).toBe(branchBefore);
    deliver(9);
    expect(book.phaseOf(book.get(10)!,phases,ctx)).toBe('available');
    accept(10);
    const plan=book.get(10)!.blueprint!;
    const blocks=parseBlockTable(table('blocks'));
    const parts=parseBgPartTable(json(root+'bgp/index'));
    const world={items,blocks,parts,read:()=>null,count:(id:number)=>bag.count(id),blocked:()=>undefined};
    const pv=previewBlueprint(plan,{x:10,y:5,z:10},0,world);
    const cost=Object.fromEntries(pv.cost.map(c=>[c.item,c.count]));
    expect(cost[1001]).toBe(48);
    expect(cost[1280]).toBe(1);
    expect(cost[1408]).toBe(1);
    expect(cost[1347]).toBe(1);
    expect(cost[1404]).toBe(1);
    // #10 materials: campfire (2 branch + 1 blue oil), door (3 straw + 1
    // branch), existing storage box, reclaimed workbench.
    bag.add(438,3); bag.add(701,1); bag.add(405,3); bag.add(1347,1);
    expect(craft(15).ok).toBe(true);
    expect(craft(51).ok).toBe(true);
    ctx.hasBlueprint=id=>flags.has('plan:'+id);
    flags.add('plan:34');
    expect(book.evaluate(book.get(10)!,phases,ctx)).toBe('ready');
    deliver(10);
    expect(book.phaseOf(book.get(11)!,phases,ctx)).toBe('available');
    // #11 rescue Rolondo (TownNpc 10003)
    accept(11);
    ctx.rescued=id=>id===10003;
    expect(book.evaluate(book.get(11)!,phases,ctx)).toBe('ready');
    deliver(11);
    expect(book.phaseOf(book.get(181)!,phases,ctx)).toBe('available');
    // #181 chimera wing (recipe 7: 5 x 711)
    acceptAny(181);
    bag.add(711,5);
    expect(craft(7).ok).toBe(true);
    deliver(181);
    expect(book.phaseOf(book.get(13)!,phases,ctx)).toBe('available');
    // #13 kitchen room 15
    accept(13);
    ctx.roomMatchId=15;
    deliver(13);
    expect(book.phaseOf(book.get(14)!,phases,ctx)).toBe('available');
    // #14 three roast mushrooms
    acceptAny(14);
    bag.add(111,3);
    deliver(14);
    expect(book.phaseOf(book.get(7)!,phases,ctx)).toBe('available');
    // #7 town level 2
    acceptAny(7);
    ctx.townLevel=2;
    deliver(7);
    expect(book.phaseOf(book.get(36)!,phases,ctx)).toBe('available');
    // #36 first defence wave id 4
    acceptAny(36);
    flags.add('wave:4');
    ctx.waveCleared=id=>flags.has('wave:'+id);
    deliver(36);
    expect(book.phaseOf(book.get(15)!,phases,ctx)).toBe('available');
    // #15 travel door recipe 12
    acceptAny(15);
    bag.add(469,1); bag.add(1001,3); bag.add(701,1);
    expect(craft(12).ok).toBe(true);
    deliver(15);
    expect(book.phaseOf(book.get(15)!,phases,ctx)).toBe('completed');
    const reloaded=book.deserialize(book.serialize(phases));
    expect(book.phaseOf(book.get(10)!,reloaded,ctx)).toBe('completed');
    expect(book.phaseOf(book.get(15)!,reloaded,ctx)).toBe('completed');
  });
});
