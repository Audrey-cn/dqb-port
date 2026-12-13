// Computes the transitive external-texture set for the currently curated
// BGParts GLBs (real/bgp/index.json) by reading each GLB's JSON chunk and
// collecting `images[].uri`. Read-only report used to size the sync copy.
//
// Run: cd engine && node scripts/inspect-wave6e-textures.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const engine = resolve(here, '..');
const repo = resolve(engine, '..');
const bgpSource = join(repo, 'pipeline', 'out', 'art', 'bgp');
const curated = JSON.parse(await readFile(join(engine, 'public', 'assets', 'real', 'bgp', 'index.json'), 'utf8'));

function glbJson(buffer) {
  let offset = 12;
  while (offset < buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (type === 0x4e4f534a) return JSON.parse(buffer.toString('utf8', data, data + length));
    offset += 8 + length;
  }
  throw new Error('GLB has no JSON chunk');
}

const uris = new Set();
const perPart = [];
let glbBytes = 0;
let textureBytes = 0;
let missingImages = 0;
let texturedParts = 0;
let primitiveCount = 0;
let materialCount = 0;
let alphaModes = { OPAQUE: 0, MASK: 0, BLEND: 0 };
let doubleSided = 0;
let billboardish = 0;
for (const part of curated.parts) {
  const buffer = await readFile(join(bgpSource, `${part.key}.glb`));
  glbBytes += buffer.length;
  const json = glbJson(buffer);
  const partUris = new Set();
  for (const image of json.images ?? []) {
    if (typeof image.uri !== 'string' || image.uri.startsWith('data:')) continue;
    partUris.add(image.uri);
    uris.add(image.uri);
  }
  if (partUris.size > 0) texturedParts++;
  primitiveCount += (json.meshes ?? []).reduce((sum, mesh) => sum + mesh.primitives.length, 0);
  for (const material of json.materials ?? []) {
    materialCount++;
    alphaModes[material.alphaMode ?? 'OPAQUE'] = (alphaModes[material.alphaMode ?? 'OPAQUE'] ?? 0) + 1;
    if (material.doubleSided === true) doubleSided++;
    const shader = material.extras?.unityShader ?? '';
    if (/CullOff/.test(shader)) billboardish++;
  }
  let partTextureBytes = 0;
  for (const uri of partUris) {
    const bytes = await readFile(join(bgpSource, uri)).then((b) => b.length, () => null);
    if (bytes === null) { missingImages++; continue; }
    partTextureBytes += bytes;
  }
  perPart.push({ key: part.key, textures: partUris.size, bytes: partTextureBytes });
}

for (const uri of uris) {
  const bytes = await readFile(join(bgpSource, uri)).then((b) => b.length, () => null);
  if (bytes !== null) textureBytes += bytes;
}

console.log(`curated parts:   ${curated.parts.length}`);
console.log(`curated GLB:     ${glbBytes} bytes (${(glbBytes / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`textured parts:  ${texturedParts}/${curated.parts.length}`);
console.log(`unique textures: ${uris.size} / 571 source PNGs`);
console.log(`texture bytes:   ${textureBytes} (${(textureBytes / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`missing images:  ${missingImages}`);
console.log(`primitives:      ${primitiveCount}  materials: ${materialCount}  alphaModes: ${JSON.stringify(alphaModes)}  doubleSided: ${doubleSided}  CullOff materials: ${billboardish}`);
console.log(`total bgp payload: ${(glbBytes + textureBytes) / 1024 / 1024} MiB`);
const top = [...perPart].sort((a, b) => b.bytes - a.bytes).slice(0, 10);
console.log('heaviest parts:', top.map((p) => `${p.key}:${p.textures}tx/${(p.bytes / 1024).toFixed(0)}kB`).join(' '));
