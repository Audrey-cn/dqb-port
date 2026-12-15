import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseDioramaWorld } from '../src/assets/world-format';
import { parseConfig } from '../src/core/config';
import { parseBgPartTable } from '../src/game/bgparts';
import { doorAutoOpen, doorCenter, doorSpec } from '../src/game/door-motion';
import { dropsForBlock, isTargetable, planBreakHit, planPlace } from '../src/game/edit-rules';
import { readBreakRules } from '../src/game/gameplay-config';
import { parseItemTable } from '../src/game/items';
import { isProtectedCell, miningTool } from '../src/game/mining';
import { PartOccupancy } from '../src/game/part-occupancy';
import { raycastScene } from '../src/game/part-raycast';
import { inRange, markerPoint, tutorialDoorAllowed, TUTORIAL_LEVEL } from '../src/game/tutorial';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { createRealLevelSource } from '../src/world/real-level';

const root = 'public/assets/real/';
const read = (path: string) => JSON.parse(readFileSync(root + path + '.json', 'utf8'));

function spawn() {
  const raw = read('tables/config');
  const config = parseConfig(raw);
  const blocks = parseBlockTable(read('tables/blocks'));
  const parts = parseBgPartTable(read('bgp/index'));
  const bytes = readFileSync(root + 'world/' + TUTORIAL_LEVEL + '.blocks.bin');
  const cave = parseDioramaWorld(Uint8Array.from(bytes).buffer);
  const n = config.chunkSize;
  const source = createRealLevelSource(cave, TUTORIAL_LEVEL, n, parts, blocks);
  const store = new ChunkStore(n);
  for (let cy = 0; cy < source.verticalChunks; cy++) {
    for (let cx = 0; cx * n < cave.sizeX; cx++) for (let cz = 0; cz * n < cave.sizeZ; cz++) {
      store.ensureChunk(cx, cy, cz).blocks.set(source.provider(cx, cy, cz)!);
    }
  }
  const occupancy = new PartOccupancy();
  for (const m of cave.bgParts) {
    occupancy.register(parts.get(m.id)!, m.x, m.y, m.z, m.dir);
    store.parts.register(m.id, m.x, m.y, m.z, m.dir, !!doorSpec(m.id));
  }
  // Same initial spawn as main.ts. From this point the replay can only
  // turn and move with Player.update, including all descents and stairs.
  const player = new Player(config, store, blocks);
  const start = source.spawn;
  expect(start).toMatchObject({ ...markerPoint(source.markers, 9), mode: 'walk' });
  player.setBounds(source.bounds!);
  player.yaw = start.yaw;
  player.pitch = start.pitch;
  player.teleport(start.x, start.y, start.z);
  return { player, config, blocks, store, occupancy, cave, markers: source.markers, rules: readBreakRules(raw) };
}

