import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withChinese } from '../src/game/chinese';
import { parseCutScenes } from '../src/game/cutscene';
import { parseChapterScenes } from '../src/game/scene';
import { parseQuestBook } from '../src/game/quests';

describe('Simplified Chinese runtime view', () => {
  it('preserves English and leaves untranslated fields and numeric data untouched', () => {
    const raw = {
      name: { en: 'Pippa', zh: '匹玲' },
      lines: [{ textEn: 'Hello', textZh: '你好' }, { textEn: 'Fallback', textZh: '' }],
      credits: [{ text: 'English', textZh: '中文' }],
      actors: [{ id: 2, position: [1, 2, 3] }],
    };
    expect(withChinese(raw, false)).toBe(raw);
    const zh = withChinese(raw, true);
    expect(zh.name.en).toBe('匹玲');
    expect(zh.lines[0].textEn).toBe('你好');
    expect(zh.lines[1]).toBe(raw.lines[1]);
    expect(zh.actors).toBe(raw.actors);
    expect(zh.credits[0].text).toBe('中文');
    expect(raw.name.en).toBe('Pippa');
    expect(raw.lines[0].textEn).toBe('Hello');
    expect(raw.credits[0].text).toBe('English');
  });
});

const dir = join(process.cwd(), 'public/assets/real/tables');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
describe.skipIf(!existsSync(join(dir, 'quests_all.json')))('synced Chinese scripts', () => {
  it('resolves chapter-local quest entries, owners and request titles', () => {
    const raw = load('quests_all');
    const en = parseQuestBook(raw);
    const zh = parseQuestBook(withChinese(raw, true));
    expect(zh.get(1)?.ownerName?.en).toBe('匹玲');
    expect(zh.get(1)?.scenes.begin?.en).toContain('旗子');
    expect(zh.get(53)?.scenes.complete?.en).toContain('法杖');
    expect(zh.name(zh.get(1)!)).toContain('房子');
    expect(en.get(1)?.ownerName?.en).toBe('Pippa');
    expect(zh.forChapter(4).map((q) => q.id)).toEqual(en.forChapter(4).map((q) => q.id));
    expect(zh.grants(2, 'begin')).toEqual(en.grants(2, 'begin'));
    const story = zh.quests.filter((q) => q.stage > 0);
    expect(story.filter((q) => q.name.en)).toHaveLength(146);
    expect(story.flatMap((q) => Object.values(q.scenes)).filter((l) => l?.en)).toHaveLength(399);
  });

  it('localizes chapter and free build scripts and keeps the result rows intact', () => {
    const localized = withChinese(load('chapter_scenes'), true) as {
      freeCraft: { startScene: { lines: { textEn: string }[] } };
    };
    const table = parseChapterScenes(localized);
    expect(table.start(1)?.lines[0].text).toContain('麦尔基德');
    expect(table.start(2)?.lines[0].text).toContain('创造师');
    expect(localized.freeCraft.startScene.lines[0].textEn).toContain('不为人知之岛');
    for (const stage of [1, 2, 3, 4]) {
      const rows = table.result(stage)?.lines ?? [];
      expect(rows).toHaveLength(5);
      for (const row of rows) expect(row.text).toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('keeps camera timing, actor labels and text in sync without doubling speaker names', () => {
    const raw = load('cutscene_scenes');
    const en = parseCutScenes(raw);
    const zh = parseCutScenes(withChinese(raw, true));
    const row = zh.script(1)?.lines.find((line) => line.id === 10);
    expect(row?.speaker?.en).toBe('龙王');
    expect(row?.text).not.toContain('龙王「');
    expect(row?.text).toContain('等待');
    for (const id of en.entryPoints()) {
      const original = en.script(id)!;
      const translated = zh.script(id)!;
      expect(translated.steps.map((s) => s.kind)).toEqual(original.steps.map((s) => s.kind));
      expect(translated.lines.map((l) => l.id)).toEqual(original.lines.map((l) => l.id));
      expect(translated.cameraOps).toEqual(original.cameraOps);
    }
  });
});
