// Lists files under engine/public/assets/real that the current sync did not
// write (stale from earlier runs). Read-only.
// Run: cd engine && node scripts/inspect-wave6e-stale.mjs

import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const root = join(engine, 'public', 'assets', 'real');
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
const known = new Set(['manifest.json']);
for (const entry of manifest) {
  if (typeof entry.path === 'string' && entry.path.startsWith('real/')) {
    known.add(entry.path.replace(/^real\//, ''));
    if (typeof entry.meta?.codecFallback === 'string') {
      known.add(entry.meta.codecFallback.replace(/^real\//, ''));
    }
    if (typeof entry.meta?.table === 'string') known.add(entry.meta.table.replace(/^real\//, ''));
    if (typeof entry.meta?.textureIndex === 'string') known.add(entry.meta.textureIndex.replace(/^real\//, ''));
    if (typeof entry.meta?.header === 'string') known.add(entry.meta.header.replace(/^real\//, ''));
    if (typeof entry.meta?.sidecar === 'string') known.add(entry.meta.sidecar.replace(/^real\//, ''));
  }
}
known.add('characters/index.json');

const found = [];
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else found.push(relative(root, path).split('\\').join('/'));
  }
}
await walk(root);

// Index files list the files they own (icons/sprites/bgp textures).
const owned = new Set(known);
const indexes = [
  ['icons/index.json', (d) => d.icons.map(String)],
  ['bgp/textures/index.json', (d) => d.textures.map((t) => `bgp/${t.uri}`)],
  ['audio/index.json', (d) => Object.values(d.streams).flatMap((s) => [`audio/${s.opus}`, `audio/${s.aac}`])],
];
for (const [file, pick] of indexes) {
  try {
    const data = JSON.parse(await readFile(join(root, file), 'utf8'));
    const paths = pick(data);
    if (file === 'icons/index.json') {
      // "art/icons/<icon>.png" -> local "icons/<icon>.png".
      for (const path of paths) {
        const icon = String(path).replace(/^art\/icons\//, '').replace(/\.png$/, '');
        owned.add(`icons/${icon}.png`);
      }
    } else {
      for (const path of paths) owned.add(String(path));
    }
  } catch { /* missing index */ }
}
for (const path of found) {
  if (path.startsWith('ui/')) owned.add(path); // UI workstream owns its folder
}

let staleBytes = 0;
let staleCount = 0;
for (const path of found) {
  if (owned.has(path)) continue;
  const bytes = (await stat(join(root, path))).size;
  staleBytes += bytes;
  staleCount++;
  if (staleCount <= 40) console.log(`${bytes}\t${path}`);
}
console.log(`--- stale: ${staleCount} files, ${staleBytes} bytes (${(staleBytes / 1024 / 1024).toFixed(2)} MiB)`);
let total = 0;
for (const path of found) total += (await stat(join(root, path))).size;
console.log(`disk total: ${found.length} files, ${total} bytes (${(total / 1024 / 1024).toFixed(2)} MiB)`);
