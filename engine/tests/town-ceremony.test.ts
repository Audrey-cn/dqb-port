import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sceneSoundForLine } from '../src/game/dialogue-reveal';
import { sampleTownCamera, TownCeremony, townCameraEye } from '../src/game/town-ceremony';

function ceremony(chinese = true) {
  const events: unknown[][] = [];
  const town = new TownCeremony({
    onCamera: seconds => events.push(['camera', seconds]),
    onEffect: id => events.push(['effect', id]),
    onSe: (id, cue) => events.push(['se', id, cue]),
    onFounded: () => events.push(['found', town.checkpoint]),
    onFade: (out, ms, color) => events.push([color, out, ms]),
    onLine: (line, index, total) => events.push(['line', line.id, index, total]),
    onCameraEnd: () => events.push(['end-camera']),
    onDone: skipped => events.push(['done', skipped, town.checkpoint]),
  }, chinese);
  const frames = (n: number) => { for (let i = 0; i < n; ++i) town.tick(1 / 60); };
  return { town, events, frames };
}

describe('TownGenerationEvent chapter 1', () => {
  it('times the two effects, commits under white, waits for both messages and restores the camera under black', () => {
    const { town, events, frames } = ceremony();
    expect(town.skip()).toBe(false);
    expect(town.start()).toBe(true);
    expect(town.start()).toBe(false);
    expect(town.running).toBe(true);
    expect(town.checkpoint).toBe('pending');
    for (const dt of [-1, 0, Infinity, NaN]) town.tick(dt);
    frames(17);
    expect(events.splice(0)).toEqual([['camera', 7], ['effect', 52], ['se', 141, 'se_base2']]);
    frames(1);
    expect(events.splice(0)).toEqual([['effect', 53]]);
    frames(239);
    expect(events).toHaveLength(0);
    frames(1);
    expect(events.splice(0)).toEqual([['white', true, 1000]]);
    frames(59);
    expect(town.founded).toBe(false);
    frames(1);
    expect(events.splice(0)).toEqual([['found', 'founded'], ['white', false, 1000]]);
    expect(town.advance()).toBe(false);
    frames(179);
    expect(town.currentLine).toBeNull();
    frames(1);
    expect(events.splice(0)).toEqual([['line', 5000, 0, 2]]);
    town.tick(300);
    expect(town.currentLine?.id).toBe(5000);
    expect(town.advance()).toBe(true);
    expect(events.splice(0)).toEqual([['line', 5001, 1, 2]]);
    town.tick(300);
    expect(town.currentLine?.id).toBe(5001);
    expect(town.advance()).toBe(true);
    expect(town.currentLine).toBeNull();
    expect(events.splice(0)).toEqual([['black', true, 1000]]);
    frames(59);
    expect(events).toHaveLength(0);
    frames(1);
    expect(events.splice(0)).toEqual([['end-camera'], ['black', false, 1000]]);
    frames(59);
    expect(town.running).toBe(true);
    frames(1);
    expect(town.running).toBe(false);
    expect(events.splice(0)).toEqual([['done', false, 'done']]);
    expect(town.skip()).toBe(false);
    expect(town.start()).toBe(false);
    expect(town.advance()).toBe(false);
    expect(events).toHaveLength(0);
  });

  it.each([0, 0.5, 5, 5.31, 8.3, 9, 10])('skips at %s seconds without repeating a commit or leaving a fade', at => {
    const { town, events } = ceremony();
    town.start('pending');
    town.tick(Math.min(8.3, at));
    if (at > 8.3) {
      town.advance();
      town.advance();
      town.tick(at - 8.3);
    }
    expect(town.skip()).toBe(true);
    expect(town.founded).toBe(true);
    expect(town.done).toBe(true);
    expect(town.currentLine).toBeNull();
    expect(town.skip()).toBe(false);
    expect(town.advance()).toBe(false);
    town.tick(100);
    expect(events.slice(-2)).toEqual([['black', false, 0], ['done', true, 'done']]);
    for (const key of ['found', 'end-camera', 'done']) {
      expect(events.filter(([name]) => name === key)).toHaveLength(1);
    }
  });

  it('can skip from a host callback before the reveal without restarting the fade', () => {
    const events: string[] = [];
    const town = new TownCeremony({
      onFounded: () => { events.push('found'); town.skip(); },
      onCameraEnd: () => { events.push('end'); town.skip(); },
      onFade: (_out, ms, color) => events.push(color + ms),
      onDone: () => { events.push('done'); town.skip(); },
    });
    town.start();
    town.tick(50);
    expect(events).toEqual(['white1000', 'found', 'end', 'black0', 'done']);
  });

  it('resumes a committed town without replaying the camera, effects, founding or sound', () => {
    const { town, events } = ceremony();
    town.start('founded');
    expect(town.founded).toBe(true);
    expect(town.currentLine?.id).toBe(5000);
    town.advance();
    town.advance();
    town.tick(5);
    expect(events).toEqual([
      ['line', 5000, 0, 2], ['line', 5001, 1, 2], ['black', true, 1000],
      ['black', false, 1000], ['done', false, 'done'],
    ]);
    const saved = ceremony();
    saved.town.start(town.checkpoint);
    saved.town.tick(20);
    expect(saved.town.done).toBe(true);
    expect(saved.town.founded).toBe(true);
    expect(saved.town.skip()).toBe(false);
    expect(saved.events).toEqual([]);
  });

  it('uses the silent narrator then the female speaker in both supported languages', () => {
    for (const chinese of [true, false]) {
      const { town } = ceremony(chinese);
      town.start();
      town.tick(20);
      expect(town.currentLine?.text).toContain(chinese ? '温暖' : 'warm');
      expect(sceneSoundForLine(town.currentLine!.id, false, 1)).toBe(127);
      town.advance();
      expect(town.currentLine?.text).toContain(chinese ? '马上' : 'already');
      expect(sceneSoundForLine(town.currentLine!.id, false, 1)).toBe(1);
    }
  });
});

