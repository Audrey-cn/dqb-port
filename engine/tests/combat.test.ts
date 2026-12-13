import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyDamage,
  chaseStep,
  dayPhase,
  FIST_DAMAGE,
  monsterActive,
  rollDrops,
  weaponDamage,
} from '../src/game/combat';
import {actionFor,attackVolume,intersectsBody} from '../src/game/melee';
import { parseMonsterTable } from '../src/game/monsters';

describe('combat damage + drops', () => {
  it('uses the weapon row attack and falls back to fists = 1', () => {
    expect(weaponDamage(undefined)).toBe(FIST_DAMAGE);
    expect(weaponDamage({ weapon: null })).toBe(FIST_DAMAGE);
    expect(weaponDamage({ weapon: { attack: 5 } })).toBe(5);
    expect(weaponDamage({ weapon: { attack: 0 } })).toBe(FIST_DAMAGE);
  });

  it('clamps HP and reports death/overkill', () => {
    expect(applyDamage(90, 15)).toEqual({ hp: 75, dead: false, damage: 15 });
    expect(applyDamage(10, 15)).toEqual({ hp: 0, dead: true, damage: 10 });
    expect(applyDamage(0, 15)).toEqual({ hp: 0, dead: true, damage: 0 });
  });

  it('checks the melee cone and range', () => {
    const fan=attackVolume(actionFor(0,'normal')!.effects[0],{x:0,y:0,z:0},{x:0,z:-1},0);
    const target=(x:number,z:number)=>({x,y:0,z,radius:.3,height:.6});
    expect(intersectsBody(fan,target(0,-2))).toBe(true);
    expect(intersectsBody(fan,target(2,0))).toBe(false);
    expect(intersectsBody(fan,target(0,-3))).toBe(false);
  });

  it('resolves guaranteed (rate 255) and probabilistic drops', () => {
    const drops = rollDrops([
      { item: 1007, rate: 255, min: 2, max: 3 },
      { item: 701, rate: 0, min: 1, max: 1 },
    ], () => 0.5);
    expect(drops).toEqual([{ item: 1007, count: 3 }]);
  });

  it('applies day/night flags', () => {
    expect(monsterActive({ isDaytimeOnly: false, isNightOnly: false }, 'night')).toBe(true);
    expect(monsterActive({ isDaytimeOnly: true, isNightOnly: false }, 'night')).toBe(false);
    expect(monsterActive({ isDaytimeOnly: false, isNightOnly: true }, 'night')).toBe(true);
    expect(monsterActive({ isDaytimeOnly: false, isNightOnly: true }, 'day')).toBe(false);
  });

  it('splits the clock with the config day/evening/night lengths', () => {
    expect(dayPhase(0, 360, 60, 180)).toBe('day');
    expect(dayPhase(0.6, 360, 60, 180)).toBe('evening');
    expect(dayPhase(0.7, 360, 60, 180)).toBe('night');
    expect(dayPhase(0.99, 360, 60, 180)).toBe('night');
  });

  it('chases toward the player and stops inside attack range', () => {
    const step = chaseStep({ x: 0, z: 0, runSpeed: 3 }, { x: 6, z: 0 }, 1);
    expect(step).toEqual({ dx: 3, dz: 0, inRange: false });
    const close = chaseStep({ x: 0, z: 0, runSpeed: 3 }, { x: 1, z: 0 }, 1);
    expect(close.inRange).toBe(true);
    expect(close.dx).toBe(0);
  });
});

const REAL = join(process.cwd(), 'public', 'assets', 'real', 'tables');
const hasReal = existsSync(join(REAL, 'monsters.json'));

