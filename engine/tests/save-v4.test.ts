import { describe, expect, it } from 'vitest';
import {
  SAVE_CHUNK_SIZE,
  SAVE_VERSION,
  SYSTEM_SAVE_PREFIX,
  SaveStore,
  base64ToBytes,
  bytesToBase64,
  chunkPageKey,
  editsFromPages,
  groupEditsByChunk,
  migrateV3ToV4,
  packPage,
  unpackPage,
  type EditTuple,
} from '../src/game/save';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => map,
  };
}

const inventory = {
  slots: [{ item: 1001, count: 44 }, null, null, null, null, null, null, null, null],
  overflow: [{ item: 3000, count: 2 }],
  selected: 0,
};

const player = { x: 1.5, y: 2, z: 3.5, yaw: 0.2, pitch: -0.1, mode: 'walk' as const };

function randomEdits(): EditTuple[] {
  const edits: EditTuple[] = [];
  // Cells around chunk borders (negative coordinates included) + tall cells.
  for (const x of [-33, -32, -1, 0, 31, 32, 63]) {
    for (const z of [-32, 0, 31, 32]) {
      edits.push([x, (x + 40) % 40, z, (Math.abs(x) + Math.abs(z)) % 256]);
    }
  }
  edits.push([0, 300, 0, 5], [0, 0, 0, 0], [31, 31, 31, 255]);
  return edits;
}

describe('save v4 chunk page codec', () => {
  it('round-trips base64 for arbitrary byte counts', () => {
    for (let n = 0; n <= 12; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256);
      expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    }
    expect(() => base64ToBytes('a')).toThrow();
  });

  it('packs cells with delta varints and decodes them back', () => {
    const cells = [
      { x: 1, y: 4, z: 2, id: 7 },
      { x: 1, y: 4, z: 3, id: 8 },
      { x: 2, y: 300, z: 0, id: 255 },
    ];
    const encoded = packPage(cells);
    expect(encoded.length).toBeGreaterThan(0);
    expect(unpackPage('0,0', encoded)).toEqual([
      [1, 4, 2, 7], [1, 4, 3, 8], [2, 300, 0, 255],
    ]);
    // The packed form is smaller than the JSON tuple form for this page.
    expect(encoded.length).toBeLessThan(JSON.stringify(cells).length);
  });

  it('groups edits into 32x32 pages keyed by floor(x/32), floor(z/32)', () => {
    const edits = randomEdits();
    const pages = groupEditsByChunk(edits);
    expect(Object.keys(pages).length).toBeGreaterThan(1);
    expect(pages[chunkPageKey(-1, 0)]).toBeDefined();
    expect(pages[chunkPageKey(0, 0)]).toBeDefined();
    expect(pages[chunkPageKey(32, 0)]).toBeDefined();
    expect(editsFromPages(pages).sort()).toEqual([...edits].sort());
  });

  it('keeps y absolute and x/z local in a page', () => {
    const edits: EditTuple[] = [[-1, 9, -1, 4], [-32, 10, -32, 4], [-33, 11, -1, 4]];
    const pages = groupEditsByChunk(edits);
    expect(unpackPage('-1,-1', pages['-1,-1'])).toEqual([[-1, 9, -1, 4], [-32, 10, -32, 4]]);
    expect(unpackPage('-2,-1', pages['-2,-1'])).toEqual([[-33, 11, -1, 4]]);
  });

  it('rejects corrupted pages and out-of-range coordinates', () => {
    expect(() => unpackPage('0,0', '!!!!')).toThrow();
    expect(() => unpackPage('bad-key', packPage([]))).toThrow();
    expect(() => packPage([{ x: 32, y: 0, z: 0, id: 1 }])).toThrow();
    expect(() => packPage([{ x: 0, y: -1, z: 0, id: 1 }])).toThrow();
    expect(() => packPage([{ x: 0, y: 0, z: 0, id: 256 }])).toThrow();
  });
});

describe('save v4 container', () => {
  it('round-trips pages, chapter, flags, time and parts', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    const edits = randomEdits();
    const payload = store.save('real:stage02_01_startpoint', {
      edits,
      inventory,
      player,
      chapter: 2,
      quests: { 46: 'active', 47: 'completed' },
      crafted: [[4, 3]],
      playerHp: 41,
      gameFlags: [1, 9],
      deadMonsters: ['1,2,3:815'],
      parts: [[69, 2, 3, 4, 1]],
      time: { day: 2, fraction: 0.25 },
    });
    expect(payload).not.toBeNull();
    expect(payload?.version).toBe(SAVE_VERSION);
    expect(payload?.chunkSize).toBe(SAVE_CHUNK_SIZE);
    expect(Object.keys(payload?.pages ?? {}).length).toBeGreaterThan(1);

    const loaded = store.load('real:stage02_01_startpoint');
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.chapter).toBe(2);
    expect(loaded?.edits.sort()).toEqual([...edits].sort());
    expect(loaded?.gameFlags).toEqual([1, 9]);
    expect(loaded?.time).toEqual({ day: 2, fraction: 0.25 });
    expect(loaded?.parts).toEqual([[69, 2, 3, 4, 1]]);
    expect(loaded?.quests).toEqual({ 46: 'active', 47: 'completed' });
    // The stored JSON has pages, not a duplicated flat edit list.
    const raw = storage.getItem(store.keyFor('real:stage02_01_startpoint')) ?? '';
    expect(raw).toContain('"pages"');
    expect(raw).not.toContain('"edits"');
  });

  it('loads an empty save with default chapter/time/flags', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.save('real:x', { edits: [], inventory, player });
    const loaded = store.load('real:x');
    expect(loaded?.pages).toEqual({});
    expect(loaded?.edits).toEqual([]);
    expect(loaded?.chapter).toBe(0);
    expect(loaded?.gameFlags).toEqual([]);
    expect(loaded?.time).toEqual({ day: 0, fraction: 0 });
  });

  it('rejects a corrupted v4 page instead of dropping edits silently', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.save('real:corrupt', { edits: [[1, 2, 3, 4]], inventory, player });
    const key = store.keyFor('real:corrupt');
    const parsed = JSON.parse(storage.getItem(key) ?? '{}');
    parsed.pages['0,0'] = 'not-base64!!';
    storage.setItem(key, JSON.stringify(parsed));
    expect(store.load('real:corrupt')).toBeNull();
  });
});

