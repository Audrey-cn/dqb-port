// Wave 6-A: dump a line of cells (x fixed / z fixed) across all Y values.
// Run: node scripts/inspect-wave6-column.mjs <level> x <z0> <z1>   (vary z, fix x)
//      node scripts/inspect-wave6-column.mjs <level> z <x0> <x1>   (vary x, fix z)
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const [levelName, mode, fixedRaw, fromRaw, toRaw] = process.argv.slice(2);
const fixed = Number(fixedRaw);
const from = Number(fromRaw ?? 0);
const to = Number(toRaw ?? 0);

const bin = new Uint8Array(await readFile(join(out, 'world', `${levelName}.blocks.bin`)));
const header = JSON.parse(await readFile(join(out, 'world', `${levelName}.header.json`), 'utf8'));
const { sizeX, sizeY, sizeZ } = header;
const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ ? -1 : cells[x + sizeX * (z + sizeZ * y)]);

console.log(`${levelName}: ${mode}=${fixed}, ${mode === 'x' ? 'z' : 'x'} ${from}..${to} (rows = y)`);
let head = 'y\\c ';
for (let c = from; c <= to; c++) head += String(c).padStart(3, ' ');
console.log(head);
for (let y = 0; y < sizeY; y++) {
  let row = `${String(y).padStart(3, ' ')} `;
  for (let c = from; c <= to; c++) {
    const id = mode === 'x' ? cell(fixed, y, c) : cell(c, y, fixed);
    row += String(id).padStart(3, ' ');
  }
  console.log(row);
}
