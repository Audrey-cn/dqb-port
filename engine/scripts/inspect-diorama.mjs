// Byte-level receipt for the real DQBW v1 diorama container (contract/world §4).
// Usage: node scripts/inspect-diorama.mjs [file.blocks.bin]
// Defaults to the synced engine copy of stage01_01_refugees01.

import { readFile } from 'node:fs/promises';

const file = process.argv[2] ?? 'public/assets/real/world/stage01_01_refugees01.blocks.bin';
const buffer = await readFile(file);
if (buffer.toString('ascii', 0, 4) !== 'DQBW') throw new Error('not a DQBW container');

const u16 = (offset) => buffer.readUInt16LE(offset);
const u32 = (offset) => buffer.readUInt32LE(offset);

const header = {
  magic: buffer.toString('ascii', 0, 4),
  version: u16(4),
  sizeX: u16(6),
  sizeY: u16(8),
  sizeZ: u16(10),
  groundHeight: u16(12),
  indestructible: {
    min: [buffer[14], buffer[15], buffer[16]],
    max: [buffer[17], buffer[18], buffer[19]],
  },
  hasFluid: buffer[20],
  reserved: buffer[21],
  nNpc: u16(22),
  nMonster: u16(24),
  nBgParts: u16(26),
  nCells: u32(28),
};

const expected =
  32 + header.nCells + 8 * (header.nNpc + header.nMonster + header.nBgParts);
console.log(`file: ${file}`);
console.log(`bytes: ${buffer.length}  expected: ${expected}  ${buffer.length === expected ? 'EXACT' : 'MISMATCH'}`);
console.log(JSON.stringify(header, null, 2));
console.log(
  `cells == sizeX*sizeY*sizeZ: ${header.nCells} == ${header.sizeX * header.sizeY * header.sizeZ} ` +
    `(${header.nCells === header.sizeX * header.sizeY * header.sizeZ ? 'OK' : 'FAIL'})`,
);

const cells = buffer.subarray(32, 32 + header.nCells);
const histogram = new Map();
for (const value of cells) histogram.set(value, (histogram.get(value) ?? 0) + 1);
console.log(
  `block value histogram: ${[...histogram.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => `${id}:${count}`).join(' ')}`,
);

const index = (x, y, z) => x + header.sizeX * (z + header.sizeZ * y);
for (const [kind, count] of [
  ['npc', header.nNpc],
  ['monster', header.nMonster],
  ['bgPart', header.nBgParts],
]) {
  let offset = 32 + header.nCells;
  if (kind === 'monster') offset += 8 * header.nNpc;
  if (kind === 'bgPart') offset += 8 * (header.nNpc + header.nMonster);
  for (let i = 0; i < count; i++) {
    const at = offset + 8 * i;
    console.log(
      `${kind} ${i}: x=${buffer[at]} y=${buffer[at + 1]} z=${buffer[at + 2]} dir=${buffer[at + 3]} ` +
        `id=${u16(at + 4)} pad=${u16(at + 6)}`,
    );
  }
}

if (header.sizeX <= 16 && header.sizeZ <= 16 && header.sizeY <= 8) {
  console.log('ASCII slices (top y down):');
  for (let y = header.sizeY - 1; y >= 0; y--) {
    console.log(`y=${y}`);
    for (let z = 0; z < header.sizeZ; z++) {
      let row = '';
      for (let x = 0; x < header.sizeX; x++) {
        row += String(cells[index(x, y, z)]).padStart(4);
      }
      console.log(row);
    }
  }
}
