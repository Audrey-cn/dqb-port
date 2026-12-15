import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {CHEST_MARKER,FISH,MEALS} from '../src/game/field-rules';
import {canTill,Survival,fishingRule,chooseCatch,chestMarker,moveStack} from '../src/game/field-actions';
import {Inventory} from '../src/game/inventory';

describe('field activities',()=>{
  it('matches the seven native rake inputs and refuses planting outside town',()=>{
    expect([...Array(256).keys()].filter(b=>canTill(b,true))).toEqual([2,3,4,6,7,81,82]);
    expect(canTill(2,false)).toBe(false);
  });
  it('resolves the native treasure row, not a generic chest grant',()=>{
    const rows=Object.values(JSON.parse(readFileSync('public/assets/real/tables/quests_all.json','utf8')).grants)
      .flat() as {source:string}[];
    const anchors=rows.filter(g=>g.source.startsWith('Treasure/'));
    expect(CHEST_MARKER.size).toBe(95);
    for(const g of anchors)expect(chestMarker(g.source)).toBeGreaterThan(0);
    expect(chestMarker('Treasure/1/10085/0')).toBe(1);
    expect(chestMarker('Survey/BGParts/1')).toBeUndefined();
  });
  it('uses the real sea rod pool and preserves the miss interval',()=>{
    const pool=fishingRule(2,2,1)!;
    expect(pool[0]).toBe(12);
    expect(chooseCatch(pool[0],0)).toBe(490);
    expect(chooseCatch(pool[0],.5999)).toBe(490);
    expect(chooseCatch(pool[0],.6)).toBe(438);
    expect(chooseCatch(pool[0],.96)).toBe(0);
    expect(FISH.size).toBe(43);
  });
  it('moves complete stacks without loss and blocks nonpositive transfers',()=>{
    const bag=new Inventory(1),box=new Inventory(1);
    bag.add(438,3);bag.add(110,7);
    expect(moveStack(bag,box,110,8)).toBe(false);
    expect(moveStack(bag,box,110,-1)).toBe(false);
    expect(moveStack(bag,box,110,7)).toBe(true);
    expect(moveStack(box,bag,110,2)).toBe(true);
    expect([bag.count(110),box.count(110)]).toEqual([2,5]);
  });
  it('tracks fractional elapsed time and two independent timed food effects across saves',()=>{
    expect(MEALS.size).toBe(52);
    const a=new Survival();
    a.tick(600,50,false);
    expect(a.fullness).toBe(10000);
    for(let i=0;i<60;i++)a.tick(1/60,50);
    expect(a.fullness).toBe(9986);
    a.consume(105);a.consume(117);a.tick(12,50);
    const b=new Survival(a.snapshot());
    expect(b.fullness).toBe(9832);
    expect(b.bonus('attack',10)).toBe(3);
    expect(b.bonus('defence',10)).toBe(3);
    b.tick(168,50);
    expect(b.bonus('attack',10)).toBe(0);
    const empty=new Survival({fullness:0});
    expect(empty.tick(4,50)).toBe(0);
    expect(empty.tick(1,50)).toBeGreaterThan(0);
    expect(empty.consume(102)).toBe(10);
    expect(empty.fullness).toBe(2000);
  });
});
