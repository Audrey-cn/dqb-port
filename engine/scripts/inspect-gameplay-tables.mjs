// Read-only inspection receipt for the gameplay tables consumed by wave 3.
// Prints field lists, category distributions, stack fields, station/recipe
// linkage and room fields so the sync conversion can be validated by eye.
//
// Run: cd engine && node scripts/inspect-gameplay-tables.mjs

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');

async function lines(path) {
  const text = await readFile(path, 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

/** GOP table files are {bRestoreClass, assetList:[...]} objects. */
async function gopRows(path) {
  const data = await json(path);
  return Array.isArray(data) ? data : data.assetList ?? [];
}

function fields(rows) {
  const out = new Map();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (!out.has(key)) out.set(key, { types: new Set(), sample: value });
      out.get(key).types.add(Array.isArray(value) ? `array(${value.length})` : value === null ? 'null' : typeof value);
    }
  }
  return out;
}

function histogram(values, label, top = 20) {
  const counts = new Map();
  for (const value of values) {
    const key = typeof value === 'object' ? JSON.stringify(value) : String(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`  ${label}:`);
  for (const [key, count] of sorted.slice(0, top)) console.log(`    ${key}  ×${count}`);
  if (sorted.length > top) console.log(`    … ${sorted.length - top} more values`);
}

function printFields(rows, name) {
  console.log(`  ${name} fields:`);
  for (const [key, info] of fields(rows)) {
    const types = [...info.types].join('|');
    console.log(`    ${key.padEnd(22)} ${types}`);
  }
}

function sample(rows, label) {
  const row = rows.find((candidate) => candidate._key === 1) ?? rows[0];
  console.log(`  ${label} sample _key=${row._key}:`);
  console.log(`    ${JSON.stringify(row).slice(0, 900)}`);
}

const item = await lines(join(joined, 'item.jsonl'));
const recipe = await lines(join(joined, 'craft_recipe.jsonl'));
const station = await lines(join(joined, 'craft_station.jsonl'));
const room = await lines(join(joined, 'room.jsonl'));
const block = await lines(join(joined, 'block.jsonl'));
const blockParams = await gopRows(join(gop, 'BlockParamAsset.json'));

console.log(`item rows ${item.length}`);
printFields(item, 'item');
histogram(item.map((row) => row._Category), '_Category');
histogram(item.map((row) => row._Kind), '_Kind');
sample(item, 'item');

const stackFields = Object.keys(item[0]).filter((key) => key.toLowerCase().includes('stack'));
console.log(`  stack-named fields in joined item: ${stackFields.length === 0 ? 'none' : stackFields.join(', ')}`);

console.log(`\nrecipe rows ${recipe.length}`);
printFields(recipe, 'recipe');
histogram(recipe.map((row) => row._Category), '_Category');
histogram(recipe.map((row) => JSON.stringify(row._StageLevels)), '_StageLevels');
histogram(recipe.map((row) => row._CraftEventType), '_CraftEventType', 10);
sample(recipe, 'recipe');

console.log(`\nstation rows ${station.length}`);
printFields(station, 'station');
sample(station, 'station');
const nested = station.filter((row) => Array.isArray(row._Recipes) && row._Recipes.length > 0);
console.log(`  stations listing recipes: ${nested.length}`);

console.log(`\nroom rows ${room.length}`);
printFields(room, 'room');
sample(room, 'room');
histogram(room.map((row) => row._RoomName), '_RoomName', 10);

console.log(`\nblock rows ${block.length}`);
printFields(block, 'block');
sample(block, 'block');

console.log(`\nBlockParamAsset rows ${blockParams.length}`);
printFields(blockParams, 'BlockParamAsset');
sample(blockParams, 'BlockParamAsset');

const category = await gopRows(join(gop, 'CraftCategoryAsset.json'));
console.log(`\nCraftCategoryAsset rows ${category.length}`);
for (const row of category) console.log(`  ${row._key}: ${JSON.stringify(row).slice(0, 300)}`);

const roomObject = await gopRows(join(gop, 'RoomObjectAsset.json'));
console.log(`\nRoomObjectAsset rows ${roomObject.length}`);
printFields(roomObject, 'RoomObjectAsset');
sample(roomObject, 'RoomObjectAsset');

const config = await gopRows(join(gop, 'GameConfigAsset.json'));
console.log(`\nGameConfigAsset rows ${config.length}`);
for (const row of config) {
  console.log(`  ${String(row._key).padStart(3)} ${String(row._Value).padStart(10)}  ${row._jlabel}`);
}

// Any table with a max-stack-like field?
const countTables = [];
for (const file of await readdir(gop)) {
  if (!file.endsWith('.json') || /_[A-Z]{2}$/.test(file.slice(0, -5))) continue;
  const path = join(gop, file);
  let rows;
  try {
    const data = await json(path);
    rows = Array.isArray(data) ? data : [];
  } catch {
    continue;
  }
  if (rows.length === 0) continue;
  for (const key of Object.keys(rows[0])) {
    if (/stack|maxcount|_Max/i.test(key)) {
      countTables.push(`${file} ${key}`);
      break;
    }
  }
}
console.log(`\ntables with stack/max-named fields:\n  ${countTables.join('\n  ')}`);
