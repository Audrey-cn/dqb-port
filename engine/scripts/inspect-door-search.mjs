// Search for a door anchor/rotation that satisfies the frame predicate.
// Run: cd engine && node scripts/inspect-door-search.mjs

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
const cells = bytes.subarray(32);
const at = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return -1;
  return cells[x + z * sx + y * sx * sz];
};
const TRANSPARENT = new Set([0, 18, 249, 250, 251, 254, 255]);
const wall = (x, y, z) => !TRANSPARENT.has(at(x, y, z)) && !TRANSPARENT.has(at(x, y + 1, z));
const passage = (x, y, z) => TRANSPARENT.has(at(x, y, z)) || TRANSPARENT.has(at(x, y + 1, z));
const dirs = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

for (const record of header.bgParts.filter((p) => [69, 70, 71, 72, 73, 206].includes(p.bgPartsId))) {
  console.log(`\n=== door ${record.bgPartsId} @ ${record.posX},${record.posY},${record.posZ} dir ${record.dir}`);
  let found = 0;
  for (let yOff = 0; yOff <= 2; yOff++) {
    for (let rot = 0; rot < 4; rot++) {
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const x = record.posX + ox;
          const y = record.posY + yOff;
          const z = record.posZ + oz;
          const d = dirs[rot];
          const width = 2;
          const p1 = { x: x - d.dx, z: z - d.dz };
          const p2 = { x: x + width * d.dx, z: z + width * d.dz };
          if (!wall(p1.x, y, p1.z) || !wall(p2.x, y, p2.z)) continue;
          let passages = 0;
          for (let i = 0; i < width; i++) {
            const cx = x + i * d.dx - d.px;
            const cz = z + i * d.dz - d.pz;
            if (passage(cx, y, cz)) passages++;
          }
          if (passages !== width) continue;
          found++;
          if (found <= 6) console.log(`  OK yOff ${yOff} rot${rot} anchor ${x},${y},${z} pillar ${p1.x},${p1.z}/${p2.x},${p2.z}`);
        }
      }
    }
  }
  if (found === 0) console.log('  no candidate');
  else console.log(`  ${found} candidates`);
}
