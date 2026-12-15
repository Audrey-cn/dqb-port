// Receipt for block/item/room-object resolution used by wave 3.
// Run: cd engine && node scripts/inspect-block-params.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');

async function gopRows(name) {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
}

const blocks = await gopRows('BlockAsset');
const params = await gopRows('BlockParamAsset');
const rooms = await gopRows('RoomAsset');
const objects = await gopRows('RoomObjectAsset');
const items = await gopRows('ItemAsset');

const paramById = new Map(params.map((r) => [r._key, r]));
const objectById = new Map(objects.map((r) => [r._key, r]));
const itemById = new Map(items.map((r) => [r._key, r]));

console.log('== blocks with param 0 vs real param ==');
const zero = blocks.filter((b) => b._Param === 0);
const nonzero = blocks.filter((b) => b._Param !== 0);
console.log(`  param 0: ${zero.length}; real param: ${nonzero.length}`);
console.log(`  param0 names: ${zero.map((b) => b._jlabel || b._key).join(', ').slice(0, 600)}`);

console.log('\n== named blocks of interest ==');
for (const b of blocks) {
  if (/水|溶岩|マグマ|草|木|岩|ドア|扉|たいまつ|松明|ベッド|ベット|布団/.test(b._jlabel)) {
    const p = paramById.get(b._Param);
    console.log(
      `  block ${b._key} ${b._jlabel} param ${b._Param} mat ${b._MaterialId} res ${b._Resources} canRep ${b._CanReplaceResources} roomObj ${b._RoomObject}` +
        ` hp ${p?._HP} drop ${JSON.stringify(p?._DropItems ?? [])} item ${p?._Item} putTop ${p?._PutEnableTop} putSide ${p?._PutEnableSide} gimmick ${p?._Gimmick}`,
    );
  }
}

console.log('\n== _PutEnable flags by block ==');
for (const b of blocks) {
  const p = paramById.get(b._Param);
  if (p && (p._PutEnableTop === 0 || p._PutEnableSide === 0)) {
    console.log(`  block ${b._key} ${b._jlabel} param ${b._Param} top ${p._PutEnableTop} side ${p._PutEnableSide}`);
  }
}

console.log('\n== _CanReplaceResources / _Resources distribution ==');
const hist = new Map();
for (const b of blocks) hist.set(`${b._Resources}/${b._CanReplaceResources}`, (hist.get(`${b._Resources}/${b._CanReplaceResources}`) ?? 0) + 1);
console.log([...hist.entries()]);

console.log('\n== item -> block mapping coverage ==');
const itemToBlocks = new Map();
let resolvable = 0;
for (const b of blocks) {
  if (b._key === 0) continue;
  const p = paramById.get(b._Param);
  if (!p || p._Item === 0 || !itemById.has(p._Item)) continue;
  resolvable++;
  if (!itemToBlocks.has(p._Item)) itemToBlocks.set(p._Item, []);
  itemToBlocks.get(p._Item).push(b._key);
}
console.log(`  blocks resolvable to an item: ${resolvable}/${blocks.length - 1}`);
const dup = [...itemToBlocks.entries()].filter(([, ids]) => ids.length > 1);
console.log(`  items mapping to multiple blocks: ${dup.length}, first: ${JSON.stringify(dup.slice(0, 8))}`);
for (const b of blocks.filter((x) => [2, 3, 8, 80, 120, 407, 247, 553, 555].includes(x._key))) {
  const p = paramById.get(b._Param);
  console.log(`  block ${b._key} ${b._jlabel} -> item ${p?._Item} (${itemById.get(p?._Item)?._jlabel ?? '?'})`);
}

console.log('\n== room object requirement coverage ==');
const used = new Set();
for (const room of rooms) for (const id of room._Objects) if (id) used.add(id);
const blocksByObject = new Map();
for (const b of blocks) {
  if (!b._RoomObject) continue;
  if (!blocksByObject.has(b._RoomObject)) blocksByObject.set(b._RoomObject, []);
  blocksByObject.get(b._RoomObject).push(b._key);
}
let covered = 0;
const missing = [];
for (const id of used) {
  if (blocksByObject.has(id)) covered++;
  else missing.push({ id, name: objectById.get(id)?._jlabel });
}
console.log(`  required room objects: ${used.size}; with >=1 block: ${covered}; missing ${missing.length}`);
console.log(`  missing: ${JSON.stringify(missing)}`);
for (const id of [247, 555, 553, 552, 348, 360, 576, 303]) {
  console.log(`  object ${id} ${objectById.get(id)?._jlabel}: blocks ${JSON.stringify(blocksByObject.get(id) ?? [])}`);
}

console.log('\n== requirement block candidates for starter room ==');
// cheapest rooms with requirements
const candidates = rooms.filter((r) => r._Objects.some((id) => id) && r._Score > 0).sort((a, b) => a._Score - b._Score);
for (const room of candidates.slice(0, 6)) {
  console.log(`  room ${room._key} score ${room._Score} ${room._jlabel} objects ${JSON.stringify(room._Objects.filter((x) => x))} nums ${JSON.stringify(room._Nums.filter((x) => x))}`);
  for (const [i, id] of room._Objects.entries()) {
    if (!id) continue;
    console.log(`    req obj ${id} ×${room._Nums[i]} blocks ${JSON.stringify(blocksByObject.get(id) ?? [])}`);
  }
}

console.log('\n== item categories for hotbar ordering ==');
const categoryHist = new Map();
for (const item of items) categoryHist.set(item._Category, (categoryHist.get(item._Category) ?? 0) + 1);
console.log([...categoryHist.entries()].sort((a, b) => a[0] - b[0]));
console.log('  items with _Kind!=0 and _Category in 10 (blocks):', items.filter((i) => i._Category === 10 && i._Kind !== 0).length);
