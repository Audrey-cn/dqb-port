import { describe, it, expect } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseBlockTable } from '../src/world/blocks';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseItemTable } from '../src/game/items';
import { readBreakRules } from '../src/game/gameplay-config';
import { isProtectedCell, miningDrops, miningTool, readMining, MAGIC_BALL, MAGIC_BALL_HIT, surveyHarvest } from '../src/game/mining';
import { planBreakHit, planMiningHit } from '../src/game/edit-rules';
import { damageAfterDefence } from '../src/game/combat';
import { Inventory } from '../src/game/inventory';
import { reachableTutorial } from '../src/game/tutorial';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const root = 'public/assets/real/';
const original = resolve('../pipeline/out');
const synced = existsSync(root + 'tables/blocks.json') && existsSync(root + 'bgp/index.json');
const raw = existsSync(original + '/data/gop/BlockParamAsset.json');
const table = (id: string) => read(root + 'tables/' + id + '.json');
const gop = (name: string): Map<number, Record<string, any>> =>
  new Map(read(original + '/data/gop/' + name + 'Asset.json').assetList.map((row: Record<string, any>) => [row._key, row]));

describe('block damage guards', () => {
  it('recovers a depleted checkpoint through the original pickup and craft gates', () => {
    const bag = new Inventory();
    expect(reachableTutorial(14143, bag)).toBe(14117);
    expect(reachableTutorial(14125, bag)).toBe(14117);
    expect(reachableTutorial(14160, bag)).toBe(14160);
    expect(reachableTutorial(14082, bag)).toBe(14072);
    bag.add(438,1);
    expect(reachableTutorial(14143, bag)).toBe(14125);
    expect(bag.count(310)).toBe(0);
    bag.remove(438,1);
    bag.add(310,1);
    expect(reachableTutorial(14143, bag)).toBe(14143);
    expect(reachableTutorial(14125, bag)).toBe(14125);
  });
  it('uses the half-open diorama box, including its lower corner', () => {
    const region = { min: [15,0,14], max: [18,4,17] } as const;
    expect(isProtectedCell(region, { x:15, y:0, z:14 })).toBe(true);
    expect(isProtectedCell(region, { x:17, y:3, z:16 })).toBe(true);
    for (const [x,y,z] of [[18,0,14],[15,4,14],[15,0,17],[14,0,14]]) {
      expect(isProtectedCell(region, {x,y,z})).toBe(false);
    }
    expect(isProtectedCell({min:[0,0,0],max:[0,0,0]}, {x:0,y:0,z:0})).toBe(false);
  });
  it('rejects malformed profiles and leaves a failed hit unchanged', () => {
    expect(() => readMining({level:10, param:0, weakAttribute:0, hitDrop:[387]})).toThrow();
    const target = {hp:6,mining:{level:20,param:1,weakAttribute:2}};
    const rules = readBreakRules({});
    expect(planMiningHit(target, 3, rules, undefined, true)).toMatchObject({ok:false, damageAfter:3});
    expect(planMiningHit(target, 3, {...rules, fistLevel:19})).toMatchObject({ok:false, damageAfter:3});
    expect(planMiningHit(target, 3, rules)).toMatchObject({ok:true, damageAfter:5});
  });
  it('keeps the Web encounter damage floor when applying defence', () => {
    expect([0, 3, 4, 12, 250].map(d => damageAfterDefence(8, d))).toEqual([8,8,7,5,1]);
    expect(damageAfterDefence(0, 8)).toBe(0);
  });
});

