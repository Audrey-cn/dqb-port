import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Inventory } from '../src/game/inventory';
import { parseRecipeBook } from '../src/game/recipes';
import { parseItemTable } from '../src/game/items';
import { itemTable, recipeBook } from './gameplay-helpers';

describe('craft resolver (synthetic tables)', () => {
  const items = itemTable([
    { id: 1, name: 'healing cream' },
    { id: 406, name: 'white petals' },
    { id: 519, name: 'ancient emblem' },
    { id: 1345, name: 'tree stump' },
  ]);
  const book = recipeBook(
    items,
    [
      { id: 6, item: 1, count: 1, materials: [[406, 3]], stages: [0, 99, 99, 99], stations: [1] },
      { id: 1, item: 519, count: 1, materials: [[406, 1]], stages: [0, 99, 99, 99], stations: [] },
      { id: 2, item: 406, count: 2, materials: [], stages: [99, 0, 99, 99], stations: [] },
    ],
    [{ id: 1, item: 1345, recipes: [6], name: 'tree stump' }],
  );

  it('reports stage locks from _StageLevels[0]', () => {
    const recipe = book.get(2);
    if (recipe === undefined) throw new Error('recipe 2');
    const check = book.check(recipe, new Inventory());
    expect(check.status).toBe('locked-stage');
    expect(check.reason).toMatch(/stage column = 99/);
  });

  it('reports missing materials without consuming anything', () => {
    const recipe = book.get(1);
    if (recipe === undefined) throw new Error('recipe 1');
    const inventory = new Inventory();
    const check = book.check(recipe, inventory);
    expect(check.status).toBe('missing-materials');
    expect(check.missingMaterials).toEqual([{ item: 406, count: 1 }]);
    const result = book.craft(recipe, inventory);
    expect(result.ok).toBe(false);
    expect(inventory.count(406)).toBe(0);
  });

  it('enforces the station requirement unless stationless crafting is enabled', () => {
    const recipe = book.get(6);
    if (recipe === undefined) throw new Error('recipe 6');
    const inventory = new Inventory();
    inventory.add(406, 5);

    const strict = book.check(recipe, inventory, { requireStation: true, stationAvailable: () => false });
    expect(strict.status).toBe('missing-station');
    expect(strict.missingStations).toEqual(['tree stump']);

    const stationless = book.check(recipe, inventory, { requireStation: false });
    expect(stationless.status).toBe('ok');
  });

  it('consumes materials and yields _Item × _ItemCount', () => {
    const recipe = book.get(6);
    if (recipe === undefined) throw new Error('recipe 6');
    const inventory = new Inventory();
    inventory.add(406, 5);
    const result = book.craft(recipe, inventory, { requireStation: false });
    expect(result.ok).toBe(true);
    expect(result.consumed).toEqual([{ item: 406, count: 3 }]);
    expect(result.produced).toEqual({ item: 1, count: 1, overflow: 0 });
    expect(inventory.count(406)).toBe(2);
    expect(inventory.count(1)).toBe(1);
    expect(inventory.slots[0]).toEqual({ item: 406, count: 2 });
    expect(inventory.slots[1]).toEqual({ item: 1, count: 1 });
  });
});

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'recipes.json')) && existsSync(join(REAL, 'items.json')) && existsSync(join(REAL, 'stations.json'));

describe.skipIf(!hasReal)('craft resolver on the real synced tables', () => {
  const items = parseItemTable(JSON.parse(readFileSync(join(REAL, 'items.json'), 'utf8')));
  const book = parseRecipeBook(
    JSON.parse(readFileSync(join(REAL, 'recipes.json'), 'utf8')),
    JSON.parse(readFileSync(join(REAL, 'stations.json'), 'utf8')),
    items,
  );

  it('loads the exported row counts', () => {
    expect(items.count).toBe(1073);
    expect(book.recipes.length).toBe(736);
    expect(book.stations.length).toBe(50);
    expect(book.openAtStage(1).length).toBe(91);
  });

  it('offsets station links: every referenced station id exists', () => {
    const stationIds = new Set(book.stations.map((station) => station.id));
    let checked = 0;
    for (const recipe of book.recipes) {
      for (const stationId of recipe.stations) {
        expect(stationIds.has(stationId)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(700);
  });

  it('crafts the real recipe 19 (wood) from a seeded inventory, stationless', () => {
    const recipe = book.get(19);
    if (recipe === undefined) throw new Error('recipe 19 missing');
    expect(recipe.item).toBe(407);
    expect(recipe.stages[0]).toBe(0);
    expect(recipe.materials).toEqual([{ item: 1043, count: 1 }]);

    const inventory = new Inventory();
    inventory.add(1043, 3);
    const stationless = book.check(recipe, inventory, { requireStation: false });
    expect(stationless.status).toBe('ok');
    const result = book.craft(recipe, inventory, { requireStation: false });
    expect(result.ok).toBe(true);
    expect(inventory.count(1043)).toBe(2);
    expect(inventory.count(407)).toBe(1);
  });

  it('reports the real station names for recipe 6 (healing cream → tree stump)', () => {
    const recipe = book.get(6);
    if (recipe === undefined) throw new Error('recipe 6 missing');
    expect(book.stationNamesOf(recipe)).toContain('tree stump');
    const inventory = new Inventory();
    inventory.add(406, 3);
    const strict = book.check(recipe, inventory, { requireStation: true, stationAvailable: () => false });
    expect(strict.status).toBe('missing-station');
  });

  it('locks a real stage-2 recipe at stage 1 (recipe 2, [99,0,...])', () => {
    const recipe = book.get(2);
    if (recipe === undefined) throw new Error('recipe 2 missing');
    expect(recipe.stages).toEqual([99, 0, 99, 99]);
    const check = book.check(recipe, new Inventory(), { stage: 1 });
    expect(check.status).toBe('locked-stage');
  });
});
