import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {Inventory} from '../src/game/inventory';
import {parseItemTable} from '../src/game/items';
import {readEquipment} from '../src/game/equipment';
import {enterArea} from '../src/game/journey';
import {SaveStore} from '../src/game/save';
import {tutorialReady} from '../src/game/tutorial';
import {inventoryScreenData} from '../src/ui/uilab/data';

const assets='public/assets/';
const read=(path:string) => JSON.parse(readFileSync(assets+path,'utf8'));
const items=parseItemTable(read('real/tables/items.json'),'zh');
const full=[355,310,316,1001,362,339,376,377,395,301];
function carry(ids=full) {
  const bag=new Inventory(3);
  for (const id of ids) bag.add(id,1);
  return bag;
}

describe('gear state',()=>{
  it('migrates legacy saves using only the bag, keeps selection and never creates items',()=>{
    const old=carry([355,310,316,362,301]);
    old.select(2);
    const bag=Inventory.fromJSON(old.toJSON(),3);
    const gear=bag.loadEquipment(items);
    expect(gear.toJSON()).toEqual({slots:[310,0,355,0,0,316],active:5});
    expect(gear.look).toEqual({male:75,female:96,weapon:12,shield:0});
    expect(gear.equip(1630)).toBe(false);
    expect(gear.equip(355,0)).toBe(false);
    expect(gear.equip(1001)).toBe(false);
    expect(bag.slots).toEqual(old.slots);
    expect(bag.overflow).toEqual(old.overflow);
    expect(bag.selected).toBe(2);
  });

  it('wears from overflow, swaps accessories and hands, and leaves the hotbar independent',()=>{
    const bag=carry();
    const gear=bag.loadEquipment(items);
    const before=bag.toJSON();
    expect(gear.equip(362)).toBe(true);
    expect(gear.equip(377,3)).toBe(true);
    expect(gear.toJSON().slots).toEqual([310,339,362,377,376,316]);
    expect(bag.equipmentBonus).toEqual({attack:5,defence:27,hp:10});
    expect(gear.look).toEqual({male:67,female:88,weapon:1,shield:24});
    expect(tutorialReady(14143,0,bag,false)).toBe(true);
    expect(gear.switchHand()).toBe(true);
    expect(gear.tool).toBe(316);
    expect(gear.equip(395)).toBe(true);
    expect(bag.equippedToolId).toBe(395);
    expect(bag.slots).toEqual(before.slots);
    expect(bag.overflow).toEqual(before.overflow);
    expect(bag.equipFromBag(0)).toBe(true);
    expect(bag.selectedSlot?.item).toBe(1001);
    expect(gear.tool).toBe(395);
    expect(gear.remove(5)).toBe(true);
    expect(gear.tool).toBe(310);
    expect(gear.remove(0)).toBe(true);
    expect(tutorialReady(14143,0,bag,false)).toBe(false);
    expect(gear.equip(310)).toBe(true);
    expect(tutorialReady(14143,0,bag,false)).toBe(true);
  });

  it('forgets worn references only once the final unit leaves either storage list',()=>{
    const bag=carry();
    const gear=bag.loadEquipment(items);
    bag.add(339,1);
    expect(bag.remove(339,1)).toBe(true);
    expect(gear.id(1)).toBe(339);
    expect(bag.remove(339,1)).toBe(true);
    expect(gear.look.shield).toBe(0);
    expect(bag.remove(310,1)).toBe(true);
    expect(bag.equippedToolId).toBe(316);
    expect(bag.remove(316,1)).toBe(true);
    expect(gear.tool).toBe(0);
    expect(gear.switchHand()).toBe(false);
    expect(bag.remove(355,1)).toBe(true);
    expect(gear.look).toEqual({male:74,female:95,weapon:0,shield:0});
  });

  it('round trips intentional removals and active hand across save, reload and travel',()=>{
    const db=new Map<string,string>();
    const store=new SaveStore({getItem:k=>db.get(k)??null,setItem:(k,v)=>{db.set(k,v);},removeItem:k=>{db.delete(k);}});
    const bag=carry();
    const gear=bag.loadEquipment(items);
    gear.remove(2);
    gear.remove(4);
    gear.equip(395);
    const player={x:1,y:2,z:3,yaw:0,pitch:0,mode:'walk' as const};
    const saved=store.save('real:1:tomb',{chapter:1,inventory:bag.toJSON(),player,edits:[]})!;
    const entered=enterArea('real:1:camp',1,null,store.load(saved.world),player)!;
    const restored=Inventory.fromJSON(entered.inventory,3);
    restored.loadEquipment(items);
    expect(restored.toJSON()).toEqual(bag.toJSON());
    expect(restored.equippedToolId).toBe(395);
    expect(restored.equippedId(2)).toBe(0);
    expect(restored.equippedId(4)).toBe(0);
    expect(restored.loadEquipment(items).id(4)).toBe(0);
    expect(restored.count(355)).toBe(1);
  });

  it('labels worn clothes in the Chinese inventory and keeps the gear action available',()=>{
    const bag=carry([355,310]);
    const gear=bag.loadEquipment(items);
    const screen=()=>inventoryScreenData(bag,items,{url:()=>null});
    const panel=screen();
    expect(panel.slots[0]).toMatchObject({equipped:true,name:'破衣'});
    expect(panel.slots[2].name).toBe('空位');
    expect(panel.detail.text).toContain('防御 +1');
    expect(panel.actions.use.enabled).toBe(true);
    gear.remove(2);
    expect(screen().slots[0].equipped).toBeUndefined();
    expect(screen().slots[0].count).toBe(1);
  });

  it('rejects unavailable, wrong-slot, repeated and malformed saved gear',()=>{
    expect(readEquipment({})).toBeUndefined();
    expect(readEquipment({slots:[-1,1.5,'355',null,NaN,316,7],active:8}))
      .toEqual({slots:[0,0,0,0,0,316],active:0});
    const bag=Inventory.fromJSON({...carry().toJSON(),equipment:{slots:[301,355,1630,376,376,377],active:5}},3);
    const gear=bag.loadEquipment(items);
    expect(gear.tool).toBe(301);
    expect(gear.id(1)).toBe(0);
    expect(gear.id(2)).toBe(0);
    expect(gear.id(5)).toBe(0);
    expect(gear.bonus.hp).toBe(10);
  });
});

