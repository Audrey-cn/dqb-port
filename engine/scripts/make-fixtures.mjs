// Generates the FIXTURE assets used by the engine skeleton. Nothing here is
// extracted game data: the atlas is a procedural placeholder, the .dqbworld
// file is our own documented fixture format, and the GLB is a single cube.
// Run with: node scripts/make-fixtures.mjs
//
// Deterministic by design so regenerating leaves the tree byte-identical
// apart from the measured byte sizes written into manifest.json.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const engine = join(here, '..');
const fixtures = join(engine, 'public', 'assets', 'fixtures');

const config = JSON.parse(await readFile(join(fixtures, 'tables', 'config.json'), 'utf8'));
const blocksJson = JSON.parse(await readFile(join(fixtures, 'tables', 'blocks.json'), 'utf8'));
const blocks = blocksJson.blocks;
const chunkSize = config.chunkSize;
const atlas = config.atlas;

// ---------------------------------------------------------------------------
// PNG writer (8-bit RGBA, no dependencies)
// ---------------------------------------------------------------------------

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = crc32(body) >>> 0;
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeBuf.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Atlas tiles
// ---------------------------------------------------------------------------

const palette = [
  [94, 156, 70], // 0 grass_top
  [134, 96, 67], // 1 dirt
  [128, 128, 134], // 2 stone
  [219, 203, 148], // 3 sand
  [54, 112, 190], // 4 water
  [102, 74, 48], // 5 log_side
  [60, 120, 55], // 6 leaves
  [176, 136, 86], // 7 planks
  [182, 220, 225], // 8 glass
  [150, 70, 60], // 9 brick
  [110, 110, 105], // 10 cobble
  [235, 240, 245], // 11 snow
  [228, 190, 60], // 12 gold
  [156, 116, 74], // 13 log_top
  [128, 110, 74], // 14 grass_side (dirt body; green cap drawn below)
  [255, 0, 255], // 15 unused / debug magenta
];

function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const tilePx = 16;
const atlasW = atlas.columns * tilePx;
const atlasH = atlas.rows * tilePx;
const rgba = Buffer.alloc(atlasW * atlasH * 4);

for (let tile = 0; tile < atlas.columns * atlas.rows; tile++) {
  const col = tile % atlas.columns;
  const row = Math.floor(tile / atlas.columns);
  const base = palette[tile] ?? [255, 255, 255];
  for (let y = 0; y < tilePx; y++) {
    for (let x = 0; x < tilePx; x++) {
      let [r, g, b] = base;
      const n = (hash2(x, y, tile + 1) - 0.5) * 18;

      // Distinct structural patterns so tiles are identifiable in-scene.
      if (tile === 9 && (y % 4 === 0 || (x + (y < 4 ? 0 : 8)) % 8 === 0)) {
        r *= 0.62; g *= 0.62; b *= 0.62;
      } else if (tile === 7 && y % 5 === 0) {
        r *= 0.72; g *= 0.72; b *= 0.72;
      } else if (tile === 8 && (x === 0 || y === 0 || x === tilePx - 1 || y === tilePx - 1 || (x === y && x % 4 === 0))) {
        r = Math.min(255, r + 25); g = Math.min(255, g + 25); b = Math.min(255, b + 25);
      } else if (tile === 14 && y < 4) {
        r = 94; g = 156; b = 70;
      } else if (tile === 13) {
        const radius = Math.hypot(x - 7.5, y - 7.5);
        if (Math.abs((radius % 4) - 2) < 0.6) { r *= 0.78; g *= 0.78; b *= 0.78; }
      } else if (tile === 5 && hash2(x, 0, 37) < 0.3) {
        r *= 0.86; g *= 0.86; b *= 0.86;
      } else if (tile === 4) {
        const wave = Math.sin((x / tilePx) * Math.PI * 2 + y * 0.5) * 8;
        r += wave; g += wave; b += wave;
      }

      if (x === 0 || y === 0 || x === tilePx - 1 || y === tilePx - 1) {
        r *= 0.88; g *= 0.88; b *= 0.88;
      }

      const px = col * tilePx + x;
      const py = row * tilePx + y;
      const o = (py * atlasW + px) * 4;
      rgba[o] = Math.max(0, Math.min(255, Math.round(r + n)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g + n)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b + n)));
      rgba[o + 3] = 255;
    }
  }
}

