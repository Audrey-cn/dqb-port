// Door anchor diagnosis for freecraft_02_house.
// Parses the exported DQBW v1 bin (32-byte header + dense u8 cells) and prints
// columns around the five 木の扉 records to infer the instance anchor/rotation.
// Run: cd engine && node scripts/inspect-door-anchor.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const world = join(repo, 'pipeline', 'out', 'world');
const level = 'freecraft_02_house';

const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
const bytes = await readFile(join(world, `${level}.blocks.bin`));
const sx = bytes.readUInt16LE(6);
const sy = bytes.readUInt16LE(8);
const sz = bytes.readUInt16LE(10);
const n = sx * sy * sz;
const cells = bytes.subarray(32, 32 + n);
const at = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return -1;
  return cells[x + z * sx + y * sx * sz];
};

console.log(`level ${sx}x${sy}x${sz}, grid ${n}`);

const dirs = [
  { name: 'rot0 dir(+x) perp(+z)', dx: 1, dz: 0, px: 0, pz: 1 },
  { name: 'rot1 dir(-z) perp(+x)', dx: 0, dz: -1, px: 1, pz: 0 },
  { name: 'rot2 dir(-x) perp(-z)', dx: -1, dz: 0, px: 0, pz: -1 },
  { name: 'rot3 dir(+z) perp(-x)', dx: 0, dz: 1, px: -1, pz: 0 },
];

for (const record of header.bgParts.filter((p) => [69, 70, 71, 72, 73, 206].includes(p.bgPartsId))) {
  console.log(`\n=== door id ${record.bgPartsId} @ ${record.posX},${record.posY},${record.posZ} dir ${record.dir}`);
  // Print a 7x3x7 window around the record (x,z horizontal, y levels 0..3).
  for (let y = Math.max(0, record.posY - 1); y <= Math.min(sy - 1, record.posY + 3); y++) {
    console.log(`  y=${y}`);
    for (let z = record.posZ - 3; z <= record.posZ + 3; z++) {
      let row = '   ';
      for (let x = record.posX - 3; x <= record.posX + 3; x++) {
        const v = at(x, y, z);
        const mark =
          x === record.posX && z === record.posZ ? '*' :
          x === record.posX + 1 && z === record.posZ ? '+' : ' ';
        row += mark + (v < 0 ? '?' : String(v).padStart(3));
      }
      console.log(row);
    }
  }
  for (let rot = 0; rot < 4; rot++) {
    const dir = dirs[rot];
    const width = 2;
    const pillars = [
      { x: record.posX - dir.dx, z: record.posZ - dir.dz },
      { x: record.posX + width * dir.dx, z: record.posZ + width * dir.dz },
    ];
    const pv = pillars.map((p) => `${p.x},${p.z}=[${at(p.x, record.posY, p.z)},${at(p.x, record.posY + 1, p.z)}]`).join(' ');
    console.log(`  rot${rot} (${dir.name}) pillars ${pv}`);
  }
}
