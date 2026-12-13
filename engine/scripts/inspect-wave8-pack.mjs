// Wave-8 forensics: pack coverage, level bgp/cast dependencies and byte budgets.
// Run: cd engine && node scripts/inspect-wave8-pack.mjs
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const pipelineOut = join(repo, 'pipeline', 'out');
const packRoot = join(pipelineOut, 'pack', 'ch1');

const mb = (bytes) => `${(bytes / 1048576).toFixed(2)} MB`;
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));

const packManifest = await load(join(packRoot, 'manifest.json'));
const packDistribution = await load(join(packRoot, 'distribution.json'));
const worldIndex = await load(join(pipelineOut, 'world', '_index.json'));
const bgpIndex = await load(join(pipelineOut, 'art', 'bgp', 'index.json'));
const cueMap = await load(join(pipelineOut, 'av', 'cue_map.json'));

const keptLevels = {
  pack: packManifest.filter((entry) => entry.kind === 'world').map((entry) => entry.id.slice(6)),
  extras: [
    // chapter 2-4 + free craft start levels (chapters.json)
    'stage02_01_startpoint',
    'stage03_01_startpoint',
    'stage04_01_startpoint',
    'freecraft_02_house',
    // QA/brief level (Pippa)
    'stage01_01_refugees01',
  ],
  island: (await load(join(engine, 'public', 'assets', 'real', 'tables', 'dioramas.json')))
    .placements.map((placement) => placement.level),
};

const allExtra = new Set([...keptLevels.extras, ...keptLevels.island]);
console.log(`pack levels: ${keptLevels.pack.length}, extra (start+tests): ${keptLevels.extras.length}, island stamps: ${keptLevels.island.length}`);

// BGP dependency of levels that render bgp markers at boot.
const bootLevels = ['stage01_01_tutorial01', ...keptLevels.extras];
const partKeys = new Map();
const npcIds = new Map();
const monsterIds = new Map();
for (const level of bootLevels) {
  const entry = worldIndex.levels[level];
  if (entry === undefined) {
    console.log(`  MISSING level index entry: ${level}`);
    continue;
  }
  const header = await load(join(pipelineOut, 'world', entry.header));
  const keys = new Set(header.bgParts.map((record) => record.bgPartsId));
  console.log(
    `  ${level}: ${header.bgParts.length} bgp records / ${keys.size} keys, npc ${header.npcs.length} / ${new Set(header.npcs.map((n) => n.npcId)).size} ids, mon ${header.monsters.length}`,
  );
  for (const record of header.bgParts) {
    if (!partKeys.has(record.bgPartsId)) partKeys.set(record.bgPartsId, new Set());
    partKeys.get(record.bgPartsId).add(level);
  }
  for (const record of header.npcs) npcIds.set(record.npcId, level);
  for (const record of header.monsters) monsterIds.set(record.monsterId, level);
}
console.log(`boot bgp distinct keys: ${partKeys.size}`);
console.log(`boot npc ids: ${[...npcIds.keys()].join(', ')}`);
console.log(`boot monster ids: ${[...monsterIds.keys()].join(', ')}`);

// Bytes for that part set plus its transitive textures.
const byKey = new Map(bgpIndex.parts.map((part) => [part.key, part]));
let glbBytes = 0;
const textureUris = new Set();
for (const key of partKeys.keys()) {
  const part = byKey.get(key);
  if (part === undefined) {
    console.log(`  missing bgp part ${key}`);
    continue;
  }
  glbBytes += part.bytes ?? 0;
  const buffer = await readFile(join(pipelineOut, 'art', 'bgp', `${key}.glb`));
  const json = glbJson(buffer);
  for (const image of json.images ?? []) if (typeof image.uri === 'string') textureUris.add(image.uri);
}
let textureBytes = 0;
for (const uri of textureUris) {
  const path = join(pipelineOut, 'art', 'bgp', uri);
  textureBytes += existsSync(path) ? (await stat(path)).size : 0;
}
console.log(`boot bgp bytes: ${glbBytes} GLB + ${textureBytes} textures (${textureUris.size} PNG) = ${mb(glbBytes + textureBytes)}`);