await mkdir(join(fixtures, 'textures'), { recursive: true });
await writeFile(join(fixtures, 'textures', 'atlas.png'), encodePng(atlasW, atlasH, rgba));

// ---------------------------------------------------------------------------
// Fixture world (DQBW v1): a gallery platform with one pillar per block type
// ---------------------------------------------------------------------------
// Header (20 bytes): magic "DQBW" | u16 version | u16 chunkSize |
//                    u16 sizeX | u16 sizeY | u16 sizeZ | u32 dataBytes | u16 flags
// Data order: x fastest, then z, then y (little-endian u16 block ids).

const byName = new Map(blocks.map((b) => [b.name, b.id]));
const stone = byName.get('stone');
if (stone === undefined) throw new Error('fixture blocks.json must define a "stone" block');

const world = new Uint16Array(chunkSize * chunkSize * chunkSize);
const idx = (x, y, z) => x + z * chunkSize + y * chunkSize * chunkSize;
for (let z = 0; z < chunkSize; z++) {
  for (let x = 0; x < chunkSize; x++) {
    world[idx(x, 0, z)] = stone;
    world[idx(x, 1, z)] = stone;
  }
}
blocks.forEach((block, i) => {
  const x = 1 + (i % 14);
  const z = 8;
  for (let y = 2; y <= 4; y++) world[idx(x, y, z)] = block.id;
});

const header = Buffer.alloc(20);
header.write('DQBW', 0, 'ascii');
header.writeUInt16LE(1, 4);
header.writeUInt16LE(chunkSize, 6);
header.writeUInt16LE(chunkSize, 8);
header.writeUInt16LE(chunkSize, 10);
header.writeUInt16LE(chunkSize, 12);
header.writeUInt32LE(world.byteLength, 14);
header.writeUInt16LE(0, 18);

const worldBuf = Buffer.concat([header, Buffer.from(world.buffer, 0, world.byteLength)]);
await mkdir(join(fixtures, 'world'), { recursive: true });
await writeFile(join(fixtures, 'world', 'chunk_0_0.dqbworld'), worldBuf);

// ---------------------------------------------------------------------------
// Minimal GLB cube (one mesh, one PBR material) — proves GLTFLoader
// ---------------------------------------------------------------------------

const faces = [
  [[0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5]], // +x
  [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]], // -x
  [[-0.5, 0.5, -0.5], [-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5]], // +y
  [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]], // -y
  [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]], // +z
  [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]], // -z
];
const normals = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

const positions = new Float32Array(24 * 3);
const normalData = new Float32Array(24 * 3);
const indexData = new Uint16Array(36);
for (let f = 0; f < 6; f++) {
  const base = f * 4;
  for (let v = 0; v < 4; v++) {
    const i = base + v;
    positions.set(faces[f][v], i * 3);
    normalData.set(normals[f], i * 3);
  }
  indexData.set([base, base + 1, base + 2, base, base + 2, base + 3], f * 6);
}

const posBytes = Buffer.from(positions.buffer, 0, positions.byteLength);
const nrmBytes = Buffer.from(normalData.buffer, 0, normalData.byteLength);
const idxBytes = Buffer.from(indexData.buffer, 0, indexData.byteLength);
const binBuf = Buffer.concat([posBytes, nrmBytes, idxBytes]);

