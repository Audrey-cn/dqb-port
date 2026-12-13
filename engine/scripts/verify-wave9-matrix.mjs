// Wave 9 four-chapter matrix: one row per ?chapter=1..4 with the numbers the
// README records. Reads only engine/public/assets/real (the synced payload) and
// the read-only world headers copied next to it.
//
//   questCount    = chapters.json questIds length (quests_all _Stage filter)
//   startLevel    = chapters.json startLevel (the level ?chapter=N opens)
//   endQuest      = chapters.json derived terminal quest
//   owners        = distinct quest owners of the chapter
//   bodyResolved  = owners whose bodyPath maps to a catalog body (25/25 in art)
//   bodyShipped   = owners whose bodyPath maps to a model in the manifest
//                   (the first-play payload; ch2-4 bodies stream later)
//   placedOwners  = owners present in the start level's DQBW header npcs[]
//   firstQuest    = lowest-id quest with no prerequisites, no IsItemGet gate
//                   and no manual start (the fresh root)
//
// Run: cd engine && node scripts/verify-wave9-matrix.mjs

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REAL = join('public', 'assets', 'real');
const read = (rel) => JSON.parse(readFileSync(join(REAL, rel), 'utf8'));

const chapters = read('tables/chapters.json');
const quests = read('tables/quests_all.json').quests;
const bodies = read('tables/town_npc_bodies.json');
const manifest = read('manifest.json');

function engineModelId(bodyPath) {
  const cleaned = String(bodyPath).replace(/^art\/characters\//, '').replace(/\.glb$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 3) return null;
  const family = parts[parts.length - 3];
  const body = parts[parts.length - 2];
  if (!/^c\d{3}$/.test(family) || !/^[a-z]\d{3}$/.test(body)) return null;
  return `character:npc_${family}_${body}`;
}

const shippedModels = new Set(manifest.filter((entry) => entry.kind === 'model').map((entry) => entry.id));
const ownerById = new Map(bodies.owners.map((owner) => [owner.ownerId, owner]));

let failures = 0;
const rows = [];
for (const chapter of [1, 2, 3, 4]) {
  const def = chapters.chapters.find((row) => row.id === chapter);
  if (def === undefined) {
    failures++;
    console.error(`chapter ${chapter}: missing row in chapters.json`);
    continue;
  }
  const chapterQuests = quests.filter((quest) => quest.stage === chapter);
  const ownerIds = [...new Set(chapterQuests.map((quest) => quest.owner))].filter((owner) => owner > 0);

  let header = null;
  try {
    header = read(`world/${def.startLevel}.header.json`);
  } catch {
    // header sidecar absent: placedOwners stays 0
  }

  const owners = ownerIds.map((ownerId) => {
    const owner = ownerById.get(ownerId);
    const bodyPath = owner?.bodyPath ?? null;
    const modelId = bodyPath === null ? null : engineModelId(bodyPath);
    const placed = header !== null &&
      (header.npcs ?? []).some((npc) => {
        const byActor = bodies.owners.filter((candidate) => candidate.actor === npc.npcId);
        return byActor.some((candidate) => candidate.ownerId === ownerId);
      });
    return {
      ownerId,
      name: owner?.name ?? `owner ${ownerId}`,
      bodyPath,
      catalogResolved: owner?.resolved === true,
      modelId,
      bodyShipped: modelId !== null && shippedModels.has(modelId),
      placedInStartLevel: placed,
    };
  });

  const firstQuest = chapterQuests
    .filter((quest) => !quest.placeholder && !quest.manualStart &&
      quest.prerequisites.every((id) => id === 0) &&
      (quest.conditionItems ?? []).every((id) => id === 0))
    .sort((a, b) => a.id - b.id)[0] ?? null;

  const row = {
    chapter,
    name: def.name?.en ?? def.name?.ja ?? '',
    startLevel: def.startLevel,
    questCount: def.questCount ?? chapterQuests.length,
    endQuest: def.endQuest,
    owners: owners.length,
    bodyCatalogResolved: owners.filter((owner) => owner.catalogResolved).length,
    bodyShipped: owners.filter((owner) => owner.bodyShipped).length,
    bodyShippedIds: owners.filter((owner) => owner.bodyShipped).map((owner) => `${owner.name}=${owner.modelId}`),
    placedOwnersInStartLevel: owners.filter((owner) => owner.placedInStartLevel).length,
    firstQuest: firstQuest === null ? null : firstQuest.id,
    ownerRows: owners,
  };
  rows.push(row);

  if (row.questCount <= 0) failures++;
  if (row.startLevel.length === 0) failures++;
  if (row.bodyCatalogResolved === 0) failures++;
  if (row.firstQuest === null) failures++;
}

console.log('chapter  startLevel                 quests endQuest owners bodyResolved/shipped placedInStart firstQuest');
for (const row of rows) {
  console.log(
    String(row.chapter).padEnd(7) +
    row.startLevel.padEnd(27) +
    String(row.questCount).padStart(6) +
    String(row.endQuest).padStart(8) +
    String(row.owners).padStart(7) +
    ` ${String(row.bodyCatalogResolved)}/${row.owners} cat · ${String(row.bodyShipped)}/${row.owners} ship`.padEnd(22) +
    String(row.placedOwnersInStartLevel).padStart(13) +
    String(row.firstQuest).padStart(11),
  );
}
console.log('');
for (const row of rows) {
  console.log(`ch${row.chapter} shipped owner bodies: ${row.bodyShippedIds.join(', ') || '(none)'}`);
  console.log(`ch${row.chapter} owners: ${row.ownerRows.map((owner) => `${owner.ownerId}:${owner.name}${owner.placedInStartLevel ? '*' : ''}`).join(', ')}`);
}
console.log('\n(* = placed in the chapter start level header)');
console.log(`payload: ${manifest.length} entries, ${(manifest.reduce((sum, entry) => sum + entry.bytes, 0) / 1048576).toFixed(2)} MiB`);
if (failures > 0) {
  console.error(`\nW9 MATRIX FAILED (${failures} checks)`);
  process.exit(1);
}
console.log('W9 MATRIX PASSED (every chapter: quests > 0, start level set, catalog body resolved, one fresh root)');
