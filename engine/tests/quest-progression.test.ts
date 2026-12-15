import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  manualQuestReady, nextTownScore, parseQuestBook, questBoss, townLevelForScore, travelDoorForPart,
  type QuestContext, type QuestPhases,
} from '../src/game/quests';

const fixture = join(process.cwd(), 'public/assets/real/tables/quests_all.json');
function context(overrides: Partial<QuestContext> = {}): QuestContext {
  return {
    inventoryCount: () => 0, craftedCount: () => 0,
    roomEnclosed: false, roomMatchId: null, lenientRoom: false,
    townLevel: 1,
    ...overrides,
  };
}

describe('quest adapters', () => {
  it('interprets TownLevelAsset rows per stage and stops before the zero sentinel', () => {
    expect(townLevelForScore(1, 1699)).toBe(1);
    expect(townLevelForScore(1, 1700)).toBe(2);
    expect(townLevelForScore(2, 1700)).toBe(1);
    expect(townLevelForScore(2, 6000)).toBe(3);
    expect(townLevelForScore(3, 13_000)).toBe(4);
    expect(townLevelForScore(3, 20_000)).toBe(5);
    expect(townLevelForScore(4, 20_000)).toBe(4);
    expect(nextTownScore(4, 4)).toBeNull();
    expect(nextTownScore(5, 1)).toBeNull();
    expect(nextTownScore(4, 1)).toBe(10_000);
  });

  it('separates ordinary doors from the four teleportal latches', () => {
    expect([69, 202, 203, 204, 193].map(travelDoorForPart)).toEqual([0, 1, 2, 3, 4]);
  });

  it('requires an explicit, ordered event start for each supported manual quest', () => {
    const phases: QuestPhases = new Map();
    expect(manualQuestReady(111, phases)).toBe(true);
    expect(manualQuestReady(0, phases)).toBe(false);
    for (const [q, after] of [[112, 111], [77, 74], [67, 75]]) {
      phases.set(after, 'ready');
      expect(manualQuestReady(q, phases)).toBe(false);
      phases.set(after, 'completed');
      expect(manualQuestReady(q, phases)).toBe(true);
    }
  });

  it('rejects negative counts and duplicate grants that would collide on reload', () => {
    const row = { item: 1, count: 2, source: 'EventScene/10' };
    for (const rows of [[row, row], [{ ...row, count: -1 }], [{ ...row, item: 3.5 }]]) {
      expect(() => parseQuestBook({ quests: [], grants: { 'f:2:test': rows } })).toThrow(/grant/);
    }
  });
});

