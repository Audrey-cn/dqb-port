// Wave-5 data receipt: BGPart doors/lights, biome tables, diorama mapping.
// Run: cd engine && node scripts/inspect-wave5-data.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const world = join(repo, 'pipeline', 'out', 'world');

const gopRows = async (name) => {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
};

const parts = await gopRows('BGPartsAsset');
const cells = await gopRows('BGPartsCellAsset');
const partsBy = new Map(parts.map((r) => [r._key, r]));
const cellBy = new Map(cells.map((r) => [r._key, r]));
const define = await gopRows('BiomeDefineAsset');

/** BGPartsAsset has no exported _Kind column; doors are inferred by label. */
function isDoor(part) {
  return /扉|ゲート|ドア|門/.test(part._jlabel ?? '');
}

console.log('== BGPartsAsset field presence ==');
const kinds = new Map();
for (const row of parts) kinds.set(row._Kind ?? 'missing', (kinds.get(row._Kind ?? 'missing') ?? 0) + 1);
console.log('kinds', [...kinds.entries()]);
console.log('rows', parts.length, 'with kind6/10', parts.filter((r) => isDoor(r)).length);
let lightCount = 0;
for (const row of parts) {
  if ((row._PointLightRadius ?? 0) > 0 || row._IsLightSwitch === 1 || (row._PointLightColor ?? 0) !== 68) lightCount++;
}
console.log('light-ish parts', lightCount);
for (const row of parts.filter((r) => isDoor(r)).slice(0, 12)) {
  console.log(`  door part ${row._key} kind ${row._Kind} cell ${row._Cell} size ${JSON.stringify(cellBy.get(row._Cell)?.Size)} roomObject ${row._RoomObject} lightR ${row._PointLightRadius} jlabel ${row._jlabel}`);
}
for (const row of parts.filter((r) => (r._PointLightRadius ?? 0) > 0).slice(0, 10)) {
  console.log(`  light part ${row._key} kind ${row._Kind} radius ${row._PointLightRadius} cell ${row._Cell} jlabel ${row._jlabel}`);
}

console.log('\n== BGParts records by level: doors/lights ==');
for (const level of ['freecraft_02_house', 'stage01_03_quest01', 'stage04_04_dragonlordcastle', 'stage01_01_refugees01', 'pub03_1']) {
  const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
  const records = header.bgParts;
  const doorRecords = records.filter((r) => {
    const part = partsBy.get(r.bgPartsId);
    return part && (isDoor(part));
  });
  const lightRecords = records.filter((r) => {
    const part = partsBy.get(r.bgPartsId);
    return part && (part._PointLightRadius ?? 0) > 0;
  });
  console.log(`  ${level}: bg ${records.length}, doors ${doorRecords.length}, lights ${lightRecords.length}`);
  for (const d of doorRecords.slice(0, 6)) {
    const part = partsBy.get(d.bgPartsId);
    console.log(`    door @${d.posX},${d.posY},${d.posZ} dir ${d.dir} id ${d.bgPartsId} kind ${part._Kind} size ${JSON.stringify(cellBy.get(part._Cell)?.Size)}`);
  }
  for (const l of lightRecords.slice(0, 4)) {
    console.log(`    light @${l.posX},${l.posY},${l.posZ} id ${l.bgPartsId} radius ${partsBy.get(l.bgPartsId)._PointLightRadius}`);
  }
}

console.log('\n== BiomeDefine cave rows ==');
for (const row of define.filter((r) => r._key >= 6 && r._key <= 11)) {
  console.log(`  ${row._key} ${row._jlabel} = ${row._Param}`);
}

console.log('\n== DioramaResource mapping for synced levels ==');
const resources = await gopRows('DioramaResourceAsset');
const byFile = new Map(resources.map((r) => [r._FileName, r]));
const dioramas = await gopRows('DioramaAsset');
const byResource = new Map(dioramas.map((r) => [r._Resource, r]));
for (const level of ['stage01_01_refugees01', 'freecraft_02_house', 'stage01_03_quest01', 'stage04_04_dragonlordcastle', 'pub03_1', 'boss1_1', 'stage02_01_craftstation01']) {
  const resource = byFile.get(level);
  if (!resource) { console.log(`  ${level}: resource MISSING`); continue; }
  const diorama = byResource.get(resource._key);
  console.log(`  ${level}: resource ${resource._key} ${resource._jlabel} -> diorama ${diorama?._key} stage ${diorama?._Stage} area ${diorama?._LevelArea} biome ${diorama?._Biome} hcorr ${diorama?._HeightCorrectionRange}`);
}

console.log('\n== dioramas per biome (small sample of biome ids 1..8) ==');
for (const biome of [1, 2, 3, 4, 5, 6, 7, 8]) {
  const rows = dioramas.filter((r) => r._Biome === biome);
  console.log(`  biome ${biome}: ${rows.length} dioramas: ${rows.slice(0, 6).map((r) => r._key).join(',')}`);
}
