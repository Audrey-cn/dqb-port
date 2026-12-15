import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Defence } from '../src/game/defence';
import { BossFight, battleStats } from '../src/game/boss';
import { parseMonsterTable } from '../src/game/monsters';
import { parseQuestBook, questBoss } from '../src/game/quests';
import { Inventory } from '../src/game/inventory';
import { SaveStore, type StorageLike } from '../src/game/save';

const real = join(process.cwd(), 'public/assets/real');
const hasData = existsSync(join(real, 'tables/quests_all.json')) &&
  existsSync(join(real, 'tables/monsters.json'));
const json = (path: string) => JSON.parse(readFileSync(join(real, path + '.json'), 'utf8'));
const table = (name: string) => json('tables/' + name);
const memory = (): StorageLike => {
  const db = new Map<string, string>();
  return { getItem: k => db.get(k) ?? null, setItem: (k, v) => void db.set(k, v), removeItem: k => void db.delete(k) };
};

describe.skipIf(!hasData)('campaign simulation chapters 2–4 and cross-chapter saves', () => {
  it('runs the all-chapter offline audit to each endQuest', () => {
    const body = execFileSync(process.execPath, ['scripts/audit-progression.mjs'], { encoding: 'utf8' });
    const lines = body.split('\n').filter(line => line.startsWith('Ch.'));
    // The audit uses real tables, recipe chains, room detector, blueprint
    // costs and grants; it assumes reachable maps and successful combat.
    const ends: Record<number, number> = { 1: 204, 2: 53, 3: 177, 4: 125 };
    for (const chapter of [1, 2, 3, 4]) {
      const line = lines.find(l => l.startsWith('Ch.' + chapter + ' '));
      expect(line, 'audit chapter ' + chapter).toBeDefined();
      expect(line!).toContain('→ q' + ends[chapter]);
      const counts = line!.match(/(\d+)\/(\d+) quests/);
      expect(counts, line).not.toBeNull();
      expect(counts![1]).toBe(counts![2]);
    }
  });

  it('runs every authored defence wave through the real Defence state machine', () => {
    const monsters = parseMonsterTable(table('monsters'));
    const rows = table('monsters').waves;
    const waves = rows.map((row: { id: number }) => monsters.wave(row.id)!).filter(Boolean);
    expect(waves.length).toBeGreaterThan(20);
    for (const wave of waves) {
      const defence = new Defence(wave);
      let guard = 0;
      while (!defence.complete && guard++ < 5000) {
        const spawn = defence.tick(1000, false);
        if (!spawn) continue;
        defence.loading = false;
        for (const group of spawn.monsters) {
          for (let i = 0; i < group.count; i++) defence.defeated(group.id);
        }
      }
      expect(defence.complete, 'wave ' + wave.id + ' ' + defence.status).toBe(true);
    }
  });

  it('runs the chapter 2/3/4 boss forms through BossFight', () => {
    // Chapter 2: condor 90 — 3/5/7 ballista shots then melee.
    {
      const fight = new BossFight(90);
      let hp = battleStats(90)!.hp;
      for (const hits of [3, 5, 7]) {
        expect(fight.downPoints).toBe(hits);
        for (let i = 0; i < hits; i++) hp -= fight.damage(90, hp, 224, 10);
        expect(fight.state).toBe('down');
        hp -= fight.damage(90, hp, 14, hits === 7 ? hp : 300 - 10 * hits);
      }
      expect(hp).toBe(0);
      expect(fight.advance(90, false)).toBe(true);
      expect(fight.complete).toBe(true);
    }
    // Chapter 3: majin 102 — hands then head for three heads.
    {
      const fight = new BossFight(102);
      for (const [head, ...hands] of [[100, 103], [101, 104], [102, 103, 105]]) {
        expect(fight.group).toEqual([head, ...hands]);
        expect(fight.damage(head, 400, 47, 100, true)).toBe(0);
        for (const hand of hands) expect(fight.damage(hand, 50, 47, 85, true)).toBe(85);
        expect(fight.damage(head, 400, 47, 100)).toBe(500);
        expect(fight.advance(head, false)).toBe(true);
      }
      expect(fight.complete).toBe(true);
    }
    // Chapter 4: dragon king 120 — two forms.
    {
      const fight = new BossFight(120);
      expect(fight.advance(115, false)).toBe(true);
      expect(fight.complete).toBe(false);
      expect(fight.damage(120, 1300, 35, 50)).toBe(50);
      expect(fight.damage(120, 1250, 35, 50)).toBe(100);
      fight.tick(8);
      expect(fight.advance(120, false)).toBe(true);
      expect(fight.complete).toBe(true);
    }
    for (const id of [65, 176, 125]) expect(questBoss(id)?.monster).toBeGreaterThan(0);
  });

  it('keeps all four chapter saves and the system save across a full campaign', () => {
    const book = parseQuestBook(table('quests_all'));
    const chapters = table('chapters').chapters;
    const storage = memory();
    const saves = new SaveStore(storage);
    const worlds: string[] = [];
    for (const chapter of chapters.filter((c: { kind: string }) => c.kind === 'story')) {
      const bag = new Inventory();
      for (const item of chapter.startItems) bag.add(item.item, item.count);
      const phases = new Map<number, 'completed'>([[chapter.endQuest, 'completed']]);
      const world = 'real:' + chapter.townLevel + ':' + chapter.id;
      worlds.push(world);
      const saved = saves.save(world, {
        chapter: chapter.id, inventory: bag.toJSON(),
        player: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, mode: 'walk' },
        quests: book.serialize(phases), crafted: [], playerHp: chapter.hp,
        time: { day: 1, fraction: 0 },
        journey: { seenItems: [...chapter.startItems.map((i: { item: number }) => i.item)],
          gates: [], claimed: [], harvested: [], townScore: 0 },
      });
      expect(saved, 'save chapter ' + chapter.id).not.toBeNull();
      const system = saves.saveSystem({ chaptersCleared: [1, 2, 3, 4].slice(0, chapter.id) });
      expect(system?.chaptersCleared).toEqual([1, 2, 3, 4].slice(0, chapter.id));
    }
    for (const [index, world] of worlds.entries()) {
      const loaded = saves.load(world);
      expect(loaded, 'load ' + world).not.toBeNull();
      expect(loaded!.chapter).toBe(index + 1);
      expect(book.deserialize(loaded!.quests).get(chapters[index].endQuest)).toBe('completed');
      expect(loaded!.inventory.slots.some(slot => slot?.item === chapters[index].startItems[0].item)).toBe(true);
    }
    // A later system save without chaptersCleared keeps the prior clear list.
    const system = saves.saveSystem({ tipsHistory: [1] });
    expect(system?.chaptersCleared).toEqual([1, 2, 3, 4]);
    // All four per-world saves coexist; the system layer is separate.
    expect(worlds).toHaveLength(4);
    expect(storage.getItem('dqb.save.system.v4')).toContain('"chaptersCleared":[1,2,3,4]');
  });
});
