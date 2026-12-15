import { describe, expect, it } from 'vitest';
import {
  blockIndex,
  ChunkStore,
  chunkCoord,
  chunkKey,
  localCoord,
} from '../src/world/chunk-store';

describe('chunk index math', () => {
  it('maps local coordinates to x-fastest indices', () => {
    const size = 4;
    expect(blockIndex(0, 0, 0, size)).toBe(0);
    expect(blockIndex(1, 0, 0, size)).toBe(1);
    expect(blockIndex(0, 0, 1, size)).toBe(4);
    expect(blockIndex(0, 1, 0, size)).toBe(16);
    expect(blockIndex(3, 3, 3, size)).toBe(63);
    expect(blockIndex(1, 2, 3, size)).toBe(1 + 3 * 4 + 2 * 16);
  });

  it('uses floor division for negative world coordinates', () => {
    const size = 16;
    expect(chunkCoord(0, size)).toBe(0);
    expect(chunkCoord(15, size)).toBe(0);
    expect(chunkCoord(16, size)).toBe(1);
    expect(chunkCoord(-1, size)).toBe(-1);
    expect(chunkCoord(-16, size)).toBe(-1);
    expect(chunkCoord(-17, size)).toBe(-2);

    expect(localCoord(0, size)).toBe(0);
    expect(localCoord(15, size)).toBe(15);
    expect(localCoord(16, size)).toBe(0);
    expect(localCoord(-1, size)).toBe(15);
    expect(localCoord(-16, size)).toBe(0);
    expect(localCoord(-17, size)).toBe(15);
  });

  it('builds unique keys per chunk coordinate', () => {
    expect(chunkKey(0, 0, 0)).not.toBe(chunkKey(0, 0, 1));
    expect(chunkKey(-1, 2, -3)).toBe('-1,2,-3');
  });
});

describe('ChunkStore', () => {
  it('stores and reads blocks across negative chunk boundaries', () => {
    const store = new ChunkStore(4);
    store.ensureChunk(-1, -1, -1);

    expect(store.getBlock(-1, -1, -1)).toBe(0);
    expect(store.setBlock(-1, -1, -1, 7)).toBe(true);
    expect(store.getBlock(-1, -1, -1)).toBe(7);

    // (-4,-4,-4) is the origin of chunk (-1,-1,-1).
    expect(store.setBlock(-4, -4, -4, 9)).toBe(true);
    expect(store.getBlock(-4, -4, -4)).toBe(9);

    // Same chunk, other corner.
    expect(store.setBlock(-1, -1, -1, 7)).toBe(false); // unchanged
  });

  it('returns air for unloaded chunks and refuses writes to them', () => {
    const store = new ChunkStore(4);
    expect(store.getBlock(100, 0, 0)).toBe(0);
    expect(store.setBlock(100, 0, 0, 1)).toBe(false);
  });

  it('does not leak writes between adjacent chunks', () => {
    const store = new ChunkStore(4);
    store.ensureChunk(0, 0, 0);
    store.ensureChunk(1, 0, 0);

    store.setBlock(3, 0, 0, 5); // last cell of chunk 0
    store.setBlock(4, 0, 0, 6); // first cell of chunk 1

    expect(store.getBlock(3, 0, 0)).toBe(5);
    expect(store.getBlock(4, 0, 0)).toBe(6);
    expect(store.chunkCount).toBe(2);
  });
});
