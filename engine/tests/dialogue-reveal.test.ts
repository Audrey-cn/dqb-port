import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DIALOGUE_CUES, DialogueReveal, dialogueSoundForActor, dialogueSpan, sceneSoundForLine,
} from '../src/game/dialogue-reveal';

describe('dialogue text and independent sound clocks', () => {
  it('uses the default options byte and UIConfig #33', () => {
    expect(dialogueSpan()).toBeCloseTo(4 / 70, 8);
    expect(dialogueSpan() * 1.33).toBeCloseTo(0.076, 8);
    expect(dialogueSpan(0)).toBeCloseTo(0.1);
    expect(dialogueSpan(7)).toBe(0);
    expect(dialogueSpan(999)).toBe(0);
    expect(dialogueSpan(Number.NaN)).toBe(dialogueSpan());
  });

  it('starts on the first positive frame, including punctuation, spaces and line feeds', () => {
    const page = new DialogueReveal('甲、 。<br>乙<key>', { span: 0.125 });
    for (const dt of [0, -1, Infinity, NaN]) expect(page.update(dt)).toBeNull();
    expect(page.visible).toBe('');
    expect(page.update(0.125)).toBeNull();
    expect(page.visible).toBe('甲');
    for (const expected of ['甲、', '甲、 ', '甲、 。', '甲、 。\n', '甲、 。\n乙']) {
      page.update(0.125);
      expect(page.visible).toBe(expected);
      expect(page.done).toBe(false);
    }
    page.update(0.001);
    expect(page.done).toBe(true);
    expect(page.finish()).toBe(false);
    expect(page.update(1)).toBeNull();
  });

  it('catches up characters on a slow frame but emits only one cue per update', () => {
    const r = new DialogueReveal('abcdefghij', { sound: 1 });
    expect(r.update(dialogueSpan() * 1.33)).toBeNull();
    expect(r.visible).toBe('ab');
    expect(r.update(0.0001)).toBe('se_moji_woman');
    expect(r.visible).toBe('ab');
    expect(r.update(0.25)).toBe('se_moji_woman');
    expect(r.visible).toBe('abcdef');
    expect(r.update(0.001)).toBe('se_moji_woman');
    expect(r.update(1)).toBe('se_moji_woman');
    expect(r.done).toBe(true);
    expect(r.update(1)).toBeNull();
  });

  it('does not split a combining accent, astral character or joined emoji', () => {
    const page = new DialogueReveal('éA\u0301𠮷👩‍🔬！', { span: 0.125, locale: 'zh' });
    for (const prefix of ['é', 'éA\u0301', 'éA\u0301𠮷', 'éA\u0301𠮷👩‍🔬', 'éA\u0301𠮷👩‍🔬！']) {
      page.update(0.125);
      expect(page.visible).toBe(prefix);
    }
  });

  it('uses one skip cue, consumes one input, and never advances the page itself', () => {
    for (const [sound, kind] of [[0, 'man'], [1, 'woman'], [2, 'old'], [127, null]] as const) {
      const r = new DialogueReveal('一段新台词。', { sound });
      expect(r.update(0.08)).toBe(kind ? 'se_moji_' + kind : null);
      expect(r.update(0.02, true)).toBe(kind ? 'se_moji_' + kind + '_skip' : null);
      expect(r.done).toBe(true);
      expect(r.visible).toBe(r.text);
      expect(r.update(1, true)).toBeNull();
      expect(r.finish()).toBe(false);
    }
    const r = new DialogueReveal('a');
    expect(r.finish()).toBe(true);
    expect(r.skipCue).toBe('se_moji_man_skip');
    expect(r.visible).toBe('a');
    expect(r.finish()).toBe(false);
    expect(new DialogueReveal('').finish()).toBe(false);
  });

  it('uses the long sound only below 10ms or when fast feeding', () => {
    const instant = new DialogueReveal('语速上限', { span: dialogueSpan(7) });
    expect(instant.update(0.001)).toBe('se_moji_man_skip');
    expect(instant.done).toBe(true);
    expect(instant.update(0.1)).toBeNull();
    expect(new DialogueReveal('abcdef', { span: 0.009 }).update(0.02)).toBe('se_moji_man_skip');
    expect(new DialogueReveal('abcdef', { span: 0.01 }).update(0.02)).toBe('se_moji_man');
  });

  it('respects TextBox.SelectVoice priority without charging time for voice tags', () => {
    const page = new DialogueReveal('<off><woman>您好。<key>', { sound: 2 });
    expect(page.update(0.001)).toBeNull();
    expect(page.visible).toBe('您');
    expect(page.update(0.08)).toBe('se_moji_woman');
    expect(new DialogueReveal('<woman><man>甲乙').skipCue).toBe('se_moji_man_skip');
    const silent = new DialogueReveal('<woman><nose><man>甲乙');
    expect(silent.update(0.09)).toBeNull();
    expect(silent.finish()).toBe(true);
    expect(silent.skipCue).toBeNull();
  });
});

