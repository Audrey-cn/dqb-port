// Wave-4 join receipt #2: diorama npcId -> town NPC, talk scenes, balloons.
// Run: cd engine && node scripts/inspect-wave4-joins.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');
const world = join(repo, 'pipeline', 'out', 'world');

async function rows(name) {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
}
async function jsonl(name) {
  const text = await readFile(join(joined, `${name}.jsonl`), 'utf8');
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

const npcs = await jsonl('town_npc');
const npcByKey = new Map(npcs.map((row) => [row._key, row]));
const toChar = await rows('TownNpcToCharacterAsset');
const talk = await rows('TownNpcTalkAsset');
const talkByKey = new Map(talk.map((row) => [row._key, row]));

console.log('== TownNpcToCharacterAsset rows with _Target != 0 ==');
const withTarget = toChar.filter((row) => row._Target !== 0);
console.log(`rows ${toChar.length}, with target ${withTarget.length}`);
for (const row of withTarget.slice(0, 80)) {
  const npc = npcByKey.get(row._Target);
  console.log(`  key ${row._key} target ${row._Target} ${npc ? npc.name?.ja ?? npc._jlabel : '??'} own ${row._OwnTimeline} targetTL ${row._TargetTimeline} time ${row._TimeMin}-${row._TimeMax}`);
}

const headerIds = new Map();
for (const level of ['stage01_01_refugees01', 'freecraft_02_house', 'stage01_03_quest01', 'pub03_1']) {
  const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
  for (const npc of header.npcs) headerIds.set(npc.npcId, (headerIds.get(npc.npcId) ?? []).concat(level));
}
console.log('\n== header npcId resolution attempts ==');
for (const [id, levels] of headerIds) {
  const direct = npcByKey.get(id);
  const direct10000 = npcByKey.get(10000 + id);
  const toCharRow = toChar.find((row) => row._key === id);
  const toCharTarget = toCharRow ? npcByKey.get(toCharRow._Target) : undefined;
  console.log(`  id ${id} (${levels.length}×): direct=${direct ? direct._jlabel : 'no'} 10000+${id}=${direct10000 ? direct10000.name?.ja ?? direct10000._jlabel : 'no'} toChar=${toCharRow ? JSON.stringify(toCharRow._Target) : 'no'} targetName=${toCharTarget ? toCharTarget.name?.ja ?? toCharTarget._jlabel : '-'}`);
}

console.log('\n== TownNpcTalkAsset rows for talk ids of named NPCs ==');
for (const row of npcs.filter((n) => n._TalkScene > 0).slice(0, 12)) {
  const t = talkByKey.get(row._TalkScene);
  console.log(`  npc ${row._key} ${row.name?.ja} talk ${row._TalkScene}: ${t ? JSON.stringify({ townInScene: t._TownInScene, seq: t._Sequences.filter((x) => x) }) : 'MISSING'}`);
}

const ev1 = await rows('EventScene1Asset');
const ev1By = new Map(ev1.map((r) => [r._key, r]));
console.log(`\nEventScene1 rows ${ev1.length}; has 10030? ${ev1By.has(10030)}`);
for (const sceneId of [10030, 10060, 17850, 18150]) {
  const row = ev1By.get(sceneId);
  console.log(`  scene1 ${sceneId}: ${row ? JSON.stringify({ cmd: row._Command, text: row._Text.slice(0, 100), args: row._Args }) : 'missing'}`);
}

for (const name of ['EventScene2Asset', 'EventScene3Asset', 'EventScene4Asset', 'CutSceneAsset']) {
  const list = await rows(name);
  const keys = list.map((r) => r._key);
  console.log(`\n${name}: rows ${list.length}, key range ${Math.min(...keys)}..${Math.max(...keys)}`);
  console.log(`  sample: ${JSON.stringify(list.find((r) => r._Text && r._Text.length > 0) ?? list[5]).slice(0, 700)}`);
  for (const id of [10030, 17850, 18150]) {
    const by = new Map(list.map((r) => [r._key, r]));
    const row = by.get(id);
    if (row) console.log(`  has ${id}: ${JSON.stringify(row).slice(0, 300)}`);
  }
}

console.log('\n== BalloonAsset non-empty rows ==');
const balloons = await rows('BalloonAsset');
const nonEmpty = balloons.filter((b) => b._Text && b._Text.length > 0);
console.log(`rows ${balloons.length}, non-empty ${nonEmpty.length}`);
for (const row of nonEmpty.slice(0, 10)) console.log(`  ${row._key} ${row._jlabel}: ${row._Text.slice(0, 80)}`);
