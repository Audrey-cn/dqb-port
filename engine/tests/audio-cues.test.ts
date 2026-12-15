import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bgmBindingRowForWorld,
  bgmRoleCandidates,
  parseAudioIndex,
  parseCueMap,
  resolveAudioUrl,
  streamFile,
  worldUsesTownBgm,
} from '../src/audio/cues';
import { otherCodec, selectCodec } from '../src/audio/codec';
import { footstepMaterialFor, breakCueFor, hitCueFor, FOOTSTEP_MATERIALS } from '../src/audio/footsteps';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'audio');
const hasAudio = existsSync(join(REAL, 'cue_map.json')) && existsSync(join(REAL, 'index.json'));

describe('codec selection rule (contract/av/PLAYBACK §9)', () => {
  it('decodes Ok -> opus, rejection -> aac, unknown -> opus with retry', () => {
    expect(selectCodec('ok')).toBe('opus');
    expect(selectCodec('fail')).toBe('aac');
    expect(selectCodec('unknown')).toBe('opus');
  });

  it('finds the mirror of the other codec', () => {
    expect(otherCodec('a.opus', 'a.m4a', 'opus')).toBe('a.m4a');
    expect(otherCodec('a.opus', 'a.m4a', 'aac')).toBe('a.opus');
    expect(otherCodec('a.opus', '', 'opus')).toBeNull();
  });
});

describe('BGM binding selection', () => {
  it('maps worlds to StageBGMAsset rows and town/field families', () => {
    expect(bgmBindingRowForWorld('island', null)).toBe(1);
    expect(bgmBindingRowForWorld('real', 'stage03_04_atari')).toBe(3);
    expect(bgmBindingRowForWorld('real', 'stage3_guidestone_00')).toBe(3);
    expect(bgmBindingRowForWorld('real', 'stage04_04_dragonlordcastle')).toBe(4);
    expect(bgmBindingRowForWorld('real', 'freecraft_02_house')).toBe(7);
    expect(bgmBindingRowForWorld('real', 'pub03_1')).toBe(0);
    expect(bgmBindingRowForWorld('real', 'stage05_01_future')).toBe(1);
    expect(worldUsesTownBgm('island')).toBe(false);
    expect(worldUsesTownBgm('real')).toBe(true);
    expect(worldUsesTownBgm('real','stage01_01_tutorial01')).toBe(false);
    expect(worldUsesTownBgm('real','stage03_01_startpoint')).toBe(false);
    expect(worldUsesTownBgm('real','stage04_02_town')).toBe(true);
    expect(worldUsesTownBgm('real','stage01_dungeon2')).toBe(false);
  });

  it('orders the requested role then progressively looser fallbacks', () => {
    expect(bgmRoleCandidates('day', true)[0]).toBe('_TownDaytimeBGM');
    expect(bgmRoleCandidates('night', true)[0]).toBe('_TownNightBGM');
    expect(bgmRoleCandidates('night', false)).toContain('_FieldNightBGM');
    // A night request always offers a daytime fallback for chapters whose
    // night row is NO_BGM / not shipped.
    expect(bgmRoleCandidates('night', true)).toContain('_TownLvMaxDaytimeBGM');
    expect(bgmRoleCandidates('day', false)).toEqual([
      '_FieldDaytimeBGM', '_TownDaytimeBGM',
    ]);
  });
});

