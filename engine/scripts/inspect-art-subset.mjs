// Wave-5.1 curated BGParts/icon subset receipt.
// Run: cd engine && node scripts/inspect-art-subset.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const world = join(repo, 'pipeline', 'out', 'world');

const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
const gopRows = async (name) => {
  const data = await read(join(gop, `${name}.json`));
  return Array.isArray(data) ? data : data.assetList ?? [];
};

const bgp = await read(join(repo, 'pipeline', 'out', 'art', 'bgp', 'index.json'));
const byKey = new Map(bgp.parts.map((part) => [part.key, part]));
const room = (await readFile(join(repo, 'pipeline', 'out', 'data', 'joined', 'room.jsonl'), 'utf8'))
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const stations = (await readFile(join(repo, 'pipeline', 'out', 'data', 'joined', 'craft_station.jsonl'), 'utf8'))
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const itemUse = await gopRows('ItemUseAsset');
const useBy = new Map(itemUse.map((row) => [row._key, row]));
const items = (await readFile(join(repo, 'pipeline', 'out', 'data', 'joined', 'item.jsonl'), 'utf8'))
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const itemBy = new Map(items.map((row) => [row._key, row]));

const objects = new Set();
for (const row of room) for (const id of row._Objects) if (id) objects.add(id);
const roomObjectKeys = bgp.parts.filter((part) => objects.has(part.roomObject)).map((part) => part.key);

const stationKeys = stations.flatMap((station) => {
  const item = itemBy.get(station._ItemId);
  const use = useBy.get(item?._ItemUse ?? 0);
  return use && use._BGParts ? [use._BGParts] : [];
});

const doorKeys = bgp.parts.filter((part) => /扉|ゲート|ドア|門/.test(part.name ?? '')).map((part) => part.key);
const lightKeys = bgp.parts.filter((part) => part.isLight).map((part) => part.key);

const levelKeys = new Set();
for (const level of ['stage01_01_refugees01', 'stage01_03_quest01', 'freecraft_02_house', 'stage04_04_dragonlordcastle', 'pub03_1']) {
  const header = await read(join(world, `${level}.header.json`));
  for (const record of header.bgParts) levelKeys.add(record.bgPartsId);
}

const all = new Set([...roomObjectKeys, ...stationKeys, ...doorKeys, ...lightKeys, ...levelKeys]);
let bytes = 0;
for (const key of all) bytes += byKey.get(key)?.bytes ?? 0;
console.log(`doors ${doorKeys.length}: ${doorKeys.join(',')}`);
console.log(`lights ${lightKeys.length}: ${lightKeys.join(',')}`);
console.log(`room-object parts ${roomObjectKeys.length}, station parts ${new Set(stationKeys).size}, level parts ${levelKeys.size}`);
console.log(`unique curated ${all.size}/${bgp.parts.length}, bytes ${bytes} (${(bytes / 1048576).toFixed(2)} MiB)`);

// If this is too large, drop the level-only parts.
const essential = new Set([...roomObjectKeys, ...stationKeys, ...doorKeys, ...lightKeys]);
let essentialBytes = 0;
for (const key of essential) essentialBytes += byKey.get(key)?.bytes ?? 0;
console.log(`essential-only ${essential.size} parts, ${essentialBytes} bytes (${(essentialBytes / 1048576).toFixed(2)} MiB)`);

const icons = await read(join(repo, 'pipeline', 'out', 'art', 'icons', 'index.json'));
console.log(`icons ${icons.items.length} entries, ${icons.items.reduce((s, i) => s + i.bytes, 0)} bytes`);
