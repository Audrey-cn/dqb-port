import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaySession } from '../src/game/play';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { EditJournal } from '../src/game/save';
import { CannonShot, cannonBall, cannonExplode, CANNON_BLAST_RADIUS } from '../src/game/cannon';
import { RailCart, railPath, railRidePlan } from '../src/game/rail';
import { HOLY_WATER_CONVERT_INDEX, holyWaterTarget, holyWaterTopExposed, purifiedBlock } from '../src/game/holy-water';

const real = join(process.cwd(), 'public/assets/real');
const gop = join(process.cwd(), '../pipeline/out/data/gop');
const hasData = existsSync(join(real, 'tables/blocks.json')) &&
  existsSync(join(gop, 'BlockParamAsset.json'));
const table = (name: string) => JSON.parse(readFileSync(join(real, 'tables/' + name + '.json'), 'utf8'));
const gopTable = (name: string) => JSON.parse(readFileSync(join(gop, name + '.json'), 'utf8')).assetList;

/** Same merge the runtime sync performs: BlockParam `_HolyWaters` by block param. */
function realBlocks() {
  const raw = table('blocks');
  const params = new Map(gopTable('BlockParamAsset').map((row: Record<string, unknown>) => [row._key, row]));
  for (const block of raw.blocks) {
    const row = params.get(block.param) as Record<string, unknown> | undefined;
    if (!row) continue;
    const water = row._HolyWaters as number[] | undefined;
    const top = row._HolyWaterTops as number[] | undefined;
    if (Array.isArray(water) && water.some(v => v)) block.holyWater = water;
    if (Array.isArray(top) && top.some(v => v)) block.holyWaterTop = top;
  }
  return parseBlockTable(raw);
}

