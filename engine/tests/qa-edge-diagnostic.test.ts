import { existsSync, readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import type { AssetRegistry } from '../src/assets/registry';
import { parseDioramaWorld } from '../src/assets/world-format';
import { parseConfig } from '../src/core/config';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseStageTable } from '../src/game/stages';
import { parseBlockTable } from '../src/world/blocks';
import { createWorldSource } from '../src/world/sources';
import { ChunkStore } from '../src/world/chunk-store';
import { createPartCollider, intersectsPartBody } from '../src/world/part-collision';
import { editsFromPages } from '../src/game/save';
import { parseRoomParts } from '../src/game/room-parts';

const read = (path: string) => JSON.parse(readFileSync('public/assets/real/' + path + '.json', 'utf8'));
const table = (name: string) => read('tables/' + name);
const config = parseConfig(table('config'));
const blockTable = parseBlockTable(table('blocks'));
const bgParts = parseBgPartTable(read('bgp/index'));
const stages = parseStageTable(table('stages_all'));
const roomParts = parseRoomParts(table('room_parts'));
const raw = (name: string) => parseDioramaWorld(Uint8Array.from(readFileSync('public/assets/real/world/' + name + '.blocks.bin')).buffer);
const registry = { table, world: (id: string) => ({ format: 'real', diorama: raw(id.slice(6)) }) } as unknown as AssetRegistry;

