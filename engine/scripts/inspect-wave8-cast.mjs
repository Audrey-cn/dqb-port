// Wave-8 forensics part 2: cast coverage of every shipped level + header sizes.
// Run: cd engine && node scripts/inspect-wave8-cast.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const pipelineOut = join(repo, 'pipeline', 'out');
const packRoot = join(pipelineOut, 'pack', 'ch1');
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));

const packManifest = await load(join(packRoot, 'manifest.json'));
const worldIndex = await load(join(pipelineOut, 'world', '_index.json'));
const actors = await load(join(engine, 'public', 'assets', 'real', 'tables', 'actors.json'));
const monsters = await load(join(engine, 'public', 'assets', 'real', 'tables', 'monsters.json'));
const dioramas = await load(join(engine, 'public', 'assets', 'real', 'tables', 'dioramas.json'));

const packLevels = packManifest.filter((e) => e.kind === 'world').map((e) => e.id.slice(6));
const levels = [
  ...packLevels,
  'stage02_01_startpoint', 'stage03_01_startpoint', 'stage04_01_startpoint',
  'freecraft_02_house', 'stage01_01_refugees01',
  ...dioramas.placements.map((p) => p.level),
];

const actorGlbs = new Map(actors.actors.map((a) => [a.id, a.glb]));
const monsterGlbs = new Map(monsters.monsters.map((m) => [m.id, m.glb]));
const modelIds = new Map();
for (const entry of packManifest) if (entry.kind === 'model') modelIds.set(entry.id, entry.path);

let headerBytes = 0;
const needed = new Set();
const neededMonsters = new Set();
let records = 0;
for (const level of levels) {
  const entry = worldIndex.levels[level];
  if (entry === undefined) { console.log('missing level', level); continue; }
  const header = await load(join(pipelineOut, 'world', entry.header));
  const bin = entry.blocks;
  const hb = await readFile(join(pipelineOut, 'world', entry.header));
  headerBytes += hb.length;
  records += header.npcs.length + header.monsters.length + header.bgParts.length;
  for (const npc of header.npcs) {
    const glb = actorGlbs.get(npc.npcId);
    if (glb === undefined) console.log(`  actor ${npc.npcId} has no table glb (level ${level})`);
    else needed.add(glb);
  }
  for (const monster of header.monsters) {
    const glb = monsterGlbs.get(monster.monsterId);
    if (glb === undefined) console.log(`  monster ${monster.monsterId} has no table glb (level ${level})`);
    else neededMonsters.add(glb);
  }
}
console.log(`levels scanned: ${levels.length}, header bytes: ${(headerBytes / 1048576).toFixed(2)} MB, spawn+bgp records: ${records}`);
console.log(`cast ids needed: ${[...needed].join(', ')}`);
console.log(`monster ids needed: ${[...neededMonsters].join(', ')}`);
const missing = [...needed].filter((id) => !modelIds.has(id));
console.log(`cast ids NOT in pack: ${missing.join(', ') || '(none)'}`);
const missingM = [...neededMonsters].filter((id) => !modelIds.has(id));
console.log(`monster ids NOT in pack: ${missingM.join(', ') || '(none)'}`);
// Pack level bins total.
let packBin = 0;
for (const entry of packManifest) if (entry.kind === 'world') packBin += entry.bytes;
console.log(`pack level bins: ${(packBin / 1048576).toFixed(2)} MB; headers for all shipped levels ${(headerBytes / 1048576).toFixed(2)} MB`);
