import { describe, expect, it } from 'vitest';
import { detectRoom } from '../src/game/room-detector';
import { RoomTable } from '../src/game/rooms';
import { ROOM_LIMITS, realBlockTable, room, voxelSource } from './gameplay-helpers';

const blockTable = realBlockTable([
  { id: 2, name: { ja: '土' }, hp: 6 },
  { id: 80, name: { ja: '水' }, solid: false, transparent: true, fluid: true, roomObject: 80, hp: 1 },
  { id: 61, name: { ja: '温泉' }, solid: false, transparent: true, fluid: true, hp: 1, roomObject: 61 },
]);

const starter = { shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: 'test' };

const emptyRoom = room(1, 0, []);
const bedRoom = room(5, 100, [{ id: 247, count: 2 }]);
const waterRoom = room(58, 100, [
  { id: 80, count: 10, blocks: [80] },
  { id: 349, count: 1 },
]);
const hotSpringRoom = room(26, 100, [{ id: 61, count: 12, blocks: [61] }]);
const rooms = new RoomTable([emptyRoom, bedRoom, waterRoom, hotSpringRoom], ROOM_LIMITS, starter);

/** Interior 2x2x1 box at x2..3, y2, z2..3, everything else in the box solid. */
function boxSource() {
  return voxelSource(
    (x, y, z) => !(y === 2 && x >= 2 && x <= 3 && z >= 2 && z <= 3),
    { minX: 0, maxX: 5, minY: 0, maxY: 4, minZ: 0, maxZ: 5 },
  );
}

describe('stand-in room detector', () => {
  it('recognises an enclosed 2x2x1 interior as the empty room (row 1, no furniture)', () => {
    const result = detectRoom(boxSource(), blockTable, rooms, { x: 2, y: 2, z: 2 });
    expect(result.enclosed).toBe(true);
    expect(result.size).toEqual({ x: 2, y: 1, z: 2 });
    expect(result.area).toBe(4);
    expect(result.volume).toBe(4);
    expect(result.match?.room.id).toBe(1);
    expect(result.aborted).toBe(false);
  });

  it('matches a furniture requirement counted from block _RoomObject', () => {
    const source = voxelSource(
      (x, y, z) => !(y === 2 && x >= 2 && x <= 3 && z >= 2 && z <= 3),
      { minX: 0, maxX: 5, minY: 0, maxY: 4, minZ: 0, maxZ: 5 },
      (x, y, z) => (x === 2 && y === 2 && z === 2) || (x === 3 && y === 2 && z === 3) ? 80 : 0,
    );
    const result = detectRoom(source, blockTable, rooms, { x: 3, y: 2, z: 2 });
    expect(result.enclosed).toBe(true);
    expect(result.objects).toEqual([{ objectId: 80, blockIds: [80], count: 2 }]);
    // Two water blocks do not satisfy waterRoom (needs 10) or bedRoom.
    expect(result.match?.room.id).toBe(1);
    const closest = result.candidates.find((candidate) => candidate.room.id === 58);
    expect(closest?.satisfied).toBe(false);
    expect(closest?.missing.map((entry) => entry.objectId)).toEqual([80, 349]);
    expect(closest?.missing[0].have).toBe(2);
  });

  it('rejects an interior smaller than the real minimum area (4)', () => {
    const source = voxelSource(
      (x, y, z) => !(x === 2 && y === 2 && z === 2),
      { minX: 0, maxX: 4, minY: 0, maxY: 4, minZ: 0, maxZ: 4 },
    );
    const result = detectRoom(source, blockTable, rooms, { x: 2, y: 2, z: 2 });
    expect(result.enclosed).toBe(false);
    expect(result.reason).toMatch(/area 1/);
  });

  it('fails when the interior leaks into an unloaded chunk', () => {
    const source = voxelSource(
      (x, y, z) => !(
        (y === 2 && x >= 2 && x <= 3 && z >= 2 && z <= 3) ||
        (y === 2 && x === 4 && z === 2) ||
        (y === 2 && x === 5 && z === 2)
      ),
      { minX: 0, maxX: 5, minY: 0, maxY: 4, minZ: 0, maxZ: 5 },
    );
    const result = detectRoom(source, blockTable, rooms, { x: 2, y: 2, z: 2 });
    expect(result.enclosed).toBe(false);
    expect(result.aborted).toBe(true);
    expect(result.reason).toMatch(/unloaded chunk/);
  });

  it('aborts when the air volume exceeds the room width limit', () => {
    const source = voxelSource(
      (x, y, z) => !(y === 2 && x >= 1 && x <= 33 && z >= 2 && z <= 3),
      { minX: 0, maxX: 34, minY: 0, maxY: 4, minZ: 0, maxZ: 4 },
    );
    const result = detectRoom(source, blockTable, rooms, { x: 10, y: 2, z: 2 });
    expect(result.enclosed).toBe(false);
    expect(result.aborted).toBe(true);
    expect(result.reason).toMatch(/width limit/);
  });

  it('satisfies the hot-spring requirement with block 61 placed inside', () => {
    const source = voxelSource(
      (x, y, z) => !(y === 2 && x >= 2 && x <= 3 && z >= 2 && z <= 3),
      { minX: 0, maxX: 5, minY: 0, maxY: 4, minZ: 0, maxZ: 5 },
      (x, y, z) => (y === 2 && x >= 2 && x <= 3 && z >= 2 && z <= 3) ? 61 : 0,
    );
    const result = detectRoom(source, blockTable, rooms, { x: 2, y: 3, z: 2 });
    expect(result.objects[0]).toMatchObject({ objectId: 61, count: 4 });
    expect(result.match?.room.id).not.toBe(26); // only 4 of 12 required
    expect(result.match?.room.id).toBe(1);
    const hot = result.candidates.find((candidate) => candidate.room.id === 26);
    expect(hot?.missing[0]).toMatchObject({ objectId: 61, required: 12, have: 4, blockRepresentable: true });
  });
});

describe('room table matcher', () => {
  it('prefers the highest-score satisfied room', () => {
    const custom = new RoomTable(
      [room(1, 0), room(58, 100, [{ id: 80, count: 2 }]), room(26, 200, [])],
      ROOM_LIMITS,
      starter,
    );
    const counts = new Map([[80, 5]]);
    const matches = custom.match(counts);
    expect(matches[0].room.id).toBe(26);
    expect(matches[0].satisfied).toBe(true);
    expect(matches[1].room.id).toBe(58);
    expect(matches[1].satisfied).toBe(true);
  });
});
