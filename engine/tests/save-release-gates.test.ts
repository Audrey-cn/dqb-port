import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { adventures, qaSaveOptions } from '../src/game/adventures';
import { PlaySession } from '../src/game/play';
import { SaveStore, SYSTEM_SAVE_PREFIX } from '../src/game/save';
import { readCuratedManifest } from '../vite.config';

const world = 'real:failure-test';
const payload = {
  inventory: { slots: [], overflow: [], selected: 0 },
  player: { x: 0, y: 1, z: 0, yaw: 0, pitch: 0, mode: 'walk' as const },
};
function storage() {
  const bytes = new Map<string, string>();
  let fail = false;
  return {
    bytes,
    setReadFailure: (value: boolean) => { fail = value; },
    getItem: (key: string) => { if (fail) throw new Error('disabled'); return bytes.get(key) ?? null; },
    setItem: (key: string, value: string) => { bytes.set(key, value); },
    removeItem: (key: string) => { bytes.delete(key); },
  };
}

describe('save and release isolation', () => {
  it('accepts reset and seed only for the separate QA store', () => {
    const disk = storage();
    const normal = new URLSearchParams({ slot: 'base', fresh: '1', seed: '123' });
    const qa = new URLSearchParams({ slot: 'base', qa: '1', fresh: '1', seed: '123' });
    expect(qaSaveOptions(normal)).toEqual({ reset: false, seed: null });
    expect(qaSaveOptions(qa)).toEqual({ reset: true, seed: '123' });
    const live = adventures(disk, normal).store;
    const isolated = adventures(disk, qa).store;
    expect(live.save(world, payload)).not.toBeNull();
    expect(live.saveSystem()).not.toBeNull();
    expect(isolated.readWorld(world).state).toBe('empty');
    expect(isolated.readSystem().state).toBe('empty');
    isolated.clear(world);
    isolated.clearSystem();
    expect(live.readWorld(world).state).toBe('ok');
    expect(live.readSystem().state).toBe('ok');
  });

  it('distinguishes empty, corrupt, and read-error and preserves original bytes', () => {
    const disk = storage();
    const store = new SaveStore(disk);
    expect(store.readWorld(world).state).toBe('empty');
    const key = store.keyFor(world);
    disk.setItem(key, '{ broken');
    expect(store.readWorld(world).state).toBe('corrupt');
    expect(store.save(world, payload)).toBeNull();
    expect(disk.bytes.get(key)).toBe('{ broken');
    disk.setReadFailure(true);
    expect(store.readWorld(world).state).toBe('read-error');
    expect(store.save(world, payload)).toBeNull();
    disk.setReadFailure(false);
    store.clear(world); // intentional recovery/reset, not automatic
    expect(store.save(world, payload)).not.toBeNull();
  });

  it('fails closed for the session after a transient read failure', () => {
    const disk = storage();
    const store = new SaveStore(disk);
    const original = { ...payload, player: { ...payload.player, x: 99 } };
    store.save(world, original);
    const key = store.keyFor(world);
    const before = disk.bytes.get(key);
    disk.setReadFailure(true);
    expect(store.readWorld(world).state).toBe('read-error');
    disk.setReadFailure(false);
    expect(store.save(world, payload)).toBeNull();
    expect(disk.bytes.get(key)).toBe(before);
  });

  it('does not overwrite corrupt cross-chapter records', () => {
    const disk = storage();
    const store = new SaveStore(disk);
    disk.setItem(SYSTEM_SAVE_PREFIX, '{ broken system');
    expect(store.readSystem().state).toBe('corrupt');
    expect(store.saveSystem()).toBeNull();
    expect(disk.bytes.get(SYSTEM_SAVE_PREFIX)).toBe('{ broken system');
  });

  it.each([[false, true], [true, false], [false, false], [true, true]])(
    'only announces a persisted chapter clear (system=%s world=%s)', (systemSaved, worldSaved) => {
      const toast = vi.fn();
      const state = {
        chapterDefinition: null,
        options: { chapter: 1, recipes: { freeCraftFor: () => [] }, hud: { toast, setChapterLabel: vi.fn() } },
        system: new SaveStore(storage()).saveSystem(),
        saveSystem: vi.fn(() => systemSaved),
        saveNow: vi.fn(() => worldSaved),
        chapterLabelText: () => 'Chapter 1',
      };
      const method = (PlaySession.prototype as unknown as { persistChapterClear(): void }).persistChapterClear;
      method.call(state);
      expect(state.saveNow).toHaveBeenCalledWith('chapter-clear');
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0]?.[1]).toBe(systemSaved && worldSaved ? 'good' : 'warn');
    },
  );

  it('requires a valid curated manifest for production packaging', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dqb-manifest-'));
    try {
      const file = join(dir, 'manifest.json');
      expect(() => readCuratedManifest(file)).toThrow(/invalid curated asset manifest/);
      for (const invalid of ['{', '{}', '[]', '[{"path":"unexpected"}]']) {
        writeFileSync(file, invalid);
        expect(() => readCuratedManifest(file)).toThrow(/invalid curated asset manifest/);
      }
      const valid = [{ path: 'real/table.json' }];
      writeFileSync(file, JSON.stringify(valid));
      expect(readCuratedManifest(file)).toEqual(valid);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
