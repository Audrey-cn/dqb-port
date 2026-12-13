// Header NPC/monster model coverage receipt.
// Run: cd engine && node scripts/inspect-wave4-models.mjs

import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const world = join(repo, 'pipeline', 'out', 'world');
const art = join(repo, 'pipeline', 'out', 'art', 'characters');

const rows = async (name) => {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
};

const actors = await rows('DioramaActorAsset');
const actorBy = new Map(actors.map((r) => [r._key, r]));
const models = await rows('CharacterModelAsset');
const modelBy = new Map(models.map((r) => [r._key, r]));
const monsters = (await readFile(join(repo, 'pipeline', 'out', 'data', 'joined', 'monster.jsonl'), 'utf8'))
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const monsterBy = new Map(monsters.map((r) => [r._key, r]));
const catalog = JSON.parse(await readFile(join(art, 'catalog.json'), 'utf8'));
const catalogByPath = new Map(catalog.characters.map((c) => [c.glb.replace('art/characters/', '').replace('.glb', ''), c]));

const levels = ['stage01_01_refugees01', 'freecraft_02_house', 'stage01_03_quest01', 'pub03_1', 'boss1_1', 'stage04_04_dragonlordcastle', 'stage02_01_craftstation01'];
const npcIds = new Set();
const monsterIds = new Set();
for (const level of levels) {
  const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
  for (const npc of header.npcs) npcIds.add(npc.npcId);
  for (const monster of header.monsters) monsterIds.add(monster.monsterId);
}

console.log(`npc actor ids in synced levels: ${[...npcIds].join(',')}`);
const bodyPaths = new Map();
for (const id of npcIds) {
  const actor = actorBy.get(id);
  if (!actor) { console.log(`  actor ${id}: MISSING`); continue; }
  const body = modelBy.get(actor._BodyModel);
  const path = body?._Path ?? '?';
  const entry = catalogByPath.get(path);
  let exists = false;
  try { await stat(join(art, `${path}.glb`)); exists = true; } catch { exists = false; }
  if (!bodyPaths.has(path)) bodyPaths.set(path, []);
  bodyPaths.get(path).push(id);
  console.log(`  actor ${id} "${actor._jlabel}" hair ${actor._HairModel} face ${actor._FaceModel} body ${actor._BodyModel} ${path} glb=${exists} catalog=${entry ? entry.bytes : 'none'} clips=${entry ? entry.clips.map((c) => c.name).join('|') : ''}`);
}
console.log('\nDistinct NPC body paths:');
for (const [path, ids] of bodyPaths) {
  const entry = catalogByPath.get(path);
  console.log(`  ${path}: actors ${ids.join(',')} catalog ${entry ? `${entry.bytes} bytes / ${entry.clips.length} clips` : 'MISSING'}`);
}

console.log(`\nmonster ids in synced levels: ${[...monsterIds].join(',')}`);
for (const id of monsterIds) {
  const monster = monsterBy.get(id);
  if (!monster) { console.log(`  monster ${id}: MISSING`); continue; }
  const model = modelBy.get(monster._Model);
  const path = model?._Path ?? '?';
  const entry = catalogByPath.get(path);
  console.log(`  monster ${id} ${monster.name?.ja} model ${monster._Model} ${path} catalog ${entry ? `${entry.bytes} bytes / clips ${entry.clips.map((c) => c.name).join('|')}` : 'MISSING'} animSet ${monster._AnimationSet}`);
}

console.log('\nCatalog clip names for heroes / selected villagers / monsters:');
for (const path of ['gra/chara/human/c001/e001/e001', 'gra/chara/human/c003/e008/e008', 'gra/chara/human/c004/e008/e008', 'gra/chara/monster/m001/e001/e001', 'gra/chara/monster/m012/e001/e001', 'gra/chara/monster/m012/e003/e003']) {
  const entry = catalogByPath.get(path);
  console.log(`  ${path}: ${entry ? entry.clips.map((c) => c.name).join(', ') : 'MISSING'}`);
}
