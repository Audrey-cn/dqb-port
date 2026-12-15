// Wave 6-A: mirror of room-detector.resolveDoorSeed for real levels, so the
// resolver's choices and the follow-up full scan can be reported as evidence.
// Run: cd engine && node scripts/inspect-wave6-resolve.mjs [level]
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const levelName = process.argv[2] ?? 'freecraft_02_house';
const TRANSPARENT = new Set([0, 18, 249, 250, 251, 254, 255]);
const DIRS = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

const bin = new Uint8Array(await readFile(join(out, 'world', `${levelName}.blocks.bin`)));
const header = JSON.parse(await readFile(join(out, 'world', `${levelName}.header.json`), 'utf8'));
const roomsTable = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const limits = JSON.parse(await readFile(join(out, 'tables', 'rooms.json'), 'utf8')).limits;
const doorIds = new Set(roomsTable.parts.filter((p) => p.door).map((p) => p.id));
const partById = new Map(roomsTable.parts.map((p) => [p.id, p]));
const { sizeX, sizeY, sizeZ } = header;
const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ ? -1 : cells[x + sizeX * (z + sizeZ * y)]);
const loaded = (x, y, z) => cell(x, y, z) !== -1;
const tr = (x, y, z) => TRANSPARENT.has(cell(x, y, z));
const wall = (x, y, z) => loaded(x, y, z) && loaded(x, y + 1, z) && !tr(x, y, z) && !tr(x, y + 1, z);

function resolveDoor(raw) {
  const width = Math.max(1, Math.round(raw.width));
  let best = null;
  for (let rot = 0; rot < 4; rot++) {
    const dir = DIRS[rot];
    for (let dy = 0; dy <= 1; dy++) {
      const y = raw.y + dy;
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const x = raw.x + ox;
          const z = raw.z + oz;
          if (!wall(x - dir.dx, y, z - dir.dz)) continue;
          if (!wall(x + width * dir.dx, y, z + width * dir.dz)) continue;
          let sideOk = false;
          for (const s of [-1, 1]) {
            let all = true;
            for (let i = 0; i < width; i++) {
              const cx = x + i * dir.dx + s * dir.px;
              const cz = z + i * dir.dz + s * dir.pz;
              if (!loaded(cx, y, cz) || !loaded(cx, y + 1, cz)) { all = false; break; }
              if (!tr(cx, y, cz) && !tr(cx, y + 1, cz)) { all = false; break; }
            }
            if (all) { sideOk = true; break; }
          }
          if (!sideOk) continue;
          const rotDistance = Math.min((rot - raw.dir + 4) % 4, (raw.dir - rot + 4) % 4);
          const distance = Math.abs(ox) + Math.abs(oz) + dy * 0.5 + rotDistance * 1.5;
          if (best === null || distance < best.distance) best = { x, y, z, rot, dy, ox, oz, distance };
        }
      }
    }
  }
  return best;
}

function scan(x, z, y, rot, width, side) {
  const dir = DIRS[rot];
  const base = (i) => ({ x: x + i * dir.dx + side * dir.px, z: z + i * dir.dz + side * dir.pz });
  if (!wall(x - dir.dx, y, z - dir.dz) || !wall(x + width * dir.dx, y, z + width * dir.dz)) return { stage: 'frame' };
  let seed = null;
  for (let i = 0; i < width; i++) {
    const c = base(i);
    if (loaded(c.x, y, c.z) && loaded(c.x, y + 1, c.z) && (tr(c.x, y, c.z) || tr(c.x, y + 1, c.z))) { seed = c; break; }
  }
  if (seed === null) return { stage: 'passage' };
  const visited = new Set([`${seed.x},${seed.z}`]);
  const queue = [seed];
  let minX = seed.x, maxX = seed.x, minZ = seed.z, maxZ = seed.z;
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = c.x + dx, nz = c.z + dz;
      if (visited.has(`${nx},${nz}`)) continue;
      if (!loaded(nx, y, nz) || !loaded(nx, y + 1, nz)) return { stage: 'flood', reason: 'unloaded' };
      if (wall(nx, y, nz)) continue;
      visited.add(`${nx},${nz}`);
      queue.push({ x: nx, z: nz });
      minX = Math.min(minX, nx); maxX = Math.max(maxX, nx);
      minZ = Math.min(minZ, nz); maxZ = Math.max(maxZ, nz);
      if (maxX - minX + 1 > limits.maxWidth || maxZ - minZ + 1 > limits.maxWidth) return { stage: 'flood', reason: 'width' };
      if (queue.length > 199) return { stage: 'flood', reason: '199 cap' };
    }
  }
  const area = visited.size;
  if (area < limits.minArea || area > limits.maxArea) return { stage: 'size', reason: `area ${area}` };
  return { stage: 'ok', area, seed };
}

const doors = header.bgParts.filter((r) => doorIds.has(r.bgPartsId));
console.log(`${levelName}: ${doors.length} door records`);
for (const d of doors) {
  const part = partById.get(d.bgPartsId);
  const raw = { x: d.posX, y: d.posY, z: d.posZ, dir: d.dir, width: Math.max(1, Math.round(part.size.x)) };
  const r = resolveDoor(raw);
  console.log(`\n${part.label}@(${raw.x},${raw.y},${raw.z}) dir=${raw.dir} width=${raw.width}`);
  if (r === null) { console.log('  no resolution'); continue; }
  const dirName = r.rot;
  console.log(`  resolved (${r.x},${r.y},${r.z}) rot=${dirName} shift dx=${r.ox} dz=${r.oz} dy=${r.dy} distance=${r.distance}`);
  for (const side of [-1, 1]) console.log(`  side ${side}: ${JSON.stringify(scan(r.x, r.z, r.y, r.rot, raw.width, side))}`);
  // What the unshifted spec mapping gives:
  for (const side of [-1, 1]) console.log(`  spec-anchor side ${side}: ${JSON.stringify(scan(raw.x, raw.z, raw.y, raw.dir & 3, raw.width, side))}`);
}
