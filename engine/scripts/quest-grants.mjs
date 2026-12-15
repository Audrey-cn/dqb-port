/**
 * Additional runtime fields for quests_all.json. No file writes here.
 * Scene rewards come from stage-local, contiguous command streams. The
 * separate field activities below are explicit Web substitutes for systems
 * missing from the standalone dioramas. See README-WAVE18-PROGRESSION.md.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const byId = (rows) => new Map(rows.map((row) => [row._key, row]));
const GET_ITEM = 14;

export async function questGrants(pipelineOut, quests) {
  const load = async (name) => {
    const file = join(pipelineOut, 'data', 'gop', `${name}Asset.json`);
    return JSON.parse(await readFile(file, 'utf8')).assetList;
  };
  const [items, waves, monsters, bosses, dioramas, resources, treasure, stages,
    npcs, talks, params, blocks, parts, fishing, levelAreas, areas, fishingAreas] = await Promise.all([
    'Item', 'Wave', 'Monster', 'BossContents', 'Diorama', 'DioramaResource', 'Treasure',
    'Stage', 'TownNpc', 'TownNpcTalk', 'BlockParam', 'Block', 'BGParts',
    'FishingHitItemTable', 'LevelArea', 'StageLevelArea', 'FishingArea',
  ].map(async (name) => byId(await load(name))));
  const levelNames = new Set([...resources.values()].map((r) => r._FileName));
  const grants = Object.create(null);
  const put = (key, source, item, count, extra = {}) => {
    if (!items.has(item) || !Number.isInteger(count) || item <= 0 || count <= 0) {
      throw new Error(`Invalid item grant ${key} ${source} ${item} ×${count}`);
    }
    const list = grants[key] ??= [];
    if (!list.some((row) => row.source === source)) list.push({ item, count, source, ...extra });
  };

  for (const chapter of [1, 2, 3, 4]) {
    const scenes = byId(await load(`EventScene${chapter}`));
    const rows = await load(`DioramaContentsStage${chapter}`);
    const story = quests.filter((q) => q.stage === chapter && !q.placeholder);
    const field = (level) => {
      if (!levelNames.has(level)) throw new Error(`Missing diorama resource ${level}`);
      return `f:${chapter}:${level}`;
    };
    const levelFor = (id) => resources.get(dioramas.get(id)?._Resource)?._FileName;
    // Keep unique story items behind the corresponding accepted quest. The
    // original field event may have more conditions than the board can model.
    const gate = (item) => {
      const required = story.find((q) => [4, 5].includes(q.type) && q.completeArgs[0] === item);
      return required ? { activeQuest: required.id } : {};
    };
    const scene = (key, first, extra = {}) => {
      if (!first) return;
      for (let id = first; scenes.get(id)?._Command; id++) {
        const row = scenes.get(id);
        if (row._Command !== GET_ITEM) continue;
        const [item, count] = row._Args;
        put(key, `EventScene${chapter}/${id}`, item, count,
          key.startsWith('f:') ? { ...gate(item), ...extra } : extra);
      }
    };
    const guaranteedDrop = (key, monsterId) => {
      const m = monsters.get(monsterId);
      if (!m) return;
      m._DropItems.forEach((item, slot) => {
        if (!item || m._DropRates[slot] !== 255 || m._DropMinCounts[slot] !== m._DropMaxCounts[slot]) return;
        // Monster 622 is a stage-4 DioramaContents spawn, absent from
        // the raw DQBW monster list. Its Staff of Rain feeds recipe 336.
        const active = chapter === 4 && monsterId === 622 && item === 66
          ? { afterQuest: 117 } : gate(item);
        // Only route the missing story drop via field investigation. Ordinary
        // monsters already instantiated by the level use the combat path.
        if (key.startsWith('f:') && !active.activeQuest && !active.afterQuest) return;
        put(key, `Monster/${monsterId}/${slot}`, item, m._DropMinCounts[slot], active);
      });
    };

    for (const q of story) {
      const begin = `q:${q.id}:begin`;
      const end = `q:${q.id}:turnIn`;
      scene(begin, q.sceneIds?.begin);
      scene(end, q.sceneIds?.complete);
      if (q.startWave) {
        const wave = waves.get(q.startWave);
        if (!wave) throw new Error(`Missing wave ${q.startWave} for quest ${q.id}`);
        scene(begin, wave._StartDirection);
        scene(end, wave._EndDirection);
        if (wave._RewardItem) put(end, `Wave/${wave._key}`, wave._RewardItem, wave._RewardItemCount);
      }
      // Guaranteed quest drops are delivered on successful turn-in after
      // a kill. Do not also scatter these three unique items on the floor.
      if (q.type === 8) {
        const boss = [...bosses.values()].filter((b) => b._Stage === chapter && b._BossMonster);
        if (boss.length !== 1) throw new Error(`Ambiguous boss for quest ${q.id}`);
        guaranteedDrop(end, boss[0]._BossMonster);
      }
    }

    // The Princess's TownInScene gives the strength ring used by q113/114.
    // All other town arrivals are keyed to known rescue quests. Do not grant
    // arrival gifts simply because a new game has been started.
    const town = levelFor(stages.get(chapter)._Town);
    for (const npc of npcs.values()) {
      if (npc._Stage !== chapter || !npc._TalkScene) continue;
      const entry = talks.get(npc._TalkScene)?._TownInScene;
      const rescue = story.find((q) => (q.type === 10 || q.type === 14) && q.completeArgs[0] === npc._key);
      const afterQuest = npc._key === 10041 ? 112 : rescue?.id;
      if (entry && afterQuest) scene(field(town), entry, { afterQuest });
    }

    // DioramaAsset._DioramaContents is a labelled group head. _Category 0
    // continues a category. The same integer _Arg denotes different assets
    // depending on its command, so never join by number alone.
    const groups = new Map();
    let group;
    for (const row of rows) {
      if (row._JLabel) {
        group = [];
        groups.set(row._key, group);
      }
      group?.push(row);
    }
    for (const d of dioramas.values()) {
      if (d._Stage !== chapter || !d._Resource || !d._DioramaContents) continue;
      const key = field(levelFor(d._key));
      let category = 0;
      for (const r of groups.get(d._DioramaContents) ?? []) {
        if (r._Category) category = r._Category;
        if (r._Command === 39 || r._Command === 12) { // EVENT_SCENE or TALK
          const extra = chapter === 4 && d._key === 630 ? { activeQuest: 118 } : {};
          scene(key, r._Arg, extra);
        }
        if (r._Command !== 1) continue;
        if (category === 1) guaranteedDrop(key, r._Arg);
        if (category !== 3) continue;
        const chest = treasure.get(r._Arg);
        if (!chest || chest._Monster) continue; // mimic is not a chest reward
        chest._Items.forEach((item, slot) => {
          if (!item) return;
          put(key, `Treasure/${chapter}/${r._key}/${slot}`, item, chest._Nums[slot], gate(item));
        });
      }
    }

    // Repeatable expeditions compress the absent overworld resource, battle
    // and tool loops into user-triggered actions. The level assignment and
    // action pacing are Web choices. Items and counts come from source rows.
    const gather = (level, kind, id, slot = 0, countMultiplier = 1) => {
      const monster = kind === 'Monster' ? monsters.get(id) : null;
      const block = kind === 'Block' ? blocks.get(id) : parts.get(id);
      const source = monster ?? params.get(block?._Param);
      const item = source?._DropItems[slot];
      const count = monster ? monster._DropMinCounts[slot] : source?._DropCounts[slot];
      if (!item || !count || (monster && !monster._DropRates[slot])) {
        throw new Error(`Missing drop for ${kind} ${id} at ${level}`);
      }
      put(field(level), `Survey/${kind}/${id}/${slot}`, item, count * countMultiplier, { repeatable: true });
    };
    for (const [level, partIds, monsterIds, blockIds] of SURVEYS[chapter]) {
      for (const id of partIds) gather(level, 'BGParts', id);
      for (const id of monsterIds) gather(level, 'Monster', id);
      for (const id of blockIds) gather(level, 'Block', id);
    }
    if (chapter === 4) gather('stage04_01_startpoint', 'Monster', 511, 1); // flower for room 90
    // Real ore groups with the original minimum group size. One hand-picked
    // expedition point per area replaces BiomeResourcesJob in standalone maps.
    const deposits = await load('LevelAreaResources');
    for (const [level, areaId] of MINES[chapter]) {
      const area = areas.get(levelAreas.get(areaId)._StageLevelAreas[chapter]);
      const start = deposits.findIndex((r) => r._key === area?._Resources);
      if (start < 0) throw new Error(`Missing resource list for ${level}`);
      for (let i = start; i < deposits.length; i++) {
        const row = deposits[i];
        if (i > start && row._JLabel) break;
        if (row._Block && row._GatherMin) gather(level, 'Block', row._Block, 0, row._GatherMin);
      }
    }
    if (chapter === 2) {
      // q52 points to the fishery. q54 asks for sardines. The actual catch
      // table contains sardines, but the Web action skips chance and timing.
      const area = levelAreas.get(2)._StageLevelAreas[chapter];
      const fishery = [...fishingAreas.values()].find((r) => r._LevelArea === area && r._AreaType === 1);
      const pool = fishing.get(fishery?._ItemTable);
      const fish = story.find((q) => q.id === 54).completeArgs[0];
      if (!pool || !pool._HitRates[pool._Hits.indexOf(fish)]) throw new Error('Missing sardine catch');
      const spot = story.find((q) => q.id === 52).markers.dioramas[0];
      put(field(levelFor(spot)), `Fishing/${pool._key}`, fish, 1, { repeatable: true, requiresItem: 32 });
      const salmon = fishing.get(fishingAreas.get(25)._ItemTable);
      if(!salmon._HitRates[salmon._Hits.indexOf(491)]) throw Error('Missing salmon catch');
      put(field('stage02_03_fishspot01'),'Fishing/'+salmon._key,491,1,{repeatable:true,requiresItem:32});
      // Silverfish (recipe 208) must be available before #61. The original
      // remote fishing area 12 has no named standalone diorama, so attach
      // its catch to the board at the accessible fishing point.
      const silver= fishing.get(fishingAreas.get(29)._ItemTable);
      if(!silver._HitRates[silver._Hits.indexOf(527)])throw Error('Missing silverfish catch');
      put(field(levelFor(spot)),'Fishing/'+silver._key,527,1,{repeatable:true,requiresItem:32});
    }
    if (chapter === 2 || chapter === 4) {
      // Item 31 is the reusable bucket. Item 481 is clear water. The Web
      // action chooses a named water site and does not run FluidSimulator.
      const water = chapter === 2 ? 'stage02_01_water' : 'stage04_01_filter';
      put(field(water), 'Bucket/31', 481, 1, { repeatable: true, requiresItem: 31 });
    }
    if (chapter === 2 || chapter === 3) {
      // The Web adapter has no fluid spread. Bucket action 26 normally
      // references 1079; neither 1079 nor 1060 is placeable in this pack.
      // Instead exchange a scoop at an actual water/crystal source for
      // the placeable item whose ItemUse._Block points to that exact tile.
      const [level, block, item] = chapter === 2
        ? ['stage02_01_water', 80, 1112]
        : ['stage03_01_startpoint', 61, 1108];
      const tiles = await readFile(join(pipelineOut, 'world', level + '.blocks.bin'));
      const uses = byId(await load('ItemUse'));
      if (!tiles.includes(block) || uses.get(items.get(item)?._ItemUse)?._Block !== block ||
          uses.get(items.get(31)?._ItemUse)?._Action !== 5) throw new Error('Missing bucket source at ' + level);
      put(field(level), 'Bucket/31/' + block, item, 1, { repeatable: true, requiresItem: 31 });
    }
  }
  return { grants };
}

// [scene, BGParts ids, monster ids, block ids]. Surveying simulates a
// successful harvest. No random monster or biome placement is claimed here.
const SURVEYS = {
  1: [
    ['stage01_01_tutorial01', [221, 6], [150], [2]],
    ['stage01_01_wood', [31, 137, 7, 10, 3], [], []],
    ['stage01_01_kimera', [2], [152], []],
    ['stage01_02_castle', [123], [160, 161, 162], []],
    ['stage01_03_oasis01', [139], [170, 174], []],
    ['stage01_03_quest01', [132], [], []],
    ['stage01_04_refugees02', [], [181], []],
  ],
  2: [
    ['stage02_01_startpoint', [6, 22, 7, 21, 20, 3], [258,262], []],
    ['stage02_01_town', [4], [], []],
    ['stage02_02_ladder01', [], [], [6]],
    ['stage02_03_riripad01', [139,140,141,212], [], []],
    ['stage02_03_fishspot01', [], [278], []],
    ['stage02_02_kimera', [9], [268,269,274], []],
    ['stage02_03_sekisyo01', [13, 41], [], []],
    ['stage02_04_seed03', [123,166], [], []],
    ['stage02_03_accent02', [34], [281], [29]],
  ],
  3: [
    ['stage03_01_town', [], [], [11]],
    ['stage03_03_kimera', [24], [], []],
    ['stage03_01_startpoint', [18, 7, 42], [379, 382, 383], []],
    ['stage03_01_kimera', [15], [], []],
    ['stage03_01_areaboss01', [123], [], []],
    ['stage03_02_cave01', [138], [389, 393], [25]],
    ['stage03_03_castle', [38], [399, 493], []],
    ['stage03_04_ice', [], [413], [20]],
  ],
  4: [
    ['stage04_01_startpoint', [42, 7], [509,511,513], []],
    ['stage04_01_iwayama2', [123], [517], []],
    // Stage 4 region 2 monster 526 drops 741, needed by recipe 131 before
    // gathering orichalcum. Like the neighbouring surveys this is a proxy.
    ['stage04_02_battle04', [], [519, 522, 526, 527], []],
    ['stage04_03_cave01', [], [530, 538], [64]],
    ['stage04_04_event02', [31], [], []],
  ],
};

const MINES = {
  1: [['stage01_02_castle', 2], ['stage01_03_oasis01', 3], ['stage01_04_refugees02', 4]],
  2: [['stage02_04_cave01', 4]],
  3: [['stage03_02_cave01', 2], ['stage03_03_cave01', 3]],
  4: [['stage04_02_cave01', 2], ['stage04_03_cave01', 3]],
};