describe.skipIf(!existsSync(fixture))('synced chapter progression', () => {
  const getBook = () => parseQuestBook(JSON.parse(readFileSync(fixture, 'utf8')));

  it('turns in zero-reward quests exactly once and refuses stale ready phases', () => {
    const book = getBook();
    for (const id of [53, 177]) {
      const q = book.get(id)!;
      const phases: QuestPhases = new Map([[id, 'ready']]);
      expect(book.turnIn(q, phases, context())).toBeNull();
      expect(phases.get(id)).toBe('active');
      const ctx = context({ craftedCount: (recipe) => Number(recipe === q.completeArgs[0]) });
      expect(book.turnIn(q, phases, ctx)).toEqual({ reward: null, townNpc: q.rewardTownNpc });
      expect(phases.get(id)).toBe('completed');
      expect(book.turnIn(q, phases, ctx)).toBeNull();
    }
  });

  it('requires the exact target of type 5 even after an earlier inventory scan', () => {
    const book = getBook();
    const q = book.get(94)!;
    const phases: QuestPhases = new Map([[94, 'active']]);
    const stack = (count: number) => context({ inventoryCount: (id) => id === 432 ? count : 0 });
    expect(book.evaluate(q, phases, stack(9))).toBe('active');
    expect(book.evaluate(q, phases, stack(10))).toBe('ready');
    expect(book.turnIn(q, phases, stack(9))).toBeNull();
    expect(book.turnIn(q, phases, stack(10))?.reward?.item).toBe(431);
  });

  it('uses IsItemGet only for eligibility and still checks recipe 344 for q120', () => {
    const book = getBook();
    const q = book.get(120)!;
    const phases: QuestPhases = new Map([[128, 'completed']]);
    const ctx = context({ townLevel: 2, everHadItem: (id) => id === 67 });
    expect(book.accept(q, phases, ctx)).toBe(true);
    expect(book.turnIn(q, phases, ctx)).toBeNull();
    expect(book.condition(q, ctx)).toMatchObject({ kind: 'craft', recipeId: 344 });
    ctx.craftedCount = (id) => Number(id === 344);
    expect(book.turnIn(q, phases, ctx)).not.toBeNull();
  });

  it('keeps q128 open until all sages and requires the Sunstone before turning in 118', () => {
    const book = getBook();
    const phases: QuestPhases = new Map([[115, 'completed']]);
    const q = book.get(128)!;
    const ctx = context({ townLevel: 2 });
    expect(book.accept(q, phases, ctx)).toBe(true);
    expect(book.grants(128, 'begin')).toContainEqual(expect.objectContaining({ item: 1394 }));
    phases.set(116, 'completed');
    phases.set(117, 'completed');
    phases.set(118, 'active');
    const level = 'stage04_03_refugees02_2';
    expect(book.fieldGrants(4, level, new Map()).some((g) => g.item === 67)).toBe(false);
    expect(book.fieldGrants(4, level, phases)).toContainEqual(expect.objectContaining({ item: 67 }));
    expect(book.turnIn(book.get(118)!, phases, ctx)).toBeNull();
    expect(book.turnIn(q, phases, ctx)).toBeNull();
    ctx.everHadItem = (id) => id === 67;
    expect(book.turnIn(book.get(118)!, phases, ctx)).toBeNull();
    ctx.rescued = id => id===10043;
    expect(book.turnIn(book.get(118)!, phases, ctx)).not.toBeNull();
    expect(book.turnIn(q, phases, ctx)).not.toBeNull();
  });

  it('respects stage events, town level and gate colour even with generic flags enabled', () => {
    const book = getBook();
    const phases: QuestPhases = new Map([[74, 'completed']]);
    const ctx = context({ manualStartAllowed: (id) => manualQuestReady(id, phases) });
    expect(book.accept(book.get(77)!, phases, ctx)).toBe(true);
    phases.set(75, 'completed');
    expect(book.accept(book.get(67)!, phases, ctx)).toBe(false);
    ctx.townLevel = 4;
    expect(book.accept(book.get(67)!, phases, ctx)).toBe(true);
    phases.set(72, 'completed');
    ctx.travelDoorOpen = true;
    ctx.hasTravelDoor = (gate) => gate === 1;
    expect(book.accept(book.get(56)!, phases, ctx)).toBe(false);
    ctx.hasTravelDoor = (gate) => gate === 2;
    expect(book.accept(book.get(56)!, phases, ctx)).toBe(true);
  });

  it('checks town, ordinary, named and diorama goals independently', () => {
    const book = getBook();
    const q7 = book.get(7)!;
    expect(book.condition(q7, context()).satisfied).toBe(false);
    expect(book.condition(q7, context({ townLevel: 2 })).satisfied).toBe(true);
    const ctx = context({ roomEnclosed: true });
    expect(book.condition(book.get(3)!, ctx).satisfied).toBe(true);
    expect(book.condition(book.get(5)!, ctx).satisfied).toBe(false);
    ctx.hasRoom = (room) => room === 5;
    expect(book.condition(book.get(5)!, ctx).satisfied).toBe(true);
    ctx.achievedDiorama = (d) => d === 38;
    ctx.lenientRoom = true;
    expect(book.condition(book.get(1)!, ctx).satisfied).toBe(true);
    expect(book.condition(book.get(26)!, ctx).satisfied).toBe(false);
  });

  it('checks each chapter boss against its own kill counter before the one-shot reward', () => {
    const book = getBook();
    for (const [id, reward] of [[203, 39], [65, 40], [176, 41], [125, 0]]) {
      const q = book.get(id)!;
      const phases: QuestPhases = new Map([[id, 'active']]);
      const target = questBoss(id)!.monster;
      const ctx = context();
      expect(book.turnIn(q, phases, ctx)).toBeNull();
      ctx.defeatedCount = (m) => Number(m === target - 1);
      expect(book.turnIn(q, phases, ctx)).toBeNull();
      ctx.defeatedCount = (m) => Number(m === target);
      expect(book.turnIn(q, phases, ctx)).not.toBeNull();
      expect(book.turnIn(q, phases, ctx)).toBeNull();
      expect(book.grants(id, 'turnIn').map((r) => r.item)).toEqual(reward ? [reward] : []);
    }
  });

  it('requires the designated defence encounter for all 30 real wave quests', () => {
    const book = getBook();
    const waveQuests = book.quests.filter((q) => q.type === 6 && q.startWave > 0);
    expect(waveQuests).toHaveLength(30);
    for (const q of waveQuests) {
      const phases: QuestPhases = new Map([[q.id, 'active']]);
      const ctx = context();
      expect(book.condition(q, ctx)).toMatchObject({ kind: 'wave', waveId: q.startWave, satisfied: false });
      ctx.waveCleared = (id) => id === q.startWave - 1;
      expect(book.turnIn(q, phases, ctx)).toBeNull();
      ctx.waveCleared = (id) => id === q.startWave;
      expect(book.turnIn(q, phases, ctx)).not.toBeNull();
      expect(book.turnIn(q, phases, ctx)).toBeNull();
    }
  });

  it('links scene and wave grants to their transition, location and tools', () => {
    const book = getBook();
    expect(book.grants(2, 'begin').map((g) => g.item)).toEqual([701, 438]);
    expect(book.grants(36, 'turnIn').map((g) => g.item)).toEqual([469]);
    const ringAvailable = (phases: QuestPhases) =>
      book.fieldGrants(4, 'stage04_02_town', phases).some((g) => g.item === 377);
    expect(ringAvailable(new Map())).toBe(false);
    expect(ringAvailable(new Map([[112, 'completed']]))).toBe(true);
    expect(book.fieldGrants(2, 'stage02_02_fishpoint01')).toContainEqual(
      expect.objectContaining({ item: 490, repeatable: true, requiresItem: 32 }));
    expect(book.fieldGrants(4, 'stage04_01_filter')).toContainEqual(
      expect.objectContaining({ item: 481, repeatable: true, requiresItem: 31 }));
  });
});
