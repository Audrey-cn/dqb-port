// Wave-4 join receipt: NPCs, quest scenes/dialogue, monsters, models.
// Run: cd engine && node scripts/inspect-wave4-data.mjs

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const gop = join(repo, 'pipeline', 'out', 'data', 'gop');
const joined = join(repo, 'pipeline', 'out', 'data', 'joined');
const world = join(repo, 'pipeline', 'out', 'world');
const art = join(repo, 'pipeline', 'out', 'art', 'characters');

async function rows(name) {
  const data = JSON.parse(await readFile(join(gop, `${name}.json`), 'utf8'));
  return Array.isArray(data) ? data : data.assetList ?? [];
}
async function jsonl(name) {
  const text = await readFile(join(joined, `${name}.jsonl`), 'utf8');
  return text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

const npcs = await jsonl('town_npc');
const quests = await jsonl('quest');
const monsters = await jsonl('monster');
const stages = await jsonl('stage');
const modelRows = await rows('CharacterModelAsset');
const modelByKey = new Map(modelRows.map((row) => [row._key, row]));
const event1 = await rows('EventScene1Asset');
const event1ByKey = new Map(event1.map((row) => [row._key, row]));
const balloons = await rows('BalloonAsset');
const balloonsByKey = new Map(balloons.map((row) => [row._key, row]));
const actTables = await rows('MonsterActTableAsset');
const actByKey = new Map(actTables.map((row) => [row._key, row]));
const dropGroups = await rows('MonsterDropGroupAsset');

for (const level of ['stage01_01_refugees01', 'freecraft_02_house', 'pub03_1', 'stage01_03_quest01']) {
  const header = JSON.parse(await readFile(join(world, `${level}.header.json`), 'utf8'));
  console.log(`\n== ${level}: npcs ${header.npcs.length}, monsters ${header.monsters.length}, bg ${header.bgParts.length} ==`);
  for (const npc of header.npcs.slice(0, 6)) console.log('  npc', JSON.stringify(npc));
  for (const monster of header.monsters.slice(0, 6)) console.log('  monster', JSON.stringify(monster));
  const npcIds = [...new Set(header.npcs.map((n) => n.npcId))];
  console.log('  npc ids', npcIds.join(','));
  const monsterIds = [...new Set(header.monsters.map((m) => m.monsterId))];
  console.log('  monster ids', monsterIds.join(','));
  for (const id of npcIds.slice(0, 6)) {
    const row = npcs.find((candidate) => candidate._key === id);
    console.log(`  npc row ${id}:`, row ? JSON.stringify({
      jlabel: row._jlabel, name: row.name, stage: row._Stage, modelMonster: row._ModelMonster,
      hair: row._HairModel, face: row._FaceModel, body: row._BodyEquips, talk: row._TalkScene,
      hp: row._HP, job: row._Job,
      balloons: {
        weakness: row._WeaknessBalloon, recovery: row._RecoveryBalloon, sick: row._SickBalloon,
      },
    }) : 'MISSING');
    if (row) {
      for (const modelId of [row._HairModel, row._FaceModel, ...row._BodyEquips, row._ModelMonster]) {
        if (!modelId) continue;
        const model = modelByKey.get(modelId);
        console.log(`    model ${modelId}: ${model ? `${model._Path} (${model._jlabel})` : 'MISSING'}`);
      }
    }
  }
  for (const id of monsterIds.slice(0, 6)) {
    const row = monsters.find((candidate) => candidate._key === id);
    console.log(`  monster row ${id}:`, row ? JSON.stringify({
      name: row.name, hp: row._HP, attack: row._Attack, defence: row._Defence, model: row._Model,
      anim: row._AnimationSet, act: row._ActionTable, sense: row._SenseRange, link: row._LinkRange,
      walk: row._WalkSpeed, run: row._RunSpeed, cooldown: row._BattleCooldownTime,
      drops: [row._DropItems, row._DropRates, row._DropMinCounts, row._DropMaxCounts, row._DropGroup],
      day: row._IsDaytimeOnly, night: row._IsNightOnly,
    }) : 'MISSING');
    if (row) {
      const model = modelByKey.get(row._Model);
      console.log(`    model ${row._Model}: ${model ? `${model._Path} (${model._jlabel})` : 'MISSING'}`);
      const act = actByKey.get(row._ActionTable);
      if (act) console.log(`    act ${row._ActionTable}: ${JSON.stringify(act)}`);
    }
  }
}

console.log('\n== town_npc rows that reference a header id or have names ==');
for (const row of npcs) {
  if (row._key === 0) continue;
  if ((row.name && (row.name.ja || row.name.en)) || row._key <= 30) {
    console.log(`  ${row._key} ${row._jlabel} stage ${row._Stage} modelMon ${row._ModelMonster} hair ${row._HairModel} face ${row._FaceModel} body ${JSON.stringify(row._BodyEquips)} talk ${row._TalkScene} name ${JSON.stringify(row.name)}`);
  }
}

console.log('\n== quest rows of stage 1: scenes, owners, conditions, rewards ==');
const stage1Quests = quests.filter((q) => q._key > 0 && q._Stage === 1);
console.log(`count ${stage1Quests.length}`);
for (const q of stage1Quests.slice(0, 20)) {
  const owner = npcs.find((n) => n._key === q._Owner);
  const rewardItem = q._RewardItem;
  console.log(`  q${q._key} ${q._jlabel} owner ${q._Owner} (${owner ? owner.name?.ja ?? owner._jlabel : '?'}) type ${q._QuestType} condItems ${JSON.stringify(q._ConditionItems)} condQuests ${JSON.stringify(q._ConditionQuests)} townLv ${q._ConditionTownLv} reward ${rewardItem}×${q._RewardItemCount} scenes ${q._BeginScene}/${q._ProgressScene}/${q._CompleteScene} balloon ${q._PlayingBalloon}`);
  for (const sceneId of [q._BeginScene, q._ProgressScene, q._CompleteScene]) {
    if (!sceneId) continue;
    const scene = event1ByKey.get(sceneId);
    console.log(`    scene ${sceneId}: ${scene ? JSON.stringify({ cmd: scene._Command, text: scene._Text, args: scene._Args, jlabel: scene._jlabel }) : 'MISSING EventScene1'}`);
  }
}

console.log('\n== EventScene1 commands histogram (first 300 rows) ==');
const hist = new Map();
for (const row of event1) hist.set(row._Command, (hist.get(row._Command) ?? 0) + 1);
console.log([...hist.entries()]);
for (const row of event1.filter((r) => r._Text && r._Text.length > 0).slice(0, 12)) {
  console.log(`  scene row ${row._key} cmd ${row._Command} args ${JSON.stringify(row._Args)} text ${row._Text.slice(0, 120)}`);
}

console.log('\n== BalloonAsset shape / localized text ==');
console.log(JSON.stringify(balloons.slice(0, 3), null, 1).slice(0, 1600));
for (const id of [1, 2, 3]) {
  const row = balloonsByKey.get(id);
  if (row) console.log(`  balloon ${id}: ${JSON.stringify(row).slice(0, 400)}`);
}
const balloonEN = JSON.parse(await readFile(join(gop, 'BalloonAssetEN.json'), 'utf8'));
const balloonENRows = Array.isArray(balloonEN) ? balloonEN : balloonEN.assetList ?? [];
const enById = new Map(balloonENRows.map((row) => [row._key, row]));
for (const id of [1, 2, 3]) {
  const row = enById.get(id);
  if (row) console.log(`  balloon ${id} EN: ${JSON.stringify(row).slice(0, 400)}`);
}

console.log('\n== stages ==');
for (const stage of stages) console.log(`  ${stage._key} ${stage._jlabel} startDiorama ${stage._StartDiorama} town ${stage._Town} items ${JSON.stringify(stage._Items)} nums ${JSON.stringify(stage._ItemNums)}`);

console.log('\n== MonsterDropGroup sample ==');
console.log(JSON.stringify(dropGroups.slice(0, 2)).slice(0, 900));