// BGP parts required by tests (door 69, torch 78) and their textures.
for (const key of [69, 78]) {
  const part = byKey.get(key);
  console.log(`test part ${key}: ${part === undefined ? 'missing' : `${part.name} ${part.bytes} B textured=${part.textured}`}`);
}

// Category-only curation (doors + lights + room furniture + station parts),
// the wave-5 rule minus level refs: how many parts/textures would it cost?
const roomTables = await load(join(engine, 'public', 'assets', 'real', 'tables', 'rooms.json'));
const roomObjectIds = new Set();
for (const room of roomTables.rooms) for (const object of room.objects ?? []) roomObjectIds.add(object.id);
const doorKeys = bgpIndex.parts.filter((part) => /扉|ゲート|ドア|門/.test(part.name ?? '')).map((part) => part.key);
const lightKeys = bgpIndex.parts.filter((part) => part.isLight === true).map((part) => part.key);
const roomKeys = bgpIndex.parts.filter((part) => roomObjectIds.has(part.roomObject)).map((part) => part.key);
const catKeys = new Set([...doorKeys, ...lightKeys, ...roomKeys, ...partKeys.keys(), 69, 78]);
let catGlb = 0;
const catTextures = new Set();
for (const key of catKeys) {
  const part = byKey.get(key);
  if (part === undefined) continue;
  catGlb += part.bytes ?? 0;
  const json = glbJson(await readFile(join(pipelineOut, 'art', 'bgp', `${key}.glb`)));
  for (const image of json.images ?? []) if (typeof image.uri === 'string') catTextures.add(image.uri);
}
let catTexBytes = 0;
for (const uri of catTextures) {
  const path = join(pipelineOut, 'art', 'bgp', uri);
  catTexBytes += existsSync(path) ? (await stat(path)).size : 0;
}
console.log(`category-only bgp: ${catKeys.size} parts, ${catGlb} GLB + ${catTexBytes} tex (${catTextures.size} PNG) = ${mb(catGlb + catTexBytes)}`);

// All extra level bytes.
let extraBytes = 0;
for (const level of allExtra) {
  const entry = worldIndex.levels[level];
  if (entry === undefined) continue;
  extraBytes += (await stat(join(pipelineOut, 'world', entry.blocks))).size;
  extraBytes += (await stat(join(pipelineOut, 'world', entry.header))).size;
}
console.log(`extra levels (bin+header): ${mb(extraBytes)}`);

// Pack categories.
console.log('\npack categories (distribution):');
for (const [name, value] of Object.entries(packDistribution.categories)) {
  console.log(`  ${name.padEnd(8)} ${String(value.files).padStart(4)} files ${mb(value.bytes).padStart(11)}`);
}
console.log(`  total    ${packManifest.length} entries ${mb(packDistribution.totalBytes)}`);

// Audio: engine cue needs.
const bgmBinding = cueMap.stageBgmBindings.filter((row) => row.rowId >= 1 && row.rowId <= 4);
const bgmFiles = new Set();
for (const row of bgmBinding) for (const target of Object.values(row.bindings)) if (target.file) bgmFiles.add(target.file);
const packAudio = packManifest.filter((entry) => entry.kind === 'audio' && !entry.id.endsWith('_m4a'));
console.log(`\nBGM files needed by bindings 1-4: ${[...bgmFiles].join(', ')}`);
console.log(`pack audio cues: ${packAudio.length}; files: ${packAudio.map((e) => e.id).join(', ')}`);
console.log(`cue_map covers pack cues: ${packAudio.filter((entry) => cueMap.entries.some((row) => [row.file, ...(row.variants ?? []).map((v) => v.file)].includes(`av/audio/${entry.path.split('/').pop()}`))).length}/${packAudio.length}`);

// Cast coverage of boot levels.
const packCastIds = packManifest.filter((e) => e.kind === 'model').map((e) => e.id);
console.log(`\npack cast: ${packCastIds.join(', ')}`);

function glbJson(buffer) {
  let offset = 12;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 0x4e4f534a) return JSON.parse(Buffer.from(buffer.subarray(data, data + length)).toString('utf8'));
    offset += 8 + length;
  }
  return {};
}