describe.skipIf(!raw || !synced)('original BlockParam × ItemWeapon and synced tables', () => {
  it('checks every source row, including parameters absent from the exported model subset', async () => {
    const modulePath = resolve('scripts/sync-hardness.mjs');
    const { loadHardness } = await import(modulePath);
    const exporter = await loadHardness(original);
    const params = gop('BlockParam'), weapons = gop('ItemWeapon'), config = gop('GameConfig');
    const growth = gop('GrowupParam');
    const rules = readBreakRules(table('config'));
    assert.equal(params.size, 495);
    assert.equal(weapons.size, 52);
    const ball = gop('Item').get(MAGIC_BALL)!;
    assert.equal(gop('ItemUse').get(ball._ItemUse)!._BGParts,197);
    const effect = gop('GimmickAction').get(6)!._ActionEffects[0];
    const blast = gop('Damage').get(gop('ActionEffect').get(effect)!._Params[0])!;
    assert.equal(blast._IsItemDrop,1);
    assert.deepEqual([MAGIC_BALL_HIT.damageId, MAGIC_BALL_HIT.attribute, MAGIC_BALL_HIT.level, MAGIC_BALL_HIT.power],
      [blast._key, ...blast._Params.slice(0,3)]);
    assert.deepEqual([rules.fistLevel, rules.fistDamage, rules.weakPercent],
      [94,95,96].map(id => config.get(id)!._Value));
    for (const [id, p] of params) {
      const target = exporter.dataFor(id);
      const profile = readMining(target.mining)!;
      const drops = p._DropItems.flatMap((item:number,i:number) =>
        item && p._DropCounts[i] ? [{item, count:p._DropCounts[i]}] : []);
      assert.deepEqual([target.hp, profile.param, profile.level, profile.weakAttribute, target.drops],
        [p._HP, id, p._DamageLevel, p._WeekAttribute, drops], 'BlockParam ' + id);
      const crop = growth.get(p._GrowupParam);
      for (const [wid,w] of weapons) {
        const tool = miningTool(rules, {id:wid, attack:w._Attack, level:w._Level, attackToBlock:w._AttackToBlock,
          durability:w._Durability, attribute:exporter.attribute(wid)});
        const hand = !w._Level || !w._AttackToBlock;
        const level = hand ? 20 : w._Level;
        const weak = !hand && w._AttackAttribute && w._AttackAttribute === p._WeekAttribute;
        const power = hand ? 2 : w._AttackToBlock * (weak ? 2 : 1);
        const ok = p._DamageLevel < 255 && level >= p._DamageLevel;
        const step = planMiningHit(target, 0, rules, tool);
        const msg = 'BlockParam ' + id + ' × ItemWeapon ' + wid;
        assert.equal(step.ok, ok, msg);
        assert.equal(step.broken, ok && power >= p._HP, msg);
        assert.equal(step.damageAfter, ok && power < p._HP ? power : 0, msg);
        let expected = drops;
        if (crop?._IsGrowupDrop) {
          const multiplier = config.get(180 + crop._InitGrow)!._Value;
          expected = drops.map((d:{item:number; count:number}) => ({...d, count:d.count * multiplier}));
        } else if (wid === 35 && p._DropDamageCondition === 387) {
          expected = p._DamageConditionDropItem ?
            [{item:p._DamageConditionDropItem,count:p._DamageConditionDropItemCount}] : [];
        } else if (p._LevelConditionDropItem && level >= p._DropLevelCondition) {
          expected = [{item:p._LevelConditionDropItem,count:p._LevelConditionDropItemCount}];
        }
        assert.deepEqual(miningDrops(target, tool), expected, msg);
      }
    }
    const blocks = parseBlockTable(table('blocks')), parts = parseBgPartTable(read(root + 'bgp/index.json'));
    const items = parseItemTable(table('items'));
    const ib = gop('Block'), ip = gop('BGParts'), ii = gop('Item');
    assert.deepEqual([blocks.all.length, parts.count, items.count], [255,378,1073]);
    for (const [id, b] of ib) assert.deepEqual(exporter.block(id), exporter.dataFor(b._Param));
    for (const [id, p] of ip) {
      const expected = exporter.dataFor(p._Param);
      expected.mining.overwrite = !!p._IsOverwrite;
      if (p._SubModelType === 2) expected.mining.support.desk = true;
      const tree = new Map([[29,30],[31,30],[34,35],[38,39],[40,39]]).get(id);
      if (tree) expected.mining.replacementPart = tree;
      assert.deepEqual(exporter.part(id), expected);
    }
    for (const b of blocks.all) {
      assert.deepEqual({mining:b.mining,hp:b.hp,drops:blocks.dropsFor(b.id, () => true)}, exporter.block(b.id));
    }
    const legacy = !read(root + 'bgp/index.json').parts.some((p:{mining:{support?:unknown}}) => p.mining?.support);
    for (const p of parts.all()) {
      const expected = exporter.part(p.key);
      if (legacy) delete expected.mining.replacementPart; // W21 uses the BGParts key at impact.
      assert.deepEqual({mining:p.mining,hp:p.hp,drops:p.drops}, expected);
    }
    for (const i of items.all()) {
      const w = weapons.get(ii.get(i.id)!._ItemWeapon)!;
      assert.deepEqual(i.weapon, !w._key ? null : {id:w._key, attack:w._Attack, attackToBlock:w._AttackToBlock,
        attribute:w._AttackAttribute, level:w._Level, durability:w._Durability});
    }
  });
});

