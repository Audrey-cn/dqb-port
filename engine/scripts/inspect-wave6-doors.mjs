// Wave 6-A: door anchor/rotation forensics.
//
// Reads the synced real level headers/bins and the room_parts table, finds every
// door-labelled bgPart record in the level, and prints the local cell grid so the
// record -> (anchor, rotation, footprint) mapping can be inferred.
//
// Run: cd engine && node scripts/inspect-wave6-doors.mjs [level]

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const out = join(repo, 'engine', 'public', 'assets', 'real');

const level = process.argv[2] ?? 'freecraft_02_house';

const rooms = JSON.parse(await readFile(join(out, 'tables', 'room_parts.json'), 'utf8'));
const doorIds = new Set(rooms.parts.filter((part) => part.door).map((part) => part.id));

const bin = new Uint8Array(await readFile(join(out, 'world', `${level}.blocks.bin`)));
const header = JSON.parse(await readFile(join(out, 'world', `${level}.header.json`), 'utf8'));
const { sizeX, sizeY, sizeZ } = header;
const cells = new Uint8Array(bin.subarray(32, 32 + sizeX * sizeY * sizeZ));
const cell = (x, y, z) => {
  if (x < 0 || y < 0 || z < 0 || x >= sizeX || y >= sizeY || z >= sizeZ) return -1;
  return cells[x + sizeX * (z + sizeZ * y)];
};

const doors = header.bgParts.filter((record) => doorIds.has(record.bgPartsId));
console.log(`${level}: ${sizeX}x${sizeY}x${sizeZ}, ${header.bgParts.length} bgPart records, ${doors.length} door records`);
console.log('door ids in room_parts:', [...doorIds].join(', '));
console.log('');

function glyph(id) {
  if (id === -1) return '#';
  if (id === 0) return '.';
  if (id === 255) return '@';
  return id.toString(36).slice(-1);
}

// Horizontal slice at y for a window around (x,z).
function slice(y, cx, cz, halfX, halfZ) {
  const lines = [];
  let head = '      ';
  for (let x = cx - halfX; x <= cx + halfX; x++) head += String(((x + 1000) % 10)).padStart(1);
  lines.push(`  y=${y}`);
  lines.push(head);
  for (let z = cz - halfZ; z <= cz + halfZ; z++) {
    let row = `${String(z).padStart(5)} `;
    for (let x = cx - halfX; x <= cx + halfX; x++) row += cell(x, y, z) === 255 ? '@' : glyph(cell(x, y, z));
    lines.push(row);
  }
  return lines.join('\n');
}

for (const door of doors) {
  const part = rooms.parts.find((p) => p.id === door.bgPartsId);
  console.log(`door part ${door.bgPartsId} ${part.label} size ${part.size.x}x${part.size.y}x${part.size.z}`);
  console.log(`  record pos=(${door.posX},${door.posY},${door.posZ}) dir=${door.dir}`);
  for (const y of [door.posY - 1, door.posY, door.posY + 1, door.posY + 2]) {
    console.log(slice(y, door.posX, door.posZ, 4, 3));
  }
  console.log('');
}

// How many 255 cells exist right around each door? And does a 255 cell exist at
// the record position itself?
for (const door of doors) {
  const offsets = [];
  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (cell(door.posX + dx, door.posY + dy, door.posZ + dz) === 255) {
          offsets.push(`(${dx},${dy},${dz})`);
        }
      }
    }
  }
  console.log(`door ${door.bgPartsId} @ (${door.posX},${door.posY},${door.posZ}) dir ${door.dir}: 255 cells near it: ${offsets.join(' ') || 'none'}`);
}
