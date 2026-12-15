import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseChapterScenes, ScenePlayer, type SceneScript } from '../src/game/scene';
import { CinematicCamera } from '../src/render/cutscene-camera';
import { cameraCell } from '../src/render/cutscene-stage';
import {
  parseCutScenes,
  timelineMotion,
  timezoneFraction,
  timezoneLabel,
  weatherPreset,
} from '../src/game/cutscene';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasCutscenes = existsSync(join(REAL, 'cutscene_scenes.json'));

function command(
  id: number, value: number, name: string, args: number[] = [],
  textJa: string | null = null, textEn: string | null = null,
): Record<string, unknown> {
  return {
    id, command: value, commandName: name, args,
    textJa, textEn,
    speaker: { key: null, ja: null, en: null },
  };
}

/** Minimal dqb-chapter-scenes/1 row used to exercise the step mapper. */
function syntheticChapterScene(): unknown {
  return {
    schema: 'dqb-chapter-scenes/1',
    scenes: [{
      chapter: 1,
      stage: 1,
      name: { ja: 'テスト', en: 'Test' },
      startScene: {
        entries: [{
          kind: 'startMsg0',
          entry: 1,
          commands: [
            command(1, 2, 'TALK', [1, 0], 'こんにちは', 'Hello'),
            command(2, 1, 'WAIT', [50, 0]),
            command(3, 29, 'CAMERA_AT_TO', [38, 7]),
            command(4, 30, 'CAMERA_AT_FROM', [0, 0]),
            command(5, 15, 'TIMELINE_SELF', [662, 0]),
            command(6, 12, 'ATTACH_BG', [205, 0]),
            command(7, 31, 'TOWN_LIGHT_PILLAR', [0, 0]),
            command(8, 26, 'SCREEN_SHAKE', [60, 0]),
            command(9, 41, 'CALL_CUTSCENE', [2220, 0]),
            command(10, 40, 'ENDING', [0, 0]),
          ],
        }],
        cameraRows: [{
          row: 1, label: 'cut 1',
          lookAtBlockPos: { x: 0, y: 0, z: 0 },
          angle: { x: 340, y: 335, z: 10 },
          move: { x: -40, y: 0, z: 0 },
          distance: 30, monsterPop: 1,
        }],
      },
      endScene: {
        completeScene: { entry: 0, commands: [] },
        farewellScene: null,
      },
      resultScene: { base: 0, rows: [] },
      audio: { se: [] },
      timelines: [{ id: 662, file: 'hum_event_flag_op' }],
    }],
  };
}

describe('EventScene cinematic step mapping', () => {
  const table = parseChapterScenes(syntheticChapterScene());
  const start = table.start(1);

  it('maps CAMERA_AT_TO/FROM, TIMELINE_SELF, ATTACH_BG, LIGHT_PILLAR, SHAKE, CALL_CUTSCENE, ENDING', () => {
    expect(start).not.toBeNull();
    const kinds = (start?.steps ?? []).map((step) => step.kind);
    expect(kinds).toContain('cameraAt');
    expect(kinds).toContain('timeline');
    expect(kinds).toContain('attachBg');
    expect(kinds).toContain('lightPillar');
    expect(kinds).toContain('shake');
    expect(kinds).toContain('cutscene');
    expect(kinds).toContain('ending');
    const cameraTo = start?.steps.find((step) => step.kind === 'cameraAt' && step.to);
    expect(cameraTo).toMatchObject({ dioramaId: 38, npcIndex: 7 });
    const timeline = start?.steps.find((step) => step.kind === 'timeline');
    expect(timeline).toMatchObject({ self: true, clipId: 662, clipName: 'hum_event_flag_op' });
    expect(start?.cameraShots).toHaveLength(1);
    expect(start?.cameraShots?.[0].seconds).toBe(3);
  });

  it('fires the cinematic callbacks once in order and keeps text waits', () => {
    const events: string[] = [];
    const player = new ScenePlayer(start as SceneScript, {
      onLine: (line) => events.push(`line:${line.text}`),
      onCameraAt: (to) => events.push(`camera:${to}`),
      onTimeline: (_actor, id) => events.push(`timeline:${id}`),
      onAttachBg: (id) => events.push(`attach:${id}`),
      onLightPillar: () => events.push('pillar'),
      onShake: (seconds) => events.push(`shake:${seconds}`),
      onCutscene: (id) => events.push(`cutscene:${id}`),
      onEnding: (fin) => events.push(`ending:${fin}`),
    });
    player.start();
    expect(events).toEqual([]);
    player.tick(6.99); // 1 s reveal + 3 s shot + 1 s cover + 2 s final pan
    expect(events).toEqual([]);
    player.tick(0.01);
    expect(events).toEqual(['line:Hello']);
    player.advance(); // first line dismissed -> the WAIT step
    expect(events).toEqual(['line:Hello']);
    player.tick(0.5); // WAIT completes -> all instant cinematic steps -> done
    expect(events).toContain('timeline:662');
    expect(events).toContain('attach:205');
    expect(events).toContain('pillar');
    expect(events).toContain('shake:0.6');
    expect(events).toContain('cutscene:2220');
    expect(events).toContain('ending:false');
    expect(player.done).toBe(true);
  });
});

