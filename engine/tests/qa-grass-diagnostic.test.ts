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

const read = (path: string) => JSON.parse(readFileSync('public/assets/real/' + path + '.json', 'utf8'));
const table = (name: string) => read('tables/' + name);
const config = parseConfig(table('config'));
const blockTable = parseBlockTable(table('blocks'));
const bgParts = parseBgPartTable(read('bgp/index'));
const stages = parseStageTable(table('stages_all'));
const raw = (name: string) => parseDioramaWorld(Uint8Array.from(readFileSync('public/assets/real/world/' + name + '.blocks.bin')).buffer);
const registry = { table, world: (id: string) => ({ format: 'real', diorama: raw(id.slice(6)) }) } as unknown as AssetRegistry;

it.skipIf(!existsSync('public/assets/real/world/stage01_01_town.blocks.bin'))(
  'lists reachable part-2 straw anchors from the #10 station area (seed 12345)',
  async () => {
    const source = await createWorldSource({
      kind: 'real', stage: 1, chapterSeed: 12345, level: 'stage01_01_town',
      config, registry, blockTable, bgParts, islandDioramas: stages.get(1)!.dioramas,
    });
    const size = config.chunkSize;
    const store = new ChunkStore(size);
    const occupancy = new Map<string, { key: number; x: number; y: number; z: number; dir: number }>();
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
    const start = { x: 1145.5, y: 7, z: 853.5 };
    for (let x = 1080; x <= 1170; x += 4) for (let z = 820; z <= 880; z += 4) load(x, z);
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
    const stand = (x: number, z: number, near: number) => {
      for (let d = 0; d <= 2; d++) for (const y of d === 0 ? [near] : [near - d, near + d]) {
        if (y < 1 || y > 11) continue;
        if (cellPassable(x, y, z) === null) return y;
      }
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
    const sx = Math.floor(start.x), sz = Math.floor(start.z), sy = Math.floor(start.y + .1);
    const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    const dist = new Map<string, number>([[key(sx, sy, sz), 0]]);
    const queue = [[sx, sy, sz]] as [number, number, number][];
    for (let head = 0; head < queue.length && queue.length < 250000; head++) {
      const [x, y, z] = queue[head];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, nz = z + dz;
        const ny = stand(nx, nz, y);
        if (ny === null || Math.abs(ny - y) > 1) continue;
        if (!edgePassable(x, y, z, nx, ny, nz)) continue;
        const k = key(nx, ny, nz);
        if (dist.has(k)) continue;
        dist.set(k, dist.get(key(x, y, z))! + 1);
        queue.push([nx, ny, nz]);
      }
    }
    const grass = [...occupancy.values()].filter(p => p.key === 2);
    const reachable = grass.map(p => {
      let best = Infinity;
      for (const [k, d] of dist) {
        const [x, y, z] = k.split(',').map(Number);
        if (Math.abs(x - p.x) <= 2 && Math.abs(z - p.z) <= 2 && Math.abs(y - p.y) <= 1) best = Math.min(best, d);
      }
      return { x: p.x, y: p.y, z: p.z, d: best };
    }).filter(p => p.d < Infinity).sort((a, b) => a.d - b.d);
    const used = new Set(['1143,835', '1125,836', '1146,850', '1147,852', '1136,853', '1135,855', '1098,840']);
    const fresh = reachable.filter(p => !used.has(p.x + ',' + p.z));
    console.log('grass total', grass.length, 'reachable', reachable.length, 'seen', dist.size);
    console.log('ALL', JSON.stringify(reachable.slice(0, 30)));
    console.log('FRESH', JSON.stringify(fresh.slice(0, 20)));
    expect(reachable.length).toBeGreaterThan(0);
    expect(fresh.length).toBeGreaterThan(0);
  }, 240_000);
