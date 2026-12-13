// Receipt for wave-3 data reachability: verifies item->block mapping, starter
// kit contents implied by rooms.json, and which stage-1 recipes the starter
// inventory can craft.
// Run: cd engine && node scripts/inspect-wave3-runtime.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const tables = join(engine, 'public', 'assets', 'real', 'tables');

const read = async (name) => JSON.parse(await readFile(join(tables, name), 'utf8'));

const items = await read('items.json');
const recipes = await read('recipes.json');
const rooms = await read('rooms.json');
const blocks = await read('blocks.json');

const itemById = new Map(items.items.map((item) => [item.id, item]));
const blockById = new Map(blocks.blocks.map((block) => [block.id, block]));

console.log('item 1001 ->', JSON.stringify(itemById.get(1001)));
console.log('block 2 ->', JSON.stringify({ id: blockById.get(2).id, hp: blockById.get(2).hp, item: blockById.get(2).itemId, drops: blockById.get(2).drops }));
console.log('block 61 item ->', blockById.get(61)?.itemId, 'roomObject', blockById.get(61)?.roomObject);
console.log('block 80 item ->', blockById.get(80)?.itemId);

const kit = rooms.starterKit;
console.log('\nstarterKit ->', JSON.stringify(kit));
const inventory = new Map();
inventory.set(kit.shellItem, (inventory.get(kit.shellItem) ?? 0) + kit.shellCount);
for (const room of rooms.rooms) {
  for (const requirement of room.objects) {
    for (const blockId of requirement.blocks) {
      const itemId = blockById.get(blockId)?.itemId ?? 0;
      if (itemId <= 0 || !itemById.has(itemId)) continue;
      if ((inventory.get(itemId) ?? 0) > 0) continue;
      inventory.set(itemId, (inventory.get(itemId) ?? 0) + requirement.count);
    }
  }
}
console.log('starter inventory:', [...inventory.entries()].map(([id, count]) => `${itemById.get(id)?.name?.en ?? id} (${id}) x${count}`).join(', '));

const stage1 = recipes.recipes.filter((recipe) => recipe.stages[0] === 0);
const craftable = stage1.filter((recipe) =>
  recipe.materials.every(([item, count]) => (inventory.get(item) ?? 0) >= count),
);
console.log(`\nstage1 recipes ${stage1.length}; craftable with starter kit (no station check): ${craftable.length}`);
for (const recipe of craftable.slice(0, 20)) {
  console.log(`  recipe ${recipe.id} ${itemById.get(recipe.item)?.name?.en} x${recipe.count} mats ${recipe.materials.map(([i, c]) => `${itemById.get(i)?.name?.en} x${c}`).join(', ')} stations ${recipe.stations.length}`);
}

console.log('\nrecipes using item 1001 (soil drop):');
for (const recipe of stage1.filter((r) => r.materials.some(([item]) => item === 1001))) {
  console.log(`  recipe ${recipe.id} -> ${itemById.get(recipe.item)?.name?.en} x${recipe.count} mats ${recipe.materials.map(([i, c]) => `${itemById.get(i)?.name?.en ?? i} x${c}`).join(', ')} stages ${JSON.stringify(recipe.stages)} stations ${recipe.stations.join('/')}`);
}

console.log('\nnon-station stage1 recipes:', stage1.filter((r) => r.stations.length === 0).length);
for (const recipe of stage1.filter((r) => r.stations.length === 0).slice(0, 15)) {
  console.log(`  recipe ${recipe.id} cat ${recipe.category} -> ${itemById.get(recipe.item)?.name?.en} x${recipe.count} mats ${recipe.materials.map(([i, c]) => `${itemById.get(i)?.name?.en ?? i} x${c}`).join(', ')}`);
}
