// Wave 6-A: dump selected bgp index entries (cell footprint vs model).
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const index = JSON.parse(await readFile(join(resolve(here, '..'), 'public', 'assets', 'real', 'bgp', 'index.json'), 'utf8'));
const keys = process.argv.slice(2).map(Number);
for (const part of index.parts) {
  if (keys.length === 0 || keys.includes(part.key)) {
    console.log(`${part.key} ${part.name} cell=${JSON.stringify(part.cell)} roomObject=${part.roomObject} isRoom=${part.isRoom} light=${part.isLight} r=${part.lightRadius}`);
  }
}
