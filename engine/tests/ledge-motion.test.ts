import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseConfig } from '../src/core/config';
import { parseWorldFile } from '../src/assets/world-format';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { createRealLevelSource } from '../src/world/real-level';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const table = (name: string) => read('public/assets/real/tables/' + name + '.json');
const config = parseConfig(table('config'));
const blocks = parseBlockTable(table('blocks'));
const hz = config.simulationHz;
const dirs = [[0, -1], [-1, 0], [0, 1], [1, 0]];

function control(store: ChunkStore) {
  const player = new Player(config, store, blocks);
  const tick = (forward = 0, side = 0, jump = false, sprint = false, slowWalk = false) =>
    player.update({
      consumeModeToggle: () => false, consumeJump: () => jump, moveY: forward, moveX: side, sprint, slowWalk,
    } as Parameters<Player['update']>[0], 1 / hz);
  const start = (x: number, y: number, z: number) => { player.teleport(x, y, z); tick(); };
  const run = (n: number, forward = 1, side = 0, sprint = false) => {
    const heights = [];
    for (let i = 0; i < n; i++) {
      tick(forward, side, false, sprint);
      heights.push(player.position.y);
    }
    return Math.max(...heights);
  };
  return { player, p: player.position, start, tick, run, store };
}

function course() {
  const store = new ChunkStore(16);
  for (const cx of [0, 1]) for (const cz of [0, 1]) store.ensureChunk(cx, 0, cz).blocks.fill(2, 0, 256);
  const block = (x: number, y: number, z: number, id = 2) => store.setBlock(x, y, z, id);
  const part = (x: number, y: number, z: number, id: number, dir = 0) => {
    block(x, y, z, 255);
    store.parts.register(id, x, y, z, dir);
  };
  return { ...control(store), block, part };
}

function cave() {
  const level = 'stage01_01_tutorial01';
  const file = parseWorldFile(Uint8Array.from(readFileSync('public/assets/real/world/' + level + '.blocks.bin')).buffer);
  if (file.format !== 'real') throw Error(level);
  const d = file.diorama, n = config.chunkSize;
  const source = createRealLevelSource(d, level, n, null, blocks);
  const store = new ChunkStore(n);
  for (let y = 0; y < source.verticalChunks; y++) for (let x = 0; x * n < d.sizeX; x++) {
    for (let z = 0; z * n < d.sizeZ; z++) store.ensureChunk(x, y, z).blocks.set(source.provider(x, y, z)!);
  }
  for (const m of d.bgParts) store.parts.register(m.id, m.x, m.y, m.z, m.dir);
  const result = control(store);
  result.player.setBounds(source.bounds ?? null);
  return result;
}

it('reproduces the automatic one-block rise on the untouched chapter 1 tomb route', () => {
  const { p, start, run } = cave();
  start(16.5, 1, 15.5);
  expect(run(39)).toBe(2);
  expect(p.z).toBeLessThan(14);
});

it('does not bob repeatedly under a ceiling overlapping the edge of the body', () => {
  const { p, block, start, run } = course();
  block(4, 1, 3);
  block(3, 3, 4);
  start(3.2, 1, 3.95);
  expect(run(2 * hz, 0, 1)).toBe(1);
  expect(p.x).toBeCloseTo(3.75);
});

it('cannot start an air walk or a jump off a removed floor', () => {
  for (const jump of [false, true]) {
    const { p, block, start, tick, player } = course();
    block(4, 1, 3);
    start(3.4, 1, 3.5);
    block(3, 0, 3, 0);
    tick(0, 1, jump);
    expect(p.y).toBeLessThan(1);
    expect(player.grounded).toBe(false);
  }
});

it('releases a step immediately when the new direction misses the landing', () => {
  const { p, block, start, tick } = course();
  block(4, 1, 3);
  start(3.2, 1, 3.97);
  tick(0, 1);
  const partial = p.y;
  expect(partial).toBeGreaterThan(1);
  tick(-1, 1);
  expect(p.y).toBeLessThan(partial);
});

