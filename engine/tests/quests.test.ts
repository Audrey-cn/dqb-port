import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseQuestBook, type QuestBook, type QuestContext, type QuestPhases } from '../src/game/quests';
import { parseActorTable } from '../src/game/actors';

function book(): QuestBook {
  const scene = (ja: string) => ({ ja, en: `EN ${ja}` });
  return parseQuestBook({
    quests: [
      {
        id: 1, name: { ja: 'q1', en: null }, owner: 10005, ownerName: { ja: 'ピリン', en: 'Pippa' },
        type: 4, prerequisites: [0, 0, 0], conditionItems: [0, 0], conditionTownLv: 1,
        completeArgs: [5, 3, 0], rewardItem: 6, rewardCount: 2, rewardTownNpc: 0,
        balloon: null, scenes: { begin: scene('b1'), progress: scene('p1'), complete: scene('c1') },
      },
      {
        id: 2, name: { ja: 'q2', en: null }, owner: 10005, ownerName: { ja: 'ピリン', en: 'Pippa' },
        type: 13, prerequisites: [1, 0, 0], conditionItems: [0, 0], conditionTownLv: 1,
        completeArgs: [4, 1, 0], rewardItem: 7, rewardCount: 1, rewardTownNpc: 0,
        balloon: null, scenes: { begin: scene('b2'), progress: scene('p2'), complete: scene('c2') },
      },
      {
        id: 3, name: { ja: 'q3', en: null }, owner: 10005, ownerName: { ja: 'ピリン', en: 'Pippa' },
        type: 7, prerequisites: [2, 0, 0], conditionItems: [0, 0], conditionTownLv: 1,
        completeArgs: [5, 0, 0], rewardItem: 8, rewardCount: 1, rewardTownNpc: 0,
        balloon: null, scenes: { begin: scene('b3'), progress: scene('p3'), complete: scene('c3') },
      },
      {
        id: 4, name: { ja: 'q4', en: null }, owner: 10003, ownerName: { ja: 'ロロンド', en: 'Rollo' },
        type: 6, prerequisites: [3, 0, 0], conditionItems: [0, 0], conditionTownLv: 1,
        completeArgs: [0, 0, 0], rewardItem: 0, rewardCount: 0, rewardTownNpc: 0,
        balloon: null, scenes: { begin: null, progress: null, complete: null },
      },
    ],
  });
}

function context(overrides: Partial<QuestContext> = {}): QuestContext {
  const inventory = new Map<number, number>([[5, 2]]);
  const crafted = new Map<number, number>();
  return {
    inventoryCount: (item) => inventory.get(item) ?? 0,
    craftedCount: (recipe) => crafted.get(recipe) ?? 0,
    roomEnclosed: false,
    roomMatchId: null,
    lenientRoom: false,
    ...overrides,
  };
}

