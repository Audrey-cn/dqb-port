// Wave 7 forensics #6: where is stage01_01_refugees01 attributed?
// Run: cd engine && node scripts/inspect-wave7-attribute.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const content = JSON.parse(await readFile(join(repo, 'pipeline', 'out', 'data', 'runtime', 'content_index.json'), 'utf8'));
const names = ['stage01_01_refugees01', 'stage01_01_tutorial01', 'stage02_01_startpoint', 'stage03_01_startpoint', 'stage04_01_startpoint', 'freecraft_02_house', 'pub03_1'];
for (const name of names) {
  let found = null;
  for (const [id, chapter] of Object.entries(content.chapters)) {
    if (chapter.levels.some((level) => level.name === name)) found = { chapter: id, entry: chapter.levels.find((level) => level.name === name) };
  }
  const un = content.unattributedLevels.find((level) => level.name === name);
  console.log(name, '->', JSON.stringify(found), 'unattributed:', JSON.stringify(un ?? null));
}
console.log('chapter 1 first 25 levels:', JSON.stringify(content.chapters['1'].levels.slice(0, 25).map((l) => l.name)));
console.log('unattributed sample stageGuess distribution:');
const counts = {};
for (const level of content.unattributedLevels) counts[level.stageGuess] = (counts[level.stageGuess] ?? 0) + 1;
console.log(JSON.stringify(counts));
