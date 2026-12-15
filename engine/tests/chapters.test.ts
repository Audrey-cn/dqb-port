import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAPTER_CLEAR_PHASES,
  ChapterClearMachine,
  ChapterTable,
  SYSTEM_FLAG_ANY_CHAPTER_CLEARED,
  addGameFlag,
  applyChapterClear,
  chapterForLevel,
  parseChapterTable,
  parseContentIndex,
  type ChapterPhaseStep,
} from '../src/game/chapters';
import type { SystemSaveData } from '../src/game/save';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'chapters.json')) && existsSync(join(REAL, 'content_index.json'));

function system(): SystemSaveData {
  return {
    version: 4,
    savedAt: 0,
    tipsHistory: [],
    chaptersCleared: [],
    systemFlags: [],
    yarikomi: {},
    freeCraftRecipes: [],
    roomRecipes: [],
  };
}

describe('chapter clear state machine', () => {
  const steps: ChapterPhaseStep[] = [
    { phase: 'announce', duration: 0.1, stub: false, label: 'a' },
    { phase: 'fade', duration: 0.1, stub: false, label: 'b' },
    { phase: 'flag', duration: 0.1, stub: false, label: 'c' },
    { phase: 'next', duration: 0.1, stub: false, label: 'd' },
  ];

  it('walks announce -> fade -> flag -> next -> done in order', () => {
    const machine = new ChapterClearMachine(steps);
    expect(machine.start()).toBe('announce');
    expect(machine.running).toBe(true);
    const entered: string[] = [];
    // 4 x 0.1 phase durations + change detection: tick slightly above each.
    for (let i = 0; i < 4; i++) {
      const phase = machine.tick(0.11);
      if (phase !== null) entered.push(phase);
    }
    expect(entered).toEqual(['fade', 'flag', 'next', 'done']);
    expect(machine.done).toBe(true);
    expect(machine.running).toBe(false);
    expect(machine.tick(10)).toBeNull();
  });

  it('reports progress inside a phase and ignores invalid dt', () => {
    const machine = new ChapterClearMachine(steps);
    machine.start();
    expect(machine.phase).toBe('announce');
    machine.tick(0.05);
    expect(machine.progress).toBeCloseTo(0.5, 5);
    expect(machine.tick(-1)).toBeNull();
    expect(machine.tick(Number.NaN)).toBeNull();
  });

  it('produces the documented default phase order with W15 scenes implemented', () => {
    const names = CHAPTER_CLEAR_PHASES.map((step) => step.phase);
    expect(names).toEqual(['announce', 'farewell', 'fade', 'flag', 'result', 'next']);
    // W15 removed the farewell/result stubs: both phases gate on a real scene.
    expect(CHAPTER_CLEAR_PHASES.filter((step) => step.stub)).toEqual([]);
    const gates = CHAPTER_CLEAR_PHASES
      .filter((step) => step.gate !== undefined && step.gate !== null)
      .map((step) => [step.phase, step.gate]);
    expect(gates).toEqual([['farewell', 'scene'], ['result', 'result']]);
  });
});

describe('chapter clear flags', () => {
  it('sets the "any chapter cleared" system flag and records the chapter', () => {
    const before = system();
    const after = applyChapterClear(before, 2, 123);
    expect(after.chaptersCleared).toEqual([2]);
    expect(after.systemFlags).toContain(SYSTEM_FLAG_ANY_CHAPTER_CLEARED);
    expect(after.savedAt).toBe(123);
    const twice = applyChapterClear(after, 2);
    expect(twice.chaptersCleared).toEqual([2]); // no duplicates
  });

  it('validates game flag ids (1..256)', () => {
    expect(addGameFlag([], 1)).toEqual([1]);
    expect(addGameFlag([2], 1)).toEqual([1, 2]);
    expect(() => addGameFlag([], 0)).toThrow();
    expect(() => addGameFlag([], 257)).toThrow();
  });
});