describe('stage-1 quest state machine', () => {
  it('locks quests behind _ConditionQuests prerequisites', () => {
    const qb = book();
    const phases: QuestPhases = new Map();
    expect(qb.phaseOf(qb.get(2)!, phases)).toBe('locked');
    expect(qb.phaseOf(qb.get(1)!, phases)).toBe('available');
    expect(qb.phaseOf(qb.get(4)!, phases)).toBe('locked');
  });

  it('gather condition (type 4 args item/count) tracks the inventory', () => {
    const qb = book();
    const q1 = qb.get(1)!;
    const phases: QuestPhases = new Map();
    const ctx = context();
    expect(qb.accept(q1, phases, ctx)).toBe(true);
    expect(qb.phaseOf(q1, phases)).toBe('active');

    const insufficient = context({ inventoryCount: (item) => (item === 5 ? 2 : 0) });
    expect(qb.evaluate(q1, phases, insufficient)).toBe('active');

    const ready = context({ inventoryCount: (item) => (item === 5 ? 3 : 0) });
    expect(qb.evaluate(q1, phases, ready)).toBe('ready');
    expect(qb.condition(q1, ready)).toMatchObject({ kind: 'gather', have: 3, need: 3, satisfied: true });
  });

  it('craft condition (type 13 args recipe/count) uses crafted counters', () => {
    const qb = book();
    const q2 = qb.get(2)!;
    const phases: QuestPhases = new Map([[1, 'completed']]);
    const ctx = context({ craftedCount: (recipe) => (recipe === 4 ? 1 : 0) });
    expect(qb.accept(q2, phases, ctx)).toBe(true);
    expect(qb.phaseOf(q2, phases)).toBe('ready');
    expect(qb.condition(q2, ctx).kind).toBe('craft');
  });

  it('room condition uses the detector result (exact or lenient)', () => {
    const qb = book();
    const q3 = qb.get(3)!;
    const phases: QuestPhases = new Map([[1, 'completed'], [2, 'completed']]);
    const strict = context({ roomEnclosed: true, roomMatchId: 1, lenientRoom: false });
    expect(qb.phaseOf(q3, phases)).toBe('available');
    qb.accept(q3, phases, strict);
    expect(qb.evaluate(q3, phases, strict)).toBe('active');

    const lenient = context({ roomEnclosed: true, roomMatchId: 1, lenientRoom: true });
    expect(qb.evaluate(q3, phases, lenient)).toBe('ready');
    expect(qb.condition(q3, lenient).kind).toBe('room');
  });

  it('treats opaque quest types as talk-to-complete stand-ins', () => {
    const qb = book();
    const q4 = qb.get(4)!;
    const phases: QuestPhases = new Map([[1, 'completed'], [2, 'completed'], [3, 'completed']]);
    const ctx = context();
    expect(qb.phaseOf(q4, phases)).toBe('available');
    qb.accept(q4, phases, ctx);
    expect(qb.phaseOf(q4, phases)).toBe('ready');
    expect(qb.condition(q4, ctx).kind).toBe('talk');
    expect(qb.complete(q4, phases, ctx)).toBeNull(); // zero reward is real data
    expect(qb.phaseOf(q4, phases)).toBe('completed');
  });

  it('grants only the real reward item/count on completion', () => {
    const qb = book();
    const q1 = qb.get(1)!;
    const phases: QuestPhases = new Map();
    const ctx = context({ inventoryCount: (item) => (item === 5 ? 3 : 0) });
    qb.accept(q1, phases, ctx);
    qb.evaluate(q1, phases, ctx);
    expect(qb.complete(q1, phases, ctx)).toBeNull(); // No inventory writer for this trade yet.
    expect(qb.phaseOf(q1, phases)).toBe('ready');
    ctx.deliver = (item,count) => item === 5 && count === 3;
    expect(qb.complete(q1, phases, ctx)).toEqual({ item: 6, count: 2 });
    expect(qb.phaseOf(q1, phases)).toBe('completed');
  });

  it('serializes and restores phases', () => {
    const qb = book();
    const phases: QuestPhases = new Map([[1, 'completed'], [2, 'active'], [3, 'ready']]);
    const json = qb.serialize(phases);
    expect(json).toEqual({ 1: 'completed', 2: 'active', 3: 'ready' });
    const restored = qb.deserialize(json);
    expect(restored.get(1)).toBe('completed');
    expect(restored.get(2)).toBe('active');
    expect(qb.deserialize({ bad: 'state', 9: 'completed' }).has(9)).toBe(true);
  });
});

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'quests.json'));

describe.skipIf(!hasReal)('real stage-1 quest table', () => {
  const qb = parseQuestBook(JSON.parse(readFileSync(join(REAL, 'quests.json'), 'utf8')));

  it('loads 44 stage-1 quests with begin dialogue', () => {
    expect(qb.count).toBe(44);
    expect(qb.quests.filter((quest) => quest.scenes.begin !== null).length).toBe(44);
  });

  it('maps quest 1 to Pippa (owner 10005) with the real reward', () => {
    const q1 = qb.get(1);
    if (q1 === undefined) throw new Error('quest 1 missing');
    expect(q1.owner).toBe(10005);
    expect(q1.ownerName?.en).toBe('Pippa');
    expect(q1.rewardItem).toBe(406);
    expect(q1.rewardCount).toBe(3);
    expect(q1.scenes.begin?.en).toContain('Pippa');
  });

  it('resolves the real torch quest as craft(recipe 4 ×1)', () => {
    const q2 = qb.get(2);
    if (q2 === undefined) throw new Error('quest 2 missing');
    expect(q2.type).toBe(13);
    expect(q2.completeArgs.slice(0, 2)).toEqual([4, 1]);
  });

  it('maps diorama actor 28 to Pippa with a real body GLB and idle line', () => {
    const actors = parseActorTable(JSON.parse(readFileSync(join(REAL, 'actors.json'), 'utf8')));
    const pippa = actors.get(28);
    if (pippa === undefined) throw new Error('actor 28 missing');
    expect(pippa.name.ja).toBe('ピリン');
    expect(pippa.name.en).toBe('Pippa');
    expect(pippa.townNpcKey).toBe(10005);
    expect(pippa.glb).toBe('character:npc_c004_e008');
    expect(pippa.clips.idle).toBe('cbbm_id0');
    expect(pippa.idleLines.length).toBeGreaterThan(0);
    expect(actors.get(1)?.modelAssembled).toBe(false); // generic body missing -> fallback
  });
});
