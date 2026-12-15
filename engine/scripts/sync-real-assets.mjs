import { gzipSync } from 'node:zlib';
// Syncs the engine's shippable real-asset subset from the curated W8 chapter-1
// pack (pipeline/out/pack/ch1) plus a small, explicitly-listed set of
// non-chapter-1 essentials the runtime still needs:
//
//   * chapter 2-4 + free-craft start levels (chapters.json startLevel)
//   * the stage01_01_refugees01 QA level (Pippa / quest prompt)
//   * the island landmark stamp levels referenced by dioramas.json
//   * BGPart GLBs + their transitive PNGs for the levels the engine actually
//     boots (the pack itself carries no BGP)
//   * cue_map.json / audio/index.json / icons/index.json / chapters.json /
//     world/index.json, which the pack does not emit
//
// The W8 pack still provides chapter data. Audio must always come from the
// corrected HCA 3.0 dual encodes. W8's copies decode successfully but contain
// noise, including both the opening and the first field theme.
//
// Provenance: pipeline/out is read-only input; this script only writes under
// engine/public/assets/real/ (asserted below). It never deletes files, so older
// un-referenced copies stay on disk; the printed "referenced" total is what the
// runtime actually loads.
//
// Run: cd engine && node scripts/sync-real-assets.mjs

import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chineseLines } from './chinese-lines.mjs';
import { syncWaves } from './sync-waves.mjs';
import { syncHeads } from './sync-heads.mjs';
import { equipmentRows, syncEquipment } from './sync-equipment.mjs';
import { syncLadders } from './sync-ladders.mjs';
import { loadHardness } from './sync-hardness.mjs';
import { questGrants } from './quest-grants.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const pipelineOut = join(repo, 'pipeline', 'out');
const packDir = join(pipelineOut, 'pack', 'ch1');
const outRoot = join(engine, 'public', 'assets', 'real');

if (!outRoot.startsWith(engine)) throw new Error(`refusing to write outside engine/: ${outRoot}`);

const MiB = 1024 * 1024;
const mb = (bytes) => (bytes / MiB).toFixed(2);

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function fileSize(path) {
  return (await stat(path)).size;
}

async function directoryBytes(root) {
  let total = 0;
  let entries = [];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(root, entry.name);
    total += entry.isDirectory() ? await directoryBytes(path) : await fileSize(path);
  }
  return total;
}

function glbImageUris(buffer) {
  let offset = 12;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 0x4e4f534a) {
      const json = JSON.parse(Buffer.from(buffer.subarray(data, data + length)).toString('utf8'));
      return (json.images ?? []).map((image) => image.uri ?? '').filter((uri) => uri.length > 0);
    }
    offset += 8 + length;
  }
  return [];
}

/**
 * Rewrites glTF `images[].uri` strings inside a GLB (W10 WebP adoption).
 * Keeps the BIN chunk byte-identical and re-pads the JSON chunk to 4 bytes.
 */
function rewriteGlbImageUris(buffer, mapping) {
  let offset = 12;
  let jsonOffset = -1;
  let jsonLength = 0;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) {
      jsonOffset = offset;
      jsonLength = length;
      break;
    }
    offset += 8 + length;
  }
  if (jsonOffset < 0) throw new Error('GLB: no JSON chunk');
  const json = JSON.parse(Buffer.from(buffer.subarray(jsonOffset + 8, jsonOffset + 8 + jsonLength)).toString('utf8'));
  let changed = 0;
  for (const image of json.images ?? []) {
    if (typeof image.uri === 'string' && mapping.has(image.uri)) {
      image.uri = mapping.get(image.uri);
      changed++;
    }
  }
  if (changed === 0) return buffer;

  let jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const padded = (jsonBytes.length + 3) & ~3;
  if (padded !== jsonBytes.length) {
    const pad = Buffer.alloc(padded - jsonBytes.length, 0x20);
    jsonBytes = Buffer.concat([jsonBytes, pad]);
  }

  // Everything after the JSON chunk (the BIN chunk, if any) is copied verbatim.
  const rest = buffer.subarray(jsonOffset + 8 + jsonLength);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBytes.length + rest.length, 8);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32LE(jsonBytes.length, 0);
  chunkHeader.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, chunkHeader, jsonBytes, rest]);
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const packManifest = await readJson(join(packDir, 'manifest.json'));
const packDistribution = await readJson(join(packDir, 'distribution.json'));
const packSeed = new Map(packManifest.map((entry) => [entry.id, entry]));

const worldIndex = await readJson(join(pipelineOut, 'world', '_index.json'));
const avAudioIndex = await readJson(join(pipelineOut, 'av', 'audio', '_index.json'));
const avAacIndex = await readJson(join(pipelineOut, 'av', 'audio-aac', '_index.json'));
const avCueMap = await readJson(join(pipelineOut, 'av', 'cue_map.json'));
const iconIndex = await readJson(join(pipelineOut, 'art', 'icons', 'index.json'));
const runtimeStages = await readJson(join(pipelineOut, 'data', 'runtime', 'stages.json'));
const runtimeQuests = await readJson(join(pipelineOut, 'data', 'runtime', 'quests_all.json'));
const runtimeContent = await readJson(join(pipelineOut, 'data', 'runtime', 'content_index.json'));
// W9-DIALOGUE runtime tables (spec/dialogue.md): usable lines for every placed
// DioramaActor + the owner -> body/hair/face GLB catalog.
const actorDialogue = await readJson(join(pipelineOut, 'data', 'runtime', 'actor_dialogue.json'));
const townNpcBodies = await readJson(join(pipelineOut, 'data', 'runtime', 'town_npc_bodies.json'));

const packTables = new Map(
  packManifest.filter((entry) => entry.kind === 'table').map((entry) => [entry.id, entry]),
);
const packWorlds = packManifest.filter((entry) => entry.kind === 'world');
const packModels = packManifest.filter(
  (entry) => entry.kind === 'model' && entry.id.startsWith('character:'),
);
const packTextures = packManifest.filter((entry) => entry.kind === 'texture');

// Pack gameplay tables used only to close the icon set (W9 hotbar QA).
const packItems = await readJson(join(packDir, 'tables', 'items.json'));
const packRecipes = await readJson(join(packDir, 'tables', 'recipes.json'));
const packRooms = await readJson(join(packDir, 'tables', 'rooms.json'));

// Non-pack levels: chapter start levels, the Pippa QA level and island stamps.
const dioramasTable = await readJson(join(packDir, 'tables', 'dioramas.json'));
const islandLevels = [...new Set((dioramasTable.placements ?? []).map((placement) => placement.level))];
// Extra combat maps outside the authored chapter index. Prefix attribution
// is only used for these six explicit Web travel destinations.
const combatLevels = ['stage01_02_contents02','stage01_03_contents02','stage01_04_contents01',
  'stage01_04_contents02','stage02_01_monsterflag01','stage04_03_areaboss01'];
const EXTRA_LEVELS = [
  ...combatLevels,
  'stage02_01_startpoint', // chapter 2 start (chapters.json)
  'stage03_01_startpoint', // chapter 3 start
  'stage04_01_startpoint', // chapter 4 start
  'freecraft_02_house', // chapter 5 free-craft start
  'stage01_01_refugees01', // W4/W7 QA level (Pippa)
  'pub03_1', // W9 QA: the only shipped level with monsters (18 knights, 5.3 kB)
];
const packLevels = packWorlds.map((entry) => entry.id.slice('world:'.length));
// W18: every attributed stage destination is available for lazy travel. Keep
// the small QA and island-only levels even if they have no chapter assignment.
const journeyLevels = Object.values(runtimeContent.chapters).flatMap((c) =>
  c.levels.filter((level) => level.present).map((level) => level.name));
const shippedLevels = [...new Set([...packLevels, ...EXTRA_LEVELS, ...islandLevels, ...journeyLevels])];

// Levels whose BGParts must render with real models (the boot paths). W11 ships
// the missing pub03_1 parts (48 壊れレンガ, 50 壊れ柵), so the combat QA level is
// included: its 6 keys now render 36/36 instances with zero fallback boxes.
const BGP_BOOT_LEVELS = shippedLevels;
const bgpIndexSource = await readJson(join(pipelineOut, 'art', 'bgp', 'index.json'));
const bgpByKey = new Map(bgpIndexSource.parts.map((part) => [part.key, part]));

const bgpKeys = new Set(bgpByKey.keys()); // Include the single unreferenced part, 310.
for (const item of packItems.items) if (item.bgPart > 0) bgpKeys.add(item.bgPart);
for (const level of BGP_BOOT_LEVELS) {
  const index = worldIndex.levels[level];
  if (index === undefined) continue;
  const header = await readJson(join(pipelineOut, 'world', index.header));
  for (const record of header.bgParts) bgpKeys.add(record.bgPartsId);
}



// Engine model ids are stable: the pack's trimmed GLBs replace the same bodies
// under the same ids the runtime already resolves from actors.json/monsters.json.
const MODEL_TARGETS = new Map([
  ['character:hero_c001', 'real/characters/human_c001_e001_e001.glb'],
  ['character:hero_c002', 'real/characters/human_c002_e001_e001.glb'],
  ['character:monster_m001', 'real/characters/monster_m001_e001_e001.glb'],
  ['character:monster_m012_e001', 'real/characters/monster_m012_e001.glb'],
  ['character:monster_m012_e003', 'real/characters/monster_m012_e003.glb'],
  ['character:npc_c003_e001', 'real/characters/npc_c003_e001.glb'],
  ['character:npc_c003_e005', 'real/characters/npc_c003_e005.glb'],
  ['character:npc_c003_e006', 'real/characters/npc_c003_e006.glb'],
  ['character:npc_c003_e008', 'real/characters/npc_c003_e008.glb'],
  ['character:npc_c003_e010', 'real/characters/npc_c003_e010.glb'],
  ['character:npc_c003_e204', 'real/characters/npc_c003_e204.glb'],
  ['character:npc_c003_e301', 'real/characters/npc_c003_e301.glb'],
  ['character:npc_c003_e302', 'real/characters/npc_c003_e302.glb'],
  ['character:npc_c003_e303', 'real/characters/npc_c003_e303.glb'],
  ['character:npc_c003_e305', 'real/characters/npc_c003_e305.glb'],
  ['character:npc_c004_e002', 'real/characters/npc_c004_e002.glb'],
  ['character:npc_c004_e008', 'real/characters/npc_c004_e008.glb'],
  ['character:npc_c004_e301', 'real/characters/npc_c004_e301.glb'],
  ['character:npc_c004_e302', 'real/characters/npc_c004_e302.glb'],
  ['character:npc_c004_e303', 'real/characters/npc_c004_e303.glb'],
]);