describe('W17 cutscene resolvers (weather / timezone / timeline / choice)', () => {
  it('maps the exported cutscene WeatherAsset ids to fog/effect presets', () => {
    expect(weatherPreset(62)).toMatchObject({ name: 'カットシーン晴れ', skyDoom: 0, effect: 'clear' });
    expect(weatherPreset(63)).toMatchObject({ name: 'カットシーン城内', skyDoom: 15, effect: 'dark' });
    expect(weatherPreset(67)).toMatchObject({ name: 'カットシーン闇光', skyDoom: 15, effect: 'dark' });
    expect(weatherPreset(4)).toMatchObject({ effect: 'rain' });
    expect(weatherPreset(5)).toMatchObject({ effect: 'snow' });
    expect(weatherPreset(999)).toBeNull();
  });

  it('maps timezone 0/1/2 to the GameConfig 360/60/180 day fractions', () => {
    expect(timezoneFraction(0)).toBe(0);
    expect(timezoneFraction(1)).toBe(0.6);
    expect(timezoneFraction(2)).toBe(0.7);
    expect(timezoneFraction(3)).toBeNull();
    expect(timezoneLabel(2)).toBe('night');
  });

  it('classifies TimelineListAsset clips into shipped/procedural motions', () => {
    expect(timelineMotion('cbbm_id0')).toBe('idle');
    expect(timelineMotion('cbbm_walk')).toBe('walk');
    expect(timelineMotion('cbbm_pick1_run1_fix')).toBe('run');
    expect(timelineMotion('hum_swd_sld_idle_woman')).toBe('idle');
    expect(timelineMotion('hum_event_flag_op')).toBe('flag');
    expect(timelineMotion('mon_common_dmg')).toBe('hurt');
    expect(timelineMotion('mon_meder_ded')).toBe('death');
    expect(timelineMotion('mon_meder_enco')).toBe('pop');
    expect(timelineMotion('mon_chimera_atk0')).toBe('attack');
    expect(timelineMotion('mon_meder_begirama_st')).toBe('attack');
    expect(timelineMotion(null)).toBe('gesture');
    expect(timelineMotion('something_else')).toBe('gesture');
  });

  it('authors the 2900 yes/no prompt from the real last row (no branch data)', () => {
    const table = parseCutScenes({
      schema: 'dqb-cutscene-scenes/1',
      scenes: [],
    });
    expect(table.choice(2900)).toMatchObject({ approximated: true });
    expect(table.choice(2900)?.options.map((option) => option.id)).toEqual(['accept', 'decline']);
    expect(table.choice(2900)?.options[0].nextBlock).toBe(2930);
    expect(table.choice(2900)?.options[1].nextBlock).toBeNull();
    expect(table.choice(2220)).toBeNull();
  });

  it('prefers exported choices when the table carries branch rows', () => {
    const table = parseCutScenes({
      schema: 'dqb-cutscene-scenes/1',
      scenes: [],
      choices: [{
        entry: 2900,
        promptJa: '選択', promptEn: 'Choose',
        options: [{ id: 'accept', labelJa: 'はい', labelEn: 'Yes', nextBlock: 2930 }],
      }],
    });
    expect(table.choice(2900)).toMatchObject({ promptEn: 'Choose', approximated: false });
    expect(table.choice(2900)?.options[0]).toMatchObject({ id: 'accept', nextBlock: 2930 });
  });
});

