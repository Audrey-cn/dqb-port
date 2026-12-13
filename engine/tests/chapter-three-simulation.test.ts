import { describe, expect, it } from 'vitest';
import { assertChapterEnd, hasData, runChapter } from './sim/chapter-harness';
import { cannonBall, CannonShot, cannonExplode, CANNON_BLAST_RADIUS } from '../src/game/cannon';
import { railRidePlan, RailCart } from '../src/game/rail';
import { ChunkStore } from '../src/world/chunk-store';
import { BossFight, battleStats } from '../src/game/boss';

describe.skipIf(!hasData)('chapter three simulation (Myla Galea, 43 quests)', () => {
  it('drives the authored chain to #177 through hot springs, cannon/rail, boss 102 and saves', () => {
    const run = runChapter(3);
    assertChapterEnd(run);
    expect(run.orderedCount).toBe(43);
    expect(run.completed.length).toBe(43);
    expect([...run.built]).toEqual(expect.arrayContaining([26, 27])); // 温泉 + 温泉家具
    expect(run.crafted.has(267)).toBe(true);  // cannon recipe
    expect(run.crafted.has(257)).toBe(true);  // supercar recipe
    expect(run.plans.size).toBeGreaterThanOrEqual(2);
    expect(run.waves.size).toBe(11);
    expect(run.defeated.get(102)).toBe(1);
    const saved = run.save.load(run.worldName)!;
    expect(saved.chapter).toBe(3);
    expect(run.book.deserialize(saved.quests).get(177)).toBe('completed');
    expect(saved.journey?.townScore).toBe(run.townScore);
  }, 120_000);

  it('cannon ball, blast and rail ride stay deterministic on a real ChunkStore', () => {
    const store = new ChunkStore(16);
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) store.ensureChunk(cx, 0, cz);
    for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) store.setBlock(x, 0, z, 23); // black rock
    const shot = new CannonShot(cannonBall({ x: 0, y: 1.6, z: 0 }, Math.PI, 0, 6));
    let state = shot.tick(0, () => false);
    for (let i = 0; i < 50 && state === 'flying'; i++) {
      state = shot.tick(0.1, (x, y, z) => store.getBlock(x, y, z) !== 0);
    }
    expect(state).toBe('exploded');
    const blast = cannonExplode(shot.point, CANNON_BLAST_RADIUS,
      (x, y, z) => store.getBlock(x, y, z) !== 0, () => 0.25);
    expect(blast.broken.length).toBeGreaterThan(5);
    expect(blast.damage).toBeGreaterThanOrEqual(100);
    expect(blast.damage).toBeLessThanOrEqual(125);
    for (const cell of blast.broken) store.setBlock(cell.x, cell.y, cell.z, 0);
    expect(store.getBlock(blast.broken[0].x, blast.broken[0].y, blast.broken[0].z)).toBe(0);

    const rails = [
      { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { x: 1, y: 2, z: 0 },
    ];
    const plan = railRidePlan(rails, { x: 0, y: 0, z: 0 })!;
    expect(plan.path.length).toBe(4);
    const cart = new RailCart(plan.path, 4);
    cart.start();
    cart.tick(2);
    expect(cart.complete).toBe(true);
    expect(cart.position).toEqual(plan.goal);

    const fight = new BossFight(102);
    expect(fight.stages.length).toBe(3);
    expect(fight.stages[2][0]).toBe(102);
    for (let stage = 0; stage < fight.stages.length; stage++) {
      const [head, ...hands] = fight.stages[stage];
      for (const hand of hands) {
        let hp = battleStats(hand)!.hp;
        for (let i = 0; i < 50 && hp > 0; i++) hp -= fight.damage(hand, hp, 47, 9999);
      }
      let hp = battleStats(head)!.hp;
      for (let i = 0; i < 200 && hp > 0; i++) hp -= fight.damage(head, hp, 47, 400);
      expect(fight.advance(head, false)).toBe(true);
    }
    expect(fight.complete).toBe(true);
  }, 120_000);
});