describe('TownGenerationEventCamera', () => {
  const anchor = { x: 18, y: 3, z: 16, dir: 1 };
  const eye = { x: 14, y: 7, z: 18 };
  const lookAt = { x: 17.5, y: 4, z: 15.5 };
  it('uses the integer flag anchor and native quarter turns in every direction', () => {
    expect([0, 1, 2, 3].map(dir => townCameraEye({ ...anchor, dir }))).toEqual([
      { x: 38, y: 23, z: -4 }, { x: 38, y: 23, z: 36 },
      { x: -2, y: 23, z: 36 }, { x: -2, y: 23, z: -4 },
    ]);
  });
  it('matches the seven-second ease, fixes the look-at point and holds the last frame', () => {
    for (const t of [-1, 0, 1.75, 3.5, 3.5 + 1 / 120, 5.25, 7, 25]) {
      const p = sampleTownCamera(eye, lookAt, anchor, t, 65);
      const w = Math.cos(Math.min(7, Math.max(0, t)) * Math.PI / 14) ** 2;
      expect(p.x).toBeCloseTo(38 - 24 * w, 10);
      expect(p.y).toBeCloseTo(23 - 16 * w, 10);
      expect(p.z).toBeCloseTo(36 - 18 * w, 10);
      expect(p.fov).toBeCloseTo(45 + 20 * w, 10);
      const distance = Math.hypot(p.x - lookAt.x, p.y - lookAt.y, p.z - lookAt.z);
      expect(p.x - Math.sin(p.yaw) * Math.cos(p.pitch) * distance).toBeCloseTo(lookAt.x, 10);
      expect(p.y + Math.sin(p.pitch) * distance).toBeCloseTo(lookAt.y, 10);
      expect(p.z - Math.cos(p.yaw) * Math.cos(p.pitch) * distance).toBeCloseTo(lookAt.z, 10);
    }
    expect(sampleTownCamera(eye, lookAt, anchor, 3.5 + 1 / 120).x)
      .toBeGreaterThan(sampleTownCamera(eye, lookAt, anchor, 3.5).x);
  });
  it('holds the last safe eye on collision, without pausing FOV or changing simulation state', () => {
    const lastEye = Object.freeze({ x: 15, y: 8, z: 19 });
    const frame = sampleTownCamera(eye, lookAt, anchor, 3.5, 65, {
      lastEye, blocked: (from, to, radius) => {
        expect(from.x).toBeCloseTo(26);
        expect(to).toEqual(townCameraEye(anchor));
        expect(radius).toBe(0.1);
        return true;
      },
    });
    expect(frame).toMatchObject(lastEye);
    expect(frame.fov).toBeCloseTo(55);
    expect(sampleTownCamera(eye, lookAt, anchor, 3.5).x).toBeCloseTo(26);
  });
});

const source = '../pipeline/out/data/gop/';
const audio = 'public/assets/real/audio/';
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

it.skipIf(!existsSync(source + 'EventScene1AssetCH.json'))('matches the supplied first chapter messages and SE mapping', () => {
  const { town } = ceremony();
  town.start('founded');
  const first = town.currentLine!;
  town.advance();
  for (const [suffix, field] of [['CH', 'text'], ['EN', 'textEn'], ['', 'textJa']] as const) {
    const rows = json(source + 'EventScene1Asset' + suffix + '.json').assetList;
    for (const line of [first, town.currentLine!]) {
      const row = rows.find((r: { _SelfId: number }) => r._SelfId === line.id);
      expect(row._Command).toBe(line.command);
      expect(line[field]).toBe(row._Text.replaceAll('<br>', '\n').replace(/<[^>]*>/g, ''));
    }
  }
  const se = json(source + 'SEAsset.json').assetList.find((r: { _key: number }) => r._key === 141);
  expect(se._FileName).toBe('se_base2');
});

it.skipIf(!existsSync(audio + 'cue_map.json'))('has a playable nonlooping SE141 in the synchronized packs', () => {
  expect(json(audio + 'cue_map.json').cueByName.se_base2).toMatchObject({ streamIndex: 19, loop: false });
  expect(existsSync(audio + 'se_19.opus')).toBe(true);
  expect(existsSync(audio + 'se_19.m4a')).toBe(true);
});
