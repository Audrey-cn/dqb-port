// Wave 6-A: search the door anchor/rotation mapping against real level cells.
// Replicates room-detector phase 0/1/2 (pure JS) for every door record and
// reports which (anchor convention, dir, side) passes the frame + flood + size
// checks. Run: cd engine && node scripts/inspect-wave6-doors-scan.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const out = join(repo, 'engine', 'public', 'assets', 'real');

const LEVELS = ['freecraft_02_house', 'stage01_01_refugees01', 'stage01_03_quest01', 'stage02_01_craftstation01', 'boss1_1', 'stage04_04_dragonlordcastle', 'pub03_1'];

const roomsTable = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const doorIds = new Set(roomsTable.parts.filter((p) => p.door).map((p) => p.id));
const partById = new Map(roomsTable.parts.map((p) => [p.id, p]));
const roomLimits = JSON.parse(await readFile(join(out, 'tables', 'rooms.json'), 'utf8')).limits;
const LAMP_BLOCK = 249;

const TRANSPARENT = new Set([0, 18, 249, 250, 251, 254, 255]);
const DIRS = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

function loadLevel(header, bin) {
  const { sizeX, sizeY, sizeZ } = header;
  const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
  const cell = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ ? -1 : cells[x + sizeX * (z + sizeZ * y)]);
  const loaded = (x, y, z) => cell(x, y, z) !== -1;
  const transparent = (x, y, z) => TRANSPARENT.has(cell(x, y, z));
  const wallLike = (x, y, z) => loaded(x, y, z) && loaded(x, y + 1, z) && !transparent(x, y, z) && !transparent(x, y + 1, z);
  return { sizeX, sizeY, sizeZ, cell, loaded, wallLike };
}

function scan(level, doorX, doorZ, y, dirIndex, width, side) {
  const dir = DIRS[dirIndex];
  const doorY = y;
  const base = (i) => ({ x: doorX + i * dir.dx + side * dir.px, z: doorZ + i * dir.dz + side * dir.pz });
  const fail = (reason, stage) => ({ ok: false, reason, stage });

  if (!level.wallLike(doorX - dir.dx, doorY, doorZ - dir.dz) || !level.wallLike(doorX + width * dir.dx, doorY, doorZ + width * dir.dz)) {
    const a = [doorX - dir.dx, doorZ - dir.dz];
    const b = [doorX + width * dir.dx, doorZ + width * dir.dz];
    const detail = `A(${a[0]},${a[1]}) y${doorY}=${level.cell(a[0], doorY, a[1])} y${doorY + 1}=${level.cell(a[0], doorY + 1, a[1])} B(${b[0]},${b[1]}) y${doorY}=${level.cell(b[0], doorY, b[1])} y${doorY + 1}=${level.cell(b[0], doorY + 1, b[1])}`;
    return fail(`pillars ${detail}`, 'frame');
  }
  let seed = null;
  for (let i = 0; i < width; i++) {
    const c = base(i);
    if (level.loaded(c.x, doorY, c.z) && level.loaded(c.x, doorY + 1, c.z) &&
        (TRANSPARENT.has(level.cell(c.x, doorY, c.z)) || TRANSPARENT.has(level.cell(c.x, doorY + 1, c.z)))) {
      seed = c;
      break;
    }
  }
  if (seed === null) return fail('no passage cell', 'passage');

  const visited = new Set([`${seed.x},${seed.z}`]);
  const queue = [seed];
  let minX = seed.x, maxX = seed.x, minZ = seed.z, maxZ = seed.z;
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = c.x + dx;
      const nz = c.z + dz;
      if (visited.has(`${nx},${nz}`)) continue;
      if (!level.loaded(nx, doorY, nz) || !level.loaded(nx, doorY + 1, nz)) return fail('unloaded', 'flood');
      if (level.wallLike(nx, doorY, nz)) continue;
      visited.add(`${nx},${nz}`);
      queue.push({ x: nx, z: nz });
      minX = Math.min(minX, nx); maxX = Math.max(maxX, nx);
      minZ = Math.min(minZ, nz); maxZ = Math.max(maxZ, nz);
      if (maxX - minX + 1 > roomLimits.maxWidth || maxZ - minZ + 1 > roomLimits.maxWidth) return fail('too wide', 'flood');
      if (queue.length > 199) return fail('199 cap', 'flood');
    }
  }
  const size = { x: maxX - minX + 1, z: maxZ - minZ + 1 };
  const area = visited.size;
  if (size.x < roomLimits.minWidth || size.z < roomLimits.minWidth) return fail(`min width ${size.x}x${size.z}`, 'size');
  if (area < roomLimits.minArea || area > roomLimits.maxArea) return fail(`area ${area}`, 'size');
  // perimeter
  for (let i = -1; i <= width; i++) {
    const c = base(i);
    const isChannel = i >= 0 && i < width;
    const interior = visited.has(`${c.x},${c.z}`);
    const wall = level.wallLike(c.x, doorY, c.z);
    if (isChannel && !interior) return fail(`channel ${i} not interior`, 'perimeter');
    if (!isChannel && !interior && !wall) return fail(`perimeter ${i}`, 'perimeter');
  }
  // light
  let light = false;
  for (const c of queue) {
    for (const yy of [doorY - 1, doorY + 1]) {
      if (!level.loaded(c.x, yy, c.z)) continue;
      const id = level.cell(c.x, yy, c.z);
      if (id >= 249 && id === LAMP_BLOCK) light = true;
    }
  }
  return { ok: true, seed, size, area, light, bounds: { minX, maxX, minZ, maxZ } };
}