describe('v3 -> v4 migration', () => {
  it('preserves edits/inventory/player/quests/hp/parts in chunk pages', () => {
    const v3 = {
      version: 3,
      world: 'real:stage01_01_refugees01',
      savedAt: 77,
      edits: [[1, 2, 3, 0], [32, 5, -1, 80], [33, 5, 0, 2]],
      inventory,
      player,
      quests: { 1: 'completed' },
      crafted: [[4, 1]],
      playerHp: 33,
      deadMonsters: ['1,1,1:815'],
      parts: [[69, 1, 2, 3, 0]],
    };
    const migrated = migrateV3ToV4(v3, 'real:stage01_01_refugees01');
    expect(migrated).not.toBeNull();
    expect(migrated?.version).toBe(SAVE_VERSION);
    expect(migrated?.chapter).toBe(0); // v3 had no chapter field
    expect(migrated?.edits).toEqual([[1, 2, 3, 0], [32, 5, -1, 80], [33, 5, 0, 2]]);
    expect(migrated?.quests).toEqual({ 1: 'completed' });
    expect(migrated?.playerHp).toBe(33);
    expect(migrated?.parts).toEqual([[69, 1, 2, 3, 0]]);
    expect(Object.keys(migrated?.pages ?? {}).length).toBe(3);
  });

  it('load() migrates a v3 key and writes the v4 container', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    storage.setItem('dqb.save.v3:real:legacy3', JSON.stringify({
      version: 3,
      world: 'real:legacy3',
      edits: [[4, 5, 6, 2]],
      inventory,
      player,
    }));
    const loaded = store.load('real:legacy3');
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.edits).toEqual([[4, 5, 6, 2]]);
    expect(storage.getItem('dqb.save.v4:real:legacy3')).not.toBeNull();
    // Legacy key is left intact as a read-only backup.
    expect(storage.getItem('dqb.save.v3:real:legacy3')).not.toBeNull();
  });

  it('rejects v3 records for another world or with bad edits', () => {
    expect(migrateV3ToV4({ ...{}, version: 3, world: 'real:a', edits: [], inventory, player }, 'real:b')).toBeNull();
    expect(migrateV3ToV4({
      version: 3, world: 'real:a', inventory, player, edits: [[1, 2, 3, 999]],
    }, 'real:a')).toBeNull();
  });
});

describe('system save layer', () => {
  it('round-trips chapter clears, flags and histories', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    const saved = store.saveSystem({
      chaptersCleared: [1],
      systemFlags: [5],
      tipsHistory: [3, 52],
      yarikomi: { '1': [1, 2] },
      freeCraftRecipes: [10],
      roomRecipes: [7],
    });
    expect(saved?.chaptersCleared).toEqual([1]);
    const loaded = store.loadSystem();
    expect(loaded?.systemFlags).toEqual([5]);
    expect(loaded?.tipsHistory).toEqual([3, 52]);
    expect(loaded?.yarikomi).toEqual({ '1': [1, 2] });
    expect(storage.getItem(SYSTEM_SAVE_PREFIX)).not.toBeNull();
  });

  it('merges a partial save over the current system state', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.saveSystem({ tipsHistory: [1], chaptersCleared: [1] });
    store.saveSystem({ chaptersCleared: [1, 2] });
    const loaded = store.loadSystem();
    expect(loaded?.tipsHistory).toEqual([1]);
    expect(loaded?.chaptersCleared).toEqual([1, 2]);
  });

  it('clearSystem removes only the system layer', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.saveSystem({ chaptersCleared: [1] });
    store.save('real:w', { edits: [], inventory, player });
    store.clearSystem();
    expect(store.loadSystem()).toBeNull();
    expect(store.load('real:w')).not.toBeNull();
  });
});

describe('W10 opening-video seen map', () => {
  it('remembers each video id independently', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    expect(store.openingSeen('https://cdn/opening.mp4')).toBe(false);
    store.markOpeningSeen('https://cdn/opening.mp4');
    expect(store.openingSeen('https://cdn/opening.mp4')).toBe(true);
    expect(store.openingSeen('https://cdn/other.mp4')).toBe(false);
  });

  it('survives clearSystem (?fresh=1) and a new SaveStore instance', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.markOpeningSeen('opening-a');
    store.clearSystem();
    expect(new SaveStore(storage).openingSeen('opening-a')).toBe(true);
  });

  it('fails closed (not seen) when storage is corrupt or absent', () => {
    expect(new SaveStore(null).openingSeen('x')).toBe(false);
    const storage = memoryStorage();
    storage.setItem('dqb.engine.opening.v1', '{not json');
    expect(new SaveStore(storage).openingSeen('x')).toBe(false);
  });
});