describe.skipIf(!hasReal)('real monster table', () => {
  const data = JSON.parse(readFileSync(join(REAL, 'monsters.json'), 'utf8'));
  const table = parseMonsterTable(data);

  it('loads the two monsters referenced by pub03_1 with real stats', () => {
    expect(table.count).toBe(data.count);
    expect(table.get(816)?.glb).toBe('character:monster_m012_e001');
    expect(table.waveStats(815)).toBeUndefined();
    expect(table.waveStats(816)).toBeUndefined();
    const knight = table.get(815);
    if (knight === undefined) throw new Error('monster 815 missing');
    expect(knight.hp).toBe(135);
    expect(knight.attack).toBe(24);
    expect(knight.senseRange).toBe(20);
    expect(knight.runSpeed).toBe(5);
    expect(knight.cooldown).toBe(2);
    expect(knight.glb).toBe('character:monster_m012_e003');
    expect(knight.drops).toEqual([{ item: 1007, rate: 255, min: 2, max: 3 }]);
  });

  it('covers every chapter defence quest and every referenced model and spawn', () => {
    const quests = JSON.parse(readFileSync(join(REAL, 'quests_all.json'), 'utf8')).quests as
      { id: number; stage: number; startWave: number }[];
    const manifest = JSON.parse(readFileSync(join(REAL, '../manifest.json'), 'utf8')) as
      { id: string; kind: string; path: string }[];
    const models = new Map(manifest.filter(row => row.kind === 'model').map(row => [row.id, row.path]));
    const waveQuests = quests.filter(q => q.startWave > 0);
    expect(waveQuests).toHaveLength(30);
    expect(table.waveCount).toBe(waveQuests.length);
    let phases = 0, spawns = 0;
    const monsters = new Set<number>();
    const glbs = new Set<string>();
    for (const quest of waveQuests) {
      const wave = table.wave(quest.startWave)!;
      expect(wave).toMatchObject({ quest: quest.id, chapter: quest.stage });
      expect(table.waveForQuest(quest.id)).toBe(wave);
      for (const phase of wave.phases) {
        phases++;
        for (const { id, count } of phase.monsters) {
          spawns += count;
          monsters.add(id);
          const stats = table.waveStats(id)!;
          expect(stats.hp).toBeGreaterThanOrEqual(1);
          expect(stats.attack).toBeGreaterThanOrEqual(1);
          expect(stats).toEqual(table.get(id));
          expect(stats.clips.idle).toBeTruthy();
          glbs.add(stats.glb!);
        }
      }
    }
    expect([phases, spawns, monsters.size, glbs.size]).toEqual([233, 327, 103, 40]);
    for (const id of [1, 42, 75, 815, 816]) glbs.add(table.get(id)!.glb!);
    for (const id of glbs) {
      expect(models.has(id), id).toBe(true);
      expect(existsSync(join(REAL, '../../', models.get(id)!)), id).toBe(true);
    }
  });

  it('preserves objective checkpoints and the original monster stats', () => {
    expect(table.wave(4)?.phases.map(p => [p.id, p.type, p.condition, p.args[0],
      ...p.monsters.flatMap(s => [s.id, s.count])])).toEqual([
      [10, 1, 1, 5, 194, 2], [11, 0, 1, 10, 194, 2], [12, 0, 1, 15, 195, 1], [13, 2, 2, 5],
    ]);
    expect(table.wave(6)?.phases.map(p => p.type)).toEqual([1, 0, 0, 2, 1, 0, 0, 0, 2]);
    expect(table.wave(22)?.phases.find(p => p.id === 436)?.args).toEqual([1, 435]);
    expect(table.waveStats(194)).toMatchObject({ hp: 38, attack: 10, defence: 0 });
    expect(table.waveStats(195)).toMatchObject({ hp: 58, attack: 19, defence: 4 });
    expect(table.get(194)).toMatchObject({ hp: 38, attack: 10, glb: 'character:monster_m007_e001' });
    expect(table.get(194)?.drops).toEqual([
      { item: 714, rate: 64, min: 1, max: 1 }, { item: 1324, rate: 32, min: 1, max: 1 },
    ]);
  });

  it('reads old packs and rejects incomplete or dangling wave records', () => {
    expect(parseMonsterTable({ monsters: data.monsters }).waveCount).toBe(0);
    const first = data.waves[0];
    expect(() => parseMonsterTable({ ...data, waves: [{ ...first, phases: first.phases.slice(1) }] }))
      .toThrow(/incomplete or unordered/);
    expect(() => parseMonsterTable({ monsters: [], waves: [first] })).toThrow(/missing monster/);
  });
});
