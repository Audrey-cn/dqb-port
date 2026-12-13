import { describe, expect, it } from 'vitest';
import { providerWithEdits } from '../src/game/edit-provider';
import { blockIndex } from '../src/world/chunk-store';
import { EditJournal, SAVE_VERSION, SaveStore } from '../src/game/save';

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

describe('versioned save (localStorage schema v1)', () => {
  it('round-trips edits, inventory and player state', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    const payload = store.save('real:test', {
      edits: [[1, 2, 3, 0], [4, 5, 6, 2]],
      inventory,
      player,
    });
    expect(payload?.version).toBe(SAVE_VERSION);

    const loaded = store.load('real:test');
    expect(loaded).not.toBeNull();
    expect(loaded?.edits).toEqual([[1, 2, 3, 0], [4, 5, 6, 2]]);
    expect(loaded?.inventory).toEqual(inventory);
    expect(loaded?.player).toEqual(player);
    expect(loaded?.world).toBe('real:test');
  });

  it('returns null for a wrong world, wrong version or corrupt JSON', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.save('real:a', { edits: [], inventory, player });
    expect(store.load('real:b')).toBeNull();

    const key = store.keyFor('real:a');
    const parsed = JSON.parse(storage.getItem(key) ?? '{}');
    parsed.version = 99;
    storage.setItem(key, JSON.stringify(parsed));
    expect(store.load('real:a')).toBeNull();

    storage.setItem(key, '{ not json');
    expect(store.load('real:a')).toBeNull();
  });

  it('clear() removes only that world save', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.save('island', { edits: [], inventory, player });
    store.save('real:a', { edits: [], inventory, player });
    store.clear('island');
    expect(store.load('island')).toBeNull();
    expect(store.load('real:a')).not.toBeNull();
  });

  it('survives missing storage (private mode / disabled localStorage)', () => {
    const store = new SaveStore(null);
    expect(store.load('x')).toBeNull();
    expect(store.save('x', { edits: [], inventory, player })).toBeNull();
    expect(() => store.clear('x')).not.toThrow();
  });

  it('round-trips wave-4 state: quests, crafted counters, HP and dead monsters', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    store.save('real:stage01_01_refugees01', {
      edits: [],
      inventory,
      player,
      quests: { 1: 'completed', 2: 'ready', 3: 'active' },
      crafted: [[4, 1], [25, 2]],
      playerHp: 31,
      deadMonsters: ['16,1,12:815'],
      parts: [[69, 3, 4, 5, 1], [78, 6, 7, 8, 2]],
    });
    const loaded = store.load('real:stage01_01_refugees01');
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.quests).toEqual({ 1: 'completed', 2: 'ready', 3: 'active' });
    expect(loaded?.crafted).toEqual([[4, 1], [25, 2]]);
    expect(loaded?.playerHp).toBe(31);
    expect(loaded?.deadMonsters).toEqual(['16,1,12:815']);
    expect(loaded?.parts).toEqual([[69, 3, 4, 5, 1], [78, 6, 7, 8, 2]]);
  });

  it('loads a v1 save (wave 3) with empty wave-4 defaults', () => {
    const storage = memoryStorage();
    const store = new SaveStore(storage);
    const v1 = {
      version: 1,
      world: 'real:legacy',
      savedAt: 1,
      edits: [[1, 2, 3, 0]],
      inventory,
      player,
    };
    storage.setItem('dqb.save.v1:real:legacy', JSON.stringify(v1));
    const loaded = store.load('real:legacy');
    expect(loaded).not.toBeNull();
    expect(loaded?.version).toBe(SAVE_VERSION);
    expect(loaded?.quests).toEqual({});
    expect(loaded?.crafted).toEqual([]);
    expect(loaded?.playerHp).toBe(0);
    expect(loaded?.deadMonsters).toEqual([]);
    expect(loaded?.edits).toEqual([[1, 2, 3, 0]]);
  });
});

describe('edit journal + provider replay', () => {
  it('records the latest value per cell and serializes compact tuples', () => {
    const journal = new EditJournal();
    journal.record(1, 2, 3, 0);
    journal.record(1, 2, 3, 2);
    journal.record(-1, 0, 5, 80);
    expect(journal.size).toBe(2);
    expect(journal.get(1, 2, 3)).toBe(2);
    expect(journal.serialize()).toEqual([[1, 2, 3, 2], [-1, 0, 5, 80]]);
  });

  it('applies saved edits inside the provider for every chunk', () => {
    const size = 4;
    const base = () => new Uint16Array(size * size * size);
    const journal = new EditJournal();
    journal.load([[1, 0, 2, 80], [5, 6, 7, 2]]);
    const provider = providerWithEdits(base, journal, size);
    const chunk = provider(0, 0, 0);
    if (chunk === null) throw new Error('provider returned null');
    expect(chunk[blockIndex(1, 0, 2, size)]).toBe(80);
    expect(chunk[blockIndex(1, 2, 3, size)]).toBe(0); // local coords of the other-chunk edit

    const other = provider(1, 1, 1);
    if (other === null) throw new Error('provider returned null');
    expect(other[blockIndex(1, 2, 3, size)]).toBe(2);
  });
});
