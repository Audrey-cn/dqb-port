import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAudioIndex, parseCueMap } from '../src/audio/cues';
import { parseBgPartTable } from '../src/game/bgparts';
import { planMiningHit } from '../src/game/edit-rules';
import { impactCue, dependentBreakCue, placementCue, itemUseErrorCue, pickupSounds,
  placementErrorCue } from '../src/game/impact-audio';
import { SE_NAMES } from '../src/game/impact-audio-data';
import { miningTool, MAGIC_BALL_HIT, type MiningTarget } from '../src/game/mining';
import { parseBlockTable } from '../src/world/blocks';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const pipeline = resolve('../pipeline/out');
const gop = (name: string): Map<number, Record<string, any>> =>
  new Map(read(pipeline + '/data/gop/' + name + 'Asset.json').assetList.map((r: any) => [r._key, r]));
const root = 'public/assets/real/';
const hasSource = existsSync(pipeline + '/data/gop/BlockDamageReactionAsset.json');
const rules = { fistLevel: 20, fistDamage: 2, weakPercent: 200, indestructibleHp: 255 };
const hand = miningTool(rules);
const hammer = { ...hand, attribute: 2, level: 240 };
const hit = { ok: true, broken: false }, broken = { ok: true, broken: true }, denied = { ok: false, broken: false };
const target = (param: number, weakAttribute = 2): MiningTarget =>
  ({ mining: { param, weakAttribute, level: 20 } });

describe('impact audio', () => {
  it('distinguishes weak hits, material-specific finishing blows and disabled reactions', () => {
    const ore = target(62);
    expect(impactCue(ore, hand, hit)).toBe('se_hit_stone');
    expect(impactCue(ore, hammer, hit)).toBe('se_hit_stone_L');
    expect(impactCue(ore, hammer, broken)).toBe('se_break_metal');
    expect(impactCue(ore, hand, denied)).toBe('se_hit_invincible');
    expect(impactCue(target(0), hand, denied)).toBe('se_hit_invincible');
    expect(impactCue(target(0), hammer, broken)).toBeNull();
    expect(impactCue(target(143), hammer, broken)).toBe('se_break_soil'); // real tree, not guessed wood
    expect(dependentBreakCue(target(167))).toBe('se_break_barrel');
    expect(dependentBreakCue(target(168))).toBe('se_break_pot');
    expect(dependentBreakCue(target(115, 0))).toBe('se_break_grass');
    for (const step of [hit, broken, denied]) expect(impactCue(ore, MAGIC_BALL_HIT, step)).toBeNull();
    expect(dependentBreakCue(ore, MAGIC_BALL_HIT)).toBeNull();
    expect(impactCue({}, hand, hit)).toBeNull();
    expect(placementCue(undefined)).toBeNull();
    expect(placementCue(target(9999))).toBeNull();
  });

  it('uses put reactions, including low liquid conversion, solved gimmicks and silent markers', () => {
    const soil = { ...target(1), id: 2 };
    expect(placementCue(soil)).toBe('se_locate_block');
    expect(placementCue(target(7))).toBe('se_locate_door'); // heavy rock
    expect(placementCue(target(279))).toBe('se_locate_shield');
    expect(placementCue(soil, { correct: true })).toBe('se_locate_correct');
    expect(placementCue(soil, { previousBlock: 16, y: 2, correct: true })).toBe('se_locate_topoison');
    expect(placementCue(soil, { previousBlock: 16, y: 3 })).toBe('se_locate_block');
    for (const id of [19, 20]) {
      expect(placementCue({ ...target(id - 1), id }, { previousBlock: 24, y: 1 })).toBe('se_locate_tolava');
    }
    for (const previousBlock of [16, 24, 61, 80]) {
      expect(placementCue(target(115), { previousBlock, resultBlock: 251 })).toBeNull();
    }
    expect(placementCue(target(115), { previousBlock: 88, resultBlock: 251 })).toBe('se_locate_grass');
    expect(placementErrorCue).toBe('se_locate_error');
    expect(itemUseErrorCue).toBe('se_error');
  });

  it('times the two ordinary pickup cues with the original 60 Hz flight integrator', () => {
    let speed = 0.3, weight = 0, frames = 0;
    while (weight <= 1) {
      speed += 5 / 60;
      weight += speed / 60;
      frames++;
    }
    expect(pickupSounds).toEqual({ start: 'se_item_pickup', finish: 'se_Item', delayMs: frames * 1000 / 60 });
  });
});

