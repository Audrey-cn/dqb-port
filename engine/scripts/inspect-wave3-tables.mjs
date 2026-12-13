// Focused receipt for wave-3 table conversions: room requirements, craft
// station -> recipe linkage, item categories, hotbar/room config rows.
//
// Run: cd engine && node scripts/inspect-wave3-tables.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
async function gopRows(name) {
  const data = await json(join(gop, `${name}.json`));
  return Array.isArray(data) ? data : data.assetList ?? [];
}
async function lines(path) {
  const text = await readFile(path, 'utf8');
  return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

const rooms = await lines(join(joined, 'room.jsonl'));
const recipes = await lines(join(joined, 'craft_recipe.jsonl'));
const stations = await lines(join(joined, 'craft_station.jsonl'));
const items = await lines(join(joined, 'item.jsonl'));
const blocks = await lines(join(joined, 'block.jsonl'));
const roomObjects = await gopRows('RoomObjectAsset');
const itemCategories = await gopRows('ItemCategoryAsset');
const config = await gopRows('GameConfigAsset');

console.log('== room rows with requirements (non-empty _Objects) ==');
let withObjects = 0;
for (const room of rooms) {
  const objects = room._Objects.filter((id) => id !== 0);
  if (objects.length === 0) continue;
  withObjects++;
  console.log(
    `  _key ${room._key} type ${room._Type} score ${room._Score} name ${room.name.en ?? room.name.ja}` +
      `\n    objects ${JSON.stringify(objects)} nums ${JSON.stringify(room._Nums.filter((n) => n !== 0))}` +
      `\n    kind ${JSON.stringify(room.kindName)}`,
  );
}
console.log(`  room rows total ${rooms.length}, with requirements ${withObjects}`);
const typeHist = new Map();
for (const room of rooms) typeHist.set(room._Type, (typeHist.get(room._Type) ?? 0) + 1);
console.log('  _Type histogram', [...typeHist.entries()]);

console.log('\n== room object -> room usage ==');
const objectUsage = new Map();
for (const room of rooms) for (const id of room._Objects) if (id) objectUsage.set(id, (objectUsage.get(id) ?? 0) + 1);
console.log(`  distinct room objects referenced: ${objectUsage.size} / ${roomObjects.length}`);
const roomObjectById = new Map(roomObjects.map((row) => [row._key, row]));
for (const [id, count] of [...objectUsage.entries()].slice(0, 12)) {
  const row = roomObjectById.get(id);
  console.log(`  obj ${id} used ${count}×  ${row ? row._jlabel : '??'} score ${row?._Score ?? '?'} cat ${row?._Category ?? '?'}`);
}

console.log('\n== blocks with _RoomObject != 0 and a matching RoomObjectAsset row ==');
let blockRoom = 0;
let blockRoomKnown = 0;
for (const block of blocks) {
  if (!block._RoomObject) continue;
  blockRoom++;
  if (roomObjectById.has(block._RoomObject)) blockRoomKnown++;
}
console.log(`  blocks with roomObject flag: ${blockRoom}, resolvable: ${blockRoomKnown}`);
const sampleBlocks = blocks.filter((b) => b._RoomObject).slice(0, 10);
for (const b of sampleBlocks) {
  console.log(`  block ${b._key} ${b.name.ja} -> roomObject ${b._RoomObject} (${roomObjectById.get(b._RoomObject)?._jlabel ?? '?'})`);
}

console.log('\n== station -> recipe linkage ==');
const stationRecipes = new Map();
for (const station of stations) {
  const ids = new Set();
  for (const id of station._Recipes) if (id) ids.add(id);
  for (const id of station._RecipeExs) if (id) ids.add(id);
  stationRecipes.set(station._key, ids);
}
const recipeStation = new Map();
for (const [station, ids] of stationRecipes) {
  for (const id of ids) {
    if (!recipeStation.has(id)) recipeStation.set(id, []);
    recipeStation.get(id).push(station);
  }
}
const recipeKeys = new Set(recipes.map((r) => r._key));
let covered = 0;
let refs = 0;
const dangling = [];
for (const [id, stationIds] of recipeStation) {
  refs++;
  if (recipeKeys.has(id)) covered++;
  else if (dangling.length < 10) dangling.push({ recipeId: id, stationIds });
}
console.log(`  recipe ids referenced by stations: ${refs}, resolvable recipe rows: ${covered}`);
console.log(`  dangling recipe refs (first 10): ${JSON.stringify(dangling)}`);
console.log(`  recipes with no station: ${recipes.filter((r) => r._key !== 0 && !recipeStation.has(r._key)).length}`);
console.log(`  multi-station recipes: ${[...recipeStation.values()].filter((s) => s.length > 1).length}`);
for (const station of stations.slice(0, 6)) {
  console.log(`  station ${station._key} ${station.name.en ?? station.name.ja}: recipes ${[...stationRecipes.get(station._key)].slice(0, 12).join(',')}`);
}

console.log('\n== item categories ==');
for (const category of itemCategories) console.log(`  ${category._key}: ${category._jlabel} sort ${category._SortOrder}`);
const catHist = new Map();
for (const item of items) catHist.set(item._Category, (catHist.get(item._Category) ?? 0) + 1);
console.log('  item _Category histogram', [...catHist.entries()].sort((a, b) => b[1] - a[1]));
console.log('  items with _Kind 0 (unused placeholder):', items.filter((i) => i._Kind === 0).length);
console.log('  items with category 0:', items.filter((i) => i._Category === 0).length);

console.log('\n== config rows mentioning hotbar/slot/room/build ==');
for (const row of config) {
  if (/スロット|ホットバー|手持|手に|部屋|建築|設置|破壊|選択/.test(row._jlabel)) {
    console.log(`  ${String(row._key).padStart(3)} ${String(row._Value).padStart(6)}  ${row._jlabel}`);
  }
}

console.log('\n== block param coverage ==');
const params = await gopRows('BlockParamAsset');
const paramById = new Map(params.map((row) => [row._key, row]));
let blockParamsResolved = 0;
let putTop = 0;
let putSide = 0;
let hpKnown = 0;
for (const block of blocks) {
  const param = paramById.get(block._Param);
  if (param) blockParamsResolved++;
  if (param && param._PutEnableTop === 0) putTop++;
  if (param && param._PutEnableSide === 0) putSide++;
  if (param && param._HP > 0) hpKnown++;
}
console.log(`  blocks ${blocks.length}, _Param resolved ${blockParamsResolved}, _HP>0 ${hpKnown}`);
console.log(`  _PutEnableTop=0 (top placement forbidden): ${putTop}, _PutEnableSide=0: ${putSide}`);
const zeroBlocks = blocks.filter((b) => b._Param === 0 && b._key !== 0);
console.log(`  blocks with _Param 0 (no param row): ${zeroBlocks.length}; first: ${zeroBlocks.slice(0, 5).map((b) => `${b._key}:${b.name.ja}`).join(', ')}`);
console.log(`  param rows with _HP 255: ${params.filter((p) => p._HP === 255).length}, _HP 0: ${params.filter((p) => p._HP === 0).length}`);
console.log(`  param rows with _Item != 0: ${params.filter((p) => p._Item !== 0).length}`);
const dropItems = params.filter((p) => p._DropItems.some((id) => id !== 0));
console.log(`  param rows with _DropItems: ${dropItems.length}`);
for (const param of dropItems.slice(0, 6)) {
  console.log(`  param ${param._key} ${param._jlabel}: drop ${JSON.stringify(param._DropItems)} counts ${JSON.stringify(param._DropCounts)} item ${param._Item}`);
}

console.log('\n== recipes with stage 1 availability ==');
const stage1 = recipes.filter((r) => r._key !== 0 && r._StageLevels[0] === 0);
console.log(`  recipes stage1-open (col0==0): ${stage1.length}`);
const stage1byCat = new Map();
for (const r of stage1) stage1byCat.set(r._Category, (stage1byCat.get(r._Category) ?? 0) + 1);
console.log('  by category', [...stage1byCat.entries()]);
for (const r of stage1.slice(0, 25)) {
  console.log(`  recipe ${r._key} cat ${r._Category} -> item ${r._Item}×${r._ItemCount} mats ${JSON.stringify(r._Materials)} counts ${JSON.stringify(r._MaterialCounts)} ${r.name.en ?? r.name.ja}`);
}
const itemById = new Map(items.map((row) => [row._key, row]));
console.log('  material refs resolvable to items:', recipes.filter((r) => r._Materials.filter((m) => m).every((m) => itemById.has(m))).length, '/', recipes.filter((r) => r._Materials.some((m) => m)).length);
