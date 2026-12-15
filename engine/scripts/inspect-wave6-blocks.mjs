// Wave 6-A: print the names/properties of the block ids seen around doors.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const out = join(resolve(here, '..'), 'public', 'assets', 'real');
const blocks = JSON.parse(await readFile(join(out, 'tables', 'blocks.json'), 'utf8'));
const ids = process.argv.slice(2).map(Number);
for (const id of ids) {
  const b = blocks.blocks.find((row) => row.id === id);
  const name = b?.name;
  const label = typeof name === 'string' ? name : JSON.stringify(name);
  console.log(`${id}: ${label} solid=${b?.solid} hp=${b?.hp} roomObject=${b?.roomObject}`);
}
