/**
 * Resolve only the Simplified Chinese lines used by the three Web tables.
 * Keys are local to the source table. In particular 1048 is not a unique
 * scene id across chapters. This helper writes no files.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addQuestPages } from './quest-dialogue.mjs';

const text = (raw, player = '创造师') => (raw ?? '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<pname>/gi, player)
  .replace(/<[^>]*>/g, '')
  .replace(/[ \t]+/g, ' ')
  .replace(/\n{2,}/g, '\n')
  .trim();

function sceneTable(stage) {
  if (stage === 0) return 'EventScene1Asset'; // editor/debug rows
  if (stage === 5) return 'EventSceneFreeAsset';
  if (![1, 2, 3, 4].includes(stage)) throw new Error('Invalid scene stage ' + stage);
  return 'EventScene' + stage + 'Asset';
}

export async function chineseLines(pipelineOut, tableId, table) {
  const cache = new Map();
  const load = (name) => {
    if (!cache.has(name)) {
      const file = join(pipelineOut, 'data/gop', name + '.json');
      cache.set(name, readFile(file, 'utf8').then((raw) =>
        new Map(JSON.parse(raw).assetList.map((row) => [row._key, row]))));
    }
    return cache.get(name);
  };
  const data = structuredClone(table);
  if (tableId === 'quests_all') {
    const [quests, balloons, waves, labels, monsters, bosses] = await Promise.all([
      'QuestAsset', 'BalloonAssetCH', 'WaveAsset', 'TextAssetCH', 'MonsterAsset', 'BossContentsAsset',
    ].map(load));
    const stages = [...new Set(data.quests.map((q) => q.stage))];
    await Promise.all(stages.map(async (stage) => {
      const events = await load(sceneTable(stage) + 'CH');
      for (const q of data.quests.filter((q) => q.stage === stage && !q.placeholder)) {
        const source = quests.get(q.id);
        if (!source || source._Stage !== stage) throw new Error('Quest stage mismatch ' + q.id);
        for (const [phase, id] of Object.entries(q.sceneIds)) {
          if (!id) continue;
          const line = text(events.get(id)?._Text);
          if (!line) continue;
          const owner = q.ownerName?.zh;
          const body = owner && line.startsWith(owner + '「') ? line.slice(owner.length + 1) : line;
          q.scenes[phase] = { ...q.scenes[phase], zh: body };
        }
        const balloon = text(balloons.get(source._PlayingBalloon)?._Text);
        if (balloon) q.balloon = { ...q.balloon, zh: balloon };
        // The original display table has no Chinese equivalent of _jlabel.
        // Use the on-screen request, wave prompt or boss name as a title.
        const wave = waves.get(q.startWave);
        const boss = q.type === 8 ? bosses.get(stage) : null;
        const actor = monsters.get(boss?._BossMonster);
        const fallback = text(labels.get(wave?._Name ?? actor?._Name)?._Text);
        const title = balloon || fallback || (q.id === 77 ? '僵尸化' : '');
        if (title) q.name = { ...q.name, zh: title };
      }
    }));
    await addQuestPages(load,data.quests,quests,pipelineOut);
    return data;
  }

  const names = await load('ActorNameAssetCH');
  if (tableId === 'actor_dialogue') {
    const towns = await load('TownNpcAsset');
    const talks = await load('TownNpcTalkAsset');
    const balloons = await load('BalloonAssetCH');
    data.genericGreeting.zh = '你好！';
    for (const actor of data.actors) {
      // The older pack picked up to three lines, skipping duplicated and
      // unused sequences. Match the original JP text inside the owner's own
      // stage and talk set, not just the first three slots or a global ID.
      if (actor.kind === 'townnpctalk') {
        const owner = towns.get(actor.owner.townNpc);
        const name = names.get(owner._ActorName)?._Sgl;
        const scene = sceneTable(owner._Stage);
        const [jp, zh] = await Promise.all([load(scene),load(scene+'CH')]);
        const ids = talks.get(owner._TalkScene)._Sequences.filter(Boolean);
        actor.name = {ja:actor.name,zh:name};
        for (const line of actor.lines) {
          const id = ids.find(k => jp.get(k)?._Text === line.ja);
          const body = text(zh.get(id)?._Text);
          if (!id || !body) throw new Error('Unknown resident dialogue for actor '+actor.actorId);
          line.id=id;
          line.zh = body.startsWith(name+'「') ? body.slice(name.length+1) : body;
        }
      } else if (actor.kind === 'baloon') {
        const id=Number(actor.source.match(/^BalloonAsset\((\d+)\)/)?.[1]);
        const body=text(balloons.get(id)?._Text);
        if (body && actor.lines[0]) actor.lines[0].zh=body;
      }
    }
    return data;
  }
  if (tableId === 'actors') {
    for (const actor of data.actors) {
      if (actor.townNpcName?.zh && actor.name) actor.name.zh=actor.townNpcName.zh;
    }
    return data;
  }
  function localizeLines(rows, source) {
    for (const line of rows ?? []) {
      if (!line.textJa && !line.textEn) continue;
      const original = source.get(line.id);
      if (!original || original._Command !== line.command) {
        throw new Error('Scene command mismatch for ' + tableId + ' row ' + line.id);
      }
      let body = text(original._Text);
      if (!body) continue;
      // Chinese dialogue commonly contains a literal speaker at the front.
      // The runtime renders a separate name plate. Only split the prefix of
      // actual spoken dialogue, never a quoted item in narration.
      if (line.speaker) {
        const actor = names.get(line.speaker.key)?._Sgl;
        const inline = body.match(/^([^「」。，！？\n]{1,14})「/u);
        if (inline && (actor || line.speaker.en || inline[1] === '＊')) {
          line.speaker.zh = inline[1];
          body = body.slice(inline[0].length);
        } else if (actor) {
          line.speaker.zh = actor;
        }
      }
      if (body) line.textZh = body;
    }
  }
  function localizeBlock(block, source) {
    if (!block) return;
    localizeLines(block.lines, source);
    localizeLines(block.commands, source);
  }

  if (tableId === 'chapter_scenes') {
    const labels = await load('TextAssetCH');
    for (const chapter of [...data.scenes, data.freeCraft].filter(Boolean)) {
      const events = await load(sceneTable(chapter.stage) + 'CH');
      for (const block of chapter.startScene?.entries ?? []) localizeBlock(block, events);
      localizeLines(chapter.startScene?.lines, events);
      localizeBlock(chapter.endScene?.completeScene, events);
      localizeBlock(chapter.endScene?.farewellScene, events);
      localizeLines(chapter.endScene?.lines, events);
      for (const row of chapter.resultScene?.rows ?? []) {
        const label = text(labels.get(row.textId)?._Text);
        if (label) row.textZh = label;
      }
    }
    return data;
  }
  if (tableId === 'cutscene_scenes') {
    const source = await load('CutSceneAssetCH');
    for (const block of data.scenes) localizeBlock(block, source);
    // The exporter dropped blank English rows and their ids. Reconstruct
    // the same list and verify it before joining to the CH staff roll by id.
    if (data.credits?.end?.length) {
      const [en, zh] = await Promise.all(['EndCreditsStaffListAssetEN', 'EndCreditsStaffListAssetCH'].map(load));
      const used = [...en.values()].filter((row) => text(row._Text));
      if (used.length !== data.credits.end.length) throw new Error('Credit count mismatch');
      for (const [index, row] of data.credits.end.entries()) {
        const original = used[index];
        if (text(original._Text, 'you') !== row.text) throw new Error('Credit mismatch ' + original._key);
        const line = text(zh.get(original._key)?._Text);
        if (line && line !== row.text) row.textZh = line;
      }
    }
    return data;
  }
  throw new Error('Unsupported translated table ' + tableId);
}
