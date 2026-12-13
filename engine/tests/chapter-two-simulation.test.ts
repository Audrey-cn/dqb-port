import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertChapterEnd, hasData, runChapter } from './sim/chapter-harness';
import { PoisonStatus, antidoteCuresPoison, poisonRow } from '../src/game/status-aliment';
import { curedCount } from '../src/game/quest-field';

const gop = join(process.cwd(), '../pipeline/out/data/gop');
const gopTable = (name: string) => JSON.parse(readFileSync(join(gop, name + '.json'), 'utf8')).assetList;
const statusRows = () => gopTable('StatusAlimentAsset').map((row: Record<string, number>) => ({
  id: row._key, type: row._Type, value: row._Value, time: row._Time, disabling: row._DisablingStatusAliment,
}));
const itemUse = (id: number) => {
  const row = gopTable('ItemUseAsset').find((r: { _key: number }) => r._key === id)!;
  return { action: row._Action, params: row._Params };
};

describe.skipIf(!hasData)('chapter two simulation (Rimuldar, 38 quests)', () => {
  it('drives the authored chain to #53 through real rooms, treatment, waves, boss 90 and saves', () => {
    const run = runChapter(2);
    assertChapterEnd(run);
    expect(run.orderedCount).toBe(38);
    expect(run.completed.length).toBe(38);
    expect(run.phases.get(45)).toBe('completed');   // sickroom blueprint (22)
    expect(run.built.size).toBeGreaterThanOrEqual(2);
    expect(run.completed).toEqual(expect.arrayContaining([47, 60, 61, 76, 154, 77]));
    expect(run.waves.size).toBe(7);
    expect(run.defeated.get(90)).toBe(1);
    expect(run.plans.size).toBeGreaterThanOrEqual(1);
    expect(curedCount(run.phases, run.flags)).toBeGreaterThanOrEqual(9);
    const saved = run.save.load(run.worldName)!;
    expect(saved.chapter).toBe(2);
    expect(run.book.deserialize(saved.quests).get(53)).toBe('completed');
    expect(saved.journey?.townScore).toBe(run.townScore);
    expect(saved.inventory).toBeDefined();
  }, 120_000);

  it('poison tick + antidote and the patient field-task flags are real subsystems', () => {
    const row = poisonRow(statusRows());
    expect(row).not.toBeNull();
    const status = new PoisonStatus(row!);
    status.enter();
    const hit = status.tick(2, 100);
    expect(status.active).toBe(true);
    expect(hit.damage).toBeGreaterThan(0);
    expect(hit.hp).toBeLessThan(100);
    expect(antidoteCuresPoison(itemUse(6))).toBe(true);
    expect(antidoteCuresPoison(itemUse(7))).toBe(false);
    expect(antidoteCuresPoison(itemUse(9))).toBe(false);

    const run = runChapter(2);
    const cured = [...run.flags].filter(f => f.startsWith('cured:'));
    const beds = [...run.flags].filter(f => f.startsWith('bed:'));
    expect(cured.length).toBeGreaterThanOrEqual(8);
    expect(beds.length).toBeGreaterThanOrEqual(2);
    expect(run.flags.has('rescued:10019') || run.flags.has('bed:10019')).toBe(true);
  }, 120_000);
});
