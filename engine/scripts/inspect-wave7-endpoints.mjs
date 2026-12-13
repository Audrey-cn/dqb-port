// Wave 7 forensics #2: chapter endpoints, onboarding flags, quest decode text.
// Run: cd engine && node scripts/inspect-wave7-endpoints.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const runtime = join(repo, 'pipeline', 'out', 'data', 'runtime');
const read = async (name) => JSON.parse(await readFile(join(runtime, name), 'utf8'));

const quests = await read('quests_all.json');
const content = await read('content_index.json');
const stages = await read('stages.json');

console.log('=== decode ===');
console.log(JSON.stringify(quests.decode, null, 1));

console.log('\n=== onboarding (full) ===');
console.log(JSON.stringify(content.onboarding, null, 1));

console.log('\n=== chapter rows (full keys, no levels) ===');
for (const [id, chapter] of Object.entries(content.chapters)) {
  const { levels, questIds, ...rest } = chapter;
  console.log(id, JSON.stringify(rest));
  console.log('   questIds:', JSON.stringify(questIds));
  const names = new Map(quests.quests.map((q) => [q.id, q]));
  const rows = questIds.map((qid) => names.get(qid)).filter(Boolean);
  const referenced = new Set(rows.flatMap((q) => q.prerequisites.filter((p) => p > 0)));
  const terminal = rows.filter((q) => q.id > 0 && !referenced.has(q.id) && !q.placeholder);
  console.log('   terminal:', JSON.stringify(terminal.map((q) => ({
    id: q.id, name: q.name?.ja, type: q.type, cond: q.condition?.kind,
    target: q.condition?.target, prereq: q.prerequisites.filter((p) => p > 0),
    travelDoor: q.conditionTravelDoor, manualStart: q.manualStart,
  }))));
}

console.log('\n=== stage rows: sources & boss/result ===');
for (const row of stages.stages) {
  console.log(row.id, JSON.stringify({
    chapter: row.chapter, name: row.name?.ja, stageStartEvent: row.stageStartEvent,
    stageResult: row.stageResult, townDiorama: row.townDiorama,
    waveDiorama: row.waveDiorama, waveCenter: row.waveCenter,
    bossPositions: row.bossPositions, popLevels: row.popLevels,
    buddyMax: row.buddyMax, sources: row.sources,
  }));
}

console.log('\n=== any quest mentioning travel gate in scenes? ===');
for (const q of quests.quests) {
  const texts = Object.values(q.scenes ?? {}).flatMap((s) => (s ? [s.ja, s.en] : []));
  const hit = texts.filter((t) => t && /旅の扉|旅行|travel|ゲート|gate|クリア|clear/i.test(t));
  if (hit.length > 0) console.log(q.id, q.stage, q.name?.ja, '->', JSON.stringify(hit).slice(0, 300));
}
