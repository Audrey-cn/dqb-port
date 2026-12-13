// Wave 6-A: verify BGParts GLB nodes carry no local transforms (so primitives
// can be merged without baking matrices).
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const bgpDir = join(resolve(here, '..'), 'public', 'assets', 'real', 'bgp');
const index = JSON.parse(await readFile(join(bgpDir, 'index.json'), 'utf8'));
let withTransform = 0;
let multiPrimitive = 0;
let nonEmbedded = 0;
let withMaterials = 0;
let withVertexColors = 0;
const details = [];
const matDetails = [];
for (const part of index.parts) {
  const buf = await readFile(join(bgpDir, `${part.key}.glb`));
  let offset = 12;
  let json = null;
  while (offset < buf.length) {
    const length = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) json = JSON.parse(buf.toString('utf8', offset + 8, offset + 8 + length));
    offset += 8 + length;
  }
  const nodes = json.nodes ?? [];
  const transformed = nodes.some((n) => n.matrix || n.translation || n.rotation || n.scale);
  if (transformed) {
    withTransform++;
    if (details.length < 10) details.push(`${part.key} ${part.name}: ${JSON.stringify(nodes)}`);
  }
  const prims = (json.meshes ?? []).reduce((sum, m) => sum + m.primitives.length, 0);
  if (prims > 1) multiPrimitive++;
  if ((json.buffers ?? []).some((b) => typeof b.uri === 'string')) nonEmbedded++;
  if ((json.materials ?? []).length > 0) {
    withMaterials++;
    if (matDetails.length < 6) matDetails.push(`${part.key} ${part.name}: ${JSON.stringify(json.materials)}`);
  }
  const colors = (json.meshes ?? []).some((m) => m.primitives.some((p) => p.attributes.COLOR_0 !== undefined));
  if (colors) withVertexColors++;
}
console.log(`parts ${index.parts.length}: nodes with transforms ${withTransform}, multi-primitive ${multiPrimitive}, non-embedded buffers ${nonEmbedded}, materials ${withMaterials}, vertex colors ${withVertexColors}`);
for (const line of matDetails) console.log(line);
for (const line of details) console.log(line);
