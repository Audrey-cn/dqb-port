// Wave 6-A: list items whose ItemUseAsset._BGParts is set, and look up a part.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const items = JSON.parse(await readFile(join(out, 'tables', 'items.json'), 'utf8'));
const parts = JSON.parse(await readFile(join(out, 'bgp', 'index.json'), 'utf8'));
const exported = new Map(parts.parts.map((p) => [p.key, p.name]));
const bg = items.items.filter((i) => i.bgPart > 0);
console.log(`items with bgPart: ${bg.length}`);
const shown = bg.filter((i) => exported.has(i.bgPart));
console.log(`of those, exported parts: ${shown.length}`);
for (const i of shown.slice(0, 25)) {
  console.log(`item ${i.id} ${JSON.stringify(i.name)} -> bgPart ${i.bgPart} ${exported.get(i.bgPart)} (block ${i.block})`);
}
const doorItems = bg.filter((i) => [69, 70, 71, 72, 73, 193, 202, 203, 204, 206, 216, 255, 280].includes(i.bgPart));
console.log('\ndoor items:', doorItems.map((i) => `${i.id}:${i.name?.ja}=>${i.bgPart}`).join(', '));
