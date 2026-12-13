import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Inventory } from '../src/game/inventory';
import { parseItemTable } from '../src/game/items';
import { parseQuestBook, type QuestPhases } from '../src/game/quests';
import { parseRecipeBook, RecipeBook, type RecipeDefinition } from '../src/game/recipes';
import { tutorialHint, tutorialNeed, tutorialReady } from '../src/game/tutorial';
import { craftStatus, materialText, targetStock } from '../src/ui/item-counts';

const recipe:RecipeDefinition = {
  id:44, item:1297, count:1, category:6, craftEvent:1, sort:0, stages:[0], freeCraft:1,
  materials:[{item:405,count:3}], stations:[],
};
const book = new RecipeBook([recipe],[],[]);
const name = (id:number) => id===405 ? '坚韧的草' : '白色花瓣';

describe('stock, per-batch material needs and product yield',()=>{
  it('uses inventory units for deficits and batches for capacity',()=>{
    const bag=new Inventory(1);
    bag.add(1001,7);
    bag.add(405,2);
    const missing=book.check(recipe,bag);
    expect(missing.missingMaterials).toEqual([{item:405,count:1}]);
    expect(craftStatus(missing,name)).toBe('还缺 坚韧的草 ×1');
    expect(materialText({...missing.quantities[0],name:name(405)})).toBe('坚韧的草　持有 2 / 需 3');
    expect(book.craft(recipe,bag).ok).toBe(false);
    bag.add(405,5);
    expect(book.check(recipe,bag).batches).toBe(2);
    expect(book.craft(recipe,bag).ok).toBe(true);
    expect([bag.count(405),bag.count(1297)]).toEqual([4,1]);
    expect(book.check(recipe,bag).batches).toBe(1);
    expect(tutorialHint(14160,0,bag)).toContain('持有 7 / 需 5');
  });
  it('checks a repeated ingredient once, reserves one specimen and never partially spends it',()=>{
    const repeated={...recipe,materials:[{item:511,count:1},{item:511,count:1}]};
    const bag=new Inventory(1);
    const options={reserveFor:(id:number)=>id===511 ? 62 : undefined};
    bag.add(511,2);
    const blocked=book.craft(repeated,bag,options);
    expect(blocked.ok).toBe(false);
    expect(blocked.check.quantities).toEqual([{item:511,need:2,have:2,shortage:1,reservedFor:62}]);
    expect(craftStatus(blocked.check,name)).toContain('#62');
    expect(bag.count(511)).toBe(2);
    bag.add(511,1);
    expect(book.craft(repeated,bag,options).consumed).toEqual([{item:511,count:2}]);
    expect(bag.count(511)).toBe(1);
  });
  it('restores split stocks without counting the selected reference twice',()=>{
    const bag=Inventory.fromJSON({
      selected:1,slots:[{item:405,count:3},{item:405,count:5},{item:701,count:2}],
      overflow:[{item:405,count:4},{item:406,count:3},{item:406,count:2}],
    },3);
    expect(bag.selectedSlot).toEqual({item:405,count:12});
    expect(bag.slots[0]).toBeNull();
    expect(bag.overflow).toEqual([{item:406,count:5}]);
    expect(bag.equipFromBag(0)).toBe(true);
    expect(bag.count(405)).toBe(12);
    expect(bag.remove(405,12)).toBe(true);
    expect(bag.count(405)).toBe(0);
    expect(Inventory.fromJSON(bag.toJSON(),3).toJSON()).toEqual(bag.toJSON());
  });
  it('counts the actual drop and shows remaining durability only after a hit',()=>{
    const drops=[{item:406,count:1}];
    const held=(id:number)=>id===406?9:0;
    const full=targetStock('白花',drops,name,held,0,6,'无掉落');
    expect(full).toContain('可得 白色花瓣×1　持有 9');
    expect(full).not.toContain('/6');
    expect(targetStock('白花',drops,name,held,2,6,'无掉落')).toContain('耐久 4/6');
    expect(targetStock('白花',[],name,held,0,6,'无掉落')).not.toContain('持有');
  });
  it('uses the same three quantities for cave targets, the prompt and the progression gate',()=>{
    for(const [entry,item,need] of [[14072,406,3],[14117,438,1],[14160,1001,5]]){
      const bag=new Inventory();
      expect(tutorialNeed(entry,item)).toBe(need);
      expect(tutorialNeed(entry,item+1)).toBeUndefined();
      expect(tutorialReady(entry,0,bag,false)).toBe(false);
      bag.add(item,need+1);
      expect(tutorialReady(entry,0,bag,false)).toBe(true);
      const line=targetStock('素材',[{item,count:1}],name,id=>bag.count(id),0,6,'',id=>tutorialNeed(entry,id));
      for (const text of [line,tutorialHint(entry,0,bag)]) expect(text).toContain('持有 '+(need+1)+' / 需 '+need);
    }
  });
});

