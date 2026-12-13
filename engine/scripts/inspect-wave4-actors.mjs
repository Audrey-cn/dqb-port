// Wave-4 join receipt #3: diorama actor rows, names, model paths, clips.
// Run: cd engine && node scripts/inspect-wave4-actors.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const art = join(repo, 'pipeline', 'out', 'art', 'characters');

async function rows(name) {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
}

const actors = await rows('DioramaActorAsset');
const actorBy = new Map(actors.map((r) => [r._key, r]));
const models = await rows('CharacterModelAsset');
const modelBy = new Map(models.map((r) => [r._key, r]));
const texts = await rows('TextAsset');
const textBy = new Map(texts.map((r) => [r._key, r]));
const textsEN = await rows('TextAssetEN');
const textENBy = new Map(textsEN.map((r) => [r._key, r]));

console.log(`DioramaActor rows ${actors.length}`);
for (const id of [0, 1, 2, 3, 4, 5, 9, 28, 65, 66, 67, 68, 69, 70]) {
  const row = actorBy.get(id);
  if (row === undefined) { console.log(`  id ${id}: MISSING`); continue; }
  const name = textBy.get(row._Name);
  const nameEN = textENBy.get(row._Name);
  console.log(`  id ${id}: jlabel ${row._jlabel} nameId ${row._Name} name ${name ? name._Text : '?'} en ${nameEN ? nameEN._Text : '?'} hair ${row._HairModel} face ${row._FaceModel} body ${row._BodyModel} monster ${row._ModelMonster} scene ${row._DefaultScene} timeline ${row._DefaultTimeline}`);
  for (const modelId of [row._HairModel, row._FaceModel, row._BodyModel, row._ModelMonster]) {
    if (!modelId) continue;
    const model = modelBy.get(modelId);
    console.log(`     model ${modelId}: ${model ? model._Path : 'MISSING'}`);
  }
}

console.log('\n== actor distribution ==');
const bodyIds = new Set(actors.filter((r) => r._BodyModel).map((r) => r._BodyModel));
const monsterIds = new Set(actors.filter((r) => r._ModelMonster).map((r) => r._ModelMonster));
console.log(`body model ids ${bodyIds.size}: ${[...bodyIds].join(',')}`);
console.log(`monster model ids ${monsterIds.size}: ${[...monsterIds].join(',')}`);
let named = 0;
for (const row of actors) if (textBy.has(row._Name) && textBy.get(row._Name)._Text) named++;
console.log(`actors with resolved name text: ${named}/${actors.length}`);

console.log('\n== model entries sample in catalog ==');
const catalog = JSON.parse(await readFile(join(art, 'catalog.json'), 'utf8'));
console.log(Object.keys(catalog));
const firstModel = catalog.families.c003.models[0];
console.log(JSON.stringify(firstModel, null, 1).slice(0, 1800));

console.log('\n== body models used by actors that exist in catalog ==');
const catalogGlbs = new Set();
for (const family of Object.values(catalog.families)) for (const model of family.models ?? []) catalogGlbs.add(model.path ?? model.glb ?? '');
const catalogPaths = new Set([...catalogGlbs].map((p) => p.replace(/^art\/characters\//, '').replace(/\.glb$/, '')));
for (const row of actors.filter((a) => a._BodyModel && a._ModelMonster === 0).slice(0, 30)) {
  const model = modelBy.get(row._BodyModel);
  const path = model?._Path ?? '?';
  console.log(`  actor ${row._key} body ${row._BodyModel} ${path} inCatalog=${catalogPaths.has(path)} name ${textBy.get(row._Name)?._Text ?? ''}`);
}
