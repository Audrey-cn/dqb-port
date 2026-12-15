// Direct check: anchor=record, y=record.y+1, width=cell.x, rot 0..3.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const world = join(repo, 'pipeline', 'out', 'world');
const header = JSON.parse(await readFile(join(world, 'freecraft_02_house.header.json'), 'utf8'));
const bytes = await readFile(join(world, 'freecraft_02_house.blocks.bin'));
const sx = bytes.readUInt16LE(6);
const sy = bytes.readUInt16LE(8);
const sz = bytes.readUInt16LE(10);
const cells = bytes.subarray(32);
const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? -1 : cells[x + z * sx + y * sx * sz]);
const TR = new Set([0, 18, 249, 250, 251, 254, 255]);
const wall = (x, y, z) => !TR.has(at(x, y, z)) && !TR.has(at(x, y + 1, z));
const pass = (x, y, z) => TR.has(at(x, y, z)) || TR.has(at(x, y + 1, z));
const dirs = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

for (const r of header.bgParts.filter((p) => [69, 70, 71, 72, 73, 206].includes(p.bgPartsId))) {
  const width = 2;
  console.log(`\ndoor ${r.bgPartsId} @${r.posX},${r.posY},${r.posZ} dir${r.dir} width${width}`);
  for (let rot = 0; rot < 4; rot++) {
    for (const dy of [0, 1]) {
      const y = r.posY + dy;
      const d = dirs[rot];
      const p1 = { x: r.posX - d.dx, z: r.posZ - d.dz };
      const p2 = { x: r.posX + width * d.dx, z: r.posZ + width * d.dz };
      let passages = 0;
      for (let i = 0; i < width; i++) {
        for (const s of [-1, 1]) {
          const cx = r.posX + i * d.dx + s * d.px;
          const cz = r.posZ + i * d.dz + s * d.pz;
          if (pass(cx, y, cz)) passages++;
        }
      }
      console.log(`  rot${rot} y${y}: pillars ${p1.x},${p1.z}=${wall(p1.x, y, p1.z)} ${p2.x},${p2.z}=${wall(p2.x, y, p2.z)} passages ${passages}/${width * 2}`);
    }
  }
}