it.skipIf(!existsSync('/tmp/dqb-w27/after-q3.json'))('diagnoses the #5 house exit against the real chapter-1 field', async () => {
  const source = await createWorldSource({
    kind: 'real', stage: 1, chapterSeed: 12345, level: 'stage01_01_town',
    config, registry, blockTable, bgParts, islandDioramas: stages.get(1)!.dioramas,
  });
  const size = config.chunkSize;
  const store = new ChunkStore(size);
  const occupancy = new Map<string, { key: number; x: number; y: number; z: number; dir: number }>();;
  const loaded = new Set<string>();
  const load = (x: number, z: number) => {
    const cx = Math.floor(x / size), cz = Math.floor(z / size);
    const key = cx + ',' + cz;
    if (loaded.has(key)) return;
    loaded.add(key);
    for (let cy = 0; cy < source.verticalChunks; cy++) {
      const cells = source.provider(cx, cy, cz);
      if (cells) store.ensureChunk(cx, cy, cz).blocks.set(cells);
    }
  };
  for (const m of source.markers) if (m.kind === 'bgpart') {
    load(m.x, m.z);
    occupancy.set([m.x, m.y, m.z].join(','), { key: m.id, x: m.x, y: m.y, z: m.z, dir: m.dir });
  }
  const saves = JSON.parse(readFileSync('/tmp/dqb-w27/after-q3.json', 'utf8'));
  const save = JSON.parse(saves[Object.keys(saves).find(k => /field/.test(k))!]);
  for (const [x, , z] of editsFromPages(save.pages ?? {})) load(x, z);
  for (const [x, y, z, id] of editsFromPages(save.pages ?? {})) store.setBlock(x, y, z, id);
  // The harvested grass leaves the DQBW 255 part voxels cleared. The offline
  // source still carries them; clear only the harvested pocket.
  for (let x = 1123; x <= 1128; x++) for (let z = 835; z <= 840; z++) for (let y = 6; y <= 8; y++) {
    if (store.getBlock(x, y, z) === 255) store.setBlock(x, y, z, 0);
  }
  for (const [key, x, y, z, dir] of save.parts ?? []) {
    load(x, z);
    occupancy.set([x, y, z].join(','), { key, x, y, z, dir });
  }
  // The run harvested grass around the start; the offline source still has
  // the unharvested markers. Remove the same grass anchors before collision.
  for (const [k, p] of [...occupancy]) {
    if (p.key === 2 && Math.abs(p.x - 1125) <= 4 && Math.abs(p.z - 837) <= 4) occupancy.delete(k);
  }
  const start = { x: 1125.5, y: 7, z: 837.57 };
  load(start.x, start.z);
  load(1143, 853);
  const height = config.playerHeight, radius = config.playerWidth / 2;
  const bodyBlocked = (x: number, y: number, z: number, r = radius, h = height) => {
    const y0 = Math.floor(y + 1e-4), y1 = Math.floor(y + h - 1e-4);
    for (let sy = y0; sy <= y1; sy++) for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r],
      [r * .7, r * .7], [-r * .7, r * .7], [r * .7, -r * .7], [-r * .7, -r * .7]] as const) {
      const id = store.getBlock(Math.floor(x + ox), sy, Math.floor(z + oz));
      if (id !== 255 && blockTable.isSolid(id)) return true;
    }
    for (const p of occupancy.values()) {
      const part = createPartCollider(p.key, p.x, p.y, p.z, p.dir);
      if (part && intersectsPartBody(part, { x, y, z }, r, h)) return true;
    }
    return false;
  };
  const cellPassable = (x: number, y: number, z: number) => {
    const solid = (id: number) => id !== 0 && id !== 255;
    if (solid(store.getBlock(x, y, z))) return 'block';
    if (!solid(store.getBlock(x, y - 1, z)) && store.getBlock(x, y - 1, z) !== 255) return 'no-floor';
    if (solid(store.getBlock(x, y + 1, z))) return 'no-headroom';
    if (blockTable.isFluid(store.getBlock(x, y - 1, z))) return 'fluid';
    if (bodyBlocked(x + .5, y, z + .5)) return 'body';
    return null;
  };
  const edgePassable = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    if (cellPassable(x1, y1, z1) !== null) return false;
    const sweepY = Math.max(y0, y1);
    if (bodyBlocked(x0 + .5, sweepY, z0 + .5)) return false;
    for (let i = 1; i <= 6; i++) {
      const t = 0.5 + 0.5 * i / 6;
      if (bodyBlocked(x0 + .5 + (x1 - x0) * t, sweepY, z0 + .5 + (z1 - z0) * t)) return false;
    }
    return true;
  };
  const stand = (x: number, z: number, near: number) => {
    for (let d = 0; d <= 2; d++) for (const y of d === 0 ? [near] : [near - d, near + d]) {
      if (y < 1 || y > 11) continue;
      if (cellPassable(x, y, z) === null) return y;
    }
    return null;
  };
  const station = Array.from(occupancy.values()).find(p => p.key === 147)!;
  const spots = [[station.x + 2, station.z], [station.x - 1, station.z], [station.x, station.z + 2],
    [station.x, station.z - 1], [station.x + 2, station.z + 1], [station.x - 1, station.z - 1]];
  console.log('DIAGNOSE start', start, 'station', station, 'spots', spots);
  for (const [x, z] of spots) {
    const y = stand(x, z, Math.floor(start.y));
    console.log(' goal', x, z, 'y', y, 'cell', y === null ? cellPassable(x, Math.floor(start.y), z) : 'ok');
  }
  const sx = Math.floor(start.x), sz = Math.floor(start.z), sy = Math.floor(start.y + .1);
  const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
  const queue = [[sx, sy, sz]] as [number, number, number][];
  const seen = new Set([key(sx, sy, sz)]);
  const parent = new Map<string, string>();
  let found: [number, number, number] | null = null;
  for (let head = 0; head < queue.length; head++) {
    const [x, y, z] = queue[head];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, nz = z + dz;
      const ny = stand(nx, nz, y);
      if (ny === null || Math.abs(ny - y) > 1) continue;
      if (!edgePassable(x, y, z, nx, ny, nz)) continue;
      const k = key(nx, ny, nz);
      if (seen.has(k)) continue;
      seen.add(k);
      parent.set(k, key(x, y, z));
      queue.push([nx, ny, nz]);
      if (spots.some(([gx, gz]) => gx === nx && gz === nz)) { found = [nx, ny, nz]; break; }
    }
    if (found) break;
  }
  console.log('BFS', found ? 'found ' + found.join(',') : 'no path', 'seen', seen.size);
  // Same-layer interaction regression: from the workbench stand cell to
  // Pippa's authored floor (1137,8,845). The old QA finder ignored target Y
  // and stopped at y=6 under her.
  const standTarget = (x: number, z: number, y: number) => {
    for (const candidate of [y, y + 1, y - 1]) {
      if (candidate < 1 || candidate > 11) continue;
      if (cellPassable(x, candidate, z) === null) return candidate;
    }
    return null;
  };
  const bfsTarget = (from: [number, number, number], tx: number, tz: number, ty: number) => {
    const q = [from] as [number, number, number][];
    const vis = new Set([key(...from)]);
    let hit: [number, number, number] | null = null;
    for (let head = 0; head < q.length; head++) {
      const [x, y, z] = q[head];
      if (x === tx && z === tz && Math.abs(y - ty) <= 1) { hit = [x, y, z]; break; }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, nz = z + dz;
        const ny = stand(nx, nz, y);
        if (ny === null || Math.abs(ny - y) > 1) continue;
        if (!edgePassable(x, y, z, nx, ny, nz)) continue;
        const k = key(nx, ny, nz);
        if (vis.has(k)) continue;
        vis.add(k); q.push([nx, ny, nz]);
      }
    }
    return hit;
  };
  const pippaStart = found ?? [1145, 8, 853];
  const pippa = bfsTarget(pippaStart as [number, number, number], 1137, 845, 8);
  const pippaGoal = standTarget(1137, 845, 8);
  console.log('PIPPA', pippa ? 'found ' + pippa.join(',') : 'no path', 'goalY', pippaGoal, 'from', pippaStart);

  const visited = [...seen].map(k => k.split(',').map(Number));
  console.log('region', 'x', Math.min(...visited.map(v => v[0]), sx), Math.max(...visited.map(v => v[0]), sx),
    'z', Math.min(...visited.map(v => v[2]), sz), Math.max(...visited.map(v => v[2]), sz));
  const nearParts = Array.from(occupancy.values()).filter(p =>
    Math.abs(p.x - start.x) <= 4 && Math.abs(p.z - start.z) <= 4);
  console.log('near parts', nearParts.map(p => `${p.key}${roomParts.door(p.key) ? '(door)' : ''}@${p.x},${p.y},${p.z}`).join(' '));
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const x = 1128 + dx, z = 841 + dz;
    console.log('door edge', x, z, 'cell', cellPassable(x, 7, z), 'edgeFromDoor',
      edgePassable(1128, 7, 841, x, 7, z), 'blocks',
      store.getBlock(x, 7, z), store.getBlock(x, 6, z), store.getBlock(x, 8, z));
  }
  console.log('door cell', cellPassable(1128, 7, 841), 'body', bodyBlocked(1128.5, 7, 841.5),
    'occupants', [...occupancy.values()].filter(p => Math.abs(p.x - 1128) <= 1 && Math.abs(p.z - 841) <= 1));
  const blockers = [...occupancy.values()].filter(p => {
    const part = createPartCollider(p.key, p.x, p.y, p.z, p.dir);
    return part && intersectsPartBody(part, { x: 1128.5, y: 7, z: 841.5 }, radius, height);
  });
  console.log('door blockers', blockers);
  for (let sy = 7; sy <= 8; sy++) {
    for (let z = 838; z <= 856; z++) {
      let row = '';
      for (let x = 1122; x <= 1148; x++) {
        const r = cellPassable(x, sy, z);
        row += r === null ? (x === sx && z === sz ? 'S' : '.') : r === 'block' ? '#' : r === 'no-floor' ? 'o' : r === 'body' ? 'b' : 'w';
      }
      console.log('map y' + sy + ' z' + z + ' ' + row);
    }
  }
  for (let sy = 7; sy <= 8; sy++) for (const [ox, oz] of [[0,0],[radius,0],[-radius,0],[0,radius],[0,-radius]] as const) {
    const id = store.getBlock(Math.floor(1128.5 + ox), sy, Math.floor(841.5 + oz));
    if (id) console.log('door block sample', sy, ox, oz, id, 'solid', blockTable.isSolid(id));
  }
  console.log('start cells', [0, 1, 2].map(d => [start.x - 1 + d, start.z].map(x => `${x},${sy},${start.z}:${cellPassable(x, sy, start.z)}`).join(' ')));
  // Four lines around the start cell.
  for (let y = sy - 1; y <= sy + 2; y++) for (let x = sx - 1; x <= sx + 1; x++) for (let z = sz - 1; z <= sz + 1; z++) {
    const r = cellPassable(x, y, z);
    if (r) console.log('cell', x, y, z, r, 'block', store.getBlock(x, y, z), 'below', store.getBlock(x, y - 1, z));
  }
  expect(store, 'real source loaded').toBeDefined();
  expect(found, '4-neighbour route from #5 house to the stone workbench').not.toBeNull();
  expect(pippa, 'same-layer route from workbench to Pippa').not.toBeNull();
}, 30_000);
