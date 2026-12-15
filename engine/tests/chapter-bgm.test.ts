import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAPTER_BGM_ROLE_ORDER,
  chapterBgmChannelId,
  chapterBgmRoleForContext,
  parseChapterBgm,
  resolveChapterBgm,
  toAvFile,
} from '../src/audio/chapter-bgm';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'audio');
const hasChapterBgm = existsSync(join(REAL, 'chapter_bgm.json'));

function realMap() {
  return parseChapterBgm(JSON.parse(readFileSync(join(REAL, 'chapter_bgm.json'), 'utf8')));
}

describe('chapter BGM context rule (W11-PACK3)', () => {
  it('selects the town/field x day/night role', () => {
    expect(chapterBgmRoleForContext('day', true)).toBe('_TownDaytimeBGM');
    expect(chapterBgmRoleForContext('night', true)).toBe('_TownNightBGM');
    expect(chapterBgmRoleForContext('evening', true)).toBe('_TownDaytimeBGM');
    expect(chapterBgmRoleForContext('day', false)).toBe('_FieldDaytimeBGM');
    expect(chapterBgmRoleForContext('night', false)).toBe('_FieldNightBGM');
    // _TownLvMax* is never selected: the engine does not track town level.
    expect(CHAPTER_BGM_ROLE_ORDER).toContain('_TownLvMaxDaytimeBGM');
  });

  it('normalises pack-relative files to the audio-index key', () => {
    expect(toAvFile('audio/bgm_15.opus')).toBe('av/audio/bgm_15.opus');
    expect(toAvFile('av/audio/bgm_5.opus')).toBe('av/audio/bgm_5.opus');
    expect(toAvFile('bgm_1.m4a')).toBe('av/audio/bgm_1.m4a');
    expect(toAvFile(null)).toBeNull();
  });

  it('gives every chapter/role a unique negative channel id', () => {
    const ids = new Set<number>();
    for (const chapter of [2, 3, 4]) {
      for (const role of CHAPTER_BGM_ROLE_ORDER) {
        const id = chapterBgmChannelId(chapter, role);
        expect(id).toBeLessThan(0);
        ids.add(id);
      }
    }
    expect(ids.size).toBe(3 * CHAPTER_BGM_ROLE_ORDER.length);
  });
});

describe('chapter BGM resolution over the synced map', () => {
  it('resolves ch2/3/4 town-day to distinct shipped cues', () => {
    if (!hasChapterBgm) return;
    const map = realMap();
    const ch2 = resolveChapterBgm(map, 2, 'day', true);
    const ch3 = resolveChapterBgm(map, 3, 'day', true);
    const ch4 = resolveChapterBgm(map, 4, 'day', true);
    expect(ch2?.role).toBe('_TownDaytimeBGM');
    expect(ch3?.role).toBe('_TownDaytimeBGM');
    expect(ch4?.role).toBe('_TownDaytimeBGM');
    expect(ch2?.silence).toBe(false);
    expect(ch2?.cueName).toBe('BGM_DQ3_11_night_village');
    expect(ch2?.file).toBe('av/audio/bgm_15.opus');
    expect(ch3?.file).toBe('av/audio/bgm_13.opus');
    expect(ch4?.file).toBe('av/audio/bgm_10.opus');
    // All three chapter start cues are distinct.
    expect(new Set([ch2?.cueName, ch3?.cueName, ch4?.cueName]).size).toBe(3);
  });

  it('treats NO_BGM town-night as silence, never a fallback cue', () => {
    if (!hasChapterBgm) return;
    const map = realMap();
    for (const chapter of [2, 3, 4]) {
      const night = resolveChapterBgm(map, chapter, 'night', true);
      expect(night?.role).toBe('_TownNightBGM');
      expect(night?.silence).toBe(true);
      expect(night?.file).toBeNull();
    }
  });

  it('resolves field day/night roles (bgm_5 is shared with chapter 1)', () => {
    if (!hasChapterBgm) return;
    const map = realMap();
    const ch2FieldDay = resolveChapterBgm(map, 2, 'day', false);
    expect(ch2FieldDay?.role).toBe('_FieldDaytimeBGM');
    expect(ch2FieldDay?.cueName).toBe('BGM_DQ4_15_yusyanofurusato');
    expect(ch2FieldDay?.file).toBe('av/audio/bgm_23.opus');
    const ch4FieldNight = resolveChapterBgm(map, 4, 'night', false);
    expect(ch4FieldNight?.role).toBe('_FieldNightBGM');
    expect(ch4FieldNight?.cueName).toBe('BGM_DQ1_07_doukutu');
    expect(ch4FieldNight?.file).toBe('av/audio/bgm_5.opus');
    expect(ch4FieldNight?.silence).toBe(false);
  });

  it('returns null for chapters outside the map (chapter 1 keeps cue_map bindings)', () => {
    if (!hasChapterBgm) return;
    const map = realMap();
    expect(resolveChapterBgm(map, 1, 'day', true)).toBeNull();
    expect(resolveChapterBgm(map, 0, 'day', true)).toBeNull();
    expect(map.chapters.size).toBe(3);
  });

  it('maps a chapter id through its StageAsset row as well', () => {
    if (!hasChapterBgm) return;
    const map = realMap();
    for (const chapter of [2, 3, 4]) {
      expect(map.chapters.get(chapter)?.stageRow).toBe(chapter);
    }
  });
});
