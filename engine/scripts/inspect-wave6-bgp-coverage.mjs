// Wave 6-A: how many level bgPart records resolve to exported parts?
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const index = JSON.parse(await readFile(join(out, 'world', 'index.json'), 'utf8'));
const bgp = JSON.parse(await readFile(join(out, 'bgp', 'index.json'), 'utf8'));
const exported = new Set(bgp.parts.map((p) => p.key));
const rooms = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const partById = new Map(rooms.parts.map((p) => [p.id, p]));
for (const level of Object.keys(index.levels)) {
  const header = JSON.parse(await readFile(join(out, 'world', `${level}.header.json`), 'utf8'));
  const keys = new Map();
  let resolved = 0;
  let missing = 0;
  const missingIds = [];
  for (const r of header.bgParts) {
    keys.set(r.bgPartsId, (keys.get(r.bgPartsId) ?? 0) + 1);
    if (exported.has(r.bgPartsId)) resolved++;
    else {
      missing++;
      if (missingIds.length < 12) missingIds.push(`${r.bgPartsId}:${partById.get(r.bgPartsId)?.label ?? '?'}`);
    }
  }
  console.log(`${level}: ${header.bgParts.length} records, ${keys.size} distinct parts, resolved ${resolved}, missing ${missing}${missingIds.length ? ' (' + missingIds.join(', ') + ')' : ''}`);
}
console.log(`\nexported parts: ${exported.size}; level record keys:`);
const allKeys = new Map();
for (const level of Object.keys(index.levels)) {
  const header = JSON.parse(await readFile(join(out, 'world', `${level}.header.json`), 'utf8'));
  for (const r of header.bgParts) allKeys.set(r.bgPartsId, (allKeys.get(r.bgPartsId) ?? 0) + 1);
}
console.log(`distinct across all synced levels: ${allKeys.size}, resolved: ${[...allKeys.keys()].filter((k) => exported.has(k)).length}`);
