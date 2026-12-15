// Wave 6-A: do bgPart records sit exactly on 255 cells?
// Run: node scripts/inspect-wave6-record-cells.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const world = JSON.parse(await readFile(join(out, 'world', 'index.json'), 'utf8'));
const rooms = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const partById = new Map(rooms.parts.map((p) => [p.id, p]));

for (const level of Object.keys(world.levels)) {
  const bin = new Uint8Array(await readFile(join(out, 'world', `${level}.blocks.bin`)));
  const header = JSON.parse(await readFile(join(out, 'world', `${level}.header.json`), 'utf8'));
  const { sizeX, sizeY, sizeZ } = header;
  const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
  const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ ? -1 : cells[x + sizeX * (z + sizeZ * y)]);
  let on255 = 0;
  let onZero = 0;
  let other = 0;
  let total255 = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i] === 255) total255++;
  const others = [];
  for (const r of header.bgParts) {
    const v = cell(r.posX, r.posY, r.posZ);
    if (v === 255) on255++;
    else if (v === 0) onZero++;
    else {
      other++;
      if (others.length < 8) others.push(`${partById.get(r.bgPartsId)?.label ?? r.bgPartsId}@(${r.posX},${r.posY},${r.posZ}) id=${r.bgPartsId} cell=${v}`);
    }
  }
  console.log(`${level}: ${header.bgParts.length} records, ${total255} 255 cells; records on 255=${on255}, on 0=${onZero}, other=${other}`);
  for (const line of others) console.log(`   ${line}`);
}
