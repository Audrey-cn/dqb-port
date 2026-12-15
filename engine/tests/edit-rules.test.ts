import { describe, expect, it } from 'vitest';
import {
  dropsForBlock,
  isPlaceableCell,
  isTargetable,
  planBreakHit,
  planPlace,
  type BreakRules,
} from '../src/game/edit-rules';
import { raycastVoxel } from '../src/game/voxel-raycast';
import { realBlockTable } from './gameplay-helpers';

const RULES: BreakRules = { fistDamage: 2, indestructibleHp: 255 };

const table = realBlockTable([
  { id: 2, name: { ja: '土', en: 'earth' }, hp: 6, itemId: 1001, putEnableTop: 1, putEnableSide: 1, drops: [{ item: 1001, count: 1 }] },
  { id: 18, name: { ja: '雪板', en: 'snow board' }, hp: 12, putEnableTop: 0, putEnableSide: 0 },
  { id: 61, name: { ja: '温泉', en: 'hot spring' }, hp: 1, roomObject: 61 },
  { id: 80, name: { ja: '水', en: 'water' }, solid: false, transparent: true, fluid: true, hp: 1 },
  { id: 100, name: { ja: '岩盤', en: 'bedrock' }, hp: 255 },
  { id: 255, name: { ja: 'bgPart', en: 'bgPart' }, hp: 255 },
]);

describe('break rules (BlockParam HP + GameConfig fist power)', () => {
  it('takes ceil(HP / fistPower) hits: soil HP 6, fist 2', () => {
    let damage = 0;
    const steps = [];
    for (let hit = 0; hit < 3; hit++) {
      const step = planBreakHit(table, 2, damage, RULES);
      steps.push(step);
      damage = step.damageAfter;
    }
    expect(steps[0].broken).toBe(false);
    expect(steps[0].damageAfter).toBe(2);
    expect(steps[1].damageAfter).toBe(4);
    expect(steps[2].broken).toBe(true);
    expect(steps[2].damageAfter).toBe(0);
  });

  it('treats HP 255 as indestructible (BlockParam row 0 sentinel)', () => {
    const step = planBreakHit(table, 100, 0, RULES);
    expect(step.ok).toBe(false);
    expect(step.reason).toMatch(/indestructible/);
    expect(step.broken).toBe(false);
  });

  it('breaks instantly when the table has no HP column (fixture blocks)', () => {
    const fixture = realBlockTable([{ id: 3 }]);
    const step = planBreakHit(fixture, 3, 0, RULES);
    expect(step.ok).toBe(true);
    expect(step.broken).toBe(true);
    expect(step.hp).toBeNull();
  });

  it('refuses air, bgPart 255 and unknown ids', () => {
    expect(planBreakHit(table, 0, 0, RULES).ok).toBe(false);
    expect(planBreakHit(table, 255, 0, RULES).ok).toBe(false);
    expect(planBreakHit(table, 999, 0, RULES).ok).toBe(false);
  });

  it('uses authoritative drop pairs, then the block item, then the block id as item', () => {
    const drops = dropsForBlock(table, 2, () => true);
    expect(drops).toEqual([{ item: 1001, count: 1 }]);

    const noDrops = realBlockTable([{ id: 7, itemId: 4, hp: 6 }]);
    expect(dropsForBlock(noDrops, 7, (id) => id === 4)).toEqual([{ item: 4, count: 1 }]);

    const selfItem = realBlockTable([{ id: 9, hp: 6 }]);
    expect(dropsForBlock(selfItem, 9, (id) => id === 9)).toEqual([{ item: 9, count: 1 }]);
    expect(dropsForBlock(selfItem, 9, () => false)).toEqual([]);
  });
});

describe('place rules (_PutEnableTop / _PutEnableSide)', () => {
  it('places on the adjacent cell for the hit normal', () => {
    const decision = planPlace(table, { x: 3, y: 4, z: 5, nx: 0, ny: 1, nz: 0 }, 2);
    expect(decision.ok).toBe(true);
    expect({ x: decision.x, y: decision.y, z: decision.z }).toEqual({ x: 3, y: 5, z: 5 });
  });

  it('blocks upward placement when _PutEnableTop = 0 and side placement when _PutEnableSide = 0', () => {
    const top = planPlace(table, { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }, 18);
    expect(top.ok).toBe(false);
    expect(top.reason).toMatch(/PutEnableTop/);
    const side = planPlace(table, { x: 0, y: 0, z: 0, nx: 1, ny: 0, nz: 0 }, 18);
    expect(side.ok).toBe(false);
    expect(side.reason).toMatch(/PutEnableSide/);
    const bottom = planPlace(table, { x: 0, y: 0, z: 0, nx: 0, ny: -1, nz: 0 }, 18);
    expect(bottom.ok).toBe(false);
    expect(bottom.reason).toMatch(/PutEnableSide/);
  });

  it('rejects air, 255, unknown ids and allows fluids as replaceable cells', () => {
    expect(planPlace(table, { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }, 0).ok).toBe(false);
    expect(planPlace(table, { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }, 255).ok).toBe(false);
    expect(planPlace(table, { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 }, 999).ok).toBe(false);
    expect(isPlaceableCell(table, 0)).toBe(true);
    expect(isPlaceableCell(table, 80)).toBe(true);
    expect(isPlaceableCell(table, 2)).toBe(false);
  });

  it('does not target fluids or the bgPart marker', () => {
    expect(isTargetable(table, 2)).toBe(true);
    expect(isTargetable(table, 80)).toBe(false);
    expect(isTargetable(table, 255)).toBe(false);
    expect(isTargetable(table, 0)).toBe(false);
  });
});

describe('voxel DDA raycast', () => {
  const solid = (x: number, y: number, z: number): number =>
    (x === 0 && y === 0 && z === 0) || (x === 2 && y === 1 && z === 1) || (x === -1 && y === 0 && z === 0) ? 1 : 0;

  it('hits the slab below and returns the top face normal', () => {
    const hit = raycastVoxel({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: -1, z: 0 }, 10, solid, (id) => id !== 0);
    expect(hit?.x).toBe(0);
    expect(hit?.y).toBe(0);
    expect(hit?.z).toBe(0);
    expect(hit?.ny).toBe(1);
    expect(hit?.distance).toBeCloseTo(1.5, 5);
  });

  it('hits a side face and returns the -X normal', () => {
    const hit = raycastVoxel({ x: 0.5, y: 1.5, z: 1.5 }, { x: 1, y: 0, z: 0 }, 10, solid, (id) => id !== 0);
    expect(hit?.x).toBe(2);
    expect(hit?.y).toBe(1);
    expect(hit?.z).toBe(1);
    expect(hit?.nx).toBe(-1);
    expect(hit?.distance).toBeCloseTo(1.5, 5);
  });

  it('supports negative world coordinates', () => {
    const negative = (x: number, y: number, z: number): number => (x === -1 && y === 0 && z === 0 ? 1 : 0);
    const hit = raycastVoxel({ x: 0.5, y: 0.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 10, negative, (id) => id !== 0);
    expect(hit?.x).toBe(-1);
    expect(hit?.nx).toBe(1);
    expect(hit?.distance).toBeCloseTo(0.5, 5);
  });

  it('returns null beyond maxDistance', () => {
    const hit = raycastVoxel({ x: 0.5, y: 2.5, z: 0.5 }, { x: 0, y: -1, z: 0 }, 1.0, solid, (id) => id !== 0);
    expect(hit).toBeNull();
  });
});