describe.skipIf(!hasSource)('IL2CPP and GOP reaction tables', () => {
  it('rebuilds identical code from the original sparse keys', async () => {
    const { impactAudioSource } = await import(resolve('scripts/export-impact-audio.mjs'));
    expect(await impactAudioSource(pipeline)).toBe(readFileSync('src/game/impact-audio-data.ts', 'utf8'));
  });

  it('matches all 495 BlockParam rows, 52 tools and 334 Damage flag sets', () => {
    const params = gop('BlockParam'), reactions = gop('BlockDamageReaction'), impacts = gop('HitReaction');
    const puts = gop('PutReaction'), sounds = gop('SE'), damage = gop('Damage'), weapons = gop('ItemWeapon');
    assert.deepEqual([params.size, reactions.size, impacts.size, puts.size, damage.size, weapons.size],
      [495, 67, 104, 15, 334, 52]);
    const se = (id: number) => sounds.get(id)!._FileName || null;
    const reaction = (id: number) => se(impacts.get(id)!._SE);
    const used = new Set([...gop('Block').values(), ...gop('BGParts').values()].map(r => r._Param));
    const reachable = new Set<string>();
    for (const [id, p] of params) {
      const t = { hp: p._HP, mining: { param: id, level: p._DamageLevel, weakAttribute: p._WeekAttribute } };
      const r = reactions.get(p._DamagedReaction)!;
      assert.equal(placementCue(t), se(puts.get(p._PutReaction)!._SE));
      const placement = placementCue(t);
      if (used.has(id) && placement) reachable.add(placement);
      assert.equal(dependentBreakCue(t), reaction(r._Break));
      for (const tool of [hand, hammer]) {
        const weak = !!p._WeekAttribute && p._WeekAttribute === tool.attribute;
        assert.equal(impactCue(t, tool, hit), reaction(weak ? r._WeakHit : r._Hit));
        assert.equal(impactCue(t, tool, broken), reaction(weak ? r._WeakBreak : r._Break));
        assert.equal(impactCue(t, tool, planMiningHit(t, 0, rules, tool, true)), reaction(14));
      }
      for (const [weaponId, w] of weapons) {
        const tool = miningTool(rules, {id: weaponId, level: w._Level, attackToBlock: w._AttackToBlock,
          attribute: w._AttackAttribute, attack: w._Attack, durability: w._Durability});
        const weak = !!p._WeekAttribute && p._WeekAttribute === tool.attribute;
        const first = planMiningHit(t, 0, rules, tool);
        const last = planMiningHit(t, Math.max(0, p._HP - 1), rules, tool);
        for (const step of [first, last]) {
          const expected = p._DamageLevel === 255 ? 14 : p._DamageLevel > tool.level ? 41 :
            step.broken ? (weak ? r._WeakBreak : r._Break) : (weak ? r._WeakHit : r._Hit);
          const actual = impactCue(t, tool, step);
          assert.equal(actual, reaction(expected), 'BlockParam ' + id + ', ItemWeapon ' + weaponId);
          if (used.has(id) && actual) reachable.add(actual);
        }
      }
    }
    // The wood hit belongs only to unbreakable signs, and weak sand
    // damage always finishes a full-health sand block in one blow.
    assert.equal(reachable.size, 21);
    assert(!reachable.has('se_hit_wood') && !reachable.has('se_hit_sand_L'));
    for (const [damageId, d] of damage) {
      const tool = { ...hand, damageId }, soil = target(1);
      assert.equal(impactCue(soil, tool, denied), d._NeedUnbreakableReaction ? reaction(14) : null);
      assert.equal(impactCue(soil, tool, hit), d._NeedBlockHitReaction ? 'se_hit_soil' : null);
      assert.equal(impactCue(soil, tool, broken), d._NeedBlockBreakReaction ? 'se_break_soil' : null);
      assert.equal(dependentBreakCue(soil, tool), d._NeedBlockBreakReaction ? 'se_break_soil' : null);
    }
  });

  it.skipIf(!existsSync(root + 'bgp/index.json') || !existsSync(root + 'tables/blocks.json'))(
    'checks every synced voxel and part against its own native parameter key', () => {
      const blocks = parseBlockTable(read(root + 'tables/blocks.json'));
      const parts = parseBgPartTable(read(root + 'bgp/index.json'));
      assert.deepEqual([blocks.all.length, parts.count], [255, 378]);
      for (const type of ['Block', 'BGParts']) {
        for (const [id, row] of gop(type)) {
          if (id === 0) continue;
          const t = type === 'Block' ? blocks.get(id) : parts.get(id);
          assert.equal(t?.mining?.param, row._Param, type + ' ' + id);
        }
      }
      expect(placementCue(parts.get(78))).toBe('se_locate_fire');
      expect(placementCue(blocks.get(76))).toBe('se_locate_psg');
      expect(placementCue(parts.get(310))).toBeNull();
    });
});

it.skipIf(!existsSync(root + 'audio/cue_map.json'))('resolves every cue and both codecs via the real ACB map', () => {
  const map = parseCueMap(read(root + 'audio/cue_map.json'));
  const { streams } = parseAudioIndex(read(root + 'audio/index.json'));
  expect(Object.keys(SE_NAMES)).toHaveLength(30);
  for (const name of Object.values(SE_NAMES)) {
    const file = map.entry(name)?.file;
    assert.ok(file, name);
    const stream = streams.get(file);
    assert.ok(stream && stream.durationMs > 0, file);
    assert.equal(statSync(root + 'audio/' + stream.opus).size, stream.opusBytes);
    // v2.3：opus-only 默认档无 m4a 镜像（aac '' / aacBytes 0）；dual 档核对镜像字节。
    if (stream.aac !== '') {
      assert.equal(statSync(root + 'audio/' + stream.aac).size, stream.aacBytes);
    } else {
      assert.equal(stream.aacBytes, 0);
    }
  }
});
