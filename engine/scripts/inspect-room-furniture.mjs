// Receipt for room furniture representation: blocks vs BGParts vs items.
// Run: cd engine && node scripts/inspect-room-furniture.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');

async function rows(name) {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
}

const blocks = await rows('BlockAsset');
const bgParts = await rows('BGPartsAsset');
const items = await rows('ItemAsset');
const itemUse = await rows('ItemUseAsset');
const rooms = await rows('RoomAsset');
const roomObjects = await rows('RoomObjectAsset');

const required = new Set();
for (const room of rooms) for (const id of room._Objects) if (id) required.add(id);

const blocksByObject = new Map();
for (const b of blocks) {
  if (!b._RoomObject) continue;
  if (!blocksByObject.has(b._RoomObject)) blocksByObject.set(b._RoomObject, []);
  blocksByObject.get(b._RoomObject).push(b._key);
}
const bgByObject = new Map();
for (const p of bgParts) {
  if (!p._RoomObject) continue;
  if (!bgByObject.has(p._RoomObject)) bgByObject.set(p._RoomObject, []);
  bgByObject.get(p._RoomObject).push(p._key);
}

console.log(`required room objects: ${required.size}`);
let byBlock = 0;
let byBg = 0;
let byEither = 0;
const none = [];
for (const id of required) {
  const b = blocksByObject.has(id);
  const g = bgByObject.has(id);
  if (b) byBlock++;
  if (g) byBg++;
  if (b || g) byEither++;
  else none.push(id);
}
console.log(`  representable by blocks: ${byBlock}, by bgParts: ${byBg}, by either: ${byEither}, by neither: ${none.length}`);
console.log(`  neither: ${JSON.stringify(none.map((id) => roomObjects.find((r) => r._key === id)?._jlabel ?? id))}`);

const coveredObj = [...required].filter((id) => blocksByObject.has(id));
console.log(`  block-covered object ids: ${JSON.stringify(coveredObj)}`);

// item -> bgpart / block mapping from ItemUseAsset
const useById = new Map(itemUse.map((r) => [r._key, r]));
const itemByKey = new Map(items.map((r) => [r._key, r]));
let itemBgp = 0;
let itemBlock = 0;
for (const item of items) {
  const use = useById.get(item._ItemUse);
  if (!use) continue;
  if (use._BGParts !== 0) itemBgp++;
  if (use._Block !== 0) itemBlock++;
}
console.log(`items with _ItemUse: ${items.filter((i) => useById.has(i._ItemUse)).length}; mapping to bgParts: ${itemBgp}; to block: ${itemBlock}`);

const itemsByBg = new Map();
for (const item of items) {
  const use = useById.get(item._ItemUse);
  if (!use || use._BGParts === 0) continue;
  if (!itemsByBg.has(use._BGParts)) itemsByBg.set(use._BGParts, []);
  itemsByBg.get(use._BGParts).push(item._key);
}

for (const id of [247, 555, 553, 360, 228, 61, 80]) {
  const bgIds = bgByObject.get(id) ?? [];
  const itemIds = bgIds.flatMap((bg) => itemsByBg.get(bg) ?? []);
  console.log(
    `  obj ${id} ${roomObjects.find((r) => r._key === id)?._jlabel}: blocks ${JSON.stringify(blocksByObject.get(id) ?? [])}` +
      ` bgParts ${JSON.stringify(bgIds.slice(0, 6))} items ${JSON.stringify(itemIds.slice(0, 6))}`,
  );
}

// Cheapest rooms fully representable by index of required objects in bgParts
console.log('\ncheapest rooms with all requirements present in bgParts or blocks:');
const cheapest = rooms
  .filter((room) => room._Objects.some((id) => id))
  .map((room) => {
    const req = room._Objects.filter((id) => id);
    const satisfied = req.every((id) => bgByObject.has(id) || blocksByObject.has(id));
    return { room, satisfied, score: room._Score };
  })
  .filter((entry) => entry.satisfied)
  .sort((a, b) => a.score - b.score);
for (const { room } of cheapest.slice(0, 8)) {
  console.log(`  room ${room._key} score ${room._Score} ${room._jlabel}: ${JSON.stringify(room._Objects.filter((x) => x))} ×${JSON.stringify(room._Nums.filter((x) => x))}`);
}
