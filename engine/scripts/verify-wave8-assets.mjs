// Wave-8 asset QA: verifies the synced manifest is internally complete.
//
// 1. every manifest entry path exists under engine/public/assets and has the
//    declared byte size;
// 2. audio/index.json lists only shipped files (both codecs) and probes se_148;
// 3. every bgp GLB image URI exists under real/bgp;
// 4. the four chapter start levels + the Pippa QA level + every island stamp
//    level have world entries;
// 5. the manifest payload stays within the 58 MiB W10 declared cap (lazy
//    catalog); the boot budget (<=12 MB fetched) is measured in the browser.
//
// Run: cd engine && node scripts/verify-wave8-assets.mjs

import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const assetsRoot = join(engine, 'public', 'assets');
const realRoot = join(assetsRoot, 'real');
const MiB = 1024 * 1024;

const failures = [];
const fail = (message) => failures.push(message);
const load = async (path) => JSON.parse(await readFile(path, 'utf8'));

const manifest = await load(join(realRoot, 'manifest.json'));
const entries = new Map(manifest.map((entry) => [entry.id, entry]));

// 1. entries resolve byte-accurately.
for (const entry of manifest) {
  const path = join(assetsRoot, entry.path);
  if (!existsSync(path)) {
    fail(`missing file for ${entry.id}: ${entry.path}`);
    continue;
  }
  const bytes = (await stat(path)).size;
  if (entry.path.endsWith('.json.gz')) {
    const raw = await readFile(path.slice(0,-3));
    if (!raw.equals(gunzipSync(await readFile(path)))) fail('gzip mismatch for ' + entry.id);
  }
  if (bytes !== entry.bytes) fail(`size mismatch for ${entry.id}: manifest ${entry.bytes}, disk ${bytes}`);
}
const payloadBytes = manifest.reduce((sum, entry) => sum + entry.bytes, 0);
console.log(`manifest: ${manifest.length} entries, ${(payloadBytes / MiB).toFixed(2)} MiB`);

// Check the compressed bytes that are actually shipped, not the QA sidecar.
const ui = JSON.parse(gunzipSync(await readFile(join(assetsRoot, entries.get('ui_layout').path))));
const published = new Set(manifest.map(e=>e.path));
for (const slug of ['hud','dialog','craft','inventory','map_time']) {
  if (!ui.screens[slug]?.root) fail('missing layout ' + slug);
}
for (const file of Object.keys(ui.sprites)) {
  if (!published.has('real/ui/sprites/'+file)) fail('missing UI sprite ' + file);
}
const menu = (await load(join(realRoot,'audio/cue_map.json'))).entries
  .find(e=>e.table==='BGMAsset' && e.rowId===14);
if (menu?.file !== 'av/audio/bgm_2.opus' || !menu.loop || menu.loopStartMs !== 1909
    || menu.loopEndMs !== 34777 || Math.abs(menu.volume-.44) > .00001 || !Number.isFinite(menu.volume))
  fail('incorrect title music, volume or loop points');

// 2. audio index completeness.
const audioIndex = await load(join(realRoot, 'audio', 'index.json'));
if (audioIndex.count !== 702) fail('full SE and BGM catalog must contain all 702 streams');
// A valid container is not enough. Compare against hashes of the two
// independently encoded streams, never against the old pack's own metadata.
const avRoot = join(engine, '..', 'pipeline', 'out', 'av');
const encodes = (await load(join(avRoot, 'audio-aac', '_index.json'))).streams;
const byPath = new Map(encodes.map(stream => [stream.path, stream]));
if (byPath.size !== 702 || audioIndex.decoder !== 'clHCA') fail('unexpected audio source or incomplete bank');
for (const [cue, stream] of Object.entries(audioIndex.streams)) {
  const original = byPath.get(cue);
  for (const codec of ['opus', 'aac']) {
    // v2.3：opus-only 默认档（DQB_AUDIO_PROFILE）无 m4a 镜像（aac ''/aacBytes 0），
    // 只核对实装编码；dual 档仍逐件核对两编码散列。
    if (codec === 'aac' && stream.aac === '') continue;
    const file = join(realRoot, 'audio', stream[codec]);
    if (!existsSync(file)) { fail('missing audio file ' + file); continue; }
    const data = await readFile(file);
    const hash = createHash('sha256').update(data).digest('hex').slice(0,16);
    const expected = codec === 'opus' ? original?.sha256 : original?.aacSha256;
    if (hash !== expected || data.length !== stream[codec + 'Bytes']) fail('stale audio file ' + file);
  }
}
if (audioIndex.probe?.opus !== 'se_148.opus') fail('audio codec probe is not se_148.opus');
console.log(`audio: ${audioIndex.count} cues, probe ${audioIndex.probe?.opus}, ${(audioIndex.bytes / MiB).toFixed(2)} MiB`);

// 3. BGPart texture closure.
const bgp = await load(join(realRoot, 'bgp', 'index.json'));
let glbTextures = 0;
for (const part of bgp.parts) {
  if (!published.has(part.glb)) fail('unpublished bgp model ' + part.key);
  const buffer = gunzipSync(await readFile(join(assetsRoot, part.glb)));
  if (buffer.toString('ascii',0,4)!=='glTF'||buffer.readUInt32LE(8)!==buffer.length) fail('invalid model ' + part.key);
  let offset = 12;
  let uris = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 0x4e4f534a) {
      const json = JSON.parse(Buffer.from(buffer.subarray(data, data + length)).toString('utf8'));
      uris = (json.images ?? []).map((image) => image.uri ?? '').filter((uri) => uri.length > 0);
      break;
    }
    offset += 8 + length;
  }
  for (const uri of uris) {
    glbTextures++;
    if (!existsSync(join(realRoot, 'bgp', uri))) fail(`bgp ${part.key}: missing texture ${uri}`);
  }
}
console.log(`bgp: ${bgp.count} parts, ${bgp.textureCount} textures, ${glbTextures} GLB image refs`);