it('keeps the original desktop default and all three original control hints', () => {
  const gop = (name: string) => read('../pipeline/out/data/gop/' + name + '.json').assetList;
  const tip = gop('TipsAsset').find((r: { _key: number }) => r._key === 65);
  const controls = [tip._TextTouch, tip._TextKeyboard, tip._TextGamepad];
  expect(controls).toEqual([5474, 5475, 5476]);
  const text = gop('TextAssetCH');
  for (const id of controls) {
    expect(text.find((r: { _key: number }) => r._key === id)._Text.replace('<br>', ''))
      .toContain('一个方块的高度不需要跳跃，正常移动就能踏上去');
  }
  const values = gop('GameConfigAsset');
  const raw = (id: number) => values.find((r: { _key: number }) => r._key === id)._Value;
  expect(config.autoClimb).toEqual({
    height: raw(622) / 100, seconds: raw(623) / 1000, reach: raw(624) / 100,
    input: raw(625) / 100, angle: raw(664), dashRate: raw(618) / 100, cliffInput: raw(621) / 100,
  });
  const { player } = course();
  expect(player.autoClimb).toBe(true);
  player.autoClimb = false;
  expect(course().player.autoClimb).toBe(true);
});

it('requires jumping on the same live cave ledge with assistance off', () => {
  const { player, p, start, run, tick } = cave();
  player.autoClimb = false;
  start(16.5, 1, 15.5);
  expect(run(hz)).toBe(1);
  expect(p.z).toBeCloseTo(14 + config.playerWidth / 2, 5);
  tick(1, 0, true);
  expect(run(Math.round(hz / 2))).toBeCloseTo(1 + 1.5, 2);
  expect(p.y).toBe(2);
  expect(player.grounded).toBe(true);
  expect(p.z).toBeLessThan(14);
});

it('blocks normal, sprint and oblique approaches to a one-block ledge in manual mode', () => {
  for (let dir = 0; dir < 4; dir++) {
    const { player, block, p, start, run } = course();
    const [dx, dz] = dirs[dir];
    for (let j = -8; j <= 8; j++) block(16 - dz * j, 1, 16 + dx * j, 2);
    player.yaw = dir * Math.PI / 2;
    player.autoClimb = false;
    for (const sprint of [false, true]) for (const side of [-1, 0, .3]) {
      start(16.5 - 2 * dx, 1, 16.5 - 2 * dz);
      expect(run(hz, 1, side, sprint)).toBe(1);
      expect((p.x - 16.5) * dx + (p.z - 16.5) * dz).toBeCloseTo(-.5 - config.playerWidth / 2, 5);
      expect(player.grounded).toBe(true);
    }
    start(16.5 - 2 * dx, 1, 16.5 - 2 * dz);
    player.autoClimb = true;
    expect(run(hz)).toBe(2);
  }
});

it('cancels a full rise even after the feet have passed the halfway mark', () => {
  for (const cancel of ['disable', 'remove', 'turn', 'newRoof']) {
    const { p, player, block, start, tick } = course();
    block(4, 1, 3);
    start(3.4, 1, 3.5);
    for (let i = 0; i < 8; i++) tick(0, 1);
    expect(p.y).toBeGreaterThan(1.5);
    const before = p.y;
    if (cancel === 'disable') player.autoClimb = false;
    if (cancel === 'remove') block(4, 1, 3, 0);
    if (cancel === 'newRoof') block(4, 3, 3);
    tick(0, cancel === 'turn' ? -1 : 1);
    expect(p.y, cancel).toBeLessThan(before);
    expect(player.grounded).toBe(false);
    for (let i = 0; i < hz; i++) tick();
    expect(p.y).toBe(1);
    expect(player.grounded).toBe(true);
  }
});

it('does not disable half steps or the second half-step onto soil in manual mode', () => {
  for (const enabled of [false, true]) {
    const { part, block, player, p, start, run } = course();
    player.autoClimb = enabled;
    part(4, 1, 3, 122);
    for (let x = 5; x < 10; x++) block(x, 1, 3);
    start(3.2, 1, 3.5);
    expect(run(14, 0, 1)).toBe(1.5);
    expect(run(24, 0, 1)).toBe(2);
    expect(p.x).toBeGreaterThan(5.5);
    expect(player.grounded).toBe(true);
  }
});

it('keeps authored ramps and ladders independent of the ordinary block preference', () => {
  for (const [dir, [dx, dz]] of dirs.entries()) {
    for (const id of [61, 207, 60, 7, 168]) {
      const { player, p, part, block, start, run } = course();
      player.yaw = dir * Math.PI / 2;
      player.autoClimb = false;
      const ramp = id === 61 || id === 207;
      part(16, 1, 16, id, dir);
      for (let j = 1; j < 8; j++) block(16 + dx * j, 1, 16 + dz * j);
      start(16.5 - dx, 1, 16.5 - dz);
      expect(run(Math.ceil(hz * .7)), String(id)).toBe(2);
      expect(player.grounded).toBe(true);
      expect(player.ladderActive).toBe(false);
      expect(p.y).toBe(2);
      if (ramp) {
        expect(run(hz, -1)).toBe(2);
        expect(p.y).toBe(1);
      }
    }
  }
});

