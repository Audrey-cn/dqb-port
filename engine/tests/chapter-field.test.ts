import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {parseChapterTable} from '../src/game/chapters';
import {Inventory} from '../src/game/inventory';
import {areaKey,fieldKey,resumeLevel} from '../src/game/journey';
import {migrateAreas,chooseSeed,siteDistance} from '../src/game/chapter-field';
import {SaveStore} from '../src/game/save';
import type {ChapterSite,ChapterMap} from '../src/world/sources';

const ch=parseChapterTable(JSON.parse(readFileSync('public/assets/real/tables/chapters.json','utf8'))).get(1)!;
const makeSite=(level:string,n:number)=>({level,id:n,turn:3,bounds:{minX:50,minZ:50,maxX:60,maxZ:60},
  toWorld:(x:number,y:number,z:number)=>({x:n*100+z,y:y+18,z:80-x})} as ChapterSite);
const a=makeSite(ch.startLevel,1),b=makeSite(ch.townLevel!,2);
const map={seed:0,sites:[a,b],site:(level:string)=>[a,b].find(s=>s.level===level)} as unknown as ChapterMap;
describe('chapter migration',()=>{
  it('combines rotated local edits once, using the latest global data without touching either source',()=>{
    const db=new Map<string,string>();
    const store=new SaveStore({getItem:k=>db.get(k)??null,setItem:(k,v)=>{db.set(k,v)},removeItem:k=>{db.delete(k)}});
    const common={inventory:new Inventory().toJSON(),player:{x:1.5,y:2,z:3.5,pitch:0,yaw:0,mode:'walk' as const},chapter:1};
    store.save(areaKey(ch,a.level),{...common,savedAt:10,edits:[[1,2,3,0]],parts:[[101,1,2,3,2]],
      deadMonsters:['1,2,3:42'],journey:{claimed:[],storage:{'1,2,3':[{item:3,count:4}]},harvested:['1,2,3'],offLights:['2,2,3'],seenItems:[],gates:[],townScore:0}});
    store.save(areaKey(ch,b.level),{...common,savedAt:15,edits:[[1,2,3,5]],quests:{'2':'completed'},
      journey:{claimed:['gift'],storage:{town:[{item:3,count:1}]},survival:{fullness:4000},harvested:[],seenItems:[3],gates:[1],townScore:200}});
    const snapshot=[...db],s=migrateAreas(ch,map,store)!;
    expect([...db]).toEqual(snapshot);
    expect(s.world).toBe(fieldKey(1));
    expect(s.player).toMatchObject({x:203.5,y:20,z:78.5});
    expect(Math.sin(s.player.yaw)).toBeCloseTo(1);
    expect(s.edits).toEqual([[103,20,78,0],[203,20,78,5]]);
    expect(s.parts).toEqual([[101,103,20,78,3]]);
    expect(s.deadMonsters).toEqual(['103,20,78:42']);
    expect(s.journey).toMatchObject({claimed:['gift'],harvested:['103,20,78'],offLights:['103,20,77'],field:{seed:0,level:b.level,visited:[a.level,b.level]}});
    store.save(s.world,s);
    const restored=store.load(s.world)!;
    expect(resumeLevel(ch,restored)).toBe(b.level);
    expect(chooseSeed(restored,'43')).toBe(0);
    expect(restored.quests).toEqual({'2':'completed'});
    expect(restored.journey).toMatchObject({storage:{'103,20,78':[{item:3,count:4}],town:[{item:3,count:1}]},
      survival:{fullness:4000},field:{discovered:[1,2],safeSite:2}});
    expect(restored.edits).toEqual(s.edits);
  });
  it('keeps a stable random choice and streams sites by nearest edge',()=>{
    expect(chooseSeed(null,'0')).toBe(0);
    expect(chooseSeed(null,'4294967295')).toBe(4294967295);
    expect(siteDistance(a,54,50)).toBe(0);
    expect(siteDistance(a,47,64)).toBe(5);
  });
});
