import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { battleStats, BossFight } from '../src/game/boss';
import { monsterActive, rollDrops } from '../src/game/combat';
import { BOSS_ROWS } from '../src/game/battle-data';
import { questBoss } from '../src/game/quests';

const encounters = [
  { quest: 203, id: 80, hp: 900, hit: 33, body: 'm508_e001', item: 303 },
  { quest: 65, id: 90, hp: 1000, hit: 24, body: 'm509_e001', item: 303 },
  { quest: 176, id: 102, hp: 800, hit: 38, body: 'm502_e003', item: 303 },
  { quest: 125, id: 120, hp: 1700, hit: 43, body: 'm504_e001', item: 307 },
];

describe('chapter encounters', () => {
  it('leaves ordinary monsters to the ordinary loader', () => {
    expect(battleStats(815)).toBeUndefined();
    expect(battleStats(115)?.hp).toBe(500);
    expect(questBoss(204)).toBeUndefined();
  });

  it.each(encounters)('uses unscaled HP and attack without duplicate drops for q$quest', ({ quest, id, hp, hit, body }) => {
    const boss = battleStats(id)!;
    expect(questBoss(quest)?.monster).toBe(id);
    expect(boss).toMatchObject({ id, hp, attack: hit, cooldown: 2, glb: 'character:monster_' + body });
    expect(monsterActive(boss, 'day')).toBe(true);
    expect(monsterActive(boss, 'night')).toBe(true);
    expect(rollDrops(boss.drops)).toEqual([]);
    expect(new BossFight(id).stages.at(-1)?.[0]).toBe(id);
  });
});

const real = join(process.cwd(), 'public/assets/real');
const itemPath = join(real, 'tables/items.json');
describe.skipIf(!existsSync(itemPath))('chapter balance against synced attack values', () => {
  it.each(BOSS_ROWS)('resolves the body and referenced clips for monster $id', ({ id }) => {
    const boss = battleStats(id)!;
    const entries = JSON.parse(readFileSync(join(real, 'manifest.json'), 'utf8')) as
      { id: string; path: string }[];
    const file = entries.find((e) => e.id === boss.glb)!;
    const bytes = readFileSync(join(real, '..', file.path));
    const glb = bytes[0]===0x1f && bytes[1]===0x8b ? gunzipSync(bytes) : bytes;
    expect(glb.subarray(0, 4).toString()).toBe('glTF');
    const model = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString()) as
      { animations: { name: string }[] };
    const clips = model.animations.map((clip) => clip.name);
    for (const name of Object.values(boss.clips)) if (name) expect(clips).toContain(name);
  });

});
