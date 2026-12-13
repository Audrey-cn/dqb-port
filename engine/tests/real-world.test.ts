import { describe, expect, it } from 'vitest';
import {
  DIORAMA_HEADER_BYTES,
  DIORAMA_RECORD_BYTES,
  dioramaIndex,
  looksLikeDiorama,
  parseDioramaWorld,
  parseWorldFile,
} from '../src/assets/world-format';

interface RealOptions {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  groundHeight?: number;
  hasFluid?: number;
  npcs?: { x: number; y: number; z: number; dir: number; id: number }[];
  monsters?: { x: number; y: number; z: number; dir: number; id: number }[];
  bgParts?: { x: number; y: number; z: number; dir: number; id: number }[];
  cells: number[];
}

function buildReal(options: RealOptions): ArrayBuffer {
  const { sizeX, sizeY, sizeZ, cells } = options;
  const npcs = options.npcs ?? [];
  const monsters = options.monsters ?? [];
  const bgParts = options.bgParts ?? [];
  const nCells = sizeX * sizeY * sizeZ;
  if (cells.length !== nCells) throw new Error(`test cells ${cells.length} != ${nCells}`);

  const buffer = new ArrayBuffer(
    DIORAMA_HEADER_BYTES + nCells + DIORAMA_RECORD_BYTES * (npcs.length + monsters.length + bgParts.length),
  );
  const view = new DataView(buffer);
  view.setUint8(0, 'D'.charCodeAt(0));
  view.setUint8(1, 'Q'.charCodeAt(0));
  view.setUint8(2, 'B'.charCodeAt(0));
  view.setUint8(3, 'W'.charCodeAt(0));
  view.setUint16(4, 1, true);
  view.setUint16(6, sizeX, true);
  view.setUint16(8, sizeY, true);
  view.setUint16(10, sizeZ, true);
  view.setUint16(12, options.groundHeight ?? 0, true);
  // indestructible box: all zero
  view.setUint8(20, options.hasFluid ?? 0);
  view.setUint8(21, 0);
  view.setUint16(22, npcs.length, true);
  view.setUint16(24, monsters.length, true);
  view.setUint16(26, bgParts.length, true);
  view.setUint32(28, nCells, true);

  const cellsAt = DIORAMA_HEADER_BYTES;
  for (let i = 0; i < nCells; i++) view.setUint8(cellsAt + i, cells[i]);

  let offset = cellsAt + nCells;
  for (const records of [npcs, monsters, bgParts]) {
    for (const record of records) {
      view.setUint8(offset, record.x);
      view.setUint8(offset + 1, record.y);
      view.setUint8(offset + 2, record.z);
      view.setUint8(offset + 3, record.dir);
      view.setUint16(offset + 4, record.id, true);
      view.setUint16(offset + 6, 0, true);
      offset += DIORAMA_RECORD_BYTES;
    }
  }
  return buffer;
}

function buildFixture(): ArrayBuffer {
  const size = 2;
  const blocks = 8;
  const buffer = new ArrayBuffer(20 + size * size * size * 2);
  const view = new DataView(buffer);
  view.setUint8(0, 'D'.charCodeAt(0));
  view.setUint8(1, 'Q'.charCodeAt(0));
  view.setUint8(2, 'B'.charCodeAt(0));
  view.setUint8(3, 'W'.charCodeAt(0));
  view.setUint16(4, 1, true);
  view.setUint16(6, size, true); // chunkSize
  view.setUint16(8, size, true);
  view.setUint16(10, size, true);
  view.setUint16(12, size, true);
  view.setUint32(14, blocks * 2, true);
  view.setUint16(18, 0, true);
  for (let i = 0; i < blocks; i++) view.setUint16(20 + i * 2, i + 1, true);
  return buffer;
}

function tinyLevel(): ArrayBuffer {
  const sizeX = 5;
  const sizeY = 3;
  const sizeZ = 5;
  const cells = new Array(sizeX * sizeY * sizeZ).fill(0);
  const at = (x: number, y: number, z: number): number => dioramaIndex(x, y, z, sizeX, sizeZ);
  for (let z = 0; z < sizeZ; z++) for (let x = 0; x < sizeX; x++) cells[at(x, 0, z)] = 3;
  cells[at(0, 1, 2)] = 8;
  cells[at(0, 2, 2)] = 8;
  return buildReal({
    sizeX,
    sizeY,
    sizeZ,
    cells,
    npcs: [{ x: 1, y: 1, z: 2, dir: 1, id: 28 }],
    monsters: [{ x: 3, y: 1, z: 3, dir: 2, id: 7 }],
  });
}

describe('real DQBW v1 diorama parser', () => {
  it('parses the 32-byte header, cells and 8-byte spawn records', () => {
    const buffer = tinyLevel();
    const diorama = parseDioramaWorld(buffer);

    expect(diorama.sizeX).toBe(5);
    expect(diorama.sizeY).toBe(3);
    expect(diorama.sizeZ).toBe(5);
    expect(diorama.groundHeight).toBe(0);
    expect(diorama.hasFluid).toBe(0);
    expect(diorama.nCells).toBe(75);
    expect(diorama.cells.length).toBe(75);
    expect(diorama.cells[dioramaIndex(1, 0, 2, 5, 5)]).toBe(3);
    expect(diorama.cells[dioramaIndex(0, 1, 2, 5, 5)]).toBe(8);

    expect(diorama.npcs).toEqual([{ x: 1, y: 1, z: 2, dir: 1, id: 28 }]);
    expect(diorama.monsters).toEqual([{ x: 3, y: 1, z: 3, dir: 2, id: 7 }]);
    expect(diorama.bgParts).toEqual([]);
    expect(diorama.reserved).toBe(0);
    expect(diorama.indestructible.min).toEqual([0, 0, 0]);
  });

  it('dispatches real vs fixture by header shape', () => {
    expect(looksLikeDiorama(tinyLevel())).toBe(true);
    expect(looksLikeDiorama(buildFixture())).toBe(false);

    const real = parseWorldFile(tinyLevel());
    expect(real.format).toBe('real');
    if (real.format === 'real') expect(real.diorama.sizeX).toBe(5);

    const fixture = parseWorldFile(buildFixture());
    expect(fixture.format).toBe('fixture');
    if (fixture.format === 'fixture') expect(fixture.world.chunkSize).toBe(2);
  });

  it('rejects an inconsistent nCells or a truncated record region', () => {
    const badCount = new ArrayBuffer(32 + 8);
    const view = new DataView(badCount);
    view.setUint8(0, 'D'.charCodeAt(0));
    view.setUint8(1, 'Q'.charCodeAt(0));
    view.setUint8(2, 'B'.charCodeAt(0));
    view.setUint8(3, 'W'.charCodeAt(0));
    view.setUint16(4, 1, true);
    view.setUint16(6, 2, true);
    view.setUint16(8, 2, true);
    view.setUint16(10, 2, true);
    view.setUint32(28, 7, true); // should be 8
    expect(() => parseDioramaWorld(badCount)).toThrow(/nCells/);

    const truncated = new ArrayBuffer(32 + 75 + 8); // declares 2 records
    new Uint8Array(truncated).set(new Uint8Array(tinyLevel()).subarray(0, 32));
    const tview = new DataView(truncated);
    tview.setUint16(22, 2, true);
    expect(() => parseDioramaWorld(truncated)).toThrow(/truncated/);
  });
});
