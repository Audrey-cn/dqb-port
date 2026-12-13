// Wave 6-A: read the GLB JSON chunk of a BGParts file and print node transforms
// plus POSITION accessor bounds (local-space extents/origin).
// Run: node scripts/inspect-wave6-glb.mjs 69 [79]
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const bgp = join(resolve(here, '..'), 'public', 'assets', 'real', 'bgp');
for (const key of process.argv.slice(2)) {
  const buf = await readFile(join(bgp, `${key}.glb`));
  let offset = 12;
  let json = null;
  while (offset < buf.length) {
    const length = buf.readUInt32LE(offset);
    const type = buf.readUInt32LE(offset + 4);
    if (type === 0x4e4f534a) json = JSON.parse(buf.toString('utf8', offset + 8, offset + 8 + length));
    offset += 8 + length;
  }
  console.log(`\n### ${key}.glb`);
  console.log('nodes:', JSON.stringify(json.nodes));
  console.log('scenes:', JSON.stringify(json.scenes));
  console.log('materials:', JSON.stringify(json.materials ?? []));
  for (const [i, mesh] of (json.meshes ?? []).entries()) {
    for (const primitive of mesh.primitives) {
      const acc = json.accessors[primitive.attributes.POSITION];
      console.log(`  mesh ${i} POSITION count ${acc.count} min ${JSON.stringify(acc.min)} max ${JSON.stringify(acc.max)}`);
    }
  }
}