describe.skipIf(!synced)('chapter 1 mining and saves', () => {
  it('keeps survey and physical collection gates in sync', () => {
    const blocks = parseBlockTable(table('blocks')), items = parseItemTable(table('items'));
    const tool = (id:number) => miningTool(readBreakRules(table('config')), items.get(id)?.weapon);
    const iron = {source:'Survey/Block/64/0', item:427, count:7};
    expect(surveyHarvest(iron, blocks.get(64)!, tool(310))).toBeNull();
    expect(surveyHarvest(iron, blocks.get(64)!, tool(316))).toEqual({item:427,count:7});
    expect(tool(316).level).toBe(tool(302).level);
    expect(planBreakHit(blocks,2,0,readBreakRules({}),tool(316)).broken).toBe(true);
    expect(planBreakHit(blocks,2,0,readBreakRules({}),tool(302)).damageAfter).toBe(1);
    const rare = {source:'Survey/Block/70/0', item:507, count:5};
    expect(surveyHarvest(rare, blocks.get(70)!, tool(319))).toBeNull();
    expect(surveyHarvest(rare, blocks.get(70)!, MAGIC_BALL_HIT)).toEqual({item:507,count:5});
  });
  it('uses the active tool independently of the hotbar, even after migration', () => {
    const items = parseItemTable(table('items'));
    const blocks = parseBlockTable(table('blocks'));
    const rules = readBreakRules(table('config'));
    const initial = new Inventory();
    for (const id of [310,316,1001,317,395,376]) initial.add(id,1);
    const bag = Inventory.fromJSON(initial.toJSON());
    const gear = bag.loadEquipment(items);
    const tool = () => miningTool(rules, items.get(bag.equippedToolId)?.weapon);
    expect(tool().level).toBe(30);
    expect(planBreakHit(blocks,2,0,rules,tool()).damageAfter).toBe(3);
    expect(planBreakHit(blocks,8,0,rules,tool()).ok).toBe(false);
    bag.select(2);
    expect(gear.switchHand()).toBe(true);
    expect(planBreakHit(blocks,2,0,rules,tool()).broken).toBe(true);
    expect(planBreakHit(blocks,8,0,rules,tool()).damageAfter).toBe(6);
    expect(miningDrops(blocks.get(8)!, tool())).toEqual([]);
    expect(gear.equip(317)).toBe(true);
    expect(miningDrops(blocks.get(8)!, tool())).toEqual([{item:1007,count:1}]);
    expect(gear.equip(376)).toBe(true);
    expect(bag.equipmentBonus.hp).toBe(10);
    const reloaded = Inventory.fromJSON(bag.toJSON());
    reloaded.loadEquipment(items);
    expect(reloaded.equippedToolId).toBe(317);
    expect(reloaded.selectedSlot?.item).toBe(1001);
    expect(reloaded.count(317)).toBe(1);
    expect(reloaded.equipmentBonus.hp).toBe(10);
  });
  it('uses explicit empty shovel drops and growth-stage precedence', () => {
    const items = parseItemTable(table('items')), rules = readBreakRules(table('config'));
    const parts = parseBgPartTable(read(root + 'bgp/index.json'));
    const shovel = miningTool(rules, items.get(395)?.weapon);
    expect(miningDrops(parts.get(6)!, miningTool(rules))).toEqual([{item:406,count:1}]);
    expect(miningDrops(parts.get(6)!, shovel)).toEqual([{item:1206,count:1}]);
    expect(miningDrops(parts.get(1)!, miningTool(rules))).toEqual([]);
    expect(miningDrops(parts.get(1)!, shovel)).toEqual([{item:1201,count:1}]);
    expect(miningDrops(parts.get(166)!, shovel, 0)).toEqual([{item:510,count:1}]);
    expect(miningDrops(parts.get(166)!, shovel, 2)).toEqual([{item:511,count:5}]);
  });
});
