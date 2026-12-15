/** Loading-level regression against the complete local W18 content pack. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { AssetRegistry } from '../src/assets/registry';
import { DIORAMA_HEADER_BYTES, parseWorldFile, type WorldFile } from '../src/assets/world-format';
import { parseConfig } from '../src/core/config';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import { parseBgPartTable } from '../src/game/bgparts';
import { parseMonsterTable } from '../src/game/monsters';
import { Player } from '../src/player/player';
import { parseBlockTable } from '../src/world/blocks';
import { ChunkStore } from '../src/world/chunk-store';
import { createWorldSource, type SpawnMarker } from '../src/world/sources';

const assets = join(process.cwd(), 'public/assets');
const read = (path: string) => JSON.parse(readFileSync(join(assets, path), 'utf8'));
const config = parseConfig(read('real/tables/config.json'));
const blockTable = parseBlockTable(read('real/tables/blocks.json'));
const bgParts = parseBgPartTable(read('real/bgp/index.json'));
const monsters = parseMonsterTable(read('real/tables/monsters.json'));
const worlds = (read('real/manifest.json') as {
  id: string; path: string; kind: string; bytes: number; meta: { header: string };
}[]).filter(entry => entry.kind === 'world');
const still = {
  consumeModeToggle: () => false, consumeJump: () => false, moveX: 0, moveY: 0, vertical: 0, sprint: false,
} as Parameters<Player['update']>[0];

function headerMarkers(records: Record<string, number>[], kind: SpawnMarker['kind']): SpawnMarker[] {
  const idKey = kind === 'bgpart' ? 'bgPartsId' : kind + 'Id';
  return records.map(r => ({ kind, id: r[idKey], x: r.posX, y: r.posY, z: r.posZ, dir: r.dir }));
}

const localRegistry = {
  entries: worlds,
  async table(id: string) { return read('real/tables/' + id + '.json'); },
  async world(id: string) {
    const row = worlds.find(w => w.id === id);
    if (!row) throw new Error('Unknown world ' + id);
    return parseWorldFile(Uint8Array.from(readFileSync(join(assets, row.path))).buffer);
  },
} as unknown as AssetRegistry;

it.each([1, 2, 3, 4, 5])('island %i starts centred over dry ground after caves, cliffs and stamps', async stage => {
  const n = config.chunkSize;
  for (const scale of [1, 2, 4, 8, 16]) {
    const world = await createWorldSource({
      kind: 'island', registry: localRegistry, config, blockTable, level: null, stage, scale,
    });
    const label = world.label;
    const { x, y, z, mode } = world.spawn;
    expect([x % 1, z % 1, mode], label).toEqual([0.5, 0.5, 'walk']);
    expect(world.seaSurface?.cellSize, label).toBe(scale);
    expect(y, label).toBeGreaterThan(world.seaSurface!.surfaceY);
    const cx = Math.floor(x / n), cz = Math.floor(z / n);
    const store = new ChunkStore(n);
    for (let cy = 0; cy < world.verticalChunks; cy++) {
      const chunk = world.provider(cx, cy, cz);
      if (chunk) store.ensureChunk(cx, cy, cz).blocks.set(chunk);
    }
    const floor = store.getBlock(Math.floor(x), y - 1, Math.floor(z));
    expect(blockTable.isSolid(floor) && !blockTable.isFluid(floor) && floor !== 255, label).toBe(true);
    for (const dy of [0, 1]) expect(store.getBlock(Math.floor(x), y + dy, Math.floor(z)), label).toBe(0);
    const player = new Player(config, store, blockTable);
    player.teleport(x, y, z);
    player.update(still, 1 / config.simulationHz);
    expect(player.grounded, label).toBe(true);
    expect(player.position.y, label).toBe(y);
  }
});

it('parses every shipped DQBW, streams its chunks and holds a safe spawn for 60 physics ticks', async () => {
  expect(worlds).toHaveLength(342);
  expect(new Set(worlds.map(row => row.id)).size).toBe(worlds.length);
  const flying: string[] = [];
  const n = config.chunkSize;
  for (const entry of worlds) {
    const raw = readFileSync(join(assets, entry.path));
    const level = entry.id.slice('world:'.length);
    expect(raw.byteLength, level).toBe(entry.bytes);
    const file = parseWorldFile(Uint8Array.from(raw).buffer);
    if (file.format !== 'real') throw new Error('Unexpected DQBW fixture in ' + level);
    const d = file.diorama;
    const header = read(entry.meta.header);
    expect(header.name, level).toBe(level);
    expect(d.indestructible, level).toEqual(header.indestructible);
    expect(d.hasFluid, level).toBe(header.hasFluid);
    expect([d.sizeX, d.sizeY, d.sizeZ, d.groundHeight], level)
      .toEqual([header.sizeX, header.sizeY, header.sizeZ, header.groundHeight]);
    expect([d.npcs.length, d.monsters.length, d.bgParts.length], level)
      .toEqual([header.npcs.length, header.monsters.length, header.bgParts.length]);
    expect(d.cells.length, level).toBe(d.sizeX * d.sizeY * d.sizeZ);
    const registry = {
      entries: worlds,
      async world(id: string): Promise<WorldFile> {
        if (id !== entry.id) throw new Error('Unknown world ' + id);
        return file;
      },
    } as unknown as AssetRegistry;
    const source = await createWorldSource({ kind: 'real', rawStamps:true, level, registry, config, blockTable, bgParts });
    const { spawn, bounds } = source;
    const ceiling = Math.max(16, d.sizeY + 4);
    expect(source.kind, level).toBe('real');
    expect(bounds, level).toEqual({ minX: 0, minY: 0, minZ: 0, maxX: d.sizeX, maxY: ceiling, maxZ: d.sizeZ });
    expect(source.verticalChunks, level).toBe(Math.ceil(ceiling / n));
    expect(source.markers, level).toEqual([
      ...headerMarkers(header.npcs, 'npc'), ...headerMarkers(header.monsters, 'monster'),
      ...headerMarkers(header.bgParts, 'bgpart'),
    ]);
    for (const monster of d.monsters) expect(monsters.get(monster.id), level).toBeDefined();
    expect([spawn.x, spawn.y, spawn.z, spawn.yaw, spawn.pitch].every(Number.isFinite), level).toBe(true);
    const store = new ChunkStore(n);
    for (let cy = 0; cy < source.verticalChunks; cy++) {
      for (let cz = 0; cz * n < d.sizeZ; cz++) {
        for (let cx = 0; cx * n < d.sizeX; cx++) {
          const chunk = source.provider(cx, cy, cz);
          if (!chunk || chunk.length !== n ** 3) throw new Error(`Bad chunk ${cx},${cy},${cz} in ${level}`);
          // Direct comparison to DQBW bytes also checks the padded edges and headroom.
          for (let i = 0; i < chunk.length; i++) {
            const x = cx * n + (i % n), y = cy * n + Math.floor(i / (n * n)), z = cz * n + Math.floor(i / n) % n;
            const expected = x < d.sizeX && y < d.sizeY && z < d.sizeZ
              ? raw[DIORAMA_HEADER_BYTES + x + d.sizeX * (z + d.sizeZ * y)] : 0;
            if (chunk[i] !== expected) throw new Error(`Block mismatch at ${x},${y},${z} in ${level}`);
          }
          store.ensureChunk(cx, cy, cz).blocks.set(chunk);
        }
      }
    }
    expect(store.chunkCount, level).toBe(source.maxLoadedChunks);
    expect(source.provider(-1, 0, 0), level).toBeNull();
    expect(source.provider(0, source.verticalChunks, 0), level).toBeNull();
    // This catalog deliberately includes 11 nonplayable, floorless camera sets.
    const player = new Player(config, store, blockTable, true);
    if (level === 'stage01_01_tutorial01') expect(spawn).toMatchObject({x:16.5,y:1,z:15.5,mode:'walk'});
    player.mode = spawn.mode;
    player.teleport(spawn.x, spawn.y, spawn.z);
    player.setBounds(bounds!);
    expect([player.position.x, player.position.y, player.position.z], level).toEqual([spawn.x, spawn.y, spawn.z]);
    const x = Math.floor(spawn.x), z = Math.floor(spawn.z);
    const occupied = new Set<number>();
    for (const anchor of d.bgParts) {
      store.parts.register(anchor.id,anchor.x,anchor.y,anchor.z,anchor.dir);
      const part = bgParts.get(anchor.id);
      if (!part) continue;
      const { cells } = bgPartFootprint(anchor, part.cell, anchor.dir);
      for (const c of cells) occupied.add(c.x + d.sizeX * (c.z + d.sizeZ * c.y));
      const collision = cells.find(c =>
        c.x === x && c.z === z && c.y >= spawn.y && c.y < spawn.y + config.playerHeight);
      if (collision) throw new Error(`Spawn intersects part ${anchor.id} in ${level}`);
    }
    for (let y = spawn.y; y < spawn.y + config.playerHeight; y++) {
      expect(store.getBlock(x, y, z), level).toBe(0);
    }
    const support = store.getBlock(x, spawn.y - 1, z);
    for (let tick = 0; tick < 60; tick++) player.update(still, 1 / config.simulationHz);
    expect([player.position.x, player.position.y, player.position.z], level).toEqual([spawn.x, spawn.y, spawn.z]);
    if (spawn.mode === 'walk') {
      expect(player.grounded, level).toBe(true);
      expect(support, level).not.toBe(255);
      expect(blockTable.isSolid(support), level).toBe(true);
      expect(blockTable.isFluid(support), level).toBe(false);
    } else {
      // Validate separately: no exposed, unoccupied floor. In stage03_03_cave01
      // a 3×3 dragon skeleton and a chest occupy all ten floor cells.
      const stride = d.sizeX * d.sizeZ;
      for (let column = 0; column < stride; column++) {
        for (let i = column + stride * (d.sizeY - 1); i >= 0; i -= stride) {
          const id = d.cells[i];
          if (!id) continue;
          if (id !== 255 && blockTable.isSolid(id) && !occupied.has(i + stride)) {
            throw new Error(`Missed floor at ${i} in ${level}`);
          }
          break;
        }
      }
      const playable = await createWorldSource({ kind: 'real', level, registry, config, blockTable, bgParts });
      expect(playable.spawn.mode,level).toBe('walk');
      expect(playable.markers.map(p=>p.id)).toEqual(source.markers.map(p=>p.id));
      const at = playable.spawn;
      const sx = Math.floor(at.x), sy = at.y-1, sz = Math.floor(at.z);
      const ground = playable.provider(Math.floor(sx/n),Math.floor(sy/n),Math.floor(sz/n));
      expect(ground && blockTable.isSolid(ground[(sx%n)+n*((sz%n)+n*(sy%n))]),level).toBe(true);
      flying.push(level);
    }
  }
  expect(flying.sort()).toEqual([
    'freecraft_02_ladder_01', 'freecraft_02_monster_01', 'freecraft_cornerstone_book',
    'stage01_01_debugstart', 'stage02_02_cave01', 'stage02_02_text01',
    'stage03_03_cave01', 'stage03_04_ice', 'stage04_01_hint', 'stage04_02_battle01', 'stage04_02_battle02', 'stage04_02_battle03',
  ]);
});
