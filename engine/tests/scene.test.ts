import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseChapterScenes, ScenePlayer, type SceneLine, type SceneScript, type SceneStep } from '../src/game/scene';
import { parseItemTable } from '../src/game/items';
import { parseRecipeBook } from '../src/game/recipes';
import { withChinese } from '../src/game/chinese';
import { applyFreeCraftUnlock, type ChapterPhaseStep, ChapterClearMachine } from '../src/game/chapters';
import type { SystemSaveData } from '../src/game/save';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasScenes = existsSync(join(REAL, 'chapter_scenes.json'));
const hasRecipes = existsSync(join(REAL, 'recipes.json')) && existsSync(join(REAL, 'stations.json')) &&
  existsSync(join(REAL, 'items.json'));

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

function line(id: number, text: string): SceneLine {
  return {
    id,
    command: 2,
    commandName: 'TALK',
    text,
    textJa: text,
    textEn: text,
    speaker: { key: null, ja: null, en: null },
    advance: 'key',
  };
}

function syntheticScript(skippable = true): SceneScript {
  const l1 = line(1, 'first');
  const l2 = line(2, 'second');
  const l3 = line(3, 'third');
  const steps: SceneStep[] = [
    { kind: 'fade', out: true, ms: 1000 },
    { kind: 'line', line: l1, lineIndex: 0 },
    { kind: 'wait', seconds: 0.5, afterLine: 0 },
    { kind: 'line', line: l2, lineIndex: 1 },
    { kind: 'se', id: 287, cueName: 'se_ev_warp', atLine: 'end' },
    { kind: 'line', line: l3, lineIndex: 2 },
  ];
  return {
    id: 1,
    stage: 1,
    kind: 'start',
    title: 'test',
    lines: [l1, l2, l3],
    waits: [{ afterLine: 0, seconds: 0.5 }],
    fades: { outMs: 1000, inMs: 0 },
    seCues: [{ id: 287, cueName: 'se_ev_warp', atLine: 'end' }],
    skippable,
    durationHintSec: 3,
    steps,
  };
}