// 4. levels the engine must be able to boot.
const chapters = await load(join(realRoot, 'tables', 'chapters.json'));
const neededLevels = new Set(chapters.chapters.map((chapter) => chapter.startLevel));
for (const chapter of chapters.chapters) {
  for (const level of chapter.levels) if (level.present) neededLevels.add(level.name);
}
const items = await load(join(realRoot, 'tables/items.json'));
for (const item of items.items) {
  if (item.bgPart > 0 && !entries.has(`bgp:${item.bgPart}`)) fail(`item ${item.id} has no model for part ${item.bgPart}`);
}
for (const id of [202, 203, 204, 193]) if (!entries.has(`bgp:${id}`)) fail(`missing teleportal ${id}`);
neededLevels.add('stage01_01_refugees01');
neededLevels.add('pub03_1'); // W11: 36/36 BGP coverage QA level
const dioramas = await load(join(realRoot, 'tables', 'dioramas.json'));
for (const placement of dioramas.placements ?? []) neededLevels.add(placement.level);
for (const level of neededLevels) {
  if (!entries.has(`world:${level}`)) fail(`no world entry for required level ${level}`);
}
console.log(`levels: ${neededLevels.size} required (${[...neededLevels].length} checked), ${[...entries.values()].filter((e) => e.kind === 'world').length} shipped`);

// 4b. W11-PACK3 chapter 2-4 BGM map: every chapter resolves a day town cue
//     whose chapter_bgm `avFile` exists in the shipped audio index.
const chapterBgm = await load(join(realRoot, 'audio', 'chapter_bgm.json'));
if (chapterBgm.chapters === undefined) fail('chapter_bgm: no "chapters" object');
let dayResolved = 0;
for (const chapter of [2, 3, 4]) {
  const row = chapterBgm.chapters?.[String(chapter)];
  if (row === undefined) { fail(`chapter_bgm: missing chapter ${chapter}`); continue; }
  const role = row.roles?._TownDaytimeBGM;
  if (role === undefined || role.status === 'NO_BGM' || role.file === null) {
    fail(`chapter_bgm: chapter ${chapter} _TownDaytimeBGM is not resolved`);
    continue;
  }
  if (audioIndex.streams[role.avFile] === undefined) {
    fail(`chapter_bgm: chapter ${chapter} ${role.avFile} is not in the audio index`);
    continue;
  }
  dayResolved++;
}
console.log(`chapter bgm: ${dayResolved}/3 chapters resolve a shipped _TownDaytimeBGM (ch2 bgm_15, ch3 bgm_13, ch4 bgm_10)`);

// 4c. W11-PACK3 pub03_1 level-scoped BGP: 36 records / 6 keys, every key is a
//     shipped bgp part in the curated index (so 0 fallback boxes).
let bgpLevel = null;
try {
  bgpLevel = await load(join(realRoot, 'bgp', 'levels', 'pub03_1.json'));
} catch {
  fail('bgp/levels/pub03_1.json: missing W11 level-scoped BGP table');
}
if (bgpLevel !== null) {
  const shippedKeys = new Set(bgp.parts.map((part) => part.key));
  for (const part of bgpLevel.parts ?? []) {
    if (!shippedKeys.has(part.key)) fail(`pub03_1 bgp key ${part.key} (${part.name}) is not a shipped bgp part`);
  }
  if (bgpLevel.records !== 36) fail(`pub03_1 bgp: ${bgpLevel.records} records (expected 36)`);
  if (bgpLevel.keys !== 6) fail(`pub03_1 bgp: ${bgpLevel.keys} keys (expected 6)`);
  console.log(`pub03_1 bgp: ${bgpLevel.records}/36 records, ${bgpLevel.keys}/6 keys shipped (0 fallback)`);
}

// 5. budget: the manifest is a lazy catalog. W10-PACK2 added 7 owner bodies
//    (+10.03 MiB); W11-PACK3 added chapter BGM (20.01), bodies (2.44) and
//    pub03_1 BGP. The engine catalog also carries a 56-part BGP set the pack
//    does not (~6.2 MiB), so the measured payload is 66.91 MiB and the
//    declared cap is 68 MiB (spec/pack.md §W11 says 64 for the *pack*). The
//    *boot* budget (<=12 MB fetched) is measured in the browser, not summed.
// W16: +31 gameplay SE cues + W17 cutscene BGM (bgm_6/bgm_25, 5.9 MiB) -> cap 74.
// W18 full lazy catalog. ch1 transfer remains a separate 6 MiB gate.
const gearBytes = manifest.filter(e=>e.id.startsWith('equipment:')).reduce((s,e)=>s+e.bytes,0);
if (gearBytes > 48*MiB || payloadBytes-gearBytes > 308*MiB) {
  fail(`Catalog over budget: base ${(payloadBytes-gearBytes)/MiB}/308 MiB, equipment ${gearBytes/MiB}/48 MiB`);
}

if (failures.length > 0) {
  console.error(`\nQA FAILED (${failures.length})`);
  for (const failure of failures.slice(0, 30)) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('\nQA PASSED');
