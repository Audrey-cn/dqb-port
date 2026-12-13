// Wave-5 receipt: can the PNG hue recover the sorted biome-id index?
// Run: cd engine && node scripts/inspect-wave5-biomes.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const real = join(here, '..', 'public', 'assets', 'real', 'tables');

const readGop = async (name) => {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
};
const readReal = async (name) => JSON.parse(await readFile(join(real, name), 'utf8'));

const biomap = await readReal('biomemap_stage1.json');
const biomes = await readGop('BiomeAsset');
const blockRows = await readGop('BiomeBlockAsset');
const blockByKey = new Map(blockRows.map((row) => [row._key, row]));

console.log('== recovered cluster hues (stage1) ==');
const GOLD = 0.6180339887;
for (const cluster of biomap.clusters.slice(0, 40)) {
  let index = -1;
  let best = Infinity;
  for (let i = 0; i < 80; i++) {
    const candidate = (i * GOLD) % 1.0;
    const d = Math.min(Math.abs(candidate - cluster.hue), 1 - Math.abs(candidate - cluster.hue));
    if (d < best) { best = d; index = i; }
  }
  console.log(`  rank ${cluster.rank} hue ${cluster.hue} cells ${cluster.cells} -> palette index ${index} (err ${best.toFixed(5)})`);
}

console.log('\n== BiomeAsset rows ==');
const usable = biomes.filter((row) => row._key > 0 && row._Blocks?.some((b) => b !== 0));
console.log(`rows ${biomes.length}, key>0 ${biomes.filter((r) => r._key > 0).length}, with blocks ${usable.length}`);
console.log(`  first ids: ${usable.slice(0, 40).map((r) => r._key).join(',')}`);
for (const row of biomes.filter((r) => r._key >= 1 && r._key <= 12)) {
  console.log(`  biome ${row._key} ${row._jlabel} type ${row._Type} swap ${row._MapSwapEnable} h ${row._HeightMin}..${row._HeightMax} noise ${row._Noise} blocks ${JSON.stringify(row._Blocks)} rates ${JSON.stringify(row._BlockRates)}`);
  for (const blockKey of row._Blocks.filter((b) => b > 0)) {
    const rule = blockByKey.get(blockKey);
    console.log(`     rule ${blockKey}: ${rule ? JSON.stringify({ block: rule._Block, range: rule._RangeCondition, args: rule._RangeConditionArgs, setting: rule._SettingCondition, settingArgs: rule._SettingConditionArgs, noise: rule._Noise, jlabel: rule._jlabel }) : 'MISSING'}`);
  }
}

console.log('\n== BiomeBlockAsset grouping by tens ==');
const groups = new Map();
for (const row of blockRows) {
  if (row._key === 0) continue;
  const group = Math.floor(row._key / 10);
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push(row);
}
console.log(`groups ${groups.size}`);
for (const [group, rows] of [...groups.entries()].slice(0, 12)) {
  console.log(`  group ${group}: ${rows.map((r) => `${r._key}:${r._Block}/${r._RangeCondition}`).join(' ')}`);
}