describe('ScenePlayer sequencing', () => {
  it('plays fade -> lines with a key advance, auto-advances WAIT, fires the end SE', () => {
    const events: string[] = [];
    let done = false;
    const player = new ScenePlayer(syntheticScript(), {
      onFade: (out, ms) => events.push(`fade:${out}:${ms}`),
      onLine: (value) => events.push(`line:${value.text}`),
      onWait: (seconds) => events.push(`wait:${seconds}`),
      onSe: (id, cue) => events.push(`se:${id}:${cue}`),
      onDone: (_script, skipped) => { done = true; events.push(`done:${skipped}`); },
    });
    player.start();
    expect(done).toBe(false);
    expect(events).toEqual(['fade:true:1000']);
    player.tick(1); // fade completes -> first line
    expect(events).toContain('line:first');
    expect(player.currentLine?.text).toBe('first');
    expect(player.advance()).toBe(true);
    expect(events).toContain('wait:0.5');
    expect(events).not.toContain('line:second');
    player.tick(0.5); // WAIT auto-advances -> second line
    expect(events).toContain('line:second');
    player.advance(); // second -> se -> third
    expect(events).toContain('se:287:se_ev_warp');
    expect(events).toContain('line:third');
    player.advance(); // third -> done
    expect(done).toBe(true);
    expect(events.at(-1)).toBe('done:false');
    expect(player.running).toBe(false);
  });

  it('skip jumps to the end, flushes the end SE once and reports skipped', () => {
    const events: string[] = [];
    let skipped: boolean | null = null;
    let seCount = 0;
    const player = new ScenePlayer(syntheticScript(), {
      onSe: () => { seCount++; },
      onDone: (_s, flag) => { skipped = flag; },
    });
    player.start();
    player.tick(1); // first line
    expect(seCount).toBe(0);
    expect(player.skip()).toBe(true);
    expect(player.done).toBe(true);
    expect(skipped).toBe(true);
    expect(seCount).toBe(1);
    expect(player.advance()).toBe(false);
    expect(events).toEqual([]);
  });

  it('does not skip a non-skippable script', () => {
    const player = new ScenePlayer(syntheticScript(false));
    player.start();
    expect(player.skip()).toBe(false);
    expect(player.running).toBe(true);
  });

  it('fires a distinct ME step (MEA audio jingle) once', () => {
    const l1 = line(1, 'jingle');
    const script: SceneScript = {
      ...syntheticScript(),
      id: 9,
      steps: [
        { kind: 'line', line: l1, lineIndex: 0 },
        { kind: 'me', id: 4, cueName: 'ME_DQ1_02_win', atLine: 0 },
      ],
      lines: [l1],
      waits: [],
      seCues: [],
    } as SceneScript;
    const events: string[] = [];
    const player = new ScenePlayer(script, { onMe: (id, cue) => events.push(`me:${id}:${cue}`) });
    player.start();
    player.advance();
    expect(events).toEqual(['me:4:ME_DQ1_02_win']);
    expect(player.done).toBe(true);
  });

  it('holds at CALL_CUTSCENE and resumes the remaining rows afterwards', () => {
    const l1 = line(1, 'before');
    const l2 = line(2, 'after');
    const script: SceneScript = {
      ...syntheticScript(),
      id: 10,
      steps: [
        { kind: 'line', line: l1, lineIndex: 0 },
        { kind: 'cutscene', id: 2220 },
        { kind: 'line', line: l2, lineIndex: 1 },
      ],
      lines: [l1, l2],
      waits: [],
      seCues: [],
    };
    const events: string[] = [];
    let nested = 0;
    const player = new ScenePlayer(script, {
      onLine: (value) => events.push(`line:${value.text}`),
      onCutscene: (id) => {
        nested++;
        events.push(`cutscene:${id}`);
        player.hold(); // the host starts the nested ScenePlayer and returns
      },
      onDone: () => events.push('done'),
    });
    player.start();
    expect(events).toEqual(['line:before']);
    player.advance();
    expect(nested).toBe(1);
    expect(events).toContain('cutscene:2220');
    expect(player.blocked).toBe(true);
    expect(player.done).toBe(false);
    expect(events).not.toContain('done');
    // The nested block finished: the caller continues at the next row.
    player.resume();
    expect(player.blocked).toBe(false);
    expect(player.currentLine?.text).toBe('after');
    player.advance();
    expect(player.done).toBe(true);
    expect(events.at(-1)).toBe('done');
  });
});