describe.skipIf(!hasReal)('real derived chapter table', () => {
  const chapters = parseChapterTable(JSON.parse(readFileSync(join(REAL, 'chapters.json'), 'utf8')));
  const content = parseContentIndex(JSON.parse(readFileSync(join(REAL, 'content_index.json'), 'utf8')));

  it('loads 5 chapter rows: starts, end quests and next links', () => {
    expect(chapters.count).toBe(5);
    const ch1 = chapters.get(1);
    const ch2 = chapters.get(2);
    const ch3 = chapters.get(3);
    const ch4 = chapters.get(4);
    const ch5 = chapters.get(5);
    if (ch1 === undefined || ch2 === undefined || ch3 === undefined || ch4 === undefined || ch5 === undefined) {
      throw new Error('chapter rows missing');
    }
    expect(ch1.startLevel).toBe('stage01_01_tutorial01'); // _StartDiorama 7
    expect(ch1.townLevel).toBe('stage01_01_town');
    expect(ch1.endQuest).toBe(204);
    expect(ch1.nextChapter).toBe(2);
    expect(ch2.startLevel).toBe('stage02_01_startpoint');
    expect(ch2.endQuest).toBe(53); // Rain Staff after the boss, not the kitchen
    expect(ch3.startLevel).toBe('stage03_01_startpoint');
    expect(ch3.endQuest).toBe(177);
    expect(ch4.startLevel).toBe('stage04_01_startpoint');
    expect(ch4.endQuest).toBe(125); // 竜王を倒す, the final story quest
    expect(ch4.nextChapter).toBe(5);
    expect(ch5.kind).toBe('free-craft');
    expect(ch5.startLevel).toBe('freecraft_02_house');
    expect(ch5.endQuest).toBeNull();
    expect(ch5.nextChapter).toBeNull();
  });

  it('carries the StageAsset stats/start items per chapter', () => {
    expect(chapters.get(1)?.hp).toBe(50);
    expect(chapters.get(1)?.startItems).toEqual([{ item: 355, count: 1 }]);
    expect(chapters.get(2)?.startItems.map((entry) => entry.item)).toEqual([1452, 349, 316, 301, 124]);
  });

  it('attributes levels to chapters via the 490-level content index', () => {
    const table = chapters;
    // Attributed through DioramaAsset joins:
    expect(chapterForLevel(content, table, 'stage01_01_tutorial01')).toBe(1);
    expect(chapterForLevel(content, table, 'stage02_01_startpoint')).toBe(2);
    expect(chapterForLevel(content, table, 'stage03_01_startpoint')).toBe(3);
    expect(chapterForLevel(content, table, 'stage04_01_startpoint')).toBe(4);
    expect(chapterForLevel(content, table, 'freecraft_02_house')).toBe(5);
    // Not a diorama in the content index: the caller's [unverified] name rule
    // (main.ts -> stageIdForLevel) resolves it to chapter 1 instead.
    expect(chapterForLevel(content, table, 'stage01_01_refugees01')).toBeNull();
    // Unattributed debug levels stay null (stageGuess 0 is not a story chapter).
    expect(chapterForLevel(content, table, 'pub03_1')).toBeNull();
    expect(content.worldLevelCount).toBe(490);
    expect(content.unattributedLevels.length).toBe(126);
  });

  it('exposes the chapter-1 onboarding facts', () => {
    expect(content.onboarding?.chapter).toBe(1);
    expect(content.onboarding?.tutorialDiorama?.id).toBe(7);
    expect(content.onboarding?.tutorialDiorama).toMatchObject({ x: 75, y: 0, z: 52 });
    expect(content.onboarding?.rootQuests[0]?.id).toBe(1);
    expect(content.onboarding?.firstQuestChain).toEqual([1, 2, 3, 5, 6]);
    expect(content.onboarding?.tipsCount).toBe(92);
  });

  it('start levels exist in the chapter level lists', () => {
    for (const chapter of chapters.all()) {
      if (chapter.id >= 1 && chapter.id <= 4) {
        expect(chapter.levels.some((level) => level.name === chapter.startLevel)).toBe(true);
      }
    }
  });
});

describe('chapter table parser robustness', () => {
  it('accepts string level lists and rejects a missing chapters array', () => {
    const table = parseChapterTable({
      chapters: [{ id: 1, stageId: 1, name: { ja: 'x', en: null }, startLevel: 'a', levels: ['a', 'b'] }],
    });
    expect(table.get(1)?.levels.map((level) => level.name)).toEqual(['a', 'b']);
    expect(() => parseChapterTable({})).toThrow();
  });

  it('empty chapter table is harmless', () => {
    const table = new ChapterTable([]);
    expect(table.count).toBe(0);
    expect(table.chapterForLevel('anything')).toBeNull();
  });
});
