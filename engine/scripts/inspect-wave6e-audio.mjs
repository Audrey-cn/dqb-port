// Reports the candidate audio curation for wave 6-E (sizes per codec).
// Run: cd engine && node scripts/inspect-wave6e-audio.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const av = join(repo, 'pipeline', 'out', 'av');

// Mirrors the list in scripts/sync-real-assets.mjs.
const SE_CUES = [
  'se_kettei', 'se_error', 'se_windowopen', 'se_inventory', 'se_cursor', 'se_camerachange',
  'se_locate_block', 'se_locate_error', 'se_locate_fire', 'se_locate_grass', 'se_locate_door',
  'se_locate_correct', 'se_locate_repel',
  'se_hit_soil', 'se_hit_stone', 'se_hit_sand', 'se_hit_metal', 'se_hit_wood',
  'se_break_soil', 'se_break_stone', 'se_break_sand', 'se_break_metal', 'se_break_wood',
  'se_break_pot', 'se_break_barrel', 'se_break_grass',
  'se_door_open', 'se_cage_open', 'se_gate_open', 'se_switch',
  'se_Item', 'se_item_pickup', 'se_jump', 'se_fall_dmg',
  'se_craft_tonkachi', 'se_craft_hammer', 'se_craft_knead', 'se_craft_mill',
  'se_craft_sieve', 'se_craft_shovel', 'se_craft_plane',
  'se_blueprint_on', 'se_blueprint_cancel', 'se_blueprint_complete',
  'se_slash', 'se_blow', 'se_slash_hit_S', 'se_slash_hit_L',
  'se_fire_loop', 'se_water_loop',
];

const cueMap = JSON.parse(await readFile(join(av, 'cue_map.json'), 'utf8'));
const aac = JSON.parse(await readFile(join(av, 'audio-aac', '_index.json'), 'utf8'));
const streams = aac.streams;
const byPath = new Map(streams.map((s) => [s.path, s]));
const byCue = new Map();
for (const entry of cueMap.entries) {
  if (entry.cueName === null) continue;
  if (!byCue.has(entry.cueName)) byCue.set(entry.cueName, entry);
}

const chosen = new Map(); // source path -> stream row
function addFile(file, why) {
  if (typeof file !== 'string' || file.length === 0) return;
  const row = byPath.get(file);
  if (row === undefined) { console.log(`stream file not in index: ${file}`); return; }
  chosen.set(file, row);
}

// BGM: the unique BGM files of stage binding rows 1..4 (chapters 1-4).
for (const binding of cueMap.stageBgmBindings.filter((b) => b.rowId >= 1 && b.rowId <= 4)) {
  for (const target of Object.values(binding.bindings)) {
    if (target.bgmId === 0 || target.file === null) continue;
    addFile(target.file, 'bgm binding');
  }
}
// ME: all 12 one-shots.
for (const entry of cueMap.entries.filter((e) => e.table === 'MEAsset')) {
  addFile(entry.file, 'me');
  for (const variant of entry.variants ?? []) addFile(variant.file, 'me variant');
}
// Footsteps: every role/material row and its select-mode variants.
for (const entry of cueMap.entries.filter((e) => e.table === 'FootstepsAsset')) {
  addFile(entry.file, 'footstep');
  for (const variant of entry.variants ?? []) addFile(variant.file, 'footstep variant');
}
// SE list.
for (const cue of SE_CUES) {
  const entry = byCue.get(cue);
  if (entry === undefined) { console.log(`unresolved SE cue: ${cue}`); continue; }
  addFile(entry.file, `se:${cue}`);
  for (const variant of entry.variants ?? []) addFile(variant.file, 'se variant');
}
// Codec probe (spec §9: se_148 is the smallest cue).
addFile('av/audio/se_148.opus', 'probe');

let opus = 0;
let aacBytes = 0;
const rows = [...chosen.values()];
for (const row of rows) {
  opus += row.bytes;
  aacBytes += row.aacBytes;
}
const byBank = {};
for (const row of rows) byBank[row.bank] = (byBank[row.bank] ?? 0) + 1;
console.log(`streams: ${rows.length} (${JSON.stringify(byBank)})`);
for (const row of rows.filter((r) => r.bank === 'bgm')) {
  console.log(`  ${row.path} ${row.bytes} -> ${row.aacPath} ${row.aacBytes} (${row.durationMs} ms)`);
}
console.log(`opus bytes: ${opus} (${(opus / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`aac bytes:  ${aacBytes} (${(aacBytes / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`total audio: ${(opus + aacBytes) / 1024 / 1024} MiB`);
console.log(`unique SE cues requested: ${SE_CUES.length}`);