interface Model {
  nodes:{name:string}[];
  meshes:{primitives:unknown[]}[];
  skins:{joints:number[]}[];
  animations?:unknown[];
  images:unknown[];
}
it('resolves every item model, original hand sockets and the joints of both sets of outfits',()=>{
  const files=read('real/manifest.json') as {id:string;path:string}[];
  const extras=new Set<string>();
  const model=(id:string):Model=>{
    const file=files.find(f=>f.id===id)!;
    const bytes=readFileSync(assets+file.path);
    const gltf=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12))) as Model;
    expect(gltf.meshes.some(m=>m.primitives.length>0),id).toBe(true);
    expect(gltf.images?.length,id).toBeGreaterThan(0);
    if(id.startsWith('equipment:')) extras.add(id);
    return gltf;
  };
  const gear=items.all().flatMap(i=>i.equipment?[i.equipment]:[]);
  expect(gear).toHaveLength(68);
  expect(items.get(395)?.equipment).toMatchObject({slot:5,weapon:35});
  for (const id of new Set(gear.map(g=>g.weapon).filter(Boolean))) model('equipment:hand_'+id);
  for (const sex of ['male','female'] as const) {
    const female=sex==='female';
    const body=model(female?'character:hero_c002':'character:hero_c001');
    const bones=new Set(body.nodes.map(n=>n.name));
    expect(bones.has('n_buki_r') && bones.has('n_buki_tate_l')).toBe(true);
    for(const id of new Set([female?95:74,...gear.map(g=>g[sex]).filter(Boolean)])) {
      if(id===(female?81:60)) continue;
      const skin=model('equipment:body_'+id);
      expect(skin.animations).toBeUndefined();
      expect(skin.skins.length).toBeGreaterThan(0);
      const joints=skin.skins.flatMap(s=>s.joints.map(i=>skin.nodes[i].name));
      expect(joints.filter(j=>!bones.has(j)),String(id)).toEqual([]);
    }
  }
  expect(extras.size).toBe(66);
  expect(files.filter(f=>f.id.startsWith('equipment:')).every(f=>extras.has(f.id))).toBe(true);
});