it('walks the original tomb from wake-up to exit at 60 Hz, with solid parts and a closed gate', () => {
  const { player, config, blocks, store, occupancy, cave, markers, rules } = spawn();
  expect(config.simulationHz).toBe(60);
  const p = player.position;
  const point = (id: number) => markerPoint(markers, id)!;
  const exit = point(7);
  const gate = cave.bgParts.find(m => m.id === 71)!;
  const centre = doorCenter(gate.id, gate, gate.dir);
  let walked = 0, frames = 0, opened = false, entered = false;
  function tick(moveY = 1) {
    const { x, y, z } = p;
    player.update({
      consumeModeToggle: () => false, consumeJump: () => false,
      moveX: 0, moveY, sprint: false, slowWalk: false,
    } as Parameters<Player['update']>[0], 1 / 60);
    frames++;
    const distance = Math.hypot(p.x - x, p.z - z);
    if (player.mode !== 'walk' || distance > config.playerSpeed / 60 + 1e-6 || Math.abs(p.y - y) > 0.5) {
      throw Error('Unexpected movement at frame ' + frames + ' from ' + [x, y, z] + ' to ' + [p.x, p.y, p.z]);
    }
    if (!entered && inRange(p, exit, 1.2)) {
      expect(opened).toBe(true);
      expect(p.y).toBe(exit.y);
      expect(z).toBeGreaterThan(8.7);
      expect(p.z).toBeLessThanOrEqual(8.7);
      entered = true;
    }
    walked += distance;
  }
  // Waypoints are commands to face a landmark and hold W. The measured
  // position, including height, is always the controller's own result.
  function walkTo(x: number, y: number, z: number) {
    player.yaw = Math.atan2(p.x - x, p.z - z);
    for (let i = 0; i < 600 && Math.hypot(p.x - x, p.z - z) > 0.055; i++) tick();
    for (let i = 0; i < 30 && !player.grounded; i++) tick(0);
    expect(inRange(p, { x, y, z }, 0.08), 'blocked en route to ' + [x, y, z] + ' at ' + [p.x, p.y, p.z]).toBe(true);
    expect(player.grounded).toBe(true);
  }
  function aim(x: number, y: number, z: number) {
    const eye = { x: p.x, y: p.y + config.eyeHeight, z: p.z };
    const direction = { x: x - eye.x, y: y - eye.y, z: z - eye.z };
    return raycastScene(occupancy, eye, direction, config.reach,
      (i, j, k) => isTargetable(blocks, store.getBlock(i, j, k)));
  }

  tick(0);
  expect(inRange(p, point(9), 1e-6)).toBe(true);
  walkTo(16.5, 3, 5.5);
  walkTo(6, 5, 5.5);
  expect(walked).toBeGreaterThanOrEqual(20);
  for (let trip = 0; trip < 2; trip++) {
    if (trip) walkTo(6.5, 5, 5.5);
    expect(inRange(p, point(4), 1.65)).toBe(true);
    walkTo(4.5, 5, 5.5);
    const bench = point(10);
    expect(inRange(p, bench, 3.25)).toBe(true);
    const hit = aim(bench.x, bench.y, bench.z)!;
    expect(occupancy.at(hit.x, hit.y, hit.z)?.target.key).toBe(145);
  }

  const items = parseItemTable(read('tables/items'));
  const earth = items.get(1001)!.block;
  expect(earth).toBe(2);
  // From the second trip to the bench, verify five distinct targets for
  // the earth gate. Dry-run mining so it cannot open an unintended route.
  const tool = miningTool(rules, items.get(310)!.weapon);
  for (const [x, y, z] of [[2,5,5], [3,5,4], [3,5,9], [4,5,2], [5,5,1]]) {
    expect(aim(x + .5, y + .5, z + .5)).toMatchObject({ x, y, z });
    expect(store.getBlock(x, y, z)).toBe(earth);
    const protectedCell = isProtectedCell(cave.indestructible, { x, y, z });
    const first = planBreakHit(blocks, earth, 0, rules, tool, protectedCell);
    expect(first).toMatchObject({ ok: true, broken: false });
    expect(planBreakHit(blocks, earth, first.damageAfter, rules, tool, protectedCell).broken).toBe(true);
    expect(dropsForBlock(blocks, earth, id => items.has(id), tool)).toEqual([{ item: 1001, count: 1 }]);
  }

  function fill(id: 5 | 6) {
    const mark = point(id);
    const x = Math.floor(mark.x), y = mark.y, z = Math.floor(mark.z);
    expect(inRange(p, mark, 2.1)).toBe(true);
    expect(store.getBlock(x, y, z)).toBe(0);
    expect(store.isSolidAt(x, y - 1, z, blocks)).toBe(true);
    const face = aim(mark.x, y, mark.z)!;
    expect(face).toMatchObject({ x, y: y - 1, z, ny: 1 });
    const plan = planPlace(blocks, face, earth, (x, y, z) => {
      const id = store.getBlock(x, y, z);
      if (!id || id === 255 || blocks.isFluid(id)) return occupancy.at(x, y, z) ?? null;
      const target = blocks.get(id);
      return target ? { x, y, z, dir: 0, target } : null;
    });
    expect(plan).toMatchObject({ ok: true, x, y, z });
    expect(store.setBlock(x, y, z, earth)).toBe(true);
  }

  walkTo(4.5, 5, 6.5);
  walkTo(26.5, 5, 6.5);
  walkTo(26.5, 3, 19.5);
  fill(5);
  walkTo(26.5, 10, 27.5);
  walkTo(4.5, 12, 27.5);
  walkTo(4.5, 12, 24.5);
  walkTo(3.5, 12, 24.5);
  fill(6);
  walkTo(3.5, 18, 10.5);
  walkTo(5.5, 18, 10.5);

  // Deliberately defer the switch to prove the closed leaf stops the body.
  player.yaw = 0;
  for (let i = 0; i < 30; i++) tick();
  expect(p.z).toBeCloseTo(gate.z + 1 + config.playerWidth / 2, 5);
  expect(inRange(p, exit, 1.2)).toBe(false);
  expect(store.parts.anchorAt(gate.x, gate.y, gate.z)?.id).toBe(71);
  expect(tutorialDoorAllowed(14168, cave.bgParts.some(m => m.id === 74))).toBe(true);
  expect(doorAutoOpen(71, centre, gate.dir, p, { x: 0, z: -1 })).toBe(true);
  store.parts.register(71, gate.x, gate.y, gate.z, gate.dir, false);
  opened = true;
  expect(store.getBlock(gate.x, gate.y, gate.z)).toBe(255);
  walkTo(exit.x, exit.y, exit.z);
  expect(entered).toBe(true);
  expect(inRange(p, exit, 1.2)).toBe(true);
  // Baseline with the supplied 4.4-block/s settings: 1,651 simulation
  // frames and 114.76 blocks of horizontal travel. No dialogue or UI time.
  expect(walked).toBeGreaterThan(114);
  expect(frames).toBeLessThan(30 * config.simulationHz);
});
