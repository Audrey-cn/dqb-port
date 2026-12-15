// Wave 7 forensics #5: actor body models for the chapter start levels and
// TownNpc/quest owners of chapters 2-4 roots.
// Run: cd engine && node scripts/inspect-wave7-actors.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const out = join(repo, 'pipeline', 'out');
const gop = async (name) => {
  const data = JSON.parse(await readFile(join(out, 'data', 'gop', `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
};
const jsonl = async (name) => (await readFile(join(out, 'data', 'joined', `${name}.jsonl`), 'utf8'))
  .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const json = async (rel) => JSON.parse(await readFile(join(out, rel), 'utf8'));

const actorRows = await gop('DioramaActorAsset');
const modelRows = await gop('CharacterModelAsset');
const catalog = await json('art/characters/catalog.json');
const quests = await json('data/runtime/quests_all.json');
const townNpcs = await jsonl('town_npc');

const actorById = new Map(actorRows.map((r) => [r._key, r]));
const modelById = new Map(modelRows.map((r) => [r._key, r]));
const catalogPaths = new Set(catalog.characters.map((c) => c.glb.replace('art/characters/', '').replace(/\.glb$/, '')));

const startNpcIds = {
  ch1: [8, 4, 10, 7, 35, 9, 5, 6, 33],
  ch2: [1], ch3: [1], ch4: [1],
};
for (const [ch, ids] of Object.entries(startNpcIds)) {
  console.log(`\n${ch} start NPCs:`);
  for (const id of ids) {
    const actor = actorById.get(id);
    const model = actor ? modelById.get(actor._BodyModel) : undefined;
    const path = model?._Path ?? '';
    console.log(`  actor ${id}: label=${JSON.stringify(actor?._jlabel ?? null)} body=${path || '(none)'} inCatalog=${catalogPaths.has(path)} scale=${actor?._ModelScale}`);
  }
}

console.log('\nchapter roots + owners:');
const byStage = new Map();
for (const q of quests.quests) {
  if (!byStage.has(q.stage)) byStage.set(q.stage, []);
  byStage.get(q.stage).push(q);
}
for (const stage of [1, 2, 3, 4]) {
  const rows = byStage.get(stage) ?? [];
  const roots = rows.filter((q) => q.id > 0 && !q.placeholder && q.prerequisites.every((p) => p === 0));
  console.log(`stage ${stage} roots:`, JSON.stringify(roots.map((q) => ({ id: q.id, name: q.name?.ja, owner: q.owner, ownerName: q.ownerName?.ja, manual: q.manualStart, townLv: q.conditionTownLv }))));
}
console.log('\ntown npc name joins relevant:');
for (const id of [10005, 10003, 10004, 10019, 10042, 10043, 10044]) {
  const row = townNpcs.find((r) => r._key === id);
  console.log(`  ${id}: ${JSON.stringify(row?.name ?? null)}`);
}