describe.skipIf(!hasData)('chapter 3+4 runtime integration (real GOP rows, real ChunkStore)', () => {
  it('holy water uses the authored index-0 column and the exposed-top variant', () => {
    const params = new Map(gopTable('BlockParamAsset').map((row: Record<string, unknown>) => [row._key, row]));
    const ash = params.get(14) as Record<string, number[]>;
    const blood = params.get(13) as Record<string, number[]>;
    expect(HOLY_WATER_CONVERT_INDEX).toBe(0);
    expect(purifiedBlock({ holyWaters: ash._HolyWaters }, 0)).toBe(2);
    // Ash 灰岩 (block 15, param 14): exposed top becomes grassland (4).
    expect(holyWaterTarget({ holyWaters: ash._HolyWaters, holyWaterTops: ash._HolyWaterTops }, 0, true)).toBe(4);
    expect(holyWaterTarget({ holyWaters: ash._HolyWaters, holyWaterTops: ash._HolyWaterTops }, 0, false)).toBe(2);
    expect(holyWaterTarget({ holyWaters: blood._HolyWaters }, 0, false)).toBe(6);
    expect(holyWaterTopExposed(0)).toBe(true);
    expect(holyWaterTopExposed(255)).toBe(true);
    expect(holyWaterTopExposed(2)).toBe(false);
  });

  it('holyWaterSpread rewrites ash (body/top), keeps the poison fallback, journals and saves', () => {
    const blocks = realBlocks();
    const store = new ChunkStore(16);
    store.ensureChunk(0, 0, 0);
    // Ash column at x=0 (air above) and x=1 with an ash cap; poison at x=3.
    store.setBlock(0, 0, 0, 15);
    store.setBlock(1, 0, 0, 15);
    store.setBlock(1, 1, 0, 15);
    store.setBlock(3, 0, 0, 16);
    const journal = new EditJournal();
    const invalidated: [number, number, number][] = [];
    const saved: string[] = [];
    const cues: string[] = [];
    const toasts: [string, string][] = [];
    const session = Object.create(PlaySession.prototype) as any;
    session.inventory = { remove: (id: number, count: number) => id === 9 && count === 1 };
    session.damage = new Map();
    session.voxels = { isLoaded: () => true };
    session.options = {
      store,
      blockTable: blocks,
      journal,
      manager: { invalidateBlock: (x: number, y: number, z: number) => invalidated.push([x, y, z]) },
      player: { position: { x: 0.5, y: 1, z: 0.5 } },
      protectedRegion: undefined,
      audio: { playSe: (cue: string) => cues.push(cue) },
      hud: { toast: (text: string, kind: string) => toasts.push([text, kind]) },
      onHeroAction: () => {},
      items: { name: () => '' },
    };
    session.saveNow = (reason: string) => { saved.push(reason); return true; };
    session.holyWaterSpread();

    // x=0: exposed top -> 4. x=1 floor of the two-cell ash column -> 2; its cap -> 4.
    expect(store.getBlock(0, 0, 0)).toBe(4);
    expect(store.getBlock(1, 0, 0)).toBe(2);
    expect(store.getBlock(1, 1, 0)).toBe(4);
    // No index-0 authored mapping for swamp 16: the labelled A− fallback stays.
    expect(store.getBlock(3, 0, 0)).toBe(29);
    expect(journal.get(0, 0, 0)).toBe(4);
    expect(invalidated).toEqual(expect.arrayContaining([[0, 0, 0], [1, 0, 0], [3, 0, 0]]));
    expect(cues).toContain('se_locate_grass');
    expect(saved).toEqual(['auto']);
    expect(toasts.at(-1)?.[1]).toBe('good');
  });

  it('cannon ball flies, explodes on terrain and the blast damages a monster + edits blocks', () => {
    const blocks = realBlocks();
    const store = new ChunkStore(16);
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) store.ensureChunk(cx, 0, cz);
    // 13x13 dirt floor at y=0 (the ball lands near z=-3.4).
    for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) store.setBlock(x, 0, z, 2);
    const ball = cannonBall({ x: 0, y: 1.6, z: 0 }, Math.PI, 0, 6);
    const shot = new CannonShot(ball);
    let state = shot.tick(0, () => false);
    for (let i = 0; i < 40 && state === 'flying'; i++) {
      state = shot.tick(0.1, (x, y, z) => store.getBlock(x, y, z) !== 0);
    }
    expect(state).toBe('exploded');
    expect(Math.floor(shot.point.y)).toBe(0);
    const explosion = cannonExplode(shot.point, CANNON_BLAST_RADIUS,
      (x, y, z) => store.getBlock(x, y, z) !== 0, () => 0.5);
    expect(explosion.broken.length).toBeGreaterThan(3);
    expect(explosion.damage).toBeGreaterThanOrEqual(100);
    expect(explosion.damage).toBeLessThanOrEqual(125);

    const journal = new EditJournal();
    const invalidated: [number, number, number][] = [];
    const hits: { action: number; raw: number }[] = [];
    const saved: string[] = [];
    const removed: unknown[] = [];
    const session = Object.create(PlaySession.prototype) as any;
    session.cast = { monsters: [{ alive: true, scene: { visible: true }, monsterId: 1, x: 0, y: 0.5, z: 3,
      definition: { height: 1, radius: 0.5 } }] };
    session.hitEnemy = (_m: unknown, action: number, raw: number) => hits.push({ action, raw });
    session.voxels = { isLoaded: () => true };
    session.damage = new Map();
    session.cannonBalls = new Set();
    session.options = {
      store, blockTable: blocks, journal,
      manager: { invalidateBlock: (x: number, y: number, z: number) => invalidated.push([x, y, z]) },
      audio: { playSe: () => {} },
      scene: { add: () => {}, remove: (mesh: unknown) => removed.push(mesh) },
      protectedRegion: undefined,
    };
    session.spawnBlast = () => {};
    session.saveNow = (reason: string) => { saved.push(reason); return true; };
    session.detonateCannon({ shot, mesh: { id: 'ball' } });

    expect(store.getBlock(0, 0, 3)).toBe(0);
    expect(journal.get(0, 0, 3)).toBe(0);
    expect(invalidated.length).toBeGreaterThan(0);
    expect(hits).toHaveLength(1);
    expect(hits[0].action).toBe(5);
    expect(saved).toEqual(['auto']);
    expect(removed).toEqual([{ id: 'ball' }]);
  });

  it('rail ride plan walks the connected cells and the cart stops at the far end', () => {
    const rails = [
      { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 },
      { x: 2, y: 1, z: 0 }, { x: 2, y: 2, z: 0 },
    ];
    const plan = railRidePlan(rails, { x: 0, y: 0, z: -1 })!;
    expect(plan.start).toEqual({ x: 0, y: 0, z: 0 });
    expect(plan.goal).toEqual({ x: 2, y: 2, z: 0 });
    expect(plan.path).toHaveLength(5);
    expect(railPath(rails, plan.start, plan.goal)).toEqual(plan.path);
    const cart = new RailCart(plan.path, 5);
    cart.start();
    cart.tick(0.35);
    expect(cart.index).toBeGreaterThan(1);
    cart.tick(10);
    expect(cart.complete).toBe(true);
    expect(cart.position).toEqual(plan.goal);
  });
});