describe.skipIf(!hasCutscenes)('CutScene VM (real data)', () => {
  const table = parseCutScenes(JSON.parse(readFileSync(join(REAL, 'cutscene_scenes.json'), 'utf8')));

  it('parses the CUT_START entry points and the three ch4 ending blocks', () => {
    expect(table.count).toBeGreaterThanOrEqual(17);
    expect(table.has(2220)).toBe(true);
    expect(table.has(2900)).toBe(true);
    expect(table.has(2930)).toBe(true);
    expect(table.ending(4)?.blocks).toEqual([2220, 2900, 2930]);
    expect(table.credits().length).toBe(337);
  });

  it('builds 2220 with real text, two camera blocks and a fade', () => {
    const script = table.script(2220);
    expect(script).not.toBeNull();
    expect(script?.lines).toHaveLength(7);
    expect(script?.lines[0].speaker?.en).toBe('Dragonlord');
    expect(script?.lines[0].text).toContain('Hm hm hm');
    const kinds = (script?.steps ?? []).map((step) => step.kind);
    expect(kinds).toContain('cameraControl');
    expect(kinds).toContain('timeline');
    expect(kinds).toContain('se');
    expect(kinds).toContain('fade');
    expect(script?.cameraOps?.length ?? 0).toBeGreaterThan(0);
    expect(script?.dioramaId).toBe(660);
    expect(script?.steps.find((s) => s.kind === 'timeline')).toMatchObject({
      actorId: 149, clipId: 609, clipName: 'bos_ryuou_throne_id_stand_weak',
    });
    const set = table.cameraDiorama(660)!;
    expect(cameraCell(set, 1)).toEqual({ x: 15.5, y: 3.5, z: 25.5 });
    expect(cameraCell(set, 149)).toEqual({ x: 15.5, y: 2.5, z: 16.5 });
    expect(cameraCell(set, 0)).toBeNull();
    const camera = new CinematicCamera();
    camera.playOps(table.cameraBlock(253), (id) => cameraCell(set, id));
    expect(camera.pose.pitch).toBeCloseTo(Math.atan2(-1, 9));
    camera.update(3);
    expect(camera.pose.z).toBeCloseTo(23.5);
    expect(camera.pose.pitch).toBeCloseTo(Math.atan2(-1, 7));
  });

  it('builds 2930 as the ending block with ENDING_FIN', () => {
    const script = table.script(2930);
    expect(script).not.toBeNull();
    expect(script?.kind).toBe('ending');
    expect(script?.lines).toHaveLength(12);
    expect(script?.steps.some((step) => step.kind === 'ending' && step.fin)).toBe(true);
    expect(script?.steps.find((step) => step.kind === 'playerCopy')).toMatchObject({ create: true, actorId: 2 });
    expect(script?.steps.find((step) => step.kind === 'turn')).toMatchObject({ actorId: 252, degrees: 30 });
    const set = table.cameraDiorama(656)!;
    const camera = new CinematicCamera();
    camera.playOps(table.cameraBlock(264), (id) => cameraCell(set, id));
    expect(camera.pose).toMatchObject({ x: 9.5, y: 10.5, z: 21.5 });
    camera.update(7);
    expect(camera.pose.x).toBe(cameraCell(set, 2)?.x);
    camera.playOps(table.cameraBlock(271), (id) => cameraCell(set, id));
    camera.update(7);
    expect(camera.busy).toBe(false);
    expect(camera.pose.y).toBeCloseTo(17.5);
    expect(camera.pose.z).toBeCloseTo(41.5);
  });

  it('resolves every CUT_START camera marker and decodes the 3020 hide commands', () => {
    let references = 0;
    for (const id of table.entryPoints()) {
      const script = table.script(id)!;
      const set = table.cameraDiorama(script.dioramaId!)!;
      expect(set?.level).toBeTruthy();
      for (const op of script.cameraOps ?? []) {
        if (op.command !== 1 && op.command !== 2) continue;
        expect(cameraCell(set, op.actor)).not.toBeNull();
        references++;
      }
    }
    expect(references).toBeGreaterThan(30);
    const hidden = table.script(3020)?.steps.filter((s) => s.kind === 'showHide' && !s.show);
    expect(hidden).toHaveLength(4);
    expect(hidden?.[0]).toMatchObject({ actorId: 258 });
  });

  it('exposes camera blocks and the StageStartEvent cuts', () => {
    expect(table.cameraBlock(253).length).toBeGreaterThan(0);
    expect(table.cameraBlock(264)[0]).toMatchObject({ command: 1, commandName: 'SET_POS' });
    expect(table.stageShots(1)).toHaveLength(3);
    expect(table.stageShots(4)[0].distance).toBe(30);
  });

  it('resolves BGM/ME cue ids and the 2900 choice from real data', () => {
    expect(table.bgmCueName(13)).toBe('BGM_DQ1_08_ryuou');
    expect(table.meCueName(4)).toBe('ME_DQ1_02_win');
    expect(table.choice(2900)?.approximated).toBe(true);
    expect(table.credits()[0].text).toBe('CONGRATULATIONS!');
    expect(table.credits()[0].height).toBe(64);
    expect(table.credits()[0].fontSize).toBe(56);
  });

  it('skip ends even the longest ending block immediately', () => {
    const script = table.script(2930);
    expect(script).not.toBeNull();
    const player = new ScenePlayer(script as SceneScript);
    player.start();
    expect(player.running).toBe(true);
    expect(player.skip()).toBe(true);
    expect(player.done).toBe(true);
  });
});
