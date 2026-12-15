import { describe, expect, it } from 'vitest';
import {
  DQBWORLD_HEADER_BYTES,
  dqbWorldIndex,
  parseDqbWorld,
} from '../src/assets/world-format';

function build(
  magic: string,
  version: number,
  chunkSize: number,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  blocks: number[],
): ArrayBuffer {
  const dataBytes = blocks.length * 2;
  const buffer = new ArrayBuffer(DQBWORLD_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  view.setUint8(0, magic.charCodeAt(0));
  view.setUint8(1, magic.charCodeAt(1));
  view.setUint8(2, magic.charCodeAt(2));
  view.setUint8(3, magic.charCodeAt(3));
  view.setUint16(4, version, true);
  view.setUint16(6, chunkSize, true);
  view.setUint16(8, sizeX, true);
  view.setUint16(10, sizeY, true);
  view.setUint16(12, sizeZ, true);
  view.setUint32(14, dataBytes, true);
  view.setUint16(18, 0, true);
  for (let i = 0; i < blocks.length; i++) {
    view.setUint16(DQBWORLD_HEADER_BYTES + i * 2, blocks[i], true);
  }
  return buffer;
}

describe('DQBW fixture format', () => {
  it('parses a valid 2x1x1 world', () => {
    const world = parseDqbWorld(build('DQBW', 1, 16, 2, 1, 1, [7, 9]));
    expect(world.version).toBe(1);
    expect(world.chunkSize).toBe(16);
    expect(world.sizeX).toBe(2);
    expect(world.sizeY).toBe(1);
    expect(world.sizeZ).toBe(1);
    expect(Array.from(world.blocks)).toEqual([7, 9]);
    expect(dqbWorldIndex(0, 0, 0, 2, 1)).toBe(0);
    expect(dqbWorldIndex(1, 0, 0, 2, 1)).toBe(1);
  });

  it('rejects bad magic, version, sizes and truncation', () => {
    expect(() => parseDqbWorld(build('NOPE', 1, 16, 1, 1, 1, [1]))).toThrow(/bad magic/);
    expect(() => parseDqbWorld(build('DQBW', 2, 16, 1, 1, 1, [1]))).toThrow(/version/);
    expect(() => parseDqbWorld(build('DQBW', 1, 16, 0, 1, 1, []))).toThrow(/dimensions/);
    expect(() => parseDqbWorld(new ArrayBuffer(4))).toThrow(/too short/);

    // Declares 2 blocks but only carries 1.
    const truncated = build('DQBW', 1, 16, 2, 1, 1, [1]);
    expect(() => parseDqbWorld(truncated)).toThrow(/dataBytes/);
  });
});
