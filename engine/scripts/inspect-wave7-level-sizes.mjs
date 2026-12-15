// Wave 7 forensics #4: world index entry shape + headers of chapter start levels.
// Run: cd engine && node scripts/inspect-wave7-level-sizes.mjs
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const worldDir = join(repo, 'pipeline', 'out', 'world');
const index = JSON.parse(await readFile(join(worldDir, '_index.json'), 'utf8'));
const levels = index.levels;

const levelNames = [
  'stage01_01_tutorial01',
  'stage01_01_town',
  'stage01_01_refugees01',
  'stage02_01_startpoint',
  'stage02_01_town',
  'stage02_01_craftstation01',
  'stage03_01_startpoint',
  'stage03_01_town',
  'stage04_01_startpoint',
  'stage04_02_town',
  'stage04_04_dragonlordcastle',
  'freecraft_02_house',
];

console.log('sample index entry:', JSON.stringify(levels['stage01_01_tutorial01'], null, 1));
for (const name of levelNames) {
  const entry = levels[name];
  if (entry === undefined) {
    console.log(`${name}: NOT EXPORTED`);
    continue;
  }
  const header = JSON.parse(await readFile(join(worldDir, entry.header), 'utf8'));
  const npcIds = [...new Set(header.npcs.map((n) => n.npcId))];
  const monsterIds = [...new Set(header.monsters.map((m) => m.monsterId))];
  console.log(`${name}: blocks=${entry.blocks} header=${entry.header}`);
  console.log(`   size=${entry.sizeX}x${entry.sizeY}x${entry.sizeZ} cells=${entry.cells} ground=${entry.groundHeight} fluid=${entry.hasFluid} nNpc=${entry.nNpc} nMon=${entry.nMonster} nBgp=${entry.nBgParts}`);
  console.log(`   npcIds=${JSON.stringify(npcIds.slice(0, 12))} monsterIds=${JSON.stringify(monsterIds)} headerKeys=${Object.keys(header).join(',')}`);
}