for (const levelName of LEVELS) {
  const bin = new Uint8Array(await readFile(join(out, 'world', `${levelName}.blocks.bin`)));
  const header = JSON.parse(await readFile(join(out, 'world', `${levelName}.header.json`), 'utf8'));
  const doors = header.bgParts.filter((r) => doorIds.has(r.bgPartsId));
  if (doors.length === 0) continue;
  const level = loadLevel(header, bin);
  console.log(`\n### ${levelName} (${header.sizeX}x${header.sizeY}x${header.sizeZ}) — ${doors.length} doors; limits width ${roomLimits.minWidth}..${roomLimits.maxWidth} area ${roomLimits.minArea}..${roomLimits.maxArea}`);
  for (const r of doors) {
    const part = partById.get(r.bgPartsId);
    const width = Math.max(1, Math.round(part.size.x));
    console.log(`\n  ${part.label} (${r.bgPartsId}) record (${r.posX},${r.posY},${r.posZ}) dir=${r.dir} width=${width}`);
    for (const [anchorLabel, ax, az] of [
      ['pos', r.posX, r.posZ],
      ['pos+dir', r.posX + DIRS[r.dir & 3].dx, r.posZ + DIRS[r.dir & 3].dz],
      ['pos-dir', r.posX - DIRS[r.dir & 3].dx, r.posZ - DIRS[r.dir & 3].dz],
    ]) {
      for (let d = 0; d < 4; d++) {
        const results = [-1, 1].map((side) => ({ side, ...scan(level, ax, az, r.posY, d, width, side) }));
        const passing = results.filter((x) => x.ok);
        if (passing.length > 0) {
          console.log(`    anchor=${anchorLabel} (${ax},${az}) dir=${d}: PASS ${passing.map((x) => `side ${x.side} ${x.size.x}x${x.size.z} area ${x.area} light ${x.light}`).join(' | ')}`);
        } else {
          const worst = results.map((x) => `side ${x.side}: ${x.stage} ${x.reason}`).join(' || ');
          if (anchorLabel === 'pos' && d === (r.dir & 3)) console.log(`    anchor=pos dir=record: FAIL ${worst}`);
        }
      }
    }
  }
}
