// Wave 7 receipt: sizes of the synced chapter tables + start levels.
// Run: cd engine && node scripts/inspect-wave7-sizes.mjs
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const root = join(engine, 'public', 'assets', 'real');

const tables = ['stages_all.json', 'quests_all.json', 'content_index.json', 'chapters.json'];
let tableBytes = 0;
console.log('runtime chapter tables:');
for (const name of tables) {
  const bytes = (await stat(join(root, 'tables', name))).size;
  tableBytes += bytes;
  console.log(`  ${String(bytes).padStart(7)}  real/tables/${name}`);
}
console.log(`  ${String(tableBytes).padStart(7)}  subtotal (${(tableBytes / 1024 / 1024).toFixed(2)} MiB)`);

const levels = [
  'stage01_01_tutorial01',
  'stage02_01_startpoint',
  'stage03_01_startpoint',
  'stage04_01_startpoint',
];
console.log('wave-7 start levels:');
let levelBytes = 0;
for (const name of levels) {
  const bin = (await stat(join(root, 'world', `${name}.blocks.bin`))).size;
  const header = (await stat(join(root, 'world', `${name}.header.json`))).size;
  levelBytes += bin + header;
  console.log(`  ${String(bin + header).padStart(7)}  ${name} (bin ${bin} + header ${header})`);
}
console.log(`  ${String(levelBytes).padStart(7)}  subtotal (${(levelBytes / 1024).toFixed(0)} KB)`);

const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
const payload = manifest.reduce((sum, entry) => sum + (typeof entry.bytes === 'number' ? entry.bytes : 0), 0);
console.log(`manifest: ${manifest.length} entries, ${payload} bytes (${(payload / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`new chapter ids: ${manifest.filter((entry) => ['stages_all', 'quests_all', 'content_index', 'chapters'].includes(entry.id)).map((entry) => `${entry.id}=${entry.bytes}`).join(' ')}`);