const gltf = {
  asset: { version: '2.0', generator: 'dqb-port fixture generator' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'fixture_marker' }],
  meshes: [
    {
      primitives: [
        {
          attributes: { POSITION: 0, NORMAL: 1 },
          indices: 2,
          material: 0,
          mode: 4,
        },
      ],
    },
  ],
  materials: [
    {
      name: 'fixture_gold',
      pbrMetallicRoughness: {
        baseColorFactor: [0.95, 0.8, 0.25, 1.0],
        metallicFactor: 0.1,
        roughnessFactor: 0.65,
      },
    },
  ],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: 24,
      type: 'VEC3',
      min: [-0.5, -0.5, -0.5],
      max: [0.5, 0.5, 0.5],
    },
    { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
    { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: posBytes.byteLength, byteLength: nrmBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: posBytes.byteLength + nrmBytes.byteLength, byteLength: idxBytes.byteLength, target: 34963 },
  ],
  buffers: [{ byteLength: binBuf.byteLength }],
};

const jsonText = JSON.stringify(gltf);
const jsonLen = Math.ceil(jsonText.length / 4) * 4;
const jsonBuf = Buffer.alloc(jsonLen, 0x20);
jsonBuf.write(jsonText, 0, 'utf8');
const binLen = Math.ceil(binBuf.byteLength / 4) * 4;
const binPad = Buffer.alloc(binLen, 0);
binBuf.copy(binPad);

const total = 12 + 8 + jsonLen + 8 + binLen;
const glb = Buffer.alloc(total);
glb.writeUInt32LE(0x46546c67, 0); // "glTF"
glb.writeUInt32LE(2, 4);
glb.writeUInt32LE(total, 8);
glb.writeUInt32LE(jsonLen, 12);
glb.writeUInt32LE(0x4e4f534a, 16); // "JSON"
jsonBuf.copy(glb, 20);
const binHeader = 20 + jsonLen;
glb.writeUInt32LE(binLen, binHeader);
glb.writeUInt32LE(0x004e4942, binHeader + 4); // "BIN"
binPad.copy(glb, binHeader + 8);

await mkdir(join(fixtures, 'models'), { recursive: true });
await writeFile(join(fixtures, 'models', 'marker.glb'), glb);

// ---------------------------------------------------------------------------
// Manifest (byte sizes measured after writing everything else)
// ---------------------------------------------------------------------------

async function sizeOf(rel) {
  return (await readFile(join(fixtures, rel))).byteLength;
}

const entries = [
  {
    id: 'config',
    kind: 'table',
    path: 'fixtures/tables/config.json',
    bytes: await sizeOf('tables/config.json'),
    source: 'fixture',
    meta: { format: 'json', fixture: true },
  },
  {
    id: 'blocks',
    kind: 'table',
    path: 'fixtures/tables/blocks.json',
    bytes: await sizeOf('tables/blocks.json'),
    source: 'fixture',
    meta: { format: 'json', fixture: true, grid: { columns: atlas.columns, rows: atlas.rows } },
  },
  {
    id: 'atlas',
    kind: 'texture',
    path: 'fixtures/textures/atlas.png',
    bytes: await sizeOf('textures/atlas.png'),
    source: 'fixture',
    meta: { format: 'png', width: atlasW, height: atlasH, columns: atlas.columns, rows: atlas.rows, fixture: true },
  },
  {
    id: 'chunk_0_0',
    kind: 'world',
    path: 'fixtures/world/chunk_0_0.dqbworld',
    bytes: await sizeOf('world/chunk_0_0.dqbworld'),
    source: 'fixture',
    meta: { format: 'dqbworld', version: 1, chunk: { x: 0, y: 1, z: 0 }, fixture: true },
  },
  {
    id: 'marker',
    kind: 'model',
    path: 'fixtures/models/marker.glb',
    bytes: await sizeOf('models/marker.glb'),
    source: 'fixture',
    meta: { format: 'glb', fixture: true },
  },
];

await writeFile(join(engine, 'public', 'assets', 'manifest.json'), JSON.stringify(entries, null, 2) + '\n');

console.log('fixtures written:');
for (const e of entries) console.log(`  ${e.kind.padEnd(8)} ${e.id.padEnd(10)} ${e.bytes} bytes  ${e.path}`);