describe.skipIf(!hasScenes)('chapter scene data integrity', () => {
  const table = parseChapterScenes(JSON.parse(readFileSync(join(REAL, 'chapter_scenes.json'), 'utf8')));

  it('parses four story chapters plus Free Craft', () => {
    expect(table.count).toBe(5);
    expect(table.chapters()).toEqual([1, 2, 3, 4, 5]);
    const startLines = [1, 2, 3, 4].map((chapter) => table.start(chapter)?.lines.length ?? 0);
    expect(startLines).toEqual([10, 8, 5, 13]);
    const farewellLines = [1, 2, 3].map((chapter) => table.farewell(chapter)?.lines.length ?? 0);
    expect(farewellLines).toEqual([13, 13, 13]);
    // ch4's farewell id 12450 is absent from EventScene4Asset -> must be null.
    expect(table.farewell(4)).toBeNull();
    const completeLines = [1, 2, 3, 4].map((chapter) => table.complete(chapter)?.lines.length ?? 0);
    // Ch2 quest 53 follows boss 65. The ten-line kitchen quest 59 is optional.
    expect(table.complete(2)?.id).toBe(1048);
    expect(table.complete(2)?.lines.map((line) => line.id)).toEqual([1048, 1049]);
    expect(completeLines).toEqual([3, 2, 5, 1]);
    for (const chapter of [1, 2, 3, 4]) {
      expect(table.result(chapter)?.lines.length).toBe(5);
    }
  });

  it('plays the separate Free Craft introduction once through its camera and wait rows', () => {
    const script = table.start(5)!;
    expect(script).toMatchObject({ id: 50, stage: 5, kind: 'start' });
    expect(script.cameraShots?.map((s) => s.row)).toEqual([13, 14, 15]);
    expect(script.lines).toHaveLength(18);
    expect(script.lines[0].text).toContain('Terra Incognita');
    const source = JSON.parse(readFileSync(join(REAL, 'chapter_scenes.json'), 'utf8'));
    if (source.freeCraft.startScene.entries[0].commands[0].textZh) {
      expect(parseChapterScenes(withChinese(source, true)).start(5)?.lines[0].text).toContain('不为人知之岛');
    }
    const visits: number[][] = [];
    const lines: number[] = [];
    const player = new ScenePlayer(script, {
      onCameraAt: (to, set, actor) => visits.push(to ? [set, actor] : []),
      onLine: (line) => lines.push(line.id),
    });
    player.start();
    for (let i = 0; i < script.steps.length && player.running; i++) {
      if (!player.advance()) player.tick(3);
    }
    expect(player.done).toBe(true);
    expect(lines).toEqual(script.lines.map((line) => line.id));
    expect(visits).toEqual([[802, 33], [], [810, 38], [], [811, 34], []]);
    expect(table.complete(5)).toBeNull();
    expect(table.farewell(5)).toBeNull();
    expect(table.result(5)).toBeNull();
    const skip = new ScenePlayer(script);
    skip.start();
    expect(skip.skip()).toBe(true);
    expect(skip.done).toBe(true);
  });

  it('resolves every start/farewell/result line to real text', () => {
    for (const chapter of [1, 2, 3, 4]) {
      const start = table.start(chapter);
      expect(start).not.toBeNull();
      expect(start?.lines.length ?? 0).toBeGreaterThan(0);
      for (const value of start?.lines ?? []) {
        expect(value.text.trim().length).toBeGreaterThan(0);
        expect(value.textJa !== null || value.textEn !== null).toBe(true);
      }
      const result = table.result(chapter);
      for (const value of result?.lines ?? []) {
        expect(value.text.trim().length).toBeGreaterThan(0);
        expect(value.commandName).toBe('RESULT');
      }
      const complete = table.complete(chapter);
      for (const value of complete?.lines ?? []) expect(value.text.trim().length).toBeGreaterThan(0);
    }
    for (const chapter of [1, 2, 3]) {
      const farewell = table.farewell(chapter);
      for (const value of farewell?.lines ?? []) expect(value.text.trim().length).toBeGreaterThan(0);
    }
  });

  it('keeps WAIT = Arg0/100 s and the farewell se_ev_warp cue', () => {
    const start = table.start(1);
    expect(start).not.toBeNull();
    expect(start?.waits.map((wait) => wait.seconds)).toEqual([0.5, 0.5, 2, 1]);
    expect(start?.waits[2].afterLine).toBe(5);
    const farewell = table.farewell(1);
    expect(farewell?.seCues).toEqual([{ id: 287, cueName: 'se_ev_warp', atLine: 'end' }]);
    expect(farewell?.lines[0].speaker?.en).toBe('Rollo');
  });

  it('carries the exported StageStartEvent camera cuts and timeline names', () => {
    const start = table.start(1);
    expect(start?.cameraShots).toHaveLength(3);
    expect(start?.cameraShots?.[0]).toMatchObject({ row: 1, distance: 30, seconds: 3 });
    const timeline = start?.steps.find((step) => step.kind === 'timeline');
    expect(timeline).toMatchObject({ clipId: 662, clipName: 'hum_event_flag_op', self: true });
    const startKinds = (start?.steps ?? []).map((step) => step.kind);
    expect(startKinds).toContain('attachBg');
    expect(startKinds).toContain('lightPillar');
  });

  it('chapter 4 start plays all three exported msg blocks (13 lines)', () => {
    const start = table.start(4);
    expect(start?.lines.map((value) => value.id)).toContain(3540);
    expect(start?.lines.map((value) => value.id)).toContain(3560);
    expect(start?.lines.map((value) => value.id)).toContain(3580);
  });
});

