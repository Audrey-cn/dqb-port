import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCutScenes } from '../src/game/cutscene';
import { parseChapterScenes, ScenePlayer } from '../src/game/scene';
import { fadeCommand, MAP_FADE_MS, SceneFade } from '../src/game/scene-fade';

function synthetic(commands: number[][]) {
  const rows = commands.map(([command, arg = 0], index) => ({
    id: index + 1, command, args: [arg, 0], textEn: 'line',
  }));
  return parseCutScenes({ schema: 'dqb-cutscene-scenes/1', scenes: [{ entry: 1, commands: rows }] }).script(1)!;
}

describe('ScreenEffectCommand and FadeManager', () => {
  it('decodes black and white durations in centiseconds with opcode-specific defaults', () => {
    expect([8, 9, 10, 11].map(id => fadeCommand(id))).toEqual([
      { kind: 'fade', out: false, ms: 1000, color: 'black' },
      { kind: 'fade', out: true, ms: 1000, color: 'black' },
      { kind: 'fade', out: false, ms: 1000, color: 'white' },
      { kind: 'fade', out: true, ms: 3000, color: 'white' },
    ]);
    expect(fadeCommand(11, 250)?.ms).toBe(2500);
    expect(fadeCommand(12)).toBeNull();
    expect(MAP_FADE_MS).toBe(1000);
  });

  it('linearly samples between simulation ticks, clamps endpoints and holds a full cover', () => {
    const f = new SceneFade();
    expect(f.opacity).toBe(0);
    f.start(true, MAP_FADE_MS, 'white');
    expect(f.tick(0.25)).toBe(0.25);
    expect(f.sample(0.125)).toBe(0.375);
    expect(f.sample(2)).toBe(1);
    expect(f.opacity).toBe(0.25);
    expect(f.active).toBe(true);
    expect(f.tick(1)).toBe(1);
    expect(f.tick(4.5)).toBe(1);
    expect(f.color).toBe('white');
    expect(f.active).toBe(false);
    f.start(false, 3500);
    expect(f.color).toBe('black');
    for (let i = 0; i < 105; i++) f.tick(1 / 60);
    expect(f.opacity).toBeCloseTo(0.5);
    for (let i = 0; i < 105; i++) f.tick(1 / 60);
    expect(f.opacity).toBe(0);
    expect(f.active).toBe(false);
    f.start(true, 0);
    expect(f.opacity).toBe(1);
    f.start(false, 0);
    expect(f.opacity).toBe(0);
  });

  it('uses the white-in wait override without shortening its visual interpolation', () => {
    const events: unknown[] = [];
    const player = new ScenePlayer(synthetic([[11], [10, 250], [64]]), {
      onFade: (...args) => events.push(args),
      onLine: line => events.push(line.id),
    });
    player.start();
    player.tick(2.999);
    expect(events).toEqual([[true, 3000, 'white']]);
    player.tick(0.001);
    expect(events.at(-1)).toEqual([false, 2500, 'white']);
    player.tick(0.999);
    expect(player.currentLine).toBeNull();
    player.tick(0.001);
    expect(events.at(-1)).toBe(3);
  });

  it('waits for a render grid only before revealing and discards loading time', () => {
    let ready = false;
    const events: number[] = [];
    const player = new ScenePlayer(synthetic([[9], [8, 350], [64]]), {
      isFadeReady: () => ready,
      onFade: (_out, ms) => events.push(ms),
    });
    player.start();
    player.tick(1);
    player.tick(8);
    expect(events).toEqual([1000]);
    ready = true;
    player.tick(0.1);
    expect(events).toEqual([1000, 3500]);
    player.tick(3.499);
    expect(player.currentLine).toBeNull();
    player.tick(0.001);
    expect(player.currentLine?.id).toBe(3);
  });

  it('allows escape or fallback if a render set never loads', () => {
    const script = synthetic([[8], [64]]);
    const player = new ScenePlayer(script, { isFadeReady: () => false });
    player.start();
    expect(player.skip()).toBe(true);
    player.tick(20);
    expect(player.currentLine).toBeNull();
    player.start();
    player.tick(10);
    player.tick(1);
    expect(player.currentLine?.id).toBe(2);
  });
});

