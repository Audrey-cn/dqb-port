import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseQuestBook, type QuestBook, type QuestContext, type QuestPhases } from '../src/game/quests';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'quests_all.json'));

function context(overrides: Partial<QuestContext> = {}): QuestContext {
  return {
    inventoryCount: () => 0,
    craftedCount: () => 0,
    roomEnclosed: false,
    roomMatchId: null,
    lenientRoom: true,
    townLevel: 1,
    ...overrides,
  };
}

function synthetic(): QuestBook {
  return parseQuestBook({
    quests: [
      {
        id: 1, name: { ja: 'root', en: null }, owner: 10005, ownerName: null,
        type: 4, stage: 1, manualStart: false, prerequisites: [0, 0, 0], conditionItems: [0, 0],
        conditionTownLv: 1, conditionTravelDoor: 0, completeArgs: [5, 2, 0],
        rewardItem: 0, rewardCount: 0, rewardTownNpc: 0, balloon: null,
        scenes: { begin: null, progress: null, complete: null }, condition: { kind: 'gather', target: 5, count: 2 },
      },
      {
        id: 2, name: { ja: 'child', en: null }, owner: 10005, ownerName: null,
        type: 13, stage: 1, manualStart: false, prerequisites: [1, 0, 0], conditionItems: [0, 0],
        conditionTownLv: 1, conditionTravelDoor: 0, completeArgs: [4, 1, 0],
        rewardItem: 0, rewardCount: 0, rewardTownNpc: 0, balloon: null,
        scenes: { begin: null, progress: null, complete: null }, condition: { kind: 'craft', target: 4, count: 1 },
      },
      {
        id: 3, name: { ja: 'item-gated', en: null }, owner: 10005, ownerName: null,
        type: 6, stage: 2, manualStart: false, prerequisites: [0, 0, 0], conditionItems: [406, 0],
        conditionTownLv: 2, conditionTravelDoor: 0, completeArgs: [0, 0, 0],
        rewardItem: 0, rewardCount: 0, rewardTownNpc: 0, balloon: null,
        scenes: { begin: null, progress: null, complete: null }, condition: null,
      },
      {
        id: 4, name: { ja: 'travel-gated', en: null }, owner: 10005, ownerName: null,
        type: 7, stage: 2, manualStart: false, prerequisites: [0, 0, 0], conditionItems: [0, 0],
        conditionTownLv: 0, conditionTravelDoor: 2, completeArgs: [10, 0, 0],
        rewardItem: 0, rewardCount: 0, rewardTownNpc: 0, balloon: null,
        scenes: { begin: null, progress: null, complete: null }, condition: null,
      },
      {
        id: 5, name: { ja: 'manual', en: null }, owner: 10005, ownerName: null,
        type: 6, stage: 2, manualStart: true, prerequisites: [0, 0, 0], conditionItems: [0, 0],
        conditionTownLv: 0, conditionTravelDoor: 0, completeArgs: [0, 0, 0],
        rewardItem: 0, rewardCount: 0, rewardTownNpc: 0, balloon: null,
        scenes: { begin: null, progress: null, complete: null }, condition: { kind: 'talk' },
      },
    ],
  });
}