describe('StageResult free-craft unlock', () => {
  it('unions the ids and is idempotent', () => {
    const first = applyFreeCraftUnlock(system(), [10, 20, 20], 123);
    expect(first.freeCraftRecipes).toEqual([10, 20]);
    expect(first.savedAt).toBe(123);
    const second = applyFreeCraftUnlock(first, [20, 30], 456);
    expect(second.freeCraftRecipes).toEqual([10, 20, 30]);
    expect(second.savedAt).toBe(456);
    expect(applyFreeCraftUnlock(system(), [0, -1, 1.5]).freeCraftRecipes).toEqual([]);
  });

  it.skipIf(!hasRecipes)('resolves 335/72/70/50 recipes for chapters 1-4 and unlocks them', () => {
    const items = parseItemTable(JSON.parse(readFileSync(join(REAL, 'items.json'), 'utf8')));
    const recipes = parseRecipeBook(
      JSON.parse(readFileSync(join(REAL, 'recipes.json'), 'utf8')),
      JSON.parse(readFileSync(join(REAL, 'stations.json'), 'utf8')),
      items,
    );
    expect(recipes.freeCraftFor(1)).toHaveLength(335);
    expect(recipes.freeCraftFor(2)).toHaveLength(72);
    expect(recipes.freeCraftFor(3)).toHaveLength(70);
    expect(recipes.freeCraftFor(4)).toHaveLength(50);
    let state = system();
    state = applyFreeCraftUnlock(state, recipes.freeCraftFor(1));
    expect(state.freeCraftRecipes).toHaveLength(335);
    state = applyFreeCraftUnlock(state, recipes.freeCraftFor(2));
    expect(state.freeCraftRecipes).toHaveLength(335 + 72);
    // Chapter 3's rule must not re-unlock rows already acquired.
    state = applyFreeCraftUnlock(state, recipes.freeCraftFor(3));
    expect(state.freeCraftRecipes).toHaveLength(335 + 72 + 70);
  });
});

describe('chapter clear hold gate', () => {
  const steps: ChapterPhaseStep[] = [
    { phase: 'announce', duration: 0.1, stub: false, label: 'a' },
    { phase: 'farewell', duration: 0.2, stub: false, gate: 'scene', label: 'b' },
    { phase: 'fade', duration: 0.1, stub: false, label: 'c' },
    { phase: 'flag', duration: 0.1, stub: false, label: 'd' },
    { phase: 'result', duration: 0.2, stub: false, gate: 'result', label: 'e' },
  ];

  it('freezes the timer while held and resumes on release', () => {
    const machine = new ChapterClearMachine(steps);
    machine.start();
    expect(machine.tick(0.11)).toBe('farewell');
    expect(machine.gate).toBe('scene');
    machine.hold();
    expect(machine.held).toBe(true);
    expect(machine.tick(10)).toBeNull();
    expect(machine.phase).toBe('farewell');
    machine.release();
    expect(machine.tick(0.19)).toBe('fade');
    expect(machine.gate).toBeNull();
    // Walk to the result gate and hold it the same way.
    expect(machine.tick(0.11)).toBe('flag');
    expect(machine.tick(0.11)).toBe('result');
    machine.hold();
    expect(machine.tick(10)).toBeNull();
    expect(machine.phase).toBe('result');
    machine.release();
    expect(machine.tick(0.21)).toBe('done');
    expect(machine.done).toBe(true);
  });
});
