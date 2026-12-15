import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseConfig } from '../src/core/config';
import { parseWorldFile } from '../src/assets/world-format';
import { bgPartFootprint, bgPartModelCentre } from '../src/game/bgpart-geometry';
import { snapFeetToTopSolid } from '../src/game/cast';
import { inRange, markerPoint } from '../src/game/tutorial';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { createRealLevelSource } from '../src/world/real-level';

const base = join(process.cwd(), 'public/assets/real');
const table = (key: string) => JSON.parse(readFileSync(join(base, 'tables', key + '.json'), 'utf8'));
const blocks = parseBlockTable(table('blocks'));
const config = parseConfig(table('config'));
const level = 'stage01_01_tutorial01';
function cave() {
  const file = parseWorldFile(Uint8Array.from(readFileSync(join(base, 'world', level + '.blocks.bin'))).buffer);
  if (file.format !== 'real') throw new Error('Expected DQBW');
  const source = createRealLevelSource(file.diorama, level, 16, null, blocks);
  const store = new ChunkStore(16);
  store.ensureChunk(0,0,0).blocks.set(source.provider(0,0,0)!);
  for (const p of file.diorama.bgParts) store.parts.register(p.id,p.x,p.y,p.z,p.dir);
  const player = new Player(config,store,blocks);
  const move = (moveX = 0) => player.update({
    consumeModeToggle: () => false, consumeJump: () => false, moveX, moveY: 0, sprint:false, slowWalk:true,
  } as Parameters<Player['update']>[0], 1/60);
  return {store,player,move,source,parts:file.diorama.bgParts};
}

it('walks across three live grass anchors without stepping up or losing drops', () => {
  const {store,player,move} = cave();
  player.teleport(3.45,5,8.5);
  for (let i=0; i<180; i++) {
    move(1);
    expect(player.position.y).toBe(5);
  }
  expect(player.position.x).toBeGreaterThan(7);
  for (const x of [4,5,6]) {
    expect(store.getBlock(x,5,8)).toBe(255);
    expect(store.isSolidAt(x,5,8,blocks)).toBe(false);
    expect(snapFeetToTopSolid(store,blocks,x,6,8)).toBe(5);
  }
  store.setBlock(5,5,8,0);
  store.setBlock(5,5,8,255);
  store.parts.register(113,5,5,8,0);
  expect(store.isSolidAt(5,5,8,blocks)).toBe(true);
});

it('uses four supported cells and the authored three-quarter height of the cave bench', () => {
  const {store,player,move,source,parts} = cave();
  const bench = parts.find(m=>m.id===145)!;
  const size = {x:2,y:1,z:2};
  expect(bgPartModelCentre(bench,size,bench.dir)).toEqual({x:3,y:5,z:7});
  const cells = bgPartFootprint(bench,size,bench.dir).cells;
  expect(cells.map(c=>[c.x,c.z])).toEqual([[3,6],[2,6],[3,7],[2,7]]);
  for (const {x,y,z} of cells) {
    expect(store.getBlock(x,y,z)).toBe(x===3&&z===6?255:0);
    expect(store.isSolidAt(x,y-1,z,blocks)).toBe(true);
    player.teleport(x+0.5,6,z+0.5);
    for(let tick=0; tick<40; tick++) move();
    expect(player.position.y).toBe(5.75);
    expect(player.grounded).toBe(true);
  }
  player.teleport(5.5,5,6.5);
  for(let tick=0; tick<120; tick++) move(-1);
  expect(player.position.x).toBeCloseTo(4+config.playerWidth/2,3);
  expect(inRange(player.position,markerPoint(source.markers,10),3.25)).toBe(true);
  store.setBlock(3,5,6,0);
  for (const c of cells) expect(store.isSolidAt(c.x,c.y,c.z,blocks)).toBe(false);
});
