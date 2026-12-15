// Wave 6-A: print bgPart records close to a cell.
// Run: node scripts/inspect-wave6-near.mjs <level> <x> <y> <z> <radius>
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const [levelName, xRaw, yRaw, zRaw, rRaw] = process.argv.slice(2);
const [x0, y0, z0, r] = [Number(xRaw), Number(yRaw), Number(zRaw), Number(rRaw ?? 2)];
const header = JSON.parse(await readFile(join(out, 'world', `${levelName}.header.json`), 'utf8'));
const rooms = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const partById = new Map(rooms.parts.map((p) => [p.id, p]));
for (const rec of header.bgParts) {
  if (Math.abs(rec.posX - x0) <= r && Math.abs(rec.posY - y0) <= r && Math.abs(rec.posZ - z0) <= r) {
    const p = partById.get(rec.bgPartsId);
    console.log(`(${rec.posX},${rec.posY},${rec.posZ}) dir=${rec.dir} id=${rec.bgPartsId} ${p?.label ?? '?'} cell=${JSON.stringify(p?.size)}`);
  }
}
