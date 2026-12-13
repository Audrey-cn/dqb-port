import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/assets/world-format';
import type { AssetRegistry } from '../src/assets/registry';
import { parseConfig } from '../src/core/config';
import { parseBgPartTable } from '../src/game/bgparts';
import { bgPartFootprint } from '../src/game/bgpart-geometry';
import { supportError, type SupportCell } from '../src/game/harvest';
import { SaveStore } from '../src/game/save';
import { islandKey } from '../src/game/journey';
import { parseStageTable } from '../src/game/stages';
import { parseBlockTable } from '../src/world/blocks';
import { createWorldSource, type WorldSource } from '../src/world/sources';

const root = 'public/assets/real/';
const read = (file: string) => JSON.parse(readFileSync(root + file + '.json', 'utf8'));
const table = (name: string) => read('tables/' + name);
const registry = {
  async table(name: string) { return table(name); },
  async world(id: string) {
    const buf = readFileSync(root + 'world/' + id.slice(6) + '.blocks.bin');
    return parseWorldFile(Uint8Array.from(buf).buffer);
  },
} as unknown as AssetRegistry;

it('remembers the island terrain revision without upgrading existing edit journals', () => {
  const values = new Map<string, string>();
  const store = new SaveStore({
    getItem: k => values.get(k) ?? null, setItem: (k, v) => { values.set(k, v); }, removeItem: k => { values.delete(k); },
  });
  for (const old of [true, false]) {
    const key = islandKey(1, old ? 1 : 16);
    store.save(key, {
      edits: [[1, 2, 3, 0]], inventory: {slots: [], overflow: [], selected: 0},
      player: {x: 1.5, y: 2, z: 3.5, yaw: 0, pitch: 0, mode: 'walk'},
      journey: {seenItems: [], harvested: ['2,3,4'], townScore: 0, claimed: [], gates: [],
        ...(!old ? {islandStamps: true} : {})},
    });
    const restored = store.load(key);
    expect(restored?.journey?.islandStamps).toBe(old ? undefined : true);
    expect(restored?.edits).toEqual([[1, 2, 3, 0]]);
    expect(restored?.journey?.harvested).toEqual(['2,3,4']);
  }
});

describe.skipIf(!existsSync(root + 'tables/stages_all.json'))('assembled island landmarks', () => {
  it('gates the original surface-only subset by stage and retains only the original fixed turn', () => {
    const raw = '../pipeline/out/data/gop/DioramaAsset.json';
    if (!existsSync(raw)) return;
    const byStage = parseStageTable(table('stages_all'));
    const ids = new Set(table('dioramas').placements.map((p: {dioramaId: number}) => p.dioramaId));
    const rows = JSON.parse(readFileSync(raw, 'utf8')).assetList.filter((r: {_key: number}) => ids.has(r._key));
    expect(rows).toHaveLength(41);
    const fixed = [];
    for (const row of rows) {
      const placement = byStage.get(row._Stage)?.dioramas.find(d => d.id === row._key);
      expect(placement?.levelArea).toBe(row._LevelArea);
      expect([row._Underground, row._Cave, row._NecessaryGrid]).toEqual([0, 0, 0]);
      if (row._FixedDir >= 0) fixed.push([row._key, row._FixedDir]);
    }
    expect(fixed).toEqual([[897, 2]]);
  });

  it.each([1, 2, 3, 4, 5])('stage %i checks the streamed voxels, part footprints, supports and spawn', async stage => {
    const bgParts = parseBgPartTable(read('bgp/index'));
    const config = parseConfig(table('config'));
    const blockTable = parseBlockTable(table('blocks'));
    const n = config.chunkSize;
    const islandDioramas = parseStageTable(table('stages_all')).get(stage)!.dioramas;
    const load = (scale: number, islandStamps: boolean) => createWorldSource({
      kind: 'island', registry, level: null, blockTable, config, stage, scale, islandDioramas, islandStamps, bgParts,
    });
    const old = await load(16, false);
    expect(old.markers).toEqual([]);
    expect(old.debugStamps).toHaveLength([5, 5, 13, 10, 39][stage - 1]);
    const levels = new Map(islandDioramas.map(d => [d.id, d.levelArea]));
    const stamps = table('dioramas').placements.filter((p: {dioramaId: number}) => levels.has(p.dioramaId));
    for (const scale of [1, 2, 4, 8, 16]) {
      const world: WorldSource = await load(scale, true);
      if (scale === 16) {
        expect(world.debugStamps).toHaveLength([1, 0, 11, 4, 25][stage - 1]);
        expect(world.markers).toHaveLength([33, 0, 3, 56, 157][stage - 1]);
        // Derive the complete candidate set from the unrotated DQBW files.
        const possible = new Set<string>();
        for (const [i, p] of stamps.entries()) {
          const center = world.debugStamps![i];
          const raw = await registry.world('world:' + p.level);
          assert(raw.format === 'real');
          const { sizeX, sizeZ, groundHeight, bgParts: records } = raw.diorama;
          const reverse = p.dioramaId === 897;
          for (const r of records) {
            const x = center.x - Math.floor(sizeX / 2) + (reverse ? sizeX - 1 - r.x : r.x);
            const y = center.y - 1 - groundHeight + r.y;
            const z = center.z - Math.floor(sizeZ / 2) + (reverse ? sizeZ - 1 - r.z : r.z);
            possible.add([x,y,z,r.id,reverse ? (r.dir + 2) & 3 : r.dir].join(','));
          }
        }
        for (const m of world.markers) assert(possible.delete([m.x,m.y,m.z,m.id,m.dir].join(',')));
      }
      const chunks = new Map<string, Uint16Array | null>();
      const block = (x: number, y: number, z: number) => {
        const a = Math.floor(x/n), b = Math.floor(y/n), c = Math.floor(z/n);
        const key = [a,b,c].join(',');
        if (!chunks.has(key)) chunks.set(key, world.provider(a,b,c));
        return chunks.get(key)?.[x%n + n*(z%n + n*(y%n))] ?? 0;
      };
      const occupied = new Map<string, SupportCell>();
      const cell = (x: number, y: number, z: number) => {
        const target = blockTable.get(block(x, y, z));
        return occupied.get([x,y,z].join(',')) ?? (target && !target.fluid ? { x, y, z, dir: 0, target } : null);
      };
      const mask = world.seaSurface!;
      for (const marker of world.markers) {
        const part = bgParts.get(marker.id)!;
        assert.equal(marker.kind, 'bgpart');
        assert.equal(supportError(part, marker, marker.dir, cell), null);
        for (const { x, y, z } of bgPartFootprint(marker, part.cell, marker.dir).cells) {
          assert.equal(mask.mask[Math.floor(x/scale) + Math.floor(z/scale)*mask.cellsX], 0);
          assert.equal(block(x, y, z), 0);
          const key = [x,y,z].join(',');
          assert(!occupied.has(key));
          occupied.set(key, { ...marker, target: part });
        }
      }
      const {x, y, z} = world.spawn;
      expect(world.spawn.mode).toBe('walk');
      for (const h of [y, y+1]) expect(occupied.has([Math.floor(x),h,Math.floor(z)].join(','))).toBe(false);
    }
  });
});
