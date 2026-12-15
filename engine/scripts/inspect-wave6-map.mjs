// Wave 6-A: wide horizontal maps of one real level (door geometry).
// Run: cd engine && node scripts/inspect-wave6-map.mjs [level] [y0] [y1]
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const out = join(repo, 'engine', 'public', 'assets', 'real');
const level = process.argv[2] ?? 'freecraft_02_house';
const y0 = Number(process.argv[3] ?? 1);
const y1 = Number(process.argv[4] ?? y0);

const bin = new Uint8Array(await readFile(join(out, 'world', `${level}.blocks.bin`)));
const header = JSON.parse(await readFile(join(out, 'world', `${level}.header.json`), 'utf8'));
const { sizeX, sizeY, sizeZ } = header;
const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ ? -1 : cells[x + sizeX * (z + sizeZ * y)]);

const rooms = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const doorIds = new Set(rooms.parts.filter((p) => p.door).map((p) => p.id));
const doors = header.bgParts.filter((r) => doorIds.has(r.bgPartsId));

const ch = (id) => (id === -1 ? '#' : id === 0 ? '.' : id === 255 ? '@' : id.toString(36).slice(-1));

console.log(`${level} ${sizeX}x${sizeY}x${sizeZ}`);
for (let y = y0; y <= y1; y++) {
  console.log(`\n== y=${y} ==`);
  let head = 'z\\x ';
  for (let x = 0; x < sizeX; x++) head += (x % 10 === 0 ? String((x / 10) % 10) : ' ');
  console.log(head);
  let head2 = '    ';
  for (let x = 0; x < sizeX; x++) head2 += String(x % 10);
  console.log(head2);
  for (let z = 0; z < sizeZ; z++) {
    let row = `${String(z).padStart(3, ' ')} `;
    for (let x = 0; x < sizeX; x++) row += ch(cell(x, y, z));
    console.log(row);
  }
}
console.log('\ndoors:');
for (const d of doors) console.log(`  (${d.posX},${d.posY},${d.posZ}) dir=${d.dir} id=${d.bgPartsId}`);
