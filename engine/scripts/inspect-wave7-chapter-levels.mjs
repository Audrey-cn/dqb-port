// Wave 7 forensics #3: chapter start levels (tutorial/town/startpoint), presence
// in pipeline/out/world/_index.json, and late chapter-1..4 quest rows.
// Run: cd engine && node scripts/inspect-wave7-chapter-levels.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const runtime = join(repo, 'pipeline', 'out', 'data', 'runtime');
const read = async (name) => JSON.parse(await readFile(join(runtime, name), 'utf8'));

const stages = await read('stages.json');
const quests = await read('quests_all.json');
const worldIndex = JSON.parse(await readFile(join(repo, 'pipeline', 'out', 'world', '_index.json'), 'utf8'));

for (const row of stages.stages.filter((s) => s.chapter !== null)) {
  const byId = new Map(row.dioramas.map((d) => [d.id, d]));
  const tutorial = byId.get(row.startDiorama);
  const town = byId.get(row.townDiorama);
  const startpoints = row.dioramas.filter((d) => /startpoint|tutorial|town_center|_town$/.test(d.level));
  console.log(`chapter ${row.chapter} stage ${row.id} name ${row.name?.ja}`);
  console.log('  startDiorama', row.startDiorama, '->', JSON.stringify(tutorial ?? null));
  console.log('  townDiorama', row.townDiorama, '->', JSON.stringify(town ?? null));
  console.log('  start-ish levels:', JSON.stringify(startpoints.map((d) => ({ id: d.id, level: d.level, present: d.levelPresent })).slice(0, 10)));
  for (const d of [tutorial, town, ...startpoints]) {
    if (d === undefined || d === null) continue;
    const entry = worldIndex.levels[d.level];
    console.log(`    level ${d.level}: exported=${entry !== undefined}` + (entry ? ` bytes=${entry.bytes} size=${entry.sizeX}x${entry.sizeY}x${entry.sizeZ} npc=${entry.nNpc} mon=${entry.nMonster} bgp=${entry.nBgParts}` : ''));
  }
}

console.log('\nlate quests (stage 1, id >= 160):');
for (const q of quests.quests.filter((q) => q.stage === 1 && q.id >= 160)) {
  console.log(' ', JSON.stringify({ id: q.id, name: q.name?.ja, type: q.type, prereq: q.prerequisites.filter((p) => p > 0), cond: q.condition?.kind, target: q.condition?.target, travelDoor: q.conditionTravelDoor }));
}

console.log('\nch2 ids>=148:');
for (const q of quests.quests.filter((q) => q.stage === 2 && q.id >= 148)) {
  console.log(' ', JSON.stringify({ id: q.id, name: q.name?.ja, type: q.type, prereq: q.prerequisites.filter((p) => p > 0), cond: q.condition?.kind, target: q.condition?.target, travelDoor: q.conditionTravelDoor }));
}
console.log('\nch3 ids>=168:');
for (const q of quests.quests.filter((q) => q.stage === 3 && q.id >= 168)) {
  console.log(' ', JSON.stringify({ id: q.id, name: q.name?.ja, type: q.type, prereq: q.prerequisites.filter((p) => p > 0), cond: q.condition?.kind, target: q.condition?.target, travelDoor: q.conditionTravelDoor }));
}
console.log('\nch4 ids>=148:');
for (const q of quests.quests.filter((q) => q.stage === 4 && q.id >= 148)) {
  console.log(' ', JSON.stringify({ id: q.id, name: q.name?.ja, type: q.type, prereq: q.prerequisites.filter((p) => p > 0), cond: q.condition?.kind, target: q.condition?.target, travelDoor: q.conditionTravelDoor }));
}

console.log('\nworld index totals:', Object.keys(worldIndex.levels).length, 'levels');
const small = Object.entries(worldIndex.levels)
  .filter(([, entry]) => entry.bytes < 300000)
  .filter(([name]) => /^(stage0[1-4]_|freecraft_)/.test(name));
console.log('small real-level candidates (<300KB):', small.length);
for (const [name, entry] of small.slice(0, 40)) {
  console.log(`  ${name}: ${entry.bytes} B, ${entry.sizeX}x${entry.sizeY}x${entry.sizeZ}, npc ${entry.nNpc}, mon ${entry.nMonster}, bgp ${entry.nBgParts}`);
}