describe('chapter/stage quest gating', () => {
  it('forChapter filters the _Stage column', () => {
    const book = synthetic();
    expect(book.forChapter(1).map((quest) => quest.id)).toEqual([1, 2]);
    expect(book.forChapter(2).map((quest) => quest.id)).toEqual([3, 4, 5]);
    expect(book.forChapter(3)).toHaveLength(0);
    expect(book.forOwnerInChapter(10005, 1).map((quest) => quest.id)).toEqual([1, 2]);
  });

  it('a locked quest becomes available when its prerequisite completes', () => {
    const book = synthetic();
    const phases: QuestPhases = new Map();
    expect(book.phaseOf(book.get(2)!, phases, context())).toBe('locked');
    phases.set(1, 'completed');
    expect(book.phaseOf(book.get(2)!, phases, context())).toBe('available');
    expect(book.gates(book.get(2)!, phases, context()).blockers).toEqual([]);
  });

  it('honours _ConditionItems as "ever acquired" (IsItemGet)', () => {
    const book = synthetic();
    const phases: QuestPhases = new Map();
    const q3 = book.get(3)!;
    // Town level 2 is the other gate; isolate the item gate.
    expect(book.phaseOf(q3, phases, context({ townLevel: 2 }))).toBe('locked');
    expect(book.phaseOf(q3, phases, context({ townLevel: 2, everHadItem: () => false }))).toBe('locked');
    expect(book.phaseOf(q3, phases, context({ townLevel: 2, everHadItem: () => true }))).toBe('available');
    expect(book.phaseOf(q3, phases, context({ townLevel: 1, everHadItem: () => true }))).toBe('locked');
  });

  it('honours _ConditionTravelDoor only when the param[7] latch is set', () => {
    const book = synthetic();
    const phases: QuestPhases = new Map();
    const q4 = book.get(4)!;
    expect(book.phaseOf(q4, phases, context())).toBe('locked');
    expect(book.phaseOf(q4, phases, context({ travelDoorOpen: true }))).toBe('available');
  });

  it('never auto-activates _IsManualStart quests', () => {
    const book = synthetic();
    const q5 = book.get(5)!;
    expect(book.phaseOf(q5, new Map(), context({ travelDoorOpen: true }))).toBe('locked');
    expect(book.gates(q5, new Map(), context()).blockers).toContain(
      'manual start (event-driven; no auto-activation)',
    );
  });

  it('accept() refuses locked quests but accepts a newly unlocked one', () => {
    const book = synthetic();
    const phases: QuestPhases = new Map();
    expect(book.accept(book.get(2)!, phases, context())).toBe(false);
    phases.set(1, 'completed');
    expect(book.accept(book.get(2)!, phases, context())).toBe(true);
  });
});

describe.skipIf(!hasReal)('real 150-quest runtime table', () => {
  const book = parseQuestBook(JSON.parse(readFileSync(join(REAL, 'quests_all.json'), 'utf8')));

  it('groups quests by chapter: 44 / 38 / 43 / 21 (+4 debug rows)', () => {
    expect(book.forChapter(0).length).toBe(4);
    expect(book.forChapter(1).length).toBe(44);
    expect(book.forChapter(2).length).toBe(38);
    expect(book.forChapter(3).length).toBe(43);
    expect(book.forChapter(4).length).toBe(21);
    expect(book.forChapter(1).length + book.forChapter(2).length + book.forChapter(3).length +
      book.forChapter(4).length + book.forChapter(0).length).toBe(150);
  });

  it('chapter-1 quests are never in the chapter-2 set', () => {
    expect(book.forChapter(1).some((quest) => quest.id === 1)).toBe(true);
    expect(book.forChapter(2).some((quest) => quest.id === 1)).toBe(false);
    expect(book.forChapter(2).some((quest) => quest.id === 46)).toBe(true);
  });

  it("chapter advance unlocks chapter 2's root set (46 available, 67 manual)", () => {
    const phases: QuestPhases = new Map();
    const ctx = context({ townLevel: 1 });
    const root = book.get(46);
    const manual = book.get(67);
    if (root === undefined || manual === undefined) throw new Error('ch2 roots missing');
    expect(book.phaseOf(root, phases, ctx)).toBe('available');
    expect(book.phaseOf(manual, phases, ctx)).toBe('locked'); // manualStart
    // Chapter 1's set is a different 44-row slice, so switching chapters is
    // exactly the `forChapter` call the session makes.
    expect(book.forChapter(1)).toHaveLength(44);
    expect(book.forChapter(2)).toHaveLength(38);
  });

  it('uses the decoded condition hint for the opaque type-11 town-level quest', () => {
    const q7 = book.get(7);
    if (q7 === undefined) throw new Error('quest 7 missing');
    const condition = book.condition(q7, context({ townLevel: 2 }));
    expect(condition.label).toContain('town-level');
  });
});
