// Wave-4 combat data receipt: stage player stats/start items, weapon rows,
// monster drops, and monster stat ranges for the synced levels.
// Run: cd engine && node scripts/inspect-wave4-combat.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');
const world = join(repo, 'pipeline', 'out', 'world');

const readGop = async (name) => {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
};
const jsonl = async (name) => (await readFile(join(joined, `${name}.jsonl`), 'utf8')).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));

const items = await jsonl('item');
const itemBy = new Map(items.map((row) => [row._key, row]));
const weapons = await readGop('ItemWeaponAsset');
const weaponBy = new Map(weapons.map((row) => [row._key, row]));
const stages = await jsonl('stage');
const monsters = await jsonl('monster');
const monsterBy = new Map(monsters.map((row) => [row._key, row]));
const useRows = await readGop('ItemUseAsset');
const useBy = new Map(useRows.map((row) => [row._key, row]));

console.log('== items 301/310/355/407/1043 + weapon stats ==');
for (const id of [301, 310, 355, 407, 1043, 1278]) {
  const item = itemBy.get(id);
  if (!item) { console.log(`  item ${id}: missing`); continue; }
  const weapon = weaponBy.get(item._ItemWeapon);
  console.log(`  item ${id} ${item.name?.ja} kind ${item._Kind} category ${item._Category} weapon ${item._ItemWeapon} weaponName ${weapon?._jlabel} attack ${weapon?._Attack} level ${weapon?._Level} attackToBlock ${weapon?._AttackToBlock} durability ${weapon?._Durability}`);
}

console.log('\n== stage rows: player HP/strength/defence + start items ==');
for (const stage of stages) {
  const itemNames = stage._Items.map((id, i) => id ? `${itemBy.get(id)?.name?.ja ?? id}×${stage._ItemNums[i]}` : '').filter(Boolean);
  console.log(`  stage ${stage._key} ${stage._jlabel}: HP ${stage._HP} STR ${stage._Strength} DEF ${stage._Defence} items ${itemNames.join(', ') || 'none'}`);
}

console.log('\n== monster drops semantics (6 sample rows) ==');
for (const id of [815, 816, 1, 2, 900, 907]) {
  const monster = monsterBy.get(id);
  if (!monster) { console.log(`  monster ${id}: missing`); continue; }
  console.log(`  monster ${id} ${monster.name?.ja} HP ${monster._HP} ATK ${monster._Attack} DEF ${monster._Defence} sense ${monster._SenseRange} link ${monster._LinkRange} walk ${monster._WalkSpeed} run ${monster._RunSpeed} cd ${monster._BattleCooldownTime} day ${monster._IsDaytimeOnly} night ${monster._IsNightOnly}`);
  console.log(`    drops: items ${JSON.stringify(monster._DropItems)} rates ${JSON.stringify(monster._DropRates)} min ${JSON.stringify(monster._DropMinCounts)} max ${JSON.stringify(monster._DropMaxCounts)} group ${monster._DropGroup}`);
}

console.log('\n== monsters referenced by synced diorama headers ==');
for (const level of ['pub03_1', 'boss1_1', 'stage04_04_dragonlordcastle', 'freecraft_02_house']) {
  const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
  const ids = [...new Set(header.monsters.map((m) => m.monsterId))];
  console.log(`  ${level}: ${ids.map((id) => `${id}=${monsterBy.get(id)?.name?.ja ?? '?'} HP${monsterBy.get(id)?._HP}`).join(', ')}`);
}

console.log('\n== monster HP/attack ranges over 845 rows ==');
const hps = monsters.filter((m) => m._key > 0).map((m) => m._HP).sort((a, b) => a - b);
console.log(`  min ${hps[0]} median ${hps[Math.floor(hps.length / 2)]} max ${hps[hps.length - 1]}`);
const atks = monsters.filter((m) => m._key > 0).map((m) => m._Attack).sort((a, b) => a - b);
console.log(`  attack min ${atks[0]} median ${atks[Math.floor(atks.length / 2)]} max ${atks[atks.length - 1]}`);

console.log('\n== monster drop group sample ==');
const groups = await readGop('MonsterDropGroupAsset');
console.log(JSON.stringify(groups.slice(1, 4), null, 1).slice(0, 1400));
