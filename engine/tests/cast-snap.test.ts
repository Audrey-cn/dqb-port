import { describe, expect, it } from 'vitest';
import { Scene } from 'three/webgpu';
import { AssetRegistry } from '../src/assets/registry';
import { ActorTable } from '../src/game/actors';
import { Cast, snapFeetToTopSolid } from '../src/game/cast';
import { MonsterTable } from '../src/game/monsters';
import { ChunkStore } from '../src/world/chunk-store';
import { realBlockTable } from './gameplay-helpers';

const blocks = realBlockTable([
  { id: 2, name: { ja: '土' }, hp: 6 },
  { id: 80, name: { ja: '水' }, solid: false, transparent: true, fluid: true, hp: 1 },
]);

function storeWithColumn(): ChunkStore {
  const store = new ChunkStore(4);
  const chunk = store.ensureChunk(0, 0, 0);
  const index = (x: number, y: number, z: number): number => x + z * 4 + y * 16;
  chunk.blocks[index(1, 0, 1)] = 2;
  chunk.blocks[index(1, 1, 1)] = 2;
  return store;
}

it('only shows camera-facing occluded health sprites over nearby injured monsters', async () => {
  const monsters = new MonsterTable([{
    id: 1, hp: 100, attack: 1, defence: 1, radius: 0.5, height: 2.5, walkSpeed: 0, runSpeed: 0,
    senseRange: 0, linkRange: 0, cooldown: 2, isDaytimeOnly: false, isNightOnly: false,
    name: { ja: null, en: null }, glb: null, drops: [],
    clips: { idle: null, walk: null, run: null, attack: null, death: null, damage: null },
  }]);
  const cast = new Cast({
    scene: new Scene(), monsters, store: storeWithColumn(), blocks,
    registry: new AssetRegistry(), actors: new ActorTable([]),
  });
  await cast.spawn([{ kind: 'monster', id: 1, x: 1, y: 2, z: 1, dir: 0 }], []);
  const m = cast.monsters[0];
  const tick = (x: number) => cast.update(1 / 60, { x, y: 2, z: 1 }, 'day', () => {});
  tick(3);
  expect(m.barBackground.visible || m.barFill.visible).toBe(false);
  cast.damageMonster(m, 75);
  tick(3);
  for (const bar of [m.barBackground, m.barFill]) {
    expect(bar).toMatchObject({ isSprite: true, visible: true, material: { depthTest: true, depthWrite: false } });
    expect(bar.position.y).toBeGreaterThan(m.y + m.definition.height);
    expect(bar.position.x).toBe(m.x);
  }
  expect(m.barFill.scale.x).toBeCloseTo(0.225);
  expect(m.barFill).toMatchObject({ center: { x: 2 } });
  expect(m.barFill.renderOrder).toBeGreaterThan(m.barBackground.renderOrder);
  tick(30);
  expect(m.barBackground.visible || m.barFill.visible).toBe(false);
  tick(-3);
  expect(m.barFill.visible).toBe(true);
  cast.damageMonster(m, 25);
  expect(m.barBackground.visible || m.barFill.visible).toBe(false);
  cast.dispose();
});

describe('NPC/monster spawn snapping', () => {
  it('places feet on top of the highest solid block under the record', () => {
    const store = storeWithColumn();
    // record y=3, column solid at y0..y1 -> top solid y1 -> feet 2
    expect(snapFeetToTopSolid(store, blocks, 1, 3, 1)).toBe(2);
    // record cell itself is solid (y1) -> lifted above it to y2, never embedded
    expect(snapFeetToTopSolid(store, blocks, 1, 1, 1)).toBe(2);
  });

  it('does not snap to fluids', () => {
    const store = new ChunkStore(4);
    const chunk = store.ensureChunk(0, 0, 0);
    const index = (x: number, y: number, z: number): number => x + z * 4 + y * 16;
    chunk.blocks[index(2, 0, 2)] = 80;
    expect(snapFeetToTopSolid(store, blocks, 2, 2, 2)).toBe(2);
  });

  it('falls back to the record y when no loaded chunk has a solid column', () => {
    const store = new ChunkStore(4);
    expect(snapFeetToTopSolid(store, blocks, 9, 4, 9)).toBe(4);
    const chunk = store.ensureChunk(0, 0, 0);
    chunk.blocks.fill(0);
    expect(snapFeetToTopSolid(store, blocks, 1, 4, 1)).toBe(4);
  });
});