const raw='../pipeline/out/data/gop/';
const synced='public/assets/real/tables/';
const read=(path:string)=>JSON.parse(readFileSync(path+'.json','utf8'));
const table=(id:string)=>read(synced+id);
const gop=(id:string): Record<string,any>[]=>read(raw+id+'Asset').assetList;

describe.skipIf(!existsSync(raw+'CraftRecipeAsset.json') || !existsSync(synced+'recipes.json'))('local GOP quantity audit',()=>{
  it('compares and actually crafts all 736 ingredient lists, including multi-output and locked rows',()=>{
    const real=parseRecipeBook(table('recipes'),table('stations'),parseItemTable(table('items')));
    const source=gop('CraftRecipe').filter(row=>row._Item>0 && row._ItemCount>0);
    expect(source.length).toBe(736);
    expect(real.recipes.length).toBe(source.length);
    for(const row of source){
      const r=real.get(row._key)!;
      const needs=row._Materials.map((item:number,i:number)=>({item,count:row._MaterialCounts[i]}))
        .filter((m:{item:number;count:number})=>m.item>0&&m.count>0);
      assert.deepEqual([r.item,r.count,r.materials],[row._Item,row._ItemCount,needs]);
      const bag=new Inventory(1);
      for (const m of needs) bag.add(m.item,m.count*2);
      // Isolate quantities. Rows outside all four stage columns get an explicit test-only unlock.
      const stage=r.stages.indexOf(0)+1;
      const options=stage ? {stage} : {stage:5,freeCraftRecipes:new Set([r.id])};
      const before=bag.count(r.item);
      const result=real.craft(r,bag,options);
      assert.equal(result.check.batches,2);
      assert.deepEqual(result.consumed,needs);
      const spentOnProduct=needs.find((m:{item:number})=>m.item===r.item)?.count??0;
      assert.equal(bag.count(r.item),before-spentOnProduct+row._ItemCount);
      for(const m of needs) if (m.item!==r.item) assert.equal(bag.count(m.item),m.count);
    }
  });

  it('debits exactly the scripted TRADE for 15 deliveries, and only checks stock for all 8 GET_ITEMs',()=>{
    const source=table('quests_all');
    const real=parseQuestBook(source);
    const scenes=[[],...([1,2,3,4].map(stage=>gop('EventScene'+stage)))];
    const byType=[0,0];
    for(const quest of real.quests.filter(q=>q.type===4||q.type===5)){
      const [item,n]=quest.completeArgs;
      const key=source.quests.find((q:{id:number})=>q.id===quest.id).sceneIds.complete;
      const rows=scenes[quest.stage];
      let i=rows.findIndex(row=>row._key===key);
      assert(i>=0);
      const trades=[];
      for(let id=key;rows[i]?._key===id && rows[i]._Command;i++,id++) {
        if(rows[i]._Command===7) trades.push(rows[i]._Args);
      }
      assert.deepEqual(trades,quest.type===4?[[item,n]]:[]);
      byType[quest.type-4]++;
      const bag=new Inventory(1);
      bag.add(1001,1);
      bag.add(item,n+1);
      const phases:QuestPhases=new Map([[quest.id,'active']]);
      const ctx={inventoryCount:(id:number)=>bag.count(id),deliver:(id:number,count:number)=>bag.remove(id,count),
        craftedCount:()=>0,roomEnclosed:false,roomMatchId:null,lenientRoom:false};
      if(quest.type===4){
        assert.equal(real.turnIn(quest,phases,{...ctx,deliver:()=>false}),null);
        assert.notEqual(phases.get(quest.id),'completed');
      }
      assert(real.turnIn(quest,phases,ctx));
      assert.equal(real.turnIn(quest,phases,ctx),null);
      assert.equal(bag.count(item),quest.type===4?1:n+1);
    }
    expect(byType).toEqual([15,8]);
  });
});