// W10-PACK2 superseded role: W8 resolved owner 10003 ロロンド through
// `_ActorName` to c003/e204. The authoritative W9-FIX1 fingerprint map says
// c003/e301 (`town_npc_bodies.json` owners 10003/10042). No shipped level
// header and no actors.json row references 10003/10042 or `npc_c003_e204`, so
// the stale body stops being synced (the pack keeps its bytes; nothing is
// deleted from real/). Drop the id here, not the pack entry.
const SUPERSEDED_PACK_MODELS = new Set(['character:npc_c003_e204']);

// Pack table id -> engine manifest id / target path.
const TABLE_REMAP = new Map([
  ['table:runtime:content_index', { id: 'content_index', path: 'real/tables/content_index.json' }],
  ['table:runtime:quests_all', { id: 'quests_all', path: 'real/tables/quests_all.json' }],
  ['table:runtime:stages', { id: 'stages_all', path: 'real/tables/stages_all.json' }],
  // W11-PACK3: chapter 2-4 BGM role map + the pub03_1 level-scoped part table.
  // Both are pack-emitted tables with no enginePath in their meta. The pack ids
  // are kept verbatim (stable/additive; no engine consumer renames them).
  ['audio:chapter_bgm', { id: 'audio:chapter_bgm', path: 'real/audio/chapter_bgm.json' }],
  ['bgp:levels:pub03_1', { id: 'bgp:levels:pub03_1', path: 'real/bgp/levels/pub03_1.json' }],
]);
// Pack table ids that are not consumed by the engine (blocks.json already
// carries the per-face tile indices; the raw atlas table is build metadata).
// W12 replaces the PNG-derived biomap approximations with the real exports
// below, so the pack's own copies are dropped instead of shipped.
const DROPPED_TABLES = new Set(['ui:ui','ui:manifest', 'monsters', 'block_atlas_data', 'biomemaps', 'biomemap_stage1']);

// ---------------------------------------------------------------------------
// Writing helpers
// ---------------------------------------------------------------------------

await mkdir(outRoot, { recursive: true });

const written = []; // every file this run writes (manifest + sidecars)
let entries = []; // manifest entries only

/** Manifest paths are `real/...`; on-disk paths are relative to outRoot. */
const diskRel = (rel) => (rel.startsWith('real/') ? rel.slice('real/'.length) : rel);

// Stage 4B web-opt overlay (docs/13 §5.3/§5.4; logs/agents/20261214-asset-compression.md):
// pipeline/out/web-opt/real/** holds the gate-approved compressed products (GLB
// embedded PNG -> EXT_texture_webp WebP, re-gzipped .glb.gz). When a product
// exists for a target path this script writes, ship its bytes instead of the
// freshly derived ones so re-running sync can never clobber the compressed
// models back to the originals. The cache only holds .glb/.glb.gz/.webp, so
// generated table writes never collide with it. No cache entry = unchanged
// behaviour (fresh bytes are used).
async function webOptOverride(targetRel) {
  try {
    return await readFile(join(pipelineOut, 'web-opt', targetRel));
  } catch {
    return null;
  }
}

async function copyPack(entry, targetRel) {
  const source = join(packDir, entry.path);
  const target = diskRel(targetRel);
  await mkdir(dirname(join(outRoot, target)), { recursive: true });
  const override = await webOptOverride(targetRel);
  if (override !== null) await writeFile(join(outRoot, target), override);
  else await copyFile(source, join(outRoot, target));
  const bytes = await fileSize(join(outRoot, target));
  written.push({ path: targetRel, bytes });
  return bytes;
}

async function copySource(sourceAbs, targetRel) {
  const target = diskRel(targetRel);
  await mkdir(dirname(join(outRoot, target)), { recursive: true });
  const override = await webOptOverride(targetRel);
  if (override !== null) await writeFile(join(outRoot, target), override);
  else await copyFile(sourceAbs, join(outRoot, target));
  const bytes = await fileSize(join(outRoot, target));
  written.push({ path: targetRel, bytes });
  return bytes;
}

async function writeFileRecorded(targetRel, body) {
  const target = diskRel(targetRel);
  await mkdir(dirname(join(outRoot, target)), { recursive: true });
  const override = await webOptOverride(targetRel);
  await writeFile(join(outRoot, target), override ?? body);
  const bytes = await fileSize(join(outRoot, target));
  written.push({ path: targetRel, bytes });
  return bytes;
}

// v2.2 fail-fast guard（§7.4）：以 .webp 落盘的纹理必须真的是 RIFF/WEBP 字节。
// 若 web-opt 产物缺失导致 PNG 源被写进 .webp 名下，此处立即报错而非出包后目检翻车。
async function assertWebp(targetRel) {
  const buf = await readFile(join(outRoot, diskRel(targetRel)));
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error(`webp target ${targetRel} does not carry RIFF/WEBP bytes (web-opt product missing?)`);
  }
}

function manifestEntry({ id, kind, path, bytes, source, meta }) {
  entries.push({ id, kind, path, bytes, source, ...(meta !== undefined ? { meta } : {}) });
}

// ---------------------------------------------------------------------------
// 1. Tables from the pack (+ engine-only derived tables)
// ---------------------------------------------------------------------------

const hardness = await loadHardness(pipelineOut);
for (const entry of packManifest.filter((candidate) => candidate.kind === 'table')) {
  if (DROPPED_TABLES.has(entry.id)) continue;
  const remap = TABLE_REMAP.get(entry.id);
  const id = remap?.id ?? entry.id;
  const target = remap?.path ?? entry.meta?.enginePath;
  if (typeof target !== 'string') throw new Error(`pack table "${entry.id}" has no engine path`);
  let bytes;
  if (id === 'quests_all') {
    bytes = await writeFileRecorded(target, JSON.stringify(await chineseLines(pipelineOut, id, { ...runtimeQuests, ...await questGrants(pipelineOut, runtimeQuests.quests) })));
  } else if (id === 'config') {
    const cfg = await readJson(join(packDir,entry.path));
    const rows = (await readJson(join(pipelineOut,'data/gop/GameConfigAsset.json'))).assetList;
    const values = new Map(rows.map(r=>[r._SelfId,r._Value]));
    const raw = n => {
      if (!Number.isFinite(values.get(n))) throw Error('GameConfigAsset missing row '+n);
      return values.get(n);
    };
    // Player.InitializeParameterFromExcel, GetRadius, CharacterBase.Jump,
    // MoveResolver.InitializeParameterFromExcel, DefaultState..ctor.
    cfg.playerWidth = 2*raw(12)/100;
    cfg.playerHeight = raw(18)/100;
    cfg.eyeHeight = cfg.playerHeight * 0.9; // Web eye offset inside the collision body
    cfg.gravity = -raw(0)/100;
    cfg.terminalVelocity = -raw(1)/100;
    cfg.jumpVelocity = Math.sqrt(2*cfg.gravity*raw(13)/100);
    // Player.InitializeParameterFromExcel uses row 8 even for keyboard
    // walking. ISKeyboardManager halves the input BEFORE CalcMoveMagnitude.
    cfg.playerSpeed = raw(8)/100;
    cfg.sprintMultiplier = raw(618)/100;
    cfg.moveInput = {min:raw(615)/100,max:raw(616)/100,curve:raw(617),run:raw(6)/100};
    cfg.autoClimb = {height:raw(622)/100, seconds:raw(623)/1000, reach:raw(624)/100,
      input:raw(625)/100, angle:raw(664), cliffInput:raw(621)/100, dashRate:raw(618)/100};
    Object.assign(cfg.realGop.movement,{
      walk:{row:7,raw:raw(7),note:'Table reference only. InputName.Walk halves the axis before the curve.'},
      run:{row:8,raw:raw(8),usedMetersPerSecond:cfg.playerSpeed},
      dash:{row:618,raw:raw(618),multiplier:cfg.sprintMultiplier},
      jump:{row:13,raw:raw(13),apex:raw(13)/100,used:cfg.jumpVelocity},
      gravity:{row:0,raw:raw(0),used:cfg.gravity}, radius:{row:12,raw:raw(12)}, height:{row:18,raw:raw(18)}
    });
    cfg.realGop.blockDamage.weakPercent = raw(96);
    bytes = await writeFileRecorded(target,JSON.stringify(cfg));
  } else if (id === 'room_parts') {
    const rooms = await readJson(join(packDir, entry.path));
    rooms.doorInference = 'BGParts._Param -> BlockParam._Gimmick -> BlockGimmick._Type in [6,10]';
    rooms.$note = 'Door eligibility comes from the native gimmick kind. Point light and switch flags are separate.';
    const [bg,params,gimmicks] = await Promise.all(['BGParts','BlockParam','BlockGimmick'].map(async name => {
      const {assetList} = await readJson(join(pipelineOut,'data/gop',name+'Asset.json'));
      return new Map(assetList.map(row => [row._key,row]));
    }));
    for (const part of rooms.parts) {
      const param = params.get(bg.get(part.id)?._Param);
      part.gimmick = param?._Gimmick ?? 0;
      part.kind = gimmicks.get(part.gimmick)?._Type ?? 0;
      part.door = part.kind === 6 || part.kind === 10;
      if (part.kind === 2) part.stationIds = gimmicks.get(part.gimmick)._Params;
      part.glb = bgpKeys.has(part.id) ? 'real/bgp/'+part.id+'.glb.gz' : null;
    }
    bytes = await writeFileRecorded(target,JSON.stringify(rooms));
  } else if (id === 'actors') {
    const actors = await readJson(join(packDir, entry.path));
    bytes = await writeFileRecorded(target,JSON.stringify(await chineseLines(pipelineOut,id,actors)));
  } else if (id === 'items') {
    const gear = await equipmentRows(pipelineOut);
    for (const item of packItems.items) {
      item.equipment = gear.get(item.id) ?? null;
      if (item.weapon) item.weapon.attribute = hardness.attribute(item.weapon.id);
    }
    bytes = await writeFileRecorded(target, JSON.stringify(packItems));
  } else if (id === 'blocks') {
    const table = await readJson(join(packDir, entry.path));
    // HolyWaterEffect.ConvertObject (0x5C3FA0) reads BlockParamAsset
    // `_HolyWaters` / `_HolyWaterTops` by the block's `param` id. The pack's
    // blocks.json omits these columns, so attach the authored 19-entry arrays
    // here (trailing zero tiers are dropped; a missing index means no conversion).
    const params = (await readJson(join(pipelineOut, 'data/gop/BlockParamAsset.json'))).assetList;
    const byParam = new Map(params.map(row => [row._key, row]));
    for (const block of table.blocks) {
      Object.assign(block, hardness.block(block.id));
      const row = byParam.get(block.param);
      const waters = row?._HolyWaters;
      const tops = row?._HolyWaterTops;
      if (Array.isArray(waters) && waters.some(v => v)) {
        const last = waters.reduce((end, v, i) => (v ? i + 1 : end), 0);
        block.holyWater = waters.slice(0, last);
      }
      if (Array.isArray(tops) && tops.some(v => v)) {
        const last = tops.reduce((end, v, i) => (v ? i + 1 : end), 0);
        block.holyWaterTop = tops.slice(0, last);
      }
    }
    bytes = await writeFileRecorded(target, JSON.stringify(table));
  } else if (id === 'rooms') {
    const objects = (await readJson(join(pipelineOut, 'data/gop/RoomObjectAsset.json'))).assetList;
    const review = objects.map(({ _key, _Score, _Category, _Rank }) => [_key, _Score, _Category, _Rank]);
    bytes = await writeFileRecorded(target, JSON.stringify({ ...packRooms, review }));
  } else {
    bytes = await copyPack(entry, target);
  }
  manifestEntry({
    id,
    kind: 'table',
    path: target,
    bytes,
    source: `pipeline/out/pack/ch1/${entry.path} (W8-PACK table)`,
    meta: { ...entry.meta, packEntryId: entry.id },
  });
}

