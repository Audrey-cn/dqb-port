/**
 * Chapter defence battles. QuestAsset._StartWave -> WaveAsset._Phase ->
 * consecutive WavePhaseAsset rows. A single battle may contain several
 * type-2 checkpoints, followed by another type-1 spawn group.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { wildData } from './wild-data.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));

function required(map, id, name) {
  const value = map.get(id);
  if (!value) throw new Error(`sync-waves: missing ${name} ${id}`);
  return value;
}

function readWave(quest, waves, phases) {
  const wave = required(waves, quest._StartWave, 'WaveAsset');
  const rows = [];
  for (let key = wave._Phase; phases.has(key); key++) {
    const p = phases.get(key);
    if (rows.length && p._JLabel) break;
    const monsters = [];
    for (let i = 0; i < p._Monsters.length; i++) {
      const id = p._Monsters[i], count = p._MonsterNums[i];
      if (id && count > 0) monsters.push({ id, count, group: p._Groups[i] });
      else if (id || count) throw new Error(`sync-waves: mismatched monster/count at phase ${key} slot ${i}`);
    }
    rows.push({
      id: key, type: p._Type, condition: p._Condition,
      args: [p._ConditionArg0, p._ConditionArg1], limitTime: p._LimitTime,
      popPosition: p._PopPosition, minDistance: p._PopDistanceMin, maxDistance: p._PopDistanceMax,
      monsters,
    });
  }
  if (rows[0]?.type !== 1 || rows.at(-1)?.type !== 2) {
    throw new Error(`sync-waves: incomplete phases for wave ${wave._key}`);
  }
  return {
    id: wave._key, quest: quest._key, chapter: quest._Stage, phase: wave._Phase,
    bgm: wave._BGM, rewardItem: wave._RewardItem, rewardCount: wave._RewardItemCount,
    diorama: wave._WaveDiorama, cutscene: wave._Cutscene, levelUp: wave._IsLevelUp,
    startDirection: wave._StartDirection, endDirection: wave._EndDirection,
    phases: rows,
  };
}

function clipsFor(names) {
  const first = (...choices) => choices.find(name => names.includes(name)) ?? null;
  return {
    idle: first('cbbm_id0', 'cbbm_th_id0'),
    walk: first('cbbm_walk'), run: first('cbbm_run'),
    attack: first('cbbm_atk0', 'cbbm_atk1', 'cbbm_atk2', 'cbbm_atk3'),
    damage: first('cbbm_dmg', 'cbbm_th_dmg'), death: first('cbbm_ded'),
  };
}

function outputMonster(monster, modelPath, body) {
  const m = monster;
  const { ja, zh, en } = m.name;
  const drops = [];
  for (let i = 0; i < m._DropItems.length; i++) {
    if (!m._DropItems[i]) continue;
    drops.push({
      item: m._DropItems[i], rate: m._DropRates[i], min: m._DropMinCounts[i], max: m._DropMaxCounts[i],
    });
  }
  return {
    id: m._key, name: { ja, zh, en }, hp: m._HP, attack: m._Attack, defence: m._Defence,
    radius: m._Radius, height: m._Height, walkSpeed: m._WalkSpeed, runSpeed: m._RunSpeed,
    senseRange: m._SenseRange, linkRange: m._LinkRange, cooldown: m._BattleCooldownTime,
    isDaytimeOnly: m._IsDaytimeOnly, isNightOnly: m._IsNightOnly, model: m._Model,
    modelPath, glb: body.id, clips: body.clips, animationSet: m._AnimationSet, actionTable: m._ActionTable, drops,
  };
}

async function modelInfo(file) {
  const bytes = await readFile(file);
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(8) !== bytes.length) {
    throw new Error('sync-waves: malformed GLB ' + file);
  }
  const doc = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  if (doc.images?.some(row => row.uri && !row.uri.startsWith('data:'))) {
    throw new Error('sync-waves: unexpected external texture in ' + file);
  }
  return {
    format: 'glb', priority: 'cast',
    clips: (doc.animations ?? []).map(a => a.name),
    joints: (doc.skins ?? []).reduce((n, skin) => n + skin.joints.length, 0),
  };
}

/** Called after worlds, pack models and boss models, in place of the pack monsters table. */
export async function syncWaves({ pipelineOut, copySource, writeFileRecorded, manifestEntry, entries }) {
  const repo = resolve(pipelineOut, '../..');
  const data = join(pipelineOut, 'data');
  const gop = async name => (await json(join(data, 'gop', name + 'Asset.json'))).assetList;
  const byKey = rows => new Map(rows.map(row => [row._key, row]));
  const [quests, waveRows, phaseRows, modelRows, names, { levels }] = await Promise.all([
    gop('Quest'), gop('Wave'), gop('WavePhase'), gop('CharacterModel'),
    readFile(join(data, 'joined/monster.jsonl'), 'utf8'),
    json(join(pipelineOut, 'world/_index.json')),
  ]);
  const waveMap = byKey(waveRows), phaseMap = byKey(phaseRows), models = byKey(modelRows);
  // joined/monster.jsonl retains the MonsterAsset fields and adds localized names.
  const monsterMap = byKey(names.trim().split(/\r?\n/).map(line => JSON.parse(line)));
  const waves = quests.filter(q => q._StartWave > 0).map(q => readWave(q, waveMap, phaseMap));
  waves.sort((a,b) => a.id - b.id);
  const {ids,outdoor} = await wildData(pipelineOut);
  for (const wave of waves) {
    for (const phase of wave.phases) for (const spawn of phase.monsters) ids.add(spawn.id);
  }
  const existing = new Map(entries.map(e => [e.id, e]));
  if (existing.has('monsters')) throw new Error('sync-waves: remove pack monsters from the first table pass');
  // Cover every shipped header including pub03_1, and chapter headers that
  // have no current travel route. Exclude the old stage1_* test maps.
  for (const [name, level] of Object.entries(levels)) {
    if (!level.nMonster || (!existing.has('world:' + name) && !/^stage0[1-4]_/.test(name))) continue;
    const header = await json(join(pipelineOut, 'world', level.header));
    for (const marker of header.monsters) if (marker.monsterId > 0) ids.add(marker.monsterId);
  }
  const bodies = new Map();
  const monsters = [];
  const scratch = await mkdtemp(join(tmpdir(), 'dqb-wave-models-'));
  let added = 0;
  try {
    for (const id of [...ids].sort((a,b) => a - b)) {
      const m = required(monsterMap, id, 'MonsterAsset');
      const modelPath = required(models, m._Model, 'CharacterModelAsset')._Path;
      if (!bodies.has(modelPath)) {
        const match = /^gra\/chara\/monster\/(m\d+)\/(e\d+)\/\2$/.exec(modelPath);
        if (!match) throw new Error('sync-waves: unsupported model path ' + modelPath);
        const name = 'monster_' + match[1] + '_' + match[2];
        const modelId = name === 'monster_m001_e001' ? 'character:monster_m001' : 'character:' + name;
        const packed = existing.get(modelId);
        let names = packed?.meta?.clips;
        if (!names) {
          if (packed) {
            // Prior passes may publish a full GLB or an animation-trimmed
            // variant. Read the actual artifact selected by its manifest.
            names = (await modelInfo(join(repo, 'engine/public/assets', packed.path))).clips;
          } else {
            const input = join('art/characters', modelPath + '.glb');
            const file = join(scratch, name + '.glb');
            execFileSync(join(repo, '.venv/bin/python'), [
              '-I', join(repo, 'pipeline/pack/glb_trim.py'), join(pipelineOut, input), file,
            ]);
            const meta = await modelInfo(file);
            names = meta.clips;
            const path = 'real/characters/' + name + '.glb';
            const bytes = await copySource(file, path);
            added += bytes;
            manifestEntry({ id: modelId, kind: 'model', path, bytes, source: 'pipeline/out/' + input, meta });
          }
        }
        const clips = clipsFor(names);
        if (!clips.idle) throw new Error('sync-waves: missing idle clip for ' + modelPath);
        bodies.set(modelPath, { id: modelId, clips });
      }
      monsters.push(outputMonster(m, modelPath, bodies.get(modelPath)));
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const path = 'real/tables/monsters.json';
  const source = 'pipeline/out/data/{joined/monster.jsonl,gop/{CharacterModel,Quest,Wave,WavePhase,Biome,BiomeBGParts,LevelArea,StageLevelArea,StagePopTable,GroundPopTable,MonsterPopTable,MonsterGroup,MonsterPopData,Monster}Asset.json} + pipeline/out/world/biomap_stage*.json';
  const bytes = await writeFileRecorded(path, JSON.stringify({ $source: source, count: monsters.length, monsters, waves, outdoor }));
  manifestEntry({
    id: 'monsters', kind: 'table', path, bytes, source,
    meta: { priority: 'first', monsters: monsters.length, waves: waves.length },
  });
  console.log(`waves: ${waves.length} quests, ${monsters.length} monsters, ${bodies.size} bodies (+${(added / 1048576).toFixed(2)} MiB)`);
}