describe('parse: real cue map + audio index', () => {
  it('resolves BGM/ME/footstep rows and loop regions', () => {
    if (!hasAudio) return;
    const map = parseCueMap(JSON.parse(readFileSync(join(REAL, 'cue_map.json'), 'utf8')));
    expect(map.stageBindings.length).toBe(13);
    const town1 = map.bgm(1);
    expect(town1?.cueName).toBe('BGM_DQ4_11_machi_yoru');
    expect(town1?.loop).toBe(true);
    expect(town1?.loopStartMs).toBe(5672);
    expect(town1?.loopEndMs).toBe(74309);
    expect(map.me(1)?.cueName).toBe('ME_DQ1_03_levelup');
    const foot = map.footstep(1, 'FootstepsSe');
    expect(foot?.cueName).toBe('se_fs_sol');
    expect(foot?.playMode).toBe('select');
    expect(foot?.variants.length).toBe(2);
    expect(map.entry('se_kettei')?.kind).toBe('se');
    expect(map.fadeProfile(2).fadeDuration).toBeCloseTo(6.0);
  });

  it('walks binding roles and falls back when a role is silence', () => {
    if (!hasAudio) return;
    const map = parseCueMap(JSON.parse(readFileSync(join(REAL, 'cue_map.json'), 'utf8')));
    const day = map.bgmIntents(1, 'day', true);
    expect(day[0]).toMatchObject({ bgmId: 1, cueName: 'BGM_DQ4_11_machi_yoru', role: '_TownDaytimeBGM' });
    expect(day[0]?.file).toBe('av/audio/bgm_22.opus');
    const night = map.bgmIntents(1, 'night', true);
    // Chapter 1 town-night is NO_BGM (real silence), then the day fallbacks.
    expect(night[0]?.cueName).toBe('NO_BGM');
    expect(night[0]?.file).toBeNull();
    expect(night[1]?.file).toBe('av/audio/bgm_5.opus');
  });

  it('indexes shipped streams by cue-map file and both codecs', () => {
    if (!hasAudio) return;
    const index = parseAudioIndex(JSON.parse(readFileSync(join(REAL, 'index.json'), 'utf8')));
    expect(index.streams.size).toBe(702);
    // v2.3 起默认发布档 = opus-only（DQB_AUDIO_PROFILE，manifest 无 m4a 镜像行，
    // aac 空串/aacBytes 0）；dual 档仍保持双编码强契约，按实装档分支断言。
    const dual = [...index.streams.values()].some((s) => s.aac !== '');
    const cues = parseCueMap(JSON.parse(readFileSync(join(REAL, 'cue_map.json'), 'utf8')));
    for (const cue of cues.entries) {
      for (const variant of [cue, ...cue.variants]) {
        if (variant.file) expect(index.streams.has(variant.file), variant.file).toBe(true);
      }
    }
    const stream = index.streams.get('av/audio/bgm_22.opus');
    expect(stream?.opus).toBe('bgm_22.opus');
    expect(stream?.aac).toBe(dual ? 'bgm_22.m4a' : '');
    expect(stream?.durationMs).toBe(74315);
    expect(stream!.durationMs).toBeGreaterThanOrEqual(cues.bgm(1)!.loopEndMs!);
    expect(streamFile(stream!, 'opus')).toBe('bgm_22.opus');
    expect(streamFile(stream!, 'aac')).toBe(dual ? 'bgm_22.m4a' : '');
    expect(index.probe?.opus).toBe('se_148.opus');
    expect(resolveAudioUrl('/assets/', index.base, stream!.opus)).toBe('/assets/real/audio/bgm_22.opus');
  });

  it('every indexed file exists on disk in both codecs', () => {
    if (!hasAudio) return;
    const index = parseAudioIndex(JSON.parse(readFileSync(join(REAL, 'index.json'), 'utf8')));
    for (const stream of index.streams.values()) {
      expect(existsSync(join(REAL, stream.opus)), stream.opus).toBe(true);
      // opus-only 档（v2.3 默认）无镜像文件；dual 档逐件核对 m4a 在盘。
      if (stream.aac !== '') expect(existsSync(join(REAL, stream.aac)), stream.aac).toBe(true);
    }
  });
});

describe('footstep material lookup (13 real FootstepsAsset rows)', () => {
  it('has the real material table order', () => {
    expect(FOOTSTEP_MATERIALS[0]).toEqual({ id: 1, ja: '土' });
    expect(FOOTSTEP_MATERIALS[12]).toEqual({ id: 13, ja: '深い水' });
  });

  it('maps real block names to the right material family', () => {
    const cases: [string, number, number][] = [
      ['土', 0, 1],
      ['草原の土', 0, 4],
      ['遺跡のカベ', 1, 2],
      ['木の床', 1, 5],
      ['砂', 0, 7],
      ['砂マーブル岩', 0, 7],
      ['雪', 0, 8],
      ['水', 0, 12],
      ['深い水', 0, 13],
      ['じゅうたん', 1, 11],
      ['溶岩・所持不可', 4, 10],
      ['毒沼・所持不可', 0, 9],
      ['鉄のカベ', 1, 6],
      ['花のつぶつぶ岩', 0, 2],
    ];
    for (const [name, materialId, expected] of cases) {
      expect(footstepMaterialFor({ name, materialId }), name).toBe(expected);
    }
  });

  it('falls back to _MaterialId and treats fluids as shallow water', () => {
    expect(footstepMaterialFor({ name: 'なぞのブロック', materialId: 3 })).toBe(8);
    expect(footstepMaterialFor({ name: 'なぞのブロック', materialId: 4 })).toBe(10);
    expect(footstepMaterialFor({ name: 'なぞの液体', materialId: 0, fluid: true })).toBe(12);
    expect(footstepMaterialFor(null)).toBe(1);
  });

  it('maps dig/break cues by material', () => {
    expect(hitCueFor(1)).toBe('se_hit_soil');
    expect(hitCueFor(5)).toBe('se_hit_wood');
    expect(breakCueFor(2)).toBe('se_break_stone');
    expect(breakCueFor(4)).toBe('se_break_grass');
    expect(breakCueFor(99)).toBe('se_break_soil');
  });
});
