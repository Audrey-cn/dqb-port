import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyChapterClear, applyFreeCraftUnlock } from '../src/game/chapters';
import { SaveStore, SAVE_VERSION, type StorageLike, type SystemSaveData } from '../src/game/save';
import { parseRecipeBook } from '../src/game/recipes';
import { parseItemTable } from '../src/game/items';
import { freeCraftAllows, insideBounds, FREE_CRAFT_STAGE } from '../src/world/building-area';
import { hasData } from './sim/chapter-harness';

const real = join(process.cwd(), 'public/assets/real');
const table = (name: string) => JSON.parse(readFileSync(join(real, 'tables/' + name + '.json'), 'utf8'));
const memory = (): StorageLike => {
  const db = new Map<string, string>();
  return { getItem: k => db.get(k) ?? null, setItem: (k, v) => void db.set(k, v), removeItem: k => void db.delete(k) };
};

describe.skipIf(!hasData)('free build simulation (island, STAGE_ID_FREE_CRAFT = 5)', () => {
  it('inherits all four chapter clears and unlocks the authored free-craft recipe set', () => {
    const items = parseItemTable(table('items'));
    const recipes = parseRecipeBook(table('recipes'), table('stations'), items);
    const union = new Set<number>();
    let system: SystemSaveData = {
      version: SAVE_VERSION, savedAt: 0, tipsHistory: [],
      chaptersCleared: [], systemFlags: [], yarikomi: {}, freeCraftRecipes: [], roomRecipes: [],
    };
    for (const chapter of [1, 2, 3, 4]) {
      const ids = recipes.freeCraftFor(chapter);
      expect(ids.length, 'freeCraftFor(' + chapter + ')').toBeGreaterThan(0);
      for (const id of ids) union.add(id);
      system = applyChapterClear(system, chapter, 100);
      system = applyFreeCraftUnlock(system, ids, 100);
    }
    expect(system.chaptersCleared).toEqual([1, 2, 3, 4]);
    expect(system.freeCraftRecipes.length).toBe(union.size);

    const save = new SaveStore(memory());
    expect(save.saveSystem(system)).not.toBeNull();
    const loaded = save.loadSystem()!;
    expect(loaded.chaptersCleared).toEqual([1, 2, 3, 4]);
    expect(loaded.freeCraftRecipes).toEqual(system.freeCraftRecipes);

    // A recipe awarded by chapter 4 is locked at free-craft stage 5 until the
    // unlocked set (StageResult OnAcquireFreeCraftRecipeStageResult 0x62A8E0).
    const awarded = recipes.get(union.values().next().value as number)!;
    expect(recipes.openAtStage(5).some(r => r.id === awarded.id)).toBe(false);
    expect(recipes.openAtStage(5, new Set(loaded.freeCraftRecipes)).some(r => r.id === awarded.id)).toBe(true);
  }, 60_000);

  it('free-craft placement is bounded to the active authored site; story stages stay open', () => {
    const bounds = { minX: 0, minY: 0, minZ: 0, maxX: 100, maxY: 60, maxZ: 100 };
    expect(insideBounds(bounds, 0, 0, 0)).toBe(true);
    expect(insideBounds(bounds, 99, 59, 99)).toBe(true);
    expect(insideBounds(bounds, 100, 10, 10)).toBe(false);
    expect(insideBounds(bounds, -1, 10, 10)).toBe(false);
    for (const stage of [1, 2, 3, 4]) {
      expect(freeCraftAllows(stage, bounds, [{ x: 500, y: 5, z: 500 }])).toBe(true);
    }
    expect(FREE_CRAFT_STAGE).toBe(5);
    expect(freeCraftAllows(5, bounds, [{ x: 50, y: 5, z: 50 }])).toBe(true);
    expect(freeCraftAllows(5, bounds, [{ x: 50, y: 5, z: 50 }, { x: 120, y: 5, z: 50 }])).toBe(false);
    expect(freeCraftAllows(5, undefined, [{ x: -999, y: 0, z: -999 }])).toBe(true);
  });

  it('keeps concurrent story/island slots independent, including the system layer', () => {
    const db = memory();
    const save = new SaveStore(db);
    const story = save.save('sim:ch4', {
      chapter: 4, inventory: { slots: [{ item: 9, count: 3 }], overflow: [], selected: 0 },
      player: { x: 10, y: 2, z: 10, yaw: 0, pitch: 0, mode: 'walk' },
      quests: { '125': 'completed' }, crafted: [], playerHp: 42,
      journey: { seenItems: [9], gates: [], claimed: ['defeated:120'], townScore: 900, harvested: [] },
    });
    const island = save.save('island:free', {
      chapter: 5, inventory: { slots: [{ item: 2, count: 5 }], overflow: [], selected: 0 },
      player: { x: 3, y: 7, z: 4, yaw: 1, pitch: 0, mode: 'walk' },
      quests: {}, crafted: [], playerHp: 30,
      journey: { seenItems: [2], gates: [], claimed: [], townScore: 0, harvested: [],
        islandStamps: true, field: { seed: 12345, level: 'freecraft_town_center', visited: [], discovered: [], safeSite: 1 } },
    });
    expect(story).not.toBeNull();
    expect(island).not.toBeNull();
    const storyBack = save.load('sim:ch4')!;
    const islandBack = save.load('island:free')!;
    expect(storyBack.chapter).toBe(4);
    expect(islandBack.chapter).toBe(5);
    expect(islandBack.journey?.islandStamps).toBe(true);
    expect(islandBack.journey?.field?.seed).toBe(12345);
    expect(storyBack.playerHp).toBe(42);
    expect(save.saveSystem({
      tipsHistory: [], chaptersCleared: [1, 2, 3, 4],
      systemFlags: [], yarikomi: {}, freeCraftRecipes: [257], roomRecipes: [],
    })).not.toBeNull();
    expect(save.loadSystem()!.chaptersCleared).toEqual([1, 2, 3, 4]);
    // Saving a world again must not erase the other slot.
    save.save('sim:ch4', {
      chapter: 4, inventory: { slots: [], overflow: [], selected: 0 }, player: { x: 1, y: 1, z: 1, yaw: 0, pitch: 0, mode: 'walk' },
      quests: { '124': 'completed' }, crafted: [], playerHp: 10,
    });
    expect(save.load('island:free')!.chapter).toBe(5);
  });
});
