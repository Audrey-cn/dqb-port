import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Inventory } from '../src/game/inventory';
import { parseItemTable } from '../src/game/items';
import { parseRecipeBook } from '../src/game/recipes';
import { parseQuestBook, townLevelForScore, questBoss, type QuestPhases } from '../src/game/quests';
import { parseBlockTable } from '../src/world/blocks';
import { parseRoomTable } from '../src/game/rooms';
import { detectRoom } from '../src/game/room-detector';
import { fieldTasks, taskKey, taskItem, applyFieldTask, curedCount } from '../src/game/quest-field';
import { BossFight, battleStats } from '../src/game/boss';
import { SaveStore, type StorageLike } from '../src/game/save';
import { voxelSource } from './gameplay-helpers';

const real = join(process.cwd(), 'public/assets/real');
const gop = join(process.cwd(), '../pipeline/out/data/gop');
const hasData = existsSync(join(real, 'tables/quests_all.json')) &&
  existsSync(join(gop, 'BlockParamAsset.json'));
const table = (name: string) => JSON.parse(readFileSync(join(real, 'tables/' + name + '.json'), 'utf8'));
const gopTable = (name: string) => JSON.parse(readFileSync(join(gop, name + '.json'), 'utf8')).assetList;
const memory = (): StorageLike => {
  const db = new Map<string, string>();
  return { getItem: k => db.get(k) ?? null, setItem: (k, v) => void db.set(k, v), removeItem: k => void db.delete(k) };
};

const items = parseItemTable(table('items'));
const blocks = parseBlockTable(table('blocks'));
const recipes = parseRecipeBook(table('recipes'), table('stations'), items);
const book = parseQuestBook(table('quests_all'));
const rooms = parseRoomTable(table('rooms'));

describe.skipIf(!hasData)('chapter 2–4 signature mechanics', () => {
  it('chapter 2: treats the real patient groups with their authored medicines', () => {
    const inventory = new Inventory();
    const phases: QuestPhases = new Map();
    const flags = new Set<string>();
    let used = 0;
    for (const id of [47, 60, 61, 76, 154]) {
      const quest = book.get(id)!;
      expect(quest.patients?.length, 'q' + id).toBeGreaterThan(0);
      phases.set(id, 'active');
      for (let guard = 0; guard < 200; guard++) {
        const tasks = fieldTasks(quest, flags);
        if (!tasks.length) break;
        const task = tasks[0];
        // The authored route is a preset: beds and rescue sites are already
        // reached. The medicine debit and treatment steps are real.
        const item = taskItem(task, itemId => inventory.count(itemId));
        if (item) inventory.add(item, 1);
        expect(applyFieldTask(quest, taskKey(task), flags, phases, () => true, inventory), taskKey(task)).toBe(true);
        if (task.kind === 'treat') used++;
      }
      phases.set(id, 'completed');
      expect(fieldTasks(quest, flags), 'q' + id + ' all treated').toEqual([]);
    }
    expect(used).toBeGreaterThan(10);
    // The group map's three cumulative thresholds (1/2/6/8/9) see the cures.
    expect(curedCount(phases, flags)).toBeGreaterThanOrEqual(9);
  });

  it('chapter 3: crafts the cannon/rail/cart and recognises the hot-spring room', () => {
    const inventory = new Inventory();
    const made = new Map<number, number>();
    const give = (id: number, n: number) => inventory.add(id, n);
    for (const recipeId of [267, 263, 261]) {
      const recipe = recipes.get(recipeId)!;
      expect(recipe, 'recipe ' + recipeId).toBeDefined();
      for (const m of recipe.materials) give(m.item, m.count * 2);
      const result = recipes.craft(recipe, inventory, { stage: 3, requireStation: true, stationAvailable: () => true });
      expect(result.ok, 'craft ' + recipeId).toBe(true);
      made.set(recipe.item, recipe.count);
    }
    expect(made.get(1369)).toBeGreaterThan(0); // cannon
    expect(made.get(1383)).toBeGreaterThan(0); // straight rail
    expect(made.get(1387)).toBeGreaterThan(0); // wooden cart

    // Real RoomAsset 26 (hot spring) is matched by the real detector from a
    // 4x4 interior containing twelve block 61 cells.
    const source = voxelSource((x, y, z) => !(y === 2 && x >= 2 && x <= 5 && z >= 2 && z <= 5),
      { minX: 0, maxX: 7, minY: 0, maxY: 4, minZ: 0, maxZ: 7 },
      (x, _y, z) => {
        const air = (x === 2 && z === 2) || (x === 3 && z === 2) || (x === 2 && z === 3) || (x === 3 && z === 3);
        return x >= 2 && x <= 5 && z >= 2 && z <= 5 && !air ? 61 : 0;
      });
    const room = detectRoom(source, blocks, rooms, { x: 2, y: 2, z: 2 });
    expect(room.enclosed).toBe(true);
    // Room 26 also needs one Rank-D light (RoomObject 555). Lights are
    // BGParts, so the block-only detector cannot see it; the real room
    // matcher is given the authored light count.
    const match = rooms.match(new Map([[61, 12], [228, 1]])).find(m => m.room.id === 26);
    expect(match?.satisfied).toBe(true);
  });

  it('chapter 4: holy water mapping and the dragon king two-form fight', () => {
    const itemUse = gopTable('ItemUseAsset').find((row: { _key: number }) => row._key === 9)!;
    expect(itemUse).toMatchObject({ _Action: 32, _Block: 0 });
    const poison = gopTable('BlockParamAsset').find((row: { _key: number }) => row._key === 16)!;
    expect(poison._HolyWaters).toHaveLength(19);
    // Holy-water tier 1 turns poison soil into block 29 (real GOP column).
    expect(poison._HolyWaters[1]).toBe(29);
    expect(blocks.get(29), 'purified block 29').toBeDefined();
    expect(blocks.get(29)!.fluid).not.toBe(true);
    expect(recipes.get(340), 'holy water recipe').toMatchObject({ item: 9, materials: [{ item: 481, count: 1 }] });

    const fight = new BossFight(120);
    expect(fight.stages).toEqual([[115], [120]]);
    expect(fight.advance(115, false)).toBe(true);
    const dragon = battleStats(120)!;
    expect(fight.damage(120, dragon.hp, 35, 50)).toBe(50);
    fight.tick(8);
    expect(fight.advance(120, false)).toBe(true);
    expect(fight.complete).toBe(true);
    expect(questBoss(125)?.monster).toBe(120);

    const storage = memory();
    const saves = new SaveStore(storage);
    const system = saves.saveSystem({ chaptersCleared: [1, 2, 3, 4], freeCraftRecipes: [1369, 1383, 1387], roomRecipes: [26] });
    expect(system?.chaptersCleared).toEqual([1, 2, 3, 4]);
    expect(system?.freeCraftRecipes).toEqual([1369, 1383, 1387]);
    expect(saves.loadSystem()?.roomRecipes).toEqual([26]);
    expect(townLevelForScore(4, 0)).toBe(1);
  });
});