const tables = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const file = (name: string) => join(tables, name + '.json');
const hasScenes = existsSync(file('chapter_scenes')) && existsSync(file('cutscene_scenes'));
describe.skipIf(!hasScenes)('packaged opening and stage transitions', () => {
  const chapters = () => parseChapterScenes(JSON.parse(readFileSync(file('chapter_scenes'), 'utf8')));

  it('reveals the throne after 1.5 seconds, speaks at 6.5 and narrates over solid black', () => {
    const cuts = parseCutScenes(JSON.parse(readFileSync(file('cutscene_scenes'), 'utf8')));
    const fade = new SceneFade();
    fade.start(true, 0);
    const events: unknown[] = [];
    const player = new ScenePlayer(cuts.script(1)!, {
      onFade: (...args) => { events.push(args); fade.start(...args); },
      onLine: line => events.push([line.id, fade.opacity]),
    });
    const frames = (count: number) => {
      for (let i = 0; i < count; i++) { fade.tick(1 / 60); player.tick(1 / 60); }
    };
    player.start();
    frames(89);
    expect(events).toEqual([]);
    frames(1);
    expect(events).toEqual([[false, 3500, 'black']]);
    frames(105);
    expect(fade.opacity).toBeCloseTo(0.5);
    frames(194);
    expect(player.currentLine).toBeNull();
    frames(1);
    expect(events.at(-1)).toEqual([9, 0]);
    for (let i = 0; i < 3; i++) expect(player.advance()).toBe(true);
    frames(120);
    for (let i = 0; i < 3; i++) expect(player.advance()).toBe(true);
    expect(events.at(-1)).toEqual([true, 2500, 'black']);
    frames(150);
    expect(fade.opacity).toBe(1);
    frames(269);
    expect(events.at(-1)).toEqual([true, 2500, 'black']);
    frames(1);
    expect(events.at(-1)).toEqual([19, 1]);
    for (let i = 0; i < 4; i++) expect(player.advance()).toBe(true);
    frames(30);
    expect(events.at(-1)).toEqual([24, 1]);
  });

  it.each([false, true])('retains the cave sound and all actor requests when skip=%s', skip => {
    const events: unknown[] = [];
    const player = new ScenePlayer(chapters().tutorial(14011)!, {
      onCutscene: () => player.hold(),
      onFade: (...args) => events.push(args),
      onSe: id => events.push(id),
      onTimeline: (_actor, id) => events.push(id),
      onLine: line => events.push(line.id),
    });
    player.start();
    player.tick(99);
    expect(player.blocked).toBe(true);
    expect(events).toEqual([]);
    player.resume(skip ? { toNextLine: true, fadeMs: 300 } : undefined);
    player.tick(skip ? 0.299 : 10.999);
    expect(player.currentLine).toBeNull();
    player.tick(0.001);
    expect(events).toEqual([133, 8, [false, skip ? 300 : 5000, 'black'], 9, 3, 14022]);
    expect(player.advance()).toBe(true);
    player.tick(0.499);
    expect(events.at(-1)).toBe(14022);
    player.tick(0.001);
    expect(events.at(-1)).toBe(14024);
  });

  it('plays the cave exit sound, covers for a second and keeps the narration on black', () => {
    const events: unknown[] = [];
    const player = new ScenePlayer(chapters().tutorial(14168)!, {
      onFade: (...args) => events.push(args),
      onSe: id => events.push(id),
      onLine: line => events.push(line.id),
    });
    player.start();
    expect(events).toEqual([10, [true, 1000, 'black']]);
    player.tick(1);
    expect(events.at(-1)).toBe(14171);
    for (let i = 0; i < player.script.steps.length && player.running; i++) {
      if (!player.advance()) player.tick(1);
    }
    expect(player.done).toBe(true);
    expect(events.at(-1)).toBe(14190);
    expect(events.filter(Array.isArray)).toHaveLength(1);
  });

  it('alternates reveal and cover for each chapter shot and speaks after the final descent', () => {
    const events: string[] = [];
    const player = new ScenePlayer(chapters().start(1)!, {
      onFade: out => events.push(out ? 'out' : 'in'),
      onCameraShot: shot => events.push('shot' + shot.row),
      onStageReveal: () => events.push('pan'),
      onLine: line => events.push(String(line.id)),
    });
    player.start();
    player.tick(16.999);
    expect(events).toEqual([
      'shot1', 'in', 'out', 'shot2', 'in', 'out', 'shot3', 'in', 'out', 'pan', 'in',
    ]);
    player.tick(0.001);
    expect(events.at(-1)).toBe('14201');
  });

  it('keeps chapter four area 0 separate from the area 1 title shots', () => {
    const script = chapters().start(4)!;
    const order: number[] = [];
    for (const step of script.steps) {
      if (step.kind === 'fade' && step.shot) order.push(step.shot.row);
      if (step.kind === 'line' && [3540, 3560, 3580].includes(step.line.id)) order.push(step.line.id);
    }
    expect(order).toEqual([3540, 3560, 10, 11, 12, 3580]);
  });
});