it('never auto-climbs into the world ceiling or beyond a two-block face', () => {
  for (const enabled of [false, true]) for (const high of [false, true]) {
    const { player, p, start, block, run } = course();
    block(4, 1, 3);
    if (high) block(4, 2, 3);
    else player.setBounds({ minX: 0, maxX: 16, minZ: 0, maxZ: 16, minY: 0, maxY: 3 });
    player.autoClimb = enabled;
    start(3.4, 1, 3.5);
    expect(run(hz, 0, 1, true)).toBe(1);
    expect(p.x).toBe(3.75);
  }
});

it('uses the native forward offset and the half angle on either side of the fan', () => {
  const { p, block, start, tick } = course();
  block(4, 1, 3);
  for (const gap of [.855, .865]) {
    start(4 - gap, 1, 3.5);
    tick(0, 1);
    expect(p.y > 1).toBe(gap < .86);
  }
  for (const sign of [-1, 1]) for (const angle of [.475, .525]) {
    start(3.5, 1, 3.5 + sign * .3);
    tick(-sign * Math.tan(Math.atan(.4) + angle * Math.PI / 180), 1);
    expect(p.y > 1, String(sign * angle)).toBe(angle < .5);
  }
});

it('tests both face neighbours, excluding a diagonal-only target', () => {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const diagonal of [false, true]) {
    const { p, block, start, tick } = course();
    block(4 + (diagonal ? sx : 0), 1, 4 + sz);
    start(4.5, 1, 4.5 + sz * .25);
    tick(-sz * .85, sx);
    expect(p.y > 1).toBe(!diagonal);
  }
});

it('rejects raw blocks outside the automatic terrain probe mask and powder snow', () => {
  for (const id of [2, 4, 18, 23, 248, 249, 250, 251, 252, 253, 254, 255]) {
    const { p, block, start, tick } = course();
    block(4, 1, 3, id);
    start(3.5, 1, 3.5);
    tick(0, 1);
    expect(p.y > 1, String(id)).toBe(id < 249 && id !== 18);
  }
});

it('does not start an air walk on the first input after a fall lands', () => {
  const { p, player, block, start, tick } = course();
  block(4, 1, 3);
  start(3.5, 1.65, 3.5);
  for (let i = 0; i < hz && !player.grounded; i++) tick();
  expect(p.y).toBe(1);
  tick(0, 1);
  expect(p.y).toBe(1);
  tick(0, 1);
  expect(p.y).toBeGreaterThan(1);
});

it('uses the curved input threshold independently of dash for the ordinary terrain fan', () => {
  const { p, start, block, tick } = course();
  block(4, 1, 3);
  const cutoff = .22 + (.95 - .22) * (1 - Math.sqrt((1 - .89) / 2));
  for (const sprint of [false, true]) {
    for (const value of [cutoff - .0001, cutoff + .0001, 1]) {
      start(3.5, 1, 3.5);
      tick(0, value, false, sprint);
      expect(p.y > 1).toBe(value > cutoff);
      if (value === 1) expect(p.y - 1).toBeCloseTo(1.1 / .24 / hz * (sprint ? 1.35 : 1), 6);
    }
    start(3.5, 1, 3.5);
    tick(0, 1, false, sprint, true);
    expect(p.y).toBe(1);
  }
});

it('checks the supported landing footprint and rejects an offset low roof', () => {
  const { p, block, start, run } = course();
  block(4, 1, 3);
  block(4, 3, 4);
  start(3.4, 1, 3.95);
  expect(run(hz, 0, 1)).toBe(1);
  expect(p.x).toBeCloseTo(3.75);
});

it('accepts only an aligned slope above the target cube and keeps lateral approaches outside 45 degrees blocked', () => {
  for (const [dir, drift, accepted] of [[3, 0, true], [1, 0, false], [3, 1.1, false], [3, .95, true]] as const) {
    const { block, part, p, start, tick } = course();
    block(4, 1, 3);
    part(4, 2, 3, 61, dir);
    start(3.75, 1, 3.1);
    tick(-drift, 1);
    expect(p.y > 1, String([dir, drift])).toBe(accepted);
  }
});

it('checks the intact soil ledge used by the input QA in both modes', () => {
  const { player, store, start, run, p } = cave();
  expect(store.getBlock(12, 18, 25)).toBe(2);
  start(12.5, 18, 27.5);
  expect(run(39)).toBe(19);
  player.autoClimb = false;
  start(12.5, 18, 27.5);
  expect(run(39)).toBe(18);
  expect(p.z).toBeCloseTo(26.25);
});



