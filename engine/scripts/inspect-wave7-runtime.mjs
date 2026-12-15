// Wave 7 forensics: shapes of the three runtime tables under
// pipeline/out/data/runtime/ (stages.json, quests_all.json, content_index.json).
// Read-only; prints a compact schema + chapter summaries for the engine port.
// Run: cd engine && node scripts/inspect-wave7-runtime.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const runtime = join(repo, 'pipeline', 'out', 'data', 'runtime');

const read = async (name) => JSON.parse(await readFile(join(runtime, name), 'utf8'));

function shape(value, depth = 0) {
  if (Array.isArray(value)) {
    const first = value.length > 0 ? shape(value[0], depth + 1) : 'empty';
    return `array[${value.length}] of ${first}`;
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => !k.startsWith('$'));
    return `{ ${keys.join(', ')} }`;
  }
  return typeof value;
}

function keysOf(value) {
  return Object.keys(value).filter((k) => !k.startsWith('$'));
}

const stages = await read('stages.json');
const quests = await read('quests_all.json');
const content = await read('content_index.json');

console.log('=== stages.json ===');
console.log('top-level:', shape(stages));
console.log('rows:', stages.stages.length);
for (const stage of stages.stages) {
  const dioramaLevels = (stage.dioramas ?? []).map((d) => d.level).filter((v, i, a) => a.indexOf(v) === i);
  console.log(`stage ${stage.id} chapter=${stage.chapter} hp=${stage.hp} str=${stage.strength} def=${stage.defence} quests=${stage.questCount ?? stage.questIds?.length} dioramas=${(stage.dioramas ?? []).length} levels=${dioramaLevels.length} town=${stage.townDiorama} startDiorama=${stage.startDiorama} stageStartEvent=${stage.stageStartEvent} stageResult=${stage.stageResult} biomeMap=${stage.biomeMap} startItems=${JSON.stringify(stage.startItems)}`);
  console.log('   diorama levels:', JSON.stringify(dioramaLevels.slice(0, 12)));
  console.log('   questIds:', JSON.stringify(stage.questIds));
  console.log('   stage keys:', keysOf(stage).join(', '));
}

console.log('\n=== quests_all.json ===');
console.log('top-level:', shape(quests));
const qKeys = keysOf(quests);
console.log('keys:', qKeys.join(', '));
if (Array.isArray(quests.quests)) {
  console.log('quest rows:', quests.quests.length);
  console.log('quest keys:', keysOf(quests.quests[0]).join(', '));
  const byStage = new Map();
  for (const q of quests.quests) {
    const s = q.stage ?? q._Stage;
    byStage.set(s, (byStage.get(s) ?? 0) + 1);
  }
  console.log('per stage:', [...byStage.entries()].map(([s, n]) => `${s}:${n}`).join(' '));
  console.log('sample row:', JSON.stringify(quests.quests[0], null, 1).slice(0, 1600));
}
if (quests.byStage !== undefined) {
  console.log('byStage:', JSON.stringify(Object.keys(quests.byStage)));
  for (const [k, v] of Object.entries(quests.byStage)) {
    console.log(`  ${k}: ${Array.isArray(v) ? v.length + ' ids' : shape(v)}`);
  }
}

console.log('\n=== content_index.json ===');
console.log('top-level:', shape(content));
console.log('keys:', keysOf(content).join(', '));
for (const key of keysOf(content)) {
  const value = content[key];
  if (Array.isArray(value)) {
    console.log(`  ${key}: array[${value.length}] first=${JSON.stringify(value[0]).slice(0, 300)}`);
  } else if (value !== null && typeof value === 'object') {
    console.log(`  ${key}: ${shape(value)}`);
  } else {
    console.log(`  ${key}: ${JSON.stringify(value)}`);
  }
}
console.log('\nchapters detail:');
for (const [id, chapter] of Object.entries(content.chapters ?? {})) {
  console.log(`chapter ${id}: keys=${keysOf(chapter).join(', ')}`);
  console.log('  ', JSON.stringify({
    levelCount: chapter.levelCount ?? chapter.worldLevels?.length,
    questIds: chapter.questIds?.length,
    endpoints: chapter.endpoints ?? chapter.finalQuests ?? null,
    sampleLevels: (chapter.worldLevels ?? chapter.levels ?? []).slice(0, 4),
    stageRow: chapter.stage ?? null,
  }).slice(0, 900));
}
console.log('\nonboarding:', JSON.stringify(content.onboarding, null, 1).slice(0, 1200));

console.log('\nquest conditions per stage:');
const stageCond = new Map();
for (const q of quests.quests) {
  const kind = q.condition?.kind ?? 'none';
  if (!stageCond.has(q.stage)) stageCond.set(q.stage, []);
  stageCond.get(q.stage).push(q);
}
for (const [stage, rows] of [...stageCond.entries()].sort()) {
  const kinds = {};
  for (const q of rows) kinds[q.condition?.kind ?? 'none'] = (kinds[q.condition?.kind ?? 'none'] ?? 0) + 1;
  const roots = rows.filter((q) => q.prerequisites.every((p) => p === 0));
  const rootIds = roots.map((q) => q.id).filter((id) => id > 0);
  console.log(`stage ${stage}: ${rows.length} rows, roots ${JSON.stringify(rootIds.slice(0, 10))}, kinds ${JSON.stringify(kinds)}`);
  console.log('   terminal-ish (no other row depends on it):', JSON.stringify(parentsOf(rows).slice(0, 8)));
}

function parentsOf(rows) {
  const referenced = new Set(rows.flatMap((q) => q.prerequisites.filter((p) => p > 0)));
  return rows.filter((q) => q.id > 0 && !referenced.has(q.id)).map((q) => q.id);
}

console.log('\ntravel-door / manual-start quests:');
for (const q of quests.quests) {
  if (q.conditionTravelDoor === 0 && q.manualStart !== true) continue;
  console.log('  ', JSON.stringify({
    id: q.id, stage: q.stage, type: q.type, travelDoor: q.conditionTravelDoor,
    manualStart: q.manualStart, condition: q.condition, prerequisites: q.prerequisites,
    markers: q.markers,
  }).slice(0, 700));
}

console.log('\nterminal quests per stage (candidate chapter enders):');
for (const stage of [1, 2, 3, 4]) {
  const rows = stageCond.get(stage) ?? [];
  const ends = parentsOf(rows);
  for (const id of ends) {
    const q = rows.find((row) => row.id === id);
    if (q === undefined) continue;
    console.log('  ', JSON.stringify({
      id: q.id, name: q.name?.ja, type: q.type, travelDoor: q.conditionTravelDoor,
      manualStart: q.manualStart, condition: q.condition, prerequisites: q.prerequisites,
      afterTalkSequence: q.afterTalkSequence, startWave: q.startWave,
      sceneIds: q.sceneIds, markers: q.markers,
    }).slice(0, 800));
  }
}

console.log('\nall quest types per stage:');
for (const [stage, rows] of [...stageCond.entries()].sort()) {
  const types = {};
  for (const q of rows) types[q.type] = (types[q.type] ?? 0) + 1;
  console.log(`  stage ${stage}:`, JSON.stringify(types));
}

console.log('\nquest condition kinds + targets (stage 1 first 12):');
for (const q of (stageCond.get(1) ?? []).slice(0, 12)) {
  console.log('  ', JSON.stringify({ id: q.id, type: q.type, cond: q.condition, prereq: q.prerequisites, reward: q.rewards }));
}