describe('source voice resolution', () => {
  it('resolves the black-screen narration and waking scene by the original command id', () => {
    for (const id of [9, 10, 11, 14, 15, 16]) expect(sceneSoundForLine(id, true, 1)).toBe(0);
    for (const id of [19, 20, 21, 22, 24]) expect(sceneSoundForLine(id, true, 1, null, 'zh')).toBe(1);
    for (const id of [14022, 14024, 14026, 14027, 14028, 14030]) {
      expect(sceneSoundForLine(id, false, 1, null, 'zh')).toBe(1);
    }
    expect(sceneSoundForLine(110, true, 1, 28)).toBe(127);
    expect(sceneSoundForLine(1356, false, 2, 28)).toBe(0);
    expect(sceneSoundForLine(14022, false, 4, 33)).toBe(2);
    expect(sceneSoundForLine(19, false, 0)).toBe(0);
    expect(sceneSoundForLine(61, false, 5, 33, 'zh-CN')).toBe(2);
    expect(sceneSoundForLine(61, false, 5, 33, 'en-US')).toBe(1);
    expect(dialogueSoundForActor(10005)).toBe(1);
    expect(dialogueSoundForActor(28)).toBe(1);
    expect(dialogueSoundForActor(33)).toBe(2);
    expect(dialogueSoundForActor(-999)).toBe(0);
  });

  const out = join(process.cwd(), '../pipeline/out');
  const gop = join(out, 'data/gop');
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  const source = it.skipIf(!existsSync(join(gop, 'CutSceneAsset.json')));
  source('matches all local actor rows and the default speed from GOP', () => {
    for (const [name, field, expected] of [
      ['TownNpc', '_SexType', 114], ['DioramaActor', '_Sex', 236],
    ] as const) {
      const rows = read(join(gop, name + 'Asset.json')).assetList;
      expect(rows).toHaveLength(expected);
      for (const row of rows) expect(dialogueSoundForActor(row._key)).toBe(row[field]);
    }
    const configs = read(join(gop, 'UIConfigAsset.json')).assetList;
    expect(configs.find((r: { _key: number }) => r._key === 33)._FloatValue).toBe(Math.fround(dialogueSpan(0)));
  });

  source('compares all raw scene and cutscene rows in all eleven language tables', () => {
    const names = ['CutScene', 'EventScene1', 'EventScene2', 'EventScene3', 'EventScene4', 'EventSceneFree'];
    const languages = ['', 'CH', 'TW', 'KR', 'EN', 'DE', 'ES', 'IT', 'FR', 'LE', 'PB'];
    const mismatch: string[] = [];
    let count = 0, tagged = 0;
    for (const [stage, name] of names.entries()) for (const lang of languages) {
      const table = name + 'Asset' + lang;
      for (const row of read(join(gop, table + '.json')).assetList) {
        const text: string = row._Text ?? '';
        const expected = text.includes('<nose>') ? 127 : text.includes('<man>') ? 0
          : text.includes('<woman>') ? 1 : 2;
        // #33 is Unknown. An untagged line can therefore never mask an explicit <man>.
        const actual = sceneSoundForLine(row._SelfId, stage === 0, stage, 33, lang || 'ja');
        if (row._key !== row._SelfId || actual !== expected) mismatch.push(table + '#' + row._key);
        if (expected !== 2) tagged++;
        count++;
      }
    }
    expect(mismatch).toEqual([]);
    expect(count).toBe(111331);
    expect(tagged).toBe(9229);
  });

  source('resolves six actual SE rows and browser files via the supplied cue map', () => {
    const se = read(join(gop, 'SEAsset.json')).assetList;
    const cueMap = read(join(out, 'av/cue_map.json')).cueByName;
    const sounds = new Map<number, string>(se.map((row: { _key: number; _FileName: string }) =>
      [row._key, row._FileName]));
    expect([3, 2, 4, 596, 595, 597].map(k => sounds.get(k))).toEqual(DIALOGUE_CUES);
    expect(sounds.get(1)).toBe('se_kettei');
    const real = join(process.cwd(), 'public/assets/real');
    const manifest = read(join(real, 'manifest.json'));
    // v2.3：opus-only 默认档（manifest 无 codecFallback 镜像行）与 dual 档分支
    // 断言——dual 保持双编码强契约，opus-only 钉镜像缺席 + opus 在盘。
    const dual = manifest.some((r: { meta?: { codecFallback?: string } }) => r.meta?.codecFallback !== undefined);
    for (const [i, cue] of DIALOGUE_CUES.entries()) {
      const stream = [441, 445, 443, 442, 446, 444][i];
      expect(cueMap[cue].streamIndex).toBe(stream);
      const row = manifest.find((r: { id: string }) => r.id === 'audio:se_' + stream);
      expect(row.path).toBe('real/audio/se_' + stream + '.opus');
      if (dual) expect(row.meta.codecFallback).toBe('real/audio/se_' + stream + '.m4a');
      else expect(row.meta.codecFallback).toBeUndefined();
      expect(existsSync(join(real, '..', row.path))).toBe(true);
      if (dual) expect(existsSync(join(real, '..', row.meta.codecFallback))).toBe(true);
    }
  });
});