// W12: real island biomaps. `pipeline/world/export_biomap.py` decodes the
// TextAssets Assets/Game/Bundles/Biomemap/stage1..5.bytes (96x96 LE u16:
// low byte = BiomeAsset._key, high byte = real land modifier). The pack's
// copies are PNG-derived approximations and are dropped above. We ship each
// per-stage JSON verbatim plus one aggregate `biomemaps.json` (the island's
// existing table id) built from them, so no runtime source changes its id.
const biomapStages = [];
for (let stage = 1; stage <= 5; stage++) {
  const file = `biomap_stage${stage}.json`;
  const source = join(pipelineOut, 'world', file);
  const doc = await readJson(source);
  if (doc.schema !== 'world/biomap/1') throw new Error(`${file}: unexpected schema ${doc.schema}`);
  if (doc.width !== 96 || doc.height !== 96) throw new Error(`${file}: expected 96x96, got ${doc.width}x${doc.height}`);
  const count = doc.width * doc.height;
  if (doc.cells?.length !== count || doc.biome?.length !== count || doc.flags?.length !== count) {
    throw new Error(`${file}: cells/biome/flags must all be ${count} entries`);
  }
  for (let i = 0; i < count; i++) {
    if (doc.cells[i] !== (((doc.flags[i] << 8) | doc.biome[i]) & 0xffff)) {
      throw new Error(`${file}: cell ${i} is not (flags << 8) | biome`);
    }
  }
  const rel = `real/tables/${file}`;
  const bytes = await copySource(source, rel);
  const seaCells = doc.biome.reduce((sum, id) => sum + (id === 7 ? 1 : 0), 0);
  const distinctBiomes = new Set(doc.biome).size;
  manifestEntry({
    id: `biomap_stage${stage}`,
    kind: 'table',
    path: rel,
    bytes,
    source: `pipeline/out/world/${file} (W12 real Biomemap TextAsset export)`,
    meta: {
      format: 'json',
      real: true,
      stage,
      width: doc.width,
      height: doc.height,
      cells: count,
      distinctBiomes,
      seaCells,
      seaFraction: seaCells / count,
    },
  });
  biomapStages.push({ stage, doc, bytes });
}
{
  const stages = {};
  for (const { stage, doc } of biomapStages) {
    const seaCells = doc.biome.reduce((sum, id) => sum + (id === 7 ? 1 : 0), 0);
    stages[String(stage)] = {
      schema: doc.schema,
      stage,
      width: doc.width,
      height: doc.height,
      cells: doc.cells,
      biome: doc.biome,
      flags: doc.flags,
      seaCluster: 7,
      seaFraction: seaCells / doc.cells.length,
      clusters: [],
      paletteByCluster: [],
    };
  }
  const body = JSON.stringify({
    $source: 'pipeline/out/world/biomap_stage1..5.json (W12 real Biomemap export)',
    $note:
      'Each stage is the decoded Assets/Game/Bundles/Biomemap/stageN.bytes TextAsset: 96x96 ' +
      'little-endian u16, low byte = real BiomeAsset._key (7 = 海 sea), high byte = real land ' +
      'modifier flag (0..17, not clipped). Aggregate keeps the legacy table id `biomemaps`; ' +
      '`biomap_stage1..5` manifest entries ship the same data separately.',
    schema: 'world/biomaps/1',
    count: Object.keys(stages).length,
    stages,
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded('real/tables/biomemaps.json', body);
  manifestEntry({
    id: 'biomemaps',
    kind: 'table',
    path: 'real/tables/biomemaps.json',
    bytes,
    source: 'pipeline/out/world/biomap_stage1..5.json (W12 real export aggregate)',
    meta: { format: 'json', real: true, count: Object.keys(stages).length },
  });
}

// W16-WORLDGEN: real cave-route parameters (BiomeCaveStruct fields +0x54..+0x59
// read by BiomeMap.MakeCave). `pipeline/world/export_cave_routes.py` maps each
// stage level-area index (biomap high byte) to the BiomeCaveAsset row via
// StageLevelAreaAsset._BiomeCave. The engine consumes it as table id
// `cave_routes`; levels without a row fall back to BiomeDefine rows 6-11.
{
  const sourceFile = join(pipelineOut, 'world', 'cave_routes.json');
  const rel = 'real/tables/cave_routes.json';
  const bytes = await copySource(sourceFile, rel);
  const caveData = await readJson(sourceFile);
  if (caveData.schema !== 'world/cave-routes/1') {
    throw new Error(`cave_routes.json: unexpected schema ${String(caveData.schema)}`);
  }
  const stageCount = Object.keys(caveData.stages ?? {}).length;
  manifestEntry({
    id: 'cave_routes',
    kind: 'table',
    path: rel,
    bytes,
    source: 'pipeline/out/world/cave_routes.json (W16 real BiomeCave export)',
    meta: {
      format: 'json',
      real: true,
      count: stageCount,
      note: 'level-area index -> entrance count / route length / branch rate / reward rate',
    },
  });
}

// W16-CUTSCENE: CutScene blocks (camera/timeline/VFX commands + credits) used
// by the chapter-clear VM. Runtime fetches this lazily via
// `real/tables/cutscene_scenes.json`; it must be in the manifest or the build
// pruning hook drops it from dist.
{
  const sourceFile = join(pipelineOut, 'spec', 'scenes', 'cutscene-scenes.json');
  const rel = 'real/tables/cutscene_scenes.json';
  const cut = await readJson(sourceFile);
  const bytes = await writeFileRecorded(rel, JSON.stringify(await chineseLines(pipelineOut, 'cutscene_scenes', cut)));
  if (cut.schema !== 'dqb-cutscene-scenes/1') {
    throw new Error(`cutscene_scenes.json: unexpected schema ${String(cut.schema)}`);
  }
  manifestEntry({
    id: 'cutscene_scenes',
    kind: 'table',
    path: rel,
    bytes,
    source: 'pipeline/out/spec/scenes/cutscene-scenes.json (W16 CutScene VM export)',
    meta: {
      format: 'json',
      real: true,
      note: '18 CutScene blocks, stage-start camera rows, timelines, 337 credits lines',
    },
  });
}

// The final crafted relic follows each chapter boss. Quest ids are sparse
// and NOT chronological. In particular, EventScene2 1048-49 is the staff
// handoff after boss 65, while 3535ff (quest 59) is a kitchen side quest.
const questById = new Map(runtimeQuests.quests.map((quest) => [quest.id, quest]));

function chapterEndQuest(stageId) {
  const [id, prerequisite] = [[0,0], [204,203], [53,65], [177,176], [125,127]][stageId];
  const quest = questById.get(id);
  if (quest?.stage !== stageId || !quest.prerequisites.includes(prerequisite)) {
    throw new Error(`Chapter ${stageId} finale ${id} prerequisite mismatch`);
  }
  return id;
}

function startLevelFor(stageRow) {
  const byId = new Map(stageRow.dioramas.map((diorama) => [diorama.id, diorama]));
  const start = byId.get(stageRow.startDiorama);
  if (start !== undefined && typeof start.level === 'string' && start.level.length > 0) return start.level;
  const startpoint = `stage0${stageRow.chapter}_01_startpoint`;
  if (stageRow.dioramas.some((diorama) => diorama.level === startpoint)) return startpoint;
  const town = byId.get(stageRow.townDiorama);
  if (town !== undefined && typeof town.level === 'string') return town.level;
  return stageRow.dioramas.find((diorama) => diorama.levelPresent !== false && diorama.level)?.level ?? '';
}

const chapterDefs = [];
for (const stageRow of runtimeStages.stages) {
  const id = stageRow.chapter !== null ? stageRow.chapter : stageRow.id === 5 ? 5 : null;
  if (id === null || id < 1 || id > 5) continue;
  const contentChapter = runtimeContent.chapters[String(id)] ?? null;
  const byId = new Map(stageRow.dioramas.map((diorama) => [diorama.id, diorama]));
  const town = byId.get(stageRow.townDiorama);
  const startLevel = id === 5 ? 'freecraft_02_house' : startLevelFor(stageRow);
  chapterDefs.push({
    id,
    stageId: stageRow.id,
    name: stageRow.name,
    kind: id === 5 ? 'free-craft' : 'story',
    startLevel,
    startLevelRule: id === 5
      ? 'override: existing synced freecraft level (stage 5 has no start diorama)'
      : stageRow.startDiorama > 0
        ? `StageAsset._StartDiorama ${stageRow.startDiorama}`
        : `stage0${id}_01_startpoint (inferred: chapters 2-4 export no _StartDiorama)`,
    townLevel: town?.level ?? null,
    startDiorama: stageRow.startDiorama,
    townDiorama: stageRow.townDiorama,
    stageStartEvent: stageRow.stageStartEvent,
    stageResult: stageRow.stageResult,
    hp: stageRow.hp,
    strength: stageRow.strength,
    defence: stageRow.defence,
    startItems: stageRow.startItems,
    questIds: contentChapter?.questIds ?? stageRow.questIds,
    questCount: (contentChapter?.questIds ?? stageRow.questIds).length,
    endQuest: id <= 4 ? chapterEndQuest(id) : null,
    endQuestName: id <= 4 ? questById.get(chapterEndQuest(id))?.name?.ja ?? null : null,
    nextChapter: id < 4 ? id + 1 : id === 4 ? 5 : null,
    levels: [...(contentChapter?.levels ?? []), ...combatLevels
      .filter(name => name.startsWith('stage0' + id + '_') && !contentChapter?.levels?.some(l => l.name === name))
      .map(name => ({name, present:true, webCombat:true}))],
  });
}
const chaptersRel = 'real/tables/chapters.json';
{
  const body = JSON.stringify({
    $source: 'derived from pipeline/out/data/runtime/{stages,quests_all,content_index}.json (script sync-real-assets.mjs)',
    $note:
      'startLevel: chapter 1 = StageAsset._StartDiorama (tutorial01); chapters 2-4 = stage0N_01_startpoint (inferred, their _StartDiorama is 0); chapter 5 = freecraft_02_house override. ' +
      'Web clear condition: turn in the post-boss relic quest (204/53/177) or defeat quest (125).',
    count: chapterDefs.length,
    chapters: chapterDefs,
    onboarding: runtimeContent.onboarding,
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded(chaptersRel, body);
  manifestEntry({
    id: 'chapters',
    kind: 'table',
    path: chaptersRel,
    bytes,
    source: 'derived from pipeline/out/data/runtime/{stages,quests_all,content_index}.json',
    meta: { format: 'json', real: true, count: chapterDefs.length },
  });
}

// W15: chapter start/clear scene script (spec/event-scenes.md). The read-only
// pipeline export is copied verbatim (schema dqb-chapter-scenes/1, 4 chapters);
// engine/src/game/scene.ts parses it and plays the text-only subset (TALK,
// WAIT, FADE, SE) while the camera/actor/VFX commands stay documented no-ops.
{
  const sourceFile = join(pipelineOut, 'spec', 'scenes', 'chapter-scenes.json');
  const rel = 'real/tables/chapter_scenes.json';
  const sceneData = await readJson(sourceFile);
  const bytes = await writeFileRecorded(rel, JSON.stringify(await chineseLines(pipelineOut, 'chapter_scenes', sceneData)));
  if (sceneData.schema !== 'dqb-chapter-scenes/1') {
    throw new Error(`chapter-scenes.json: unexpected schema ${String(sceneData.schema)}`);
  }
  manifestEntry({
    id: 'chapter_scenes',
    kind: 'table',
    path: rel,
    bytes,
    source: 'pipeline/out/spec/scenes/chapter-scenes.json (W14-SPEC, W15 sync)',
    meta: {
      format: 'json',
      real: true,
      count: Array.isArray(sceneData.scenes) ? sceneData.scenes.length : 0,
      schema: sceneData.schema,
      note: 'chapter start msg0/msg1 + endQuest complete + StageClear farewell + StageResult text/recipes',
    },
  });
}

// actor_dialogue / town_npc_bodies: W9-DIALOGUE runtime trio entries. They are
// read-only pipeline outputs; table ids match the engine parser names.
for (const [id, file, count, note] of [
  ['actor_dialogue', 'actor_dialogue.json', actorDialogue.counts?.actors ?? 0,
    'usable lines for every placed DioramaActor (talk > quest begin > balloon > generic)'],
  ['town_npc_bodies', 'town_npc_bodies.json', townNpcBodies.counts?.owners ?? 0,
    'quest owner -> body/hair/face GLB catalog + modelStandIns (c003/e998 -> c003/e008)'],
]) {
  const rel = `real/tables/${file}`;
  const bytes = id === 'actor_dialogue'
    ? await writeFileRecorded(rel, JSON.stringify(await chineseLines(pipelineOut,id,actorDialogue)))
    : await copySource(join(pipelineOut, 'data', 'runtime', file), rel);
  manifestEntry({
    id,
    kind: 'table',
    path: rel,
    bytes,
    source: `pipeline/out/data/runtime/${file} (W9-DIALOGUE)`,
    meta: { format: 'json', real: true, count, note },
  });
}

// icons/index.json: the pack ships the 127-icon PNG subset; the index keeps the
// full item->icon mapping so later-chapter items resolve to their (not yet
// streamed) icon id, exactly as the pack spec documents. The pipeline index
// records `art/icons/<icon>.png`; the engine URL must be `real/icons/<icon>.png`.
const iconsIndexRel = 'real/icons/index.json';
{
  const body = JSON.stringify({
    ...iconIndex,
    $source: 'pipeline/out/art/icons/index.json (paths rewritten to real/icons/)',
    items: iconIndex.items.map((item) => ({ ...item, png: `real/icons/${item.icon}.png` })),
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded(iconsIndexRel, body);
  manifestEntry({
    id: 'icons_index',
    kind: 'table',
    path: iconsIndexRel,
    bytes,
    source: 'pipeline/out/art/icons/index.json (engine paths)',
    meta: { format: 'json', real: true, count: iconIndex.items.length, note: 'item->icon mapping; PNGs are the pack icon subset' },
  });
}

// audio cue map + generated audio index (pack ships files, not these tables).
const cueMapRel = 'real/audio/cue_map.json';
{
  // SoundController.Implement.GetMusicVolume selects column 0 for the
  // original (non-PSG) bank. Keep the scalar separate from the user bus.
  const music = (await readJson(join(pipelineOut,'data/gop/BGMAsset.json'))).assetList;
  for (const entry of avCueMap.entries) if (entry.table==='BGMAsset') {
    const row=music.find(r=>r._key===entry.rowId);
    if(!row || !Number.isFinite(row._Volumes?.[0]))throw new Error('Missing music mix row '+entry.rowId);
    entry.volume=row._Volumes[0];
  }
  const bytes = await writeFileRecorded(cueMapRel, JSON.stringify(avCueMap));
  manifestEntry({
    id: 'audio_cue_map',
    kind: 'table',
    path: cueMapRel,
    bytes,
    source: 'pipeline/out/av/cue_map.json',
    meta: { format: 'json', real: true, cues: avCueMap.entries.length },
  });
}

const cueNameByFile = new Map();
for (const entry of avCueMap.entries) {
  if (typeof entry.file === 'string') cueNameByFile.set(entry.file, entry.cueName);
  for (const variant of entry.variants ?? []) cueNameByFile.set(variant.file, entry.cueName);
}
const aacStreamByPath = new Map(avAacIndex.streams.map((stream) => [stream.path, stream]));
const opusStreamByPath = new Map(avAudioIndex.streams.map((stream) => [stream.path, stream]));

function audioStreamFor(stem) {
  const path = `av/audio/${stem}.opus`;
  const aac = aacStreamByPath.get(path);
  const opus = opusStreamByPath.get(path);
  if (aac === undefined || opus === undefined) throw new Error(`audio stream ${path} is missing from the pipeline indexes`);
  return { path, opus, aac };
}

// ---------------------------------------------------------------------------
// 2. Worlds (pack levels + extras) with header sidecars
// ---------------------------------------------------------------------------

const worldSummaries = {};
for (const level of shippedLevels) {
  const index = worldIndex.levels[level];
  if (index === undefined) throw new Error(`level "${level}" is not in pipeline/out/world/_index.json`);
  const binRel = `real/world/${level}.blocks.bin`;
  const packWorld = packSeed.get(`world:${level}`);
  let bytes;
  if (packWorld !== undefined && packWorld.path === `world/${level}.blocks.bin`) {
    bytes = await copyPack(packWorld, binRel);
  } else {
    bytes = await copySource(join(pipelineOut, 'world', index.blocks), binRel);
  }
  // Header sidecars are not manifest entries (the runtime reads the embedded
  // DQBW header); they keep QA/tests (freecraft_02_house) data-inspectable.
  const headerRel = `real/world/${level}.header.json`;
  try {
    await copySource(join(pipelineOut, 'world', index.header), headerRel);
  } catch {
    // a level without an exported header still ships its blocks
  }
  worldSummaries[level] = {
    name: level,
    sizeX: index.sizeX,
    sizeY: index.sizeY,
    sizeZ: index.sizeZ,
    groundHeight: index.groundHeight,
    hasFluid: index.hasFluid,
    nNpc: index.nNpc,
    nMonster: index.nMonster,
    nBgParts: index.nBgParts,
    cells: index.cells,
    bin: binRel,
    header: headerRel,
  };
  manifestEntry({
    id: `world:${level}`,
    kind: 'world',
    path: binRel,
    bytes,
    source: packWorld !== undefined
      ? `pipeline/out/pack/ch1/${packWorld.path} (W8-PACK level)`
      : `pipeline/out/world/${index.blocks} (non-ch1 essential)`,
    meta: {
      format: 'dqbw-diorama',
      pack: packWorld !== undefined,
      header: headerRel,
      nNpc: index.nNpc,
      nMonster: index.nMonster,
      nBgParts: index.nBgParts,
    },
  });
}
const worldIndexRel = 'real/world/index.json';
{
  const body = JSON.stringify({
    $source: 'derived at sync from pipeline/out/world/_index.json (shipped subset)',
    count: Object.keys(worldSummaries).length,
    levels: worldSummaries,
  }, null, 2) + '\n';
  const bytes = await writeFileRecorded(worldIndexRel, body);
  manifestEntry({
    id: 'world_index',
    kind: 'table',
    path: worldIndexRel,
    bytes,
    source: 'derived from pipeline/out/world/_index.json',
    meta: { format: 'json', count: Object.keys(worldSummaries).length },
  });
}

// ---------------------------------------------------------------------------
// 3. Cast (pack, animation-trimmed)
// ---------------------------------------------------------------------------

const ladderModels = await syncLadders({pipelineOut});
const castEntries = [...packModels];
// The legacy pack contains only the first hero body, even though both
// target paths and face/hair pairs are present in the runtime catalog.
for (const body of ['c001','c002']) {
  const id = 'character:hero_' + body;
  if (!castEntries.some(m=>m.id===id)) castEntries.push({id,path:'characters/gra/chara/human/'+body+'/e001/e001.glb'});
}
for (const entry of castEntries) {
  if (SUPERSEDED_PACK_MODELS.has(entry.id)) {
    console.log(`cast: skipped superseded pack body ${entry.id} (role now carried by c003/e301)`);
    continue;
  }
  const target = MODEL_TARGETS.get(entry.id);
  if (target === undefined) throw new Error(`no engine target for pack model "${entry.id}"`);
  if (entry.id.startsWith('character:hero_')) {
    const path = entry.path.replace(/^characters\//, 'art/player/');
    const input = join(pipelineOut, path);
    const info = await readJson(input.replace(/\.glb$/, '.json'));
    const player = ladderModels.get(entry.id);
    const bytes = await writeFileRecorded(target, player.bytes);
    manifestEntry({
      id: entry.id, kind: 'model', path: target, bytes, source: 'pipeline/out/' + path + ' + AnimationKindAsset 130–132',
      meta: { role: 'player', format: 'glb', clips: player.clips, joints: info.checks.glb_joints },
    });
    continue;
  }
  const bytes = await copyPack(entry, target);
  manifestEntry({
    id: entry.id,
    kind: 'model',
    path: target,
    bytes,
    source: Array.isArray(entry.meta?.ownerIds)
      ? `pipeline/out/pack/ch1/${entry.path} (W10-PACK2 owner body, animation-trimmed)`
      : `pipeline/out/pack/ch1/${entry.path} (W8-PACK cast, animation-trimmed)`,
    meta: { ...entry.meta, format: 'glb', packPath: entry.path },
  });
}

// ---------------------------------------------------------------------------
// Additional actors used by the real ending sets. Self-contained GLBs,
// decoded through the same bind repair as the pack characters.
const bosses = ['monster/m502/e001','monster/m502/e002','monster/m510/e001','monster/m511/e001','monster/m508/e001', 'monster/m509/e001', 'monster/m502/e003', 'monster/m504/e001'];
for (const model of [...bosses, 'monster/m503/e001', 'human/c003/e004', 'human/c004/e001', 'human/c003/e001', 'human/c004/e002']) {
  const [kind, body, variant] = model.split('/');
  const name = `${kind === 'human' ? 'npc' : 'monster'}_${body}_${variant}`;
  const id = `character:${name}`;
  if (entries.some((entry) => entry.id === id)) continue;
  const source = `art/characters/gra/chara/${model}/${variant}.glb`;
  const path = `real/characters/${name}.glb`;
  let input = join(pipelineOut, source);
  if (bosses.includes(model)) {
    const trimmed = join(pipelineOut, 'pack', name + '.glb');
    execFileSync(join(repo, '.venv/bin/python'), ['-I', join(repo, 'pipeline/pack/glb_trim.py'), input, trimmed]);
    input = trimmed;
  }
  const bytes = await copySource(input, path);
  manifestEntry({ id, kind: 'model', path, bytes, source, meta: { format: 'glb' } });
  if (body === 'm503') {
    const seated = join(pipelineOut, 'pack', name + '_seated.glb');
    execFileSync(join(repo, '.venv/bin/python'), ['-I', join(repo, 'pipeline/pack/opening_actor.py'), input, seated]);
    const target = path.replace('.glb', '_seated.glb.gz');
    manifestEntry({ id: id + '_seated', kind: 'model', path: target, bytes: await writeFileRecorded(target,gzipSync(await readFile(seated),{level:9})),
      source, meta: { format: 'glb.gz', clips: ['cbbm_th_id0'], textures: 'lossless WebP' } });
  }
}
{
  // v2.2（Stage2-2，2026-12-14）：title/title-bg 正式改走 web-opt WebP 产物
  // （standalone-png-report alpha_exact 全真，−2.76 MiB 合计 27 张之一）。
  // copySource 的 webOptOverride 以目标路径命中 web-opt 产物；若缺产物则
  // assertWebp 快速失败（禁止把 PNG 字节写进 .webp 名下）。
  const source = 'art/textures/UI/Textures/BS_Title_Data_CH.png';
  const path = 'real/ui/title.webp';
  const bytes = await copySource(join(pipelineOut, source), path);
  assertWebp(path, bytes);
  manifestEntry({ id: 'ui:title', kind: 'texture', path, bytes, source });
  const textures = await readJson(join(pipelineOut, 'art/textures/_index.json'));
  const background = Object.values(textures.textures).find((t) => t.name === 'Title_BG_01');
  const bgPath = 'real/ui/title-bg.webp';
  const bgBytes = await copySource(join(pipelineOut, background.path), bgPath);
  assertWebp(bgPath, bgBytes);
  manifestEntry({ id: 'ui:title-bg', kind: 'texture', path: bgPath, bytes: bgBytes, source: background.path });
}

// W15 Stage 3A: original console UI sprites (9-slice) for the 8 major screens.
// pipeline/ui/export_console_ui.py (idempotent) has already written the lossless
// WebP files under outRoot/ui/console/; this block only records manifest entries
// so the engine loader and the size audit see them. Source cites the exporter
// and the origin sprite index — the pixels are A-grade original data, the
// export format is lossless WebP (no requantisation).
{
  const consoleDir = join(outRoot, 'ui', 'console');
  const indexRel = 'real/ui/console/console-sprites.json';
  let spriteIndex = null;
  try {
    spriteIndex = JSON.parse(await readFile(join(consoleDir, 'console-sprites.json'), 'utf8'));
  } catch {
    spriteIndex = null;
  }
  const rows = spriteIndex === null ? []
    : Array.isArray(spriteIndex.sprites) ? spriteIndex.sprites
      : Object.values(spriteIndex.sprites ?? {});
  if (rows.length > 0) {
    const seen = new Set();
    for (const row of rows) {
      const file = row?.file;
      if (typeof file !== 'string' || seen.has(file)) continue;
      seen.add(file);
      const path = `real/ui/console/${file}`;
      const raw = await readFile(join(consoleDir, file));
      const bytes = raw.byteLength;
      if (row.bytes !== undefined && row.bytes !== bytes) {
        throw new Error(`console sprite ${file}: index bytes ${row.bytes} != on disk ${bytes}`);
      }
      manifestEntry({
        id: `ui:console/${file.replace(/\.webp$/, '')}`,
        kind: 'texture',
        path,
        bytes,
        source: 'pipeline/ui/export_console_ui.py <- pipeline/out/art/sprites/index.json',
        meta: {
          sprite: row.name,
          category: row.category,
          pngRect: row.pngRect ?? row.png_rect,
          border: row.border,
          cssSlice: row.cssSlice,
          format: 'webp',
          lossless: true,
        },
      });
    }
    const indexBytes = await fileSize(join(consoleDir, 'console-sprites.json'));
    manifestEntry({
      id: 'ui:console-index',
      kind: 'table',
      path: indexRel,
      bytes: indexBytes,
      source: 'pipeline/ui/export_console_ui.py (dqb/console-sprites/1)',
      meta: { count: rows.length, schema: spriteIndex.schema },
    });
    console.log(`console-skins: ${rows.length} 9-slice sprites + index registered`);
  } else {
    console.log('console-skins: none found (run pipeline/ui/export_console_ui.py first)');
  }
}

await syncHeads({pipelineOut,copySource,writeFileRecorded,manifestEntry,entries});
await syncEquipment({pipelineOut,copySource,writeFileRecorded,manifestEntry,entries});
await syncWaves({pipelineOut,copySource,writeFileRecorded,manifestEntry,entries});

// ActionObject 444 -> 445. Source path IDs exceed Number precision.
// Keep the original RGBA sheets used by bullet_fire and hit_anm_fire.
// v2.2（Stage2-2）：fire_orb/fire_hit 走 web-opt WebP 产物（27 张之一）。
for (const [name,source,vfx] of [
  ['fire_orb','6969096586912276864',512],
  ['fire_hit','3531374550806971481',513],
]) {
  const texture = 'art/textures/_orphan/bd3e6c28/'+source+'.png';
  const path = 'real/vfx/'+name+'.webp';
  const bytes = await copySource(join(pipelineOut,texture),path);
  assertWebp(path, bytes);
  manifestEntry({id:'vfx:'+name, kind:'texture', path, bytes, source:texture, meta:{vfx,tilesX:4,tilesY:4}});
}

// 4. BGParts for chapter levels, furniture, workstations and travel doors
// ---------------------------------------------------------------------------

await mkdir(join(outRoot, 'bgp'), { recursive: true });
for (const [name,source] of [['fire','-813422848019067341'],['candle','-7578480476657302883']]) {
  const texture = 'art/textures/_orphan/bd3e6c28/'+source+'.png';
  // v2.2（Stage2-2）：fire 走 web-opt WebP（27 张之一）；candle <16KB 不在转换面，保持 png。
  const path = 'real/bgp/'+name+(name === 'fire' ? '.webp' : '.png');
  const bytes = await copySource(join(pipelineOut,texture),path);
  if (name === 'fire') assertWebp(path, bytes);
  manifestEntry({id:'bgp:'+name, kind:'texture', path, bytes, source:texture});
}

// W10 WebP adoption: the art pipeline exports a validated WebP variant set
// (pipeline/out/art/bgp/textures-webp/index.json, schema art/textures-webp/1,
// per-file MAE <= index.maeLimit). When present, the curated BGP textures are
// copied as .webp and every shipped part GLB's images[].uri is rewritten in the
// engine copy (the pipeline source is untouched). If the index is absent or a
// file fails validation, the PNG path is kept.
const webpIndexPath = join(pipelineOut, 'art', 'bgp', 'textures-webp', 'index.json');
let webpIndex = null;
try {
  const candidate = await readJson(webpIndexPath);
  if (candidate.schema === 'art/textures-webp/1' && candidate.rgbScope === 'all' &&
      typeof candidate.files === 'object') webpIndex = candidate;
} catch {
  webpIndex = null;
}
const webpForPng = new Map(); // textures/<sha>.png -> { uri, bytes, mode, mae }
if (webpIndex !== null) {
  const maeLimit = typeof webpIndex.maeLimit === 'number' ? webpIndex.maeLimit : 2;
  for (const [file, record] of Object.entries(webpIndex.files)) {
    if (!file.endsWith('.webp') || typeof record !== 'object' || record === null) continue;
    const mae = Math.max(Number(record.mae?.rgb ?? 0), Number(record.mae?.a ?? 0));
    if (!Number.isFinite(mae) || mae > maeLimit) continue;
    const sha = file.slice(0, -'.webp'.length);
    const source = join(pipelineOut, 'art', 'bgp', 'textures-webp', file);
    try {
      const bytes = await fileSize(source);
      webpForPng.set(`textures/${sha}.png`, { uri: `textures/${file}`, bytes, mode: record.mode, mae });
    } catch {
      // missing variant file: keep the PNG
    }
  }
}
console.log(
  webpIndex === null
    ? 'bgp: WebP variant index not present/valid → shipping PNG textures'
    : `bgp: WebP variant index ${webpForPng.size}/${Object.keys(webpIndex.files).length} validated (MAE <= ${webpIndex.maeLimit ?? 2})`,
);

const bgpParts = [];
const bgpTextureUris = new Set();
let rewrittenParts = 0;
for (const key of [...bgpKeys].sort((a, b) => a - b)) {
  const part = bgpByKey.get(key);
  if (part === undefined) throw new Error(`bgp part ${key} is not in pipeline/out/art/bgp/index.json`);
  const rel = `real/bgp/${key}.glb.gz`;
  const sourceBuffer = await readFile(join(pipelineOut, 'art', 'bgp', `${key}.glb`));
  const sourceUris = glbImageUris(sourceBuffer);
  let buffer = sourceBuffer;
  if (webpForPng.size > 0) {
    const mapping = new Map();
    for (const uri of sourceUris) {
      const variant = webpForPng.get(uri);
      if (variant !== undefined) mapping.set(uri, variant.uri);
    }
    if (mapping.size > 0) {
      buffer = rewriteGlbImageUris(sourceBuffer, mapping);
      rewrittenParts++;
    }
  }
  const bytes = await writeFileRecorded(rel, gzipSync(buffer,{level:9}));
  for (const uri of glbImageUris(buffer)) bgpTextureUris.add(uri);
  const rule = hardness.part(key);
  bgpParts.push({
    key: part.key,
    hp: rule.hp,
    footstep: hardness.partFootstep(key),
    mining: rule.mining,
    drops: rule.drops.map(({item, count}) => [item, count]),
    name: part.name,
    cell: part.cell,
    roomObject: part.roomObject,
    isRoom: part.isRoom,
    isLight: part.isLight,
    lightRadius: part.lightRadius,
    glb: rel,
    bytes,
    renderers: part.renderers,
    primitives: part.primitives,
    materials: part.materials,
    textured: part.textured === true,
    textureBytes: part.textureBytes ?? 0,
  });
}

await mkdir(join(outRoot, 'bgp', 'textures'), { recursive: true });
const bgpTextureRows = [];
let webpTextureBytes = 0;
let pngTextureBytes = 0;
let webpCount = 0;
for (const uri of [...bgpTextureUris].sort()) {
  if (!uri.startsWith('textures/')) throw new Error(`unexpected bgp image uri: ${uri}`);
  const rel = `real/bgp/${uri}`;
  const sha = uri.split('/').pop().replace(/(\.png|\.webp)$/, '');
  const pngUri = `textures/${sha}.png`;
  const pngBytes = Number(webpIndex?.files?.[`${sha}.webp`]?.pngBytes ?? 0);
  const isWebp = uri.endsWith('.webp');
  const sourcePath = isWebp
    ? join(pipelineOut, 'art', 'bgp', 'textures-webp', uri.split('/').pop())
    : join(pipelineOut, 'art', 'bgp', uri);
  const bytes = await copySource(sourcePath, rel);
  if (isWebp) {
    webpCount++;
    webpTextureBytes += bytes;
    pngTextureBytes += pngBytes;
  } else {
    pngTextureBytes += bytes;
  }
  bgpTextureRows.push({
    uri,
    bytes,
    format: isWebp ? 'webp' : 'png',
    pngUri,
    pngBytes,
    source: `pipeline/out/art/bgp/${uri}`,
  });
}
const bgpTextureBytes = bgpTextureRows.reduce((sum, row) => sum + row.bytes, 0);
console.log(
  `bgp textures: ${bgpTextureRows.length} files, ${webpCount} WebP, ` +
    `${mb(pngTextureBytes)} MiB PNG -> ${mb(bgpTextureBytes)} MiB (${mb(pngTextureBytes - bgpTextureBytes)} MiB saved; ${rewrittenParts}/${bgpParts.length} GLBs rewritten)`,
);
{
  const body = JSON.stringify({
    $source: 'pipeline/out/art/bgp/{textures,textures-webp} (transitive set of the shipped GLBs)',
    $note:
      'W10 WebP variants are used where the art pipeline validated them (MAE <= index.maeLimit); ' +
      'each GLB copy has images[].uri rewritten to textures/<sha16>.webp. `pngUri`/`pngBytes` record ' +
      'the original PNG for the size delta. The runtime resolves URIs under /assets/real/bgp/textures/.',
    format: webpCount > 0 ? 'webp' : 'png',
    count: bgpTextureRows.length,
    bytes: bgpTextureBytes,
    pngBytes: pngTextureBytes,
    savedBytes: pngTextureBytes - bgpTextureBytes,
    webpCount,
    textures: bgpTextureRows,
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded('real/bgp/textures/index.json', body);
  manifestEntry({
    id: 'bgp_textures_index',
    kind: 'table',
    path: 'real/bgp/textures/index.json',
    bytes,
    source: 'pipeline/out/art/bgp/textures-webp (W10 variant subset)',
    meta: { format: 'json', real: true, count: bgpTextureRows.length, webpCount },
  });
}
{
  const body = JSON.stringify({
    $source: 'pipeline/out/art/bgp/index.json',
    $note: 'All source BGParts including unused IDs. Models are loaded on demand.',
    sourceCount: bgpIndexSource.count,
    count: bgpParts.length,
    textureCount: bgpTextureRows.length,
    textureBytes: bgpTextureBytes,
    textureIndex: 'real/bgp/textures/index.json',
    parts: bgpParts,
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded('real/bgp/index.json', body);
  manifestEntry({
    id: 'bgp_index',
    kind: 'table',
    path: 'real/bgp/index.json',
    bytes,
    source: 'pipeline/out/art/bgp/index.json',
    meta: { format: 'json', real: true, count: bgpParts.length, sourceCount: bgpIndexSource.count },
  });
}
for (const part of bgpParts) {
  manifestEntry({
    id: `bgp:${part.key}`,
    kind: 'model',
    path: part.glb,
    bytes: part.bytes,
    source: `pipeline/out/art/bgp/${part.key}.glb`,
    meta: {
      format: 'glb.gz',
      part: part.key,
      name: part.name,
      cell: part.cell,
      roomObject: part.roomObject,
      isLight: part.isLight,
      textured: part.textured,
      materials: part.materials,
      primitives: part.primitives,
    },
  });
}
for (const row of bgpTextureRows) {
  manifestEntry({
    id: `bgp:texture:${row.uri.split('/').pop().replace(/(\.png|\.webp)$/, '')}`,
    kind: 'texture',
    path: `real/bgp/${row.uri}`,
    bytes: row.bytes,
    source: row.source,
    meta: {
      format: row.format,
      loadedBy: 'GLTFLoader (relative GLB uri)',
      partTexture: true,
      ...(row.format === 'webp' ? { pngUri: row.pngUri, pngBytes: row.pngBytes } : {}),
    },
  });
}

// ---------------------------------------------------------------------------
// 5. Atlas, icons, UI (pack)
// ---------------------------------------------------------------------------

const atlas = packSeed.get('block_atlas');
if (atlas === undefined) throw new Error('pack has no block_atlas texture');
{
  // W16: lossless WebP variant (art/textures-webp/block_atlas.webp, MAE 0.0,
  // 1 845 860 -> 1 175 490 B) keeps the same tile grid and trims 0.64 MiB from
  // the cold boot payload without a visual change.
  const webpSource = join(pipelineOut, 'art', 'textures-webp', 'block_atlas.webp');
  const target = 'real/blocks/atlas.webp';
  const bytes = await copySource(webpSource, target);
  manifestEntry({
    id: 'block_atlas',
    kind: 'texture',
    path: target,
    bytes,
    source: 'pipeline/out/art/textures-webp/block_atlas.webp (W16 lossless WebP atlas)',
    meta: { ...atlas.meta, format: 'webp', lossless: true, mae: 0 },
  });
}

const iconTextures = packTextures.filter((entry) => entry.id.startsWith('icon:'));
const shippedIconIds = new Set(iconTextures.map((entry) => Number(entry.id.slice('icon:'.length))));
for (const entry of iconTextures) {
  const iconId = entry.id.slice('icon:'.length);
  const target = `real/icons/${iconId}.png`;
  const bytes = await copyPack(entry, target);
  manifestEntry({
    id: entry.id,
    kind: 'texture',
    path: target,
    bytes,
    source: `pipeline/out/pack/ch1/${entry.path} (W8-PACK ch1 icon subset)`,
    meta: { ...entry.meta, format: 'png', icon: Number(iconId), loadedBy: 'HUD sprites (direct URL)' },
  });
}

// W9 icon closure: the pack's 127-icon set left blank hotbar slots for the
// water family (water / hot-water crystal were reported blank in the W8 build)
// and for a few starter/recipe/quest-reward items. The closure = every chapter's
// NewGame start items, the room starter kit, chapter-1 craftable recipe
// products/materials, the chapter 1-4 quest rewards, fluid block items (the
// liquid blocks the player can hold after digging) and items named water/水/湯.
// Missing PNGs come from the extracted art set (read-only). It is NOT every
// block item: the remaining placeable furniture icons stream with the full set.
const iconByItem = new Map();
for (const row of iconIndex.items) {
  if (typeof row.item === 'number' && typeof row.icon === 'number') iconByItem.set(row.item, row.icon);
}
const iconNeed = new Set();
for (const stageRow of runtimeStages.stages) {
  for (const start of stageRow.startItems ?? []) iconNeed.add(start.item);
}
iconNeed.add(packRooms.starterKit?.shellItem ?? 0);
for (const room of packRooms.rooms ?? []) {
  for (const object of room.objects ?? []) {
    for (const blockId of object.blocks ?? []) {
      const block = packItems.items.find((item) => item.block === blockId);
      if (block !== undefined) iconNeed.add(block.id);
    }
  }
}
for (const recipe of packRecipes.recipes ?? []) {
  // stages column: [chapter1, chapter2, chapter3, chapter4]; 0 = craftable there.
  if ((recipe.stages ?? [])[0] !== 0) continue;
  iconNeed.add(recipe.item);
  for (const material of recipe.materials ?? []) {
    iconNeed.add(Array.isArray(material) ? material[0] : material.item);
  }
}
for (const quest of runtimeQuests.quests) {
  if (quest.stage >= 1 && quest.stage <= 4 && quest.rewardItem > 0) iconNeed.add(quest.rewardItem);
}
const packBlocks = await readJson(join(packDir, 'tables', 'blocks.json'));
for (const block of packBlocks.blocks ?? []) {
  if (block.fluid === true && block.itemId > 0) iconNeed.add(block.itemId);
}
for (const item of packItems.items) {
  const ja = item.name?.ja ?? '';
  const en = item.name?.en ?? '';
  if (/水|湯/.test(ja) || /water/i.test(en)) iconNeed.add(item.id);
}
const closureIconIds = [];
for (const item of iconNeed) {
  const icon = iconByItem.get(item);
  if (icon !== undefined && !shippedIconIds.has(icon)) {
    shippedIconIds.add(icon);
    closureIconIds.push(icon);
  }
}
let closureIconBytes = 0;
for (const icon of closureIconIds.sort((a, b) => a - b)) {
  const source = join(pipelineOut, 'art', 'icons', `${icon}.png`);
  const target = `real/icons/${icon}.png`;
  const bytes = await copySource(source, target);
  closureIconBytes += bytes;
  manifestEntry({
    id: `icon:${icon}`,
    kind: 'texture',
    path: target,
    bytes,
    source: 'pipeline/out/art/icons (W9 icon closure: block/starter/recipe/reward items)',
    meta: { format: 'png', icon, loadedBy: 'HUD + inventory screen (direct URL)', closure: true },
  });
}
console.log(
  `icon closure: ${closureIconIds.length} extra PNGs, ${mb(closureIconBytes)} MiB ` +
    `(${shippedIconIds.size} icons shipped in total)`,
);

// The chapter pack contains an obsolete three-screen subset. Use the complete
// authored UI trees and record each sprite so production pruning retains it.
const { syncUiAssets } = await import('./sync-ui-assets.mjs');
entries = await syncUiAssets(entries);

// ---------------------------------------------------------------------------
// 6. Full clHCA catalog, including the codec probe
// ---------------------------------------------------------------------------

await mkdir(join(outRoot, 'audio'), { recursive: true });
const audioStems = [];
const probeStem = 'se_148';
// DQB_AUDIO_PROFILE=opus-only|dual (default opus-only since v2.3, 用户拍板) —
// docs/13 §4.3/§5.3. opus-only drops the .m4a AAC mirrors from the manifest and
// from real/audio/index.json (streams keep aac:''/aacBytes:0 so parseAudioIndex
// still resolves them and otherCodec() reports no mirror to retry). iOS Safari
// cannot decode Ogg Opus (contract/av/PLAYBACK.md §9): an opus-only build is
// silent there, so any iOS-capable build must pass DQB_AUDIO_PROFILE=dual to
// BOTH this script and `npm run build`.
const audioProfile = process.env.DQB_AUDIO_PROFILE ?? 'opus-only';
if (audioProfile !== 'dual' && audioProfile !== 'opus-only') {
  throw new Error('DQB_AUDIO_PROFILE must be "dual" or "opus-only": ' + audioProfile);
}
const emitMirror = audioProfile !== 'opus-only';
for (const stream of avAudioIndex.streams) {
  const stem = stream.path.split('/').pop().replace(/\.opus$/, '');
  const mirror = aacStreamByPath.get(stream.path);
  if (stream.decoder !== 'clHCA' || mirror?.sha256 !== stream.sha256 || !mirror?.aacSha256) {
    throw new Error('Audio requires the verified dual encode from pipeline/av/extract_audio.py: ' + stem);
  }
  const opusRel = `real/audio/${stem}.opus`;
  const m4aRel = `real/audio/${stem}.m4a`;
  const opusBytes = await copySource(join(pipelineOut, 'av', 'audio', `${stem}.opus`), opusRel);
  const m4aBytes = emitMirror
    ? await copySource(join(pipelineOut, 'av', 'audio-aac', `${stem}.m4a`), m4aRel)
    : 0;
  const { opus } = audioStreamFor(stem);
  audioStems.push(stem);
  manifestEntry({
    id: `audio:${stem}`,
    kind: 'audio',
    path: opusRel,
    bytes: opusBytes,
    source: `pipeline/out/av/audio/${stem}.opus (on demand)`,
    meta: {
      format: 'opus',
      ...(emitMirror ? { codecFallback: m4aRel, codecFallbackBytes: m4aBytes } : {}),
      selection: stream.bank,
      durationMs: opus.durationMs,
    },
  });
  if (!emitMirror) continue; // opus-only: no audio:<stem>_m4a mirror entry
  manifestEntry({
    id: `audio:${stem}_m4a`,
    kind: 'audio',
    path: m4aRel,
    bytes: m4aBytes,
    source: `pipeline/out/av/audio-aac/${stem}.m4a (on demand mirror)`,
    meta: { format: 'm4a', codecPrimary: opusRel, mirror: true },
  });
}

// Generated audio index: only the shipped cues (missing cue_map streams are
// reported by the runtime as "staying silent" / missingStreams, never fatal).
const streams = {};
let audioBytes = 0;
for (const stem of audioStems) {
  const { path, opus, aac } = audioStreamFor(stem);
  const entry = {
    bank: opus.bank,
    streamIndex: opus.streamIndex,
    cueName: cueNameByFile.get(path) ?? null,
    durationMs: opus.durationMs,
    channels: opus.channels,
    sampleRate: opus.sampleRate,
    loop: opus.loopStart != null || opus.loopEnd != null ? true : null,
    opus: `${stem}.opus`,
    opusBytes: opus.bytes,
    // opus-only keeps the `aac` key as '' so parseAudioIndex still resolves the
    // stream and otherCodec() finds no mirror to retry (codec.ts:24).
    aac: emitMirror ? `${stem}.m4a` : '',
    aacBytes: emitMirror ? aac.aacBytes : 0,
  };
  streams[path] = entry;
  audioBytes += entry.opusBytes + entry.aacBytes;
}
{
  const { opus } = audioStreamFor(probeStem);
  const probe = {
    opus: `${probeStem}.opus`,
    aac: emitMirror ? `${probeStem}.m4a` : '',
    bytes: opus.bytes,
    durationMs: opus.durationMs,
  };
  const body = JSON.stringify({
    $source: 'derived from pipeline/out/av/{cue_map.json,audio/_index.json,audio-aac/_index.json}',
    $note:
      'Streams are keyed by the cue_map `file` (av/audio/<stem>.opus); `opus`/`aac` are file names under ' +
      'real/audio/. ' + (emitMirror
        ? 'Full on-demand catalog with two encodings for each stream.'
        : 'DQB_AUDIO_PROFILE=opus-only: single encoding; `aac` is "" and no .m4a mirror is shipped ' +
          '(iOS Safari cannot decode Ogg Opus and is silent there — contract/av/PLAYBACK.md §9).'),
    schema: 'dqb-audio-index/1',
    decoder: 'clHCA',
    base: 'real/audio/',
    selection: {
      bgm: 'Full 60-stream music and event bank',
      se: 'Full 642-stream sound effect bank',
      probe: 'se_148 (354 B, spec §9)',
    },
    ...(emitMirror ? {
      codecFallback: {
        preferred: 'opus',
        fallback: 'aac',
        detectionMime: 'audio/ogg; codecs=opus',
        opusExtension: '.opus',
        aacExtension: '.m4a',
      },
    } : {}),
    probe,
    count: Object.keys(streams).length,
    bytes: audioBytes,
    streams,
  }, null, 0) + '\n';
  const bytes = await writeFileRecorded('real/audio/index.json', body);
  manifestEntry({
    id: 'audio_index',
    kind: 'table',
    path: 'real/audio/index.json',
    bytes,
    source: 'derived from pipeline/out/av/{audio,audio-aac}/_index.json (shipped subset)',
    meta: { format: 'json', real: true, count: Object.keys(streams).length, bytes: audioBytes },
  });
}

// ---------------------------------------------------------------------------
// 7. Manifest + receipts
// ---------------------------------------------------------------------------

// Generate player hints only after proving the actual synced material chains.
{
  const path = 'real/tables/guide.json';
  const body = execFileSync(process.execPath, [join(engine,'scripts/audit-progression.mjs'),'--guide'], {encoding:'utf8'});
  const count = Object.keys(JSON.parse(body).quests).length;
  if (count !== 146) throw new Error('Incomplete progression guide: ' + count);
  const bytes = await writeFileRecorded(path,body);
  manifestEntry({id:'guide',kind:'table',path,bytes,source:'scripts/audit-progression.mjs',meta:{count}});
}

// Keep full text sidecars for offline audits. Only the compressed versions
// of these registry-loaded tables are shipped and counted in the catalog.
for (const entry of entries) {
  if (!['quests_all','items','blocks','actor_dialogue','chapter_scenes','content_index','biomes','biomemaps','stages_all','rooms','recipes'].includes(entry.id)) continue;
  const raw = await readFile(join(outRoot,diskRel(entry.path)));
  entry.path += '.gz';
  entry.bytes = await writeFileRecorded(entry.path, gzipSync(raw,{level:9}));
  entry.meta = {...entry.meta,enginePath:entry.path,format:'json.gz'};
}
const {compressFieldCast}=await import('./compress-field-cast.mjs');
compressFieldCast(entries);
// Stage 4B web-opt 收口（docs/13 §5.4）：compressFieldCast 会把部分 model 条目
// 从 .glb 改名/重打包成 .glb.gz，最终路径在改名后才确定，写入处的覆盖无法命中。
// 这里在全部写入与改名完成后，凡 web-opt 缓存有同名产物的条目按产物字节收口，
// 保证落盘与门禁产物逐字节一致、gzip 帧可复现（也顺带修正 written 统计）。
for (const entry of entries) {
  const override = await webOptOverride(entry.path);
  if (override === null) continue;
  await writeFile(join(outRoot, diskRel(entry.path)), override);
  entry.bytes = override.byteLength;
  const record = written.find((item) => item.path === entry.path || item.path === entry.path.replace(/\.gz$/, ''));
  if (record !== undefined) { record.path = entry.path; record.bytes = override.byteLength; }
}
entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
const catalog = JSON.stringify(entries) + '\n';
await writeFile(join(outRoot, 'manifest.json'), catalog);
await writeFile(join(outRoot, 'manifest.json.gz'), gzipSync(catalog,{level:9}));
const manifestBytes = await fileSize(join(outRoot, 'manifest.json'));
const payloadBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
const writtenBytes = written.reduce((sum, item) => sum + item.bytes, 0);

const categories = {};
for (const entry of entries) {
  const category = entry.meta?.partTexture
    ? 'bgp-textures'
    : entry.kind === 'model' && entry.id.startsWith('bgp:')
      ? 'bgp-models'
      : entry.meta?.icon !== undefined || entry.id.startsWith('icon:')
        ? 'icons'
        : entry.kind === 'texture' && entry.id.startsWith('ui:sprites')
          ? 'ui-sprites'
          : entry.kind;
  const row = categories[category] ?? { entries: 0, bytes: 0 };
  row.entries++;
  row.bytes += entry.bytes;
  categories[category] = row;
}

console.log('W8 pack-based real asset subset written under engine/public/assets/real/\n');
console.log('category        entries        bytes        MiB');
for (const [name, row] of Object.entries(categories).sort((a, b) => b[1].bytes - a[1].bytes)) {
  console.log(`${name.padEnd(15)} ${String(row.entries).padStart(6)} ${String(row.bytes).padStart(12)} ${mb(row.bytes).padStart(10)}`);
}
console.log('-'.repeat(48));
console.log(`manifest: ${String(entries.length).padStart(6)} entries ${String(payloadBytes).padStart(12)} ${mb(payloadBytes).padStart(10)}  (manifest.json ${manifestBytes} B)`);
console.log(`written files incl. header sidecars: ${written.length} / ${mb(writtenBytes)} MiB`);
console.log(`levels: ${shippedLevels.length} (${packLevels.length} pack ch1 + ${EXTRA_LEVELS.length} start/QA + ${islandLevels.length} island stamps, deduped)`);
console.log(`cast: ${packModels.length - SUPERSEDED_PACK_MODELS.size} trimmed GLBs, ${mb(entries.filter((e) => e.kind === 'model' && e.id.startsWith('character:')).reduce((s, e) => s + e.bytes, 0))} MiB`);
console.log(`bgp: ${bgpParts.length}/${bgpIndexSource.count} parts, ${mb(bgpParts.reduce((s, p) => s + p.bytes, 0))} MiB GLB + ${mb(bgpTextureBytes)} MiB textures (${bgpTextureRows.length} files, ${webpCount} WebP)`);
console.log(`audio: ${audioStems.length} cues x ${emitMirror ? `opus+aac = ${audioStems.length * 2}` : `opus-only = ${audioStems.length}`} files, ${mb(audioBytes)} MiB (index bytes)`);
console.log(`icons: ${iconTextures.length} PNG subset, full index ${iconIndex.items.length} item rows`);

const diskBytes = await directoryBytes(outRoot);
const unreferenced = Math.max(0, diskBytes - writtenBytes);
console.log('');
console.log(`referenced on disk (this run): ${writtenBytes} B = ${mb(writtenBytes)} MiB`);
console.log(`real/ directory total: ${diskBytes} B = ${mb(diskBytes)} MiB (${mb(unreferenced)} MiB left over from earlier syncs; not deleted, not loaded)`);

// Budget gate (W10): the manifest is the lazy catalog, not the boot payload.
// W10-PACK2 added 7 owner bodies (~10.03 MiB); W11-PACK3 adds 9 chapter BGM
// cues (20.01 MiB), 2 bodies (2.44 MiB) and the pub03_1 BGP parts (~0.16 MiB).
// spec/pack.md §W11 states the engine cap moves 58 -> 64 because the *pack*
// payload is 61.62 MiB — but the engine catalog also carries the 56-part
// boot-level BGP set (~6.2 MiB) that the pack does not ship, so the measured
// engine payload is 66.91 MiB. The declared cap is 68 MiB (honest gate; a
// growth past it is a bug). The real first-play gate stays the boot fetched
// bytes (measured <=12 MB, unchanged because none of these assets are placed
// on the tutorial boot).
// W16: +31 gameplay SE cues (block hit/break, locate, slash, warp, footstep)
// add 0.48 MiB; the cap moves 68 -> 69 (same rule: a growth past it is a bug).
// W18: all offline chapter maps, placeable art and ending sets. Cold ch1
// stays separately constrained to 6 MiB / 120 requests.
// W20 lazy equipment has a separate allowance. Do not loosen the base or cold gates.
const gearBytes = entries.filter(e=>e.id.startsWith('equipment:')).reduce((s,e)=>s+e.bytes,0);
if (gearBytes > 48*MiB || payloadBytes-gearBytes > 308*MiB) {
  throw new Error(`Catalog over budget: base ${mb(payloadBytes-gearBytes)}/308 MiB, equipment ${mb(gearBytes)}/48 MiB`);
}
if (packDistribution.totalBytes <= 0) throw new Error('pack distribution is empty');

console.log('');
console.log('wave-7 baseline (README-WAVE7 §6): 395 entries / 105.44 MiB sync payload / 117.74 MiB on disk (then)');
console.log(`wave-8 manifest payload: ${entries.length} entries / ${mb(payloadBytes)} MiB (${payloadBytes} B)`);
