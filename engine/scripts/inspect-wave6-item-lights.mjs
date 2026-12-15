// Wave 6-A: items that place the given BGParts ids.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const items = JSON.parse(await readFile(join(out, 'tables', 'items.json'), 'utf8'));
for (const partKey of process.argv.slice(2).map(Number)) {
  const matches = items.items.filter((item) => item.bgPart === partKey);
  console.log(`bgPart ${partKey}: ${matches.map((item) => `${item.id} ${item.name?.en ?? item.name?.ja}`).join(' | ') || 'no item'}`);
}
