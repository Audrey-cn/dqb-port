import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withChinese } from '../src/game/chinese';
import { parseDialogueTable } from '../src/game/dialogue';

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'actor_dialogue.json'));
const load = (): ReturnType<typeof parseDialogueTable> =>
  parseDialogueTable(JSON.parse(readFileSync(join(REAL, 'actor_dialogue.json'), 'utf8')));

describe('actor_dialogue table (W9)', () => {
  it.skipIf(!hasReal)('matches the resident name and all 48 localized lines to their own talk sequences', () => {
    const raw=JSON.parse(readFileSync(join(REAL,'actor_dialogue.json'),'utf8'));
    const residents=raw.actors.filter((r:{kind:string})=>r.kind==='townnpctalk');
    const lines:{id:number;zh:string}[]=residents.flatMap((r:{lines:unknown[]})=>r.lines);
    expect(lines).toHaveLength(48);
    expect(lines.every(l=>l.id>0 && l.zh && !l.zh.includes('<'))).toBe(true);
    const zh=parseDialogueTable(withChinese(raw,true));
    expect(zh.get(28)?.name?.en).toBe('匹玲');
    expect(zh.lines(28)[0]).toContain('谢谢你带人加入城镇');
  });

  it('parses the synced table with the documented coverage counts', () => {
    if (!hasReal) return;
    const table = load();
    expect(table.count).toBe(155);
    expect(table.counts.actors).toBe(155);
    expect(table.counts.withOwner).toBe(16);
    expect(table.counts.byKind.baloon).toBe(139);
    expect(table.counts.byKind.townnpctalk).toBe(16);
  });

  it('gives the tutorial NPC 汎用座標7 (actor 8) a usable balloon line', () => {
    if (!hasReal) return;
    const table = load();
    const actor = table.get(8);
    expect(actor?.label).toBe('汎用座標7');
    expect(actor?.kind).toBe('baloon');
    const line = table.line(8, 'en');
    expect(line).toBe('Make something with chimaera feathers!');
    // Japanese line is present in the table (the mission's ja source text).
    expect(actor?.lines[0]?.ja).toBe('キメラのはねで道具を作れ！');
  });

  it('never returns null for placed actors (the old "no rows" blocker is gone)', () => {
    if (!hasReal) return;
    const table = load();
    for (const actor of table.all()) {
      expect(actor.lines.length).toBeGreaterThan(0);
      expect(table.line(actor.actorId, 'en')).not.toBeNull();
      expect(table.line(actor.actorId, 'ja')).not.toBeNull();
    }
  });

  it('resolves owner keys and owned quest ids (Pippa actor 28)', () => {
    if (!hasReal) return;
    const table = load();
    const pippa = table.get(28);
    expect(pippa?.kind).toBe('townnpctalk');
    expect(pippa?.ownerKey).toBe(10005);
    expect(pippa?.quests.length).toBeGreaterThan(0);
    expect(table.questIds(28)).toContain(1);
    expect(table.questIds(28)).toContain(2);
  });

  it('marks talk-row actors as townnpctalk and markers as baloon', () => {
    if (!hasReal) return;
    const table = load();
    expect(table.kind(27)).toBe('townnpctalk'); // ゆきのへ, owner 10004
    expect(table.kind(4)).toBe('baloon'); // 汎用座標3
    expect(table.kind(33)).toBe('baloon'); // ダミー１
    expect(table.questIds(4)).toEqual([]);
  });

  it('falls back to the documented generic greeting for absent ids', () => {
    const table = load();
    expect(table.line(999999, 'ja')).toBe('こんにちは！');
    expect(table.lines(999999)).toEqual([]);
    expect(table.genericGreeting.en).toBe('Hello!');
  });
});
