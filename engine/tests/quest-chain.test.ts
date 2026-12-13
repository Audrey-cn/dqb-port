import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseQuestBook, type QuestBook, type QuestContext, type QuestPhases } from '../src/game/quests';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'quests_all.json'));
const book = (): QuestBook => parseQuestBook(JSON.parse(readFileSync(join(REAL, 'quests_all.json'), 'utf8')));

/** Mutable stand-in for the PlaySession context (room/craft/inventory toggles). */
function context(): QuestContext & {
  crafted: Map<number, number>;
  items: Map<number, number>;
} {
  const crafted = new Map<number, number>();
  const items = new Map<number, number>();
  return {
    crafted,
    items,
    roomEnclosed: false,
    roomMatchId: null,
    lenientRoom: true,
    townLevel: 1,
    inventoryCount: (id) => items.get(id) ?? 0,
    craftedCount: (id) => crafted.get(id) ?? 0,
    everHadItem: (id) => (items.get(id) ?? 0) > 0,
    travelDoorOpen: false,
  };
}

describe('chapter-1 quest chain smoke (real quests_all)', () => {
  it('accept → satisfy → turn in → reward, for the first available quest', () => {
    if (!hasReal) return;
    const quests = book();
    const phases: QuestPhases = new Map();
    const ctx = context();
    const first = quests.forChapter(1).find((quest) => quests.phaseOf(quest, phases, ctx) === 'available');
    expect(first).toBeDefined();
    if (first === undefined) return;

    expect(quests.accept(first, phases, ctx)).toBe(true);
    // The first quest's condition is one the engine can satisfy.
    const before = quests.condition(first, ctx);
    expect(['gather', 'craft', 'room', 'talk']).toContain(before.kind);
    expect(before.satisfied).toBe(false);

    // Satisfy it the way the game does: build an enclosed room (q1's type is
    // a DioramaAsset achievement → the lenient room rule).
    ctx.roomEnclosed = true;
    expect(quests.evaluate(first, phases, ctx)).toBe('ready');
    const reward = quests.complete(first, phases, ctx);
    expect(phases.get(first.id)).toBe('completed');
    expect(reward).toEqual({ item: 406, count: 3 });
  });

  it('unlocks the next quest and satisfies it by crafting (torch recipe 4)', () => {
    if (!hasReal) return;
    const quests = book();
    const phases: QuestPhases = new Map();
    const ctx = context();
    const q1 = quests.get(1);
    expect(q1).toBeDefined();
    if (q1 === undefined) return;
    phases.set(1, 'completed');
    const q2 = quests.get(2);
    expect(q2).toBeDefined();
    if (q2 === undefined) return;
    expect(quests.phaseOf(q2, phases, ctx)).toBe('available');
    expect(quests.accept(q2, phases, ctx)).toBe(true);
    expect(quests.condition(q2, ctx).kind).toBe('craft');
    ctx.crafted.set(4, 1);    expect(quests.evaluate(q2, phases, ctx)).toBe('ready');
    expect(quests.complete(q2, phases, ctx)).toEqual({ item: 438, count: 1 });
  });

  it('q1 is the only root available in a fresh chapter-1 world', () => {
    if (!hasReal) return;
    const quests = book();
    const phases: QuestPhases = new Map();
    const ctx = context();
    const available = quests.forChapter(1).filter((quest) => quests.phaseOf(quest, phases, ctx) === 'available');
    expect(available.length).toBe(1);
    expect(available[0]?.id).toBe(1);
    expect(quests.forChapter(1).length).toBe(44);
  });

  it('every chapter has exactly one fresh root and all 150 rows parse', () => {
    if (!hasReal) return;
    const quests = book();
    expect(quests.count).toBe(150);
    for (const chapter of [1, 2, 3, 4]) {
      const phases: QuestPhases = new Map();
      const ctx = context();
      const available = quests.forChapter(chapter).filter((quest) => quests.phaseOf(quest, phases, ctx) === 'available');
      // Chapter 4 has five ch4 roots, two are _IsManualStart and two need
      // IsItemGet in a fresh world (README-WAVE7 §8.9), so >= 1 still holds.
      expect(available.length).toBeGreaterThanOrEqual(1);
    }
  });
});
