// Prints stage-1 recipes whose materials are covered by the current starter
// inventory (earth/hot-water/water). Read-only receipt.
// Run: cd engine && node scripts/find-craftable.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const read = async (name) => JSON.parse(await readFile(join(engine, 'public', 'assets', 'real', 'tables', name), 'utf8'));
const items = await read('items.json');
const recipes = await read('recipes.json');
const itemById = new Map(items.items.map((item) => [item.id, item]));
const stock = new Map([[1001, 43], [1060, 12], [1079, 10]]);

const stage1 = recipes.recipes.filter((recipe) => recipe.stages[0] === 0);
const covered = stage1.filter((recipe) => recipe.materials.every(([item, count]) => (stock.get(item) ?? 0) >= count));
console.log(`stage1 ${stage1.length}; covered by starter stock ${covered.length}`);
for (const recipe of covered) {
  console.log(`  recipe ${recipe.id} -> ${itemById.get(recipe.item)?.name?.en} x${recipe.count} mats ${recipe.materials.map(([i, c]) => `${itemById.get(i)?.name?.en} x${c}`).join(', ')} stations ${recipe.stations.join('/')}`);
}

console.log('\nlikely obtainable by digging in the 7 synced levels (drops of blocks):');
const blockTable = await read('blocks.json');
const dropItems = new Set();
for (const block of blockTable.blocks) for (const drop of block.drops) dropItems.add(drop.item);
const diggable = stage1.filter((recipe) =>
  recipe.materials.every(([item, count]) => dropItems.has(item) && stock.has(item) === false ? false : true),
);
let count = 0;
for (const recipe of stage1) {
  if (recipe.materials.every(([item]) => dropItems.has(item))) {
    count++;
    if (count <= 12) {
      console.log(`  recipe ${recipe.id} -> ${itemById.get(recipe.item)?.name?.en} x${recipe.count} mats ${recipe.materials.map(([i]) => itemById.get(i)?.name?.en).join(', ')}`);
    }
  }
}
console.log(`  total fully dig-obtainable stage1 recipes: ${count} (diggable variable used: ${diggable.length})`);
