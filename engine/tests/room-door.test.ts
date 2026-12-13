import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAMP_BLOCK_ID,
  ROOM_TRANSPARENT,
  detectDoorRoom,
  isRoomTransparent,
  resolveDoorSeed,
  roomColumnIsWallLike,
  type DoorSeed,
  type RoomFootprint,
  type VoxelSource,
} from '../src/game/room-detector';
import { parseBlockTable } from '../src/world/blocks';
import { parseRoomParts } from '../src/game/room-parts';
import { parseRoomTable, RoomTable, type RoomLimits } from '../src/game/rooms';
import { room } from './gameplay-helpers';

const LIMITS: RoomLimits = { minWidth: 1, maxWidth: 32, minArea: 4, maxArea: 100, source: 'test' };
const EMPTY_ROOM = room(1, 0, []);

interface RoomOptions {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  /** Interior cells excluded (solid holes) for L-shapes. */
  holes?: readonly `${number},${number}`[];
  lampAt?: { x: number; y: number; z: number } | null;
  wallId?: number;
  missingPillar?: boolean;
}

function buildRoom(options: RoomOptions): VoxelSource {
  const wall = options.wallId ?? 2;
  const holes = new Set(options.holes ?? []);
  const interior = (x: number, z: number): boolean =>
    x >= options.minX && x <= options.maxX && z >= options.minZ && z <= options.maxZ && !holes.has(`${x},${z}`);
  const getBlock = (x: number, y: number, z: number): number => {
    if (y === 0 || y === 3) return wall;
    if (y !== 1 && y !== 2) return 0;
    if (interior(x, z)) {
      const lamp = options.lampAt;
      if (lamp !== null && lamp !== undefined && x === lamp.x && y === lamp.y && z === lamp.z) return DEFAULT_LAMP_BLOCK_ID;
      return 0;
    }
    if (options.missingPillar === true && x === options.minX - 1 && z === options.minZ - 1) return 0;
    return wall;
  };
  return { getBlock, isLoaded: () => true };
}

const DOOR: DoorSeed = { x: 0, y: 1, z: 1, dir: 1, width: 1 };

const PART_TABLE = {
  get: () => undefined,
  isLight: () => false,
  door: () => false,
  roomObject: () => 0,
  count: 0,
} as unknown as import('../src/game/room-parts').RoomPartTable;

describe('real door-seeded room algorithm', () => {
  it('recognizes a door-seeded 2x2 room when a light is present', () => {
    const source = buildRoom({ minX: 1, minZ: 1, maxX: 2, maxZ: 2, lampAt: { x: 1, y: 2, z: 1 } });
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const result = detectDoorRoom(source, blockTable(), DOOR, {
      rooms: table, parts: PART_TABLE, lampBlockId: DEFAULT_LAMP_BLOCK_ID,
    }, 1);
    expect(result.ok).toBe(true);
    expect(result.size).toEqual({ x: 2, z: 2 });
    expect(result.area).toBe(4);
    expect(result.match?.room.id).toBe(1);
    expect(result.light).toBe(true);
    expect(result.footprint?.doorY).toBe(1);
  });

  it('fails when there is no light (strict spec)', () => {
    const source = buildRoom({ minX: 1, minZ: 1, maxX: 2, maxZ: 2 });
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const result = detectDoorRoom(source, blockTable(), DOOR, {
      rooms: table, parts: PART_TABLE, lampBlockId: DEFAULT_LAMP_BLOCK_ID, lightApproximation: false,
    }, 1);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no light/);
  });

  it('uses the transparent set for walls: 252/253 are walls, 255 is open', () => {
    expect(isRoomTransparent(0)).toBe(true);
    expect(isRoomTransparent(18)).toBe(true);
    expect(isRoomTransparent(255)).toBe(true);
    expect(isRoomTransparent(252)).toBe(false);
    expect(isRoomTransparent(253)).toBe(false);
    expect([...ROOM_TRANSPARENT].sort((a, b) => a - b)).toEqual([0, 18, 249, 250, 251, 254, 255]);
    const wallSource: VoxelSource = {
      getBlock: (_x, y) => (y === 1 ? 252 : y === 2 ? 253 : 0),
      isLoaded: () => true,
    };
    expect(roomColumnIsWallLike(wallSource, 0, 1, 0)).toBe(true);
    const openSource: VoxelSource = {
      getBlock: (_x, y) => (y === 1 ? 255 : y === 2 ? 255 : 0),
      isLoaded: () => true,
    };
    expect(roomColumnIsWallLike(openSource, 0, 1, 0)).toBe(false);
  });

  it('counts area as interior cells, not the bounding box (L shape)', () => {
    const source = buildRoom({
      minX: 1, minZ: 1, maxX: 3, maxZ: 2,
      holes: ['2,2'],
      lampAt: { x: 1, y: 2, z: 1 },
    });
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const result = detectDoorRoom(source, blockTable(), DOOR, {
      rooms: table, parts: PART_TABLE, lampBlockId: DEFAULT_LAMP_BLOCK_ID,
    }, 1);
    expect(result.ok).toBe(true);
    expect(result.size).toEqual({ x: 3, z: 2 });
    expect(result.area).toBe(5); // 6 bbox cells - 1 hole
  });

  it('rejects too small, too wide and over-100-cell interiors', () => {
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const small = buildRoom({ minX: 1, minZ: 1, maxX: 2, maxZ: 2, holes: ['2,2'], lampAt: { x: 1, y: 2, z: 1 } });
    expect(detectDoorRoom(small, blockTable(), DOOR, { rooms: table, parts: PART_TABLE }, 1).reason).toMatch(/area 3/);

    const wide = buildRoom({ minX: 1, minZ: 1, maxX: 33, maxZ: 2, lampAt: { x: 1, y: 2, z: 1 } });
    expect(detectDoorRoom(wide, blockTable(), DOOR, { rooms: table, parts: PART_TABLE }, 1).ok).toBe(false);

    const huge = buildRoom({ minX: 1, minZ: 1, maxX: 11, maxZ: 10, lampAt: { x: 1, y: 2, z: 1 } });
    expect(detectDoorRoom(huge, blockTable(), DOOR, { rooms: table, parts: PART_TABLE }, 1).reason).toMatch(/area 110/);
  });

  it('rejects a room that overlaps an existing room within Y ±2', () => {
    const source = buildRoom({ minX: 1, minZ: 1, maxX: 2, maxZ: 2, lampAt: { x: 1, y: 2, z: 1 } });
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const existing: RoomFootprint = {
      doorY: 2,
      cells: new Set(['1,1']),
      minX: 1, maxX: 2, minZ: 1, maxZ: 2,
    };
    const result = detectDoorRoom(source, blockTable(), DOOR, {
      rooms: table, parts: PART_TABLE, existing: [existing],
    }, 1);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/overlaps/);
  });

  it('requires both door frame pillars to be walls', () => {
    const source = buildRoom({
      minX: 1, minZ: 1, maxX: 2, maxZ: 2,
      lampAt: { x: 1, y: 2, z: 1 },
      missingPillar: true,
    });
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const result = detectDoorRoom(source, blockTable(), DOOR, { rooms: table, parts: PART_TABLE }, 1);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/frame pillars/);
  });
});

const WORLD = join(process.cwd(), 'public', 'assets', 'real', 'world');
const hasFreecraft = existsSync(join(WORLD, 'freecraft_02_house.blocks.bin'));

interface FreecraftFixture {
  source: VoxelSource;
  doors: { posX: number; posY: number; posZ: number; dir: number; bgPartsId: number }[];
}

function loadLevel(name = 'freecraft_02_house'): FreecraftFixture {
  const header = JSON.parse(readFileSync(join(WORLD, `${name}.header.json`), 'utf8'));
  const bytes = readFileSync(join(WORLD, `${name}.blocks.bin`));
  const sx = bytes.readUInt16LE(6);
  const sy = bytes.readUInt16LE(8);
  const sz = bytes.readUInt16LE(10);
  const cells = bytes.subarray(32);
  const source: VoxelSource = {
    getBlock: (x, y, z) => {
      if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return -1;
      return cells[x + z * sx + y * sx * sz];
    },
    isLoaded: (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz,
  };
  const doors = header.bgParts.filter((part: { bgPartsId: number }) => part.bgPartsId === 69);
  return { source, doors };
}

describe.skipIf(!hasFreecraft)('door anchor mapping on the real freecraft level', () => {
  const fixture = hasFreecraft ? loadLevel() : null;

  it('the exported record position is the part anchor cell (one 255 per record)', () => {
    const { source, doors } = fixture!;
    expect(doors.length).toBe(5);
    for (const door of doors) {
      expect(source.getBlock(door.posX, door.posY, door.posZ), `record @${door.posX},${door.posY},${door.posZ}`).toBe(255);
    }
  });

  it('the raw dir/width is the spec mapping: 3 of 5 doors pass the frame unshifted', () => {
    const { source, doors } = fixture!;
    const DIRS = [
      { dx: 1, dz: 0 }, { dx: 0, dz: -1 }, { dx: -1, dz: 0 }, { dx: 0, dz: 1 },
    ] as const;
    const passed = doors.filter((door) => {
      const dir = DIRS[door.dir & 3];
      return roomColumnIsWallLike(source, door.posX - dir.dx, door.posY, door.posZ - dir.dz) &&
        roomColumnIsWallLike(source, door.posX + 2 * dir.dx, door.posY, door.posZ + 2 * dir.dz);
    });
    expect(passed.length).toBe(3);
    // The three exact anchors are the ground-floor east door, the second-floor
    // door and the south door; dir 3 = +z width, dir 0 = +x width.
    expect(passed.map((door) => `${door.posX},${door.posY},${door.posZ}:${door.dir}`).sort())
      .toEqual(['13,1,22:0', '19,1,19:3', '19,6,10:3']);
  });

  it('finds a frame-compatible anchor for all five records (fallback search)', () => {
    const { source, doors } = fixture!;
    for (const door of doors) {
      const resolved = resolveDoorSeed(source, {
        x: door.posX, y: door.posY, z: door.posZ,
        dir: door.dir, width: 2, partId: door.bgPartsId,
      });
      expect(resolved, `door @${door.posX},${door.posY},${door.posZ}`).not.toBeNull();
      const seed = resolved!.seed;
      const dirTable = [
        { dx: 1, dz: 0 }, { dx: 0, dz: -1 }, { dx: -1, dz: 0 }, { dx: 0, dz: 1 },
      ][seed.dir]!;
      expect(roomColumnIsWallLike(source, seed.x - dirTable.dx, seed.y, seed.z - dirTable.dz)).toBe(true);
      expect(roomColumnIsWallLike(source, seed.x + seed.width * dirTable.dx, seed.y, seed.z + seed.width * dirTable.dz)).toBe(true);
    }
  });

  it('none of the five doors forms a room: the interior is an open compound', () => {
    const { source, doors } = fixture!;
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const results = doors.map((door) => {
      const resolved = resolveDoorSeed(source, {
        x: door.posX, y: door.posY, z: door.posZ, dir: door.dir, width: 2,
      });
      return resolved === null ? null : detectDoorRoom(source, blockTable(), resolved.seed, {
        rooms: table, parts: PART_TABLE, lampBlockId: DEFAULT_LAMP_BLOCK_ID,
      }, -1);
    });
    expect(results.every((result) => result !== null && !result.ok)).toBe(true);
    // The resolver guarantees frame+passage, so every result reaches the flood
    // stage; the open compound then stops it at the 199-cell cap (or the level
    // boundary for the south door's outward side).
    expect(results.filter((result) => result !== null && result.progress >= 2)).toHaveLength(5);
    expect(results.filter((result) => result !== null && result.reason.includes('199-cell queue cap')).length).toBeGreaterThanOrEqual(3);
  });
});

describe('synthetic freecraft door geometry (door 5 replica)', () => {
  // Mirrors the exported geometry of 木の扉 @ (13,1,22) dir 0: a wall line along
  // z=22 with a 2-cell gap (x=13 marked 255, x=14 air) and 2-high wall columns
  // at x=12/x=15. A closed 2x2 interior (x=13..14, z=20..21) makes it a room.
  it('recognises the 2x2 room when the interior is closed and lit', () => {
    const WALL = 31;
    const getBlock = (x: number, y: number, z: number): number => {
      if (y === 0 || y === 3) return y === 0 ? 2 : WALL;
      if (y !== 1 && y !== 2) return 0;
      if (x >= 13 && x <= 14 && z >= 20 && z <= 22) {
        if (z === 22) return x === 13 ? 255 : 0; // door channel cells
        if (y === 2 && x === 13 && z === 21) return DEFAULT_LAMP_BLOCK_ID; // light
        return 0;
      }
      // The exterior is completely open across the two-block door.
      if (z > 22) return 0;
      return WALL;
    };
    const source: VoxelSource = { getBlock, isLoaded: () => true };
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const door: DoorSeed = { x: 13, y: 1, z: 22, dir: 0, width: 2 };
    const result = detectDoorRoom(source, blockTable(), door, {
      rooms: table, parts: PART_TABLE, lampBlockId: DEFAULT_LAMP_BLOCK_ID,
    }, -1);
    expect(result.ok).toBe(true);
    expect(result.progress).toBe(7);
    expect(result.footprint?.cells.has('13,22')).toBe(false);
    expect(result.footprint?.cells.has('14,22')).toBe(false);
    expect(result.size).toEqual({ x: 2, z: 2 });
    expect(result.area).toBe(4);
    expect(result.light).toBe(true);
    expect(result.match?.room.id).toBe(1);
  });

  it('reports the frame stage when one pillar column has air at doorY+1', () => {
    const WALL = 31;
    const getBlock = (x: number, y: number, z: number): number => {
      if (y === 0) return 2;
      if (y === 3) return WALL;
      if (y !== 1 && y !== 2) return 0;
      if (x >= 13 && x <= 14 && z >= 21 && z <= 22) return z === 22 ? (x === 13 ? 255 : 0) : 0;
      // x=15 pillar is only the 1-high foundation (like the real doors 1 and 4).
      if (x === 15 && y === 2) return 0;
      return WALL;
    };
    const source: VoxelSource = { getBlock, isLoaded: () => true };
    const table = new RoomTable([EMPTY_ROOM], LIMITS, {
      shellItem: 1001, shellBlockId: 2, shellCount: 44, derivation: '',
    });
    const result = detectDoorRoom(source, blockTable(), { x: 13, y: 1, z: 22, dir: 0, width: 2 }, {
      rooms: table, parts: PART_TABLE,
    }, -1);
    expect(result.ok).toBe(false);
    expect(result.progress).toBe(0);
    expect(result.reason).toMatch(/frame pillars/);
  });
});

function blockTable() {
  // Minimal table for room-object counting (empty room has no requirements).
  return {
    get: () => undefined,
  } as unknown as import('../src/world/blocks').BlockTable;
}

describe('W18 door sealing and room review', () => {
  const load = (name: string) => JSON.parse(readFileSync(join(WORLD, '..', 'tables', name + '.json'), 'utf8'));
  const rooms = parseRoomTable(load('rooms'));
  const parts = parseRoomParts(load('room_parts'));
  const blocks = parseBlockTable(load('blocks'));

  it('repairs the stage-one town ruin and recognizes a torch and two straw beds at door height', () => {
    const name = 'stage01_01_town';
    const { source, doors: [entry] } = loadLevel(name);
    const header = JSON.parse(readFileSync(join(WORLD, name + '.header.json'), 'utf8'));
    const anchors = new Map<string, number>();
    for (const m of header.bgParts) anchors.set([m.posX, m.posY, m.posZ].join(','), m.bgPartsId);
    const changes = new Map<string, number>();
    const voxels: VoxelSource = {
      isLoaded: source.isLoaded,
      getBlock: (x,y,z) => changes.get([x,y,z].join(',')) ?? source.getBlock(x,y,z),
    };
    const door = {
      x: entry.posX, y: entry.posY, z: entry.posZ, dir: entry.dir,
      partId: entry.bgPartsId, width: parts.get(entry.bgPartsId)!.size.x,
    };
    expect(resolveDoorSeed(source, door)?.seed).toEqual(door);
    const scan = () => detectDoorRoom(voxels, blocks, door, {
      rooms, parts, lightApproximation: false,
      partAt: (x,y,z) => anchors.get([x,y,z].join(',')),
    }, -1);
    expect(scan().footprint).toBeNull();
    for (const key of ['4,2,7', '4,3,7', '9,3,3', '11,3,5', '6,3,10']) {
      const [x,y,z] = key.split(',').map(Number);
      expect(source.getBlock(x,y,z)).toBe(0);
      changes.set(key, 2);
    }
    const shell = scan();
    expect(shell).toMatchObject({ ok: false, progress: 6, light: false, score: 0, area: 27 });
    expect(shell.footprint?.cells.size).toBe(27);
    anchors.set('7,2,9', 78);
    changes.set('7,2,9', 255);
    const lit = scan();
    expect(lit).toMatchObject({ ok: true, light: true, match: { room: { id: 1 } } });
    expect(lit.score).toBeGreaterThan(0);
    for (const key of ['7,2,4', '8,2,4']) {
      anchors.set(key, 97);
      changes.set(key, 255);
    }
    const furnished = scan();
    expect(furnished.match?.room.id).toBe(5);
    expect(furnished.score).toBe(lit.score! + 160); // 2 × 6 × 500% plus 100 for room row 5
    changes.delete('11,3,5');
    expect(scan()).toMatchObject({ ok: false, footprint: null, score: 0 });
  });

  it('seals both doors, counts unique perimeter cells and scores only eligible surfaces', () => {
    const door = { ...DOOR, width: 1, partId: 69 };
    const other = { ...door, x: 3 };
    const source: VoxelSource = {
      isLoaded: () => true,
      getBlock(x,y,z) {
        if (x < 0 || x > 3 || z < 0 || z > 3) return 0;
        if (y === 0) return 45;
        if ((x === 0 || x === 3) && z === 1) return y === 1 ? 255 : 0;
        if (x === 0 || x === 3 || z === 0 || z === 3) return 31;
        return x === 1 && y === 1 && z === 1 ? 255 : 0;
      },
    };
    const options = {
      rooms, parts, lightApproximation: false,
      partAt: (x: number, y: number, z: number) => x === 1 && y === 1 && z === 1 ? 78 : undefined,
    };
    expect(detectDoorRoom(source, blocks, door, options, 1).ok).toBe(false);
    const lit = detectDoorRoom(source, blocks, door, { ...options, doors: [door, other] }, 1);
    expect(lit).toMatchObject({ ok: true, area: 4, objects: [{ objectId: 228, count: 1 }] });
    // 16 floor tiles, 10 pairs of wall blocks, two doors and one torch.
    expect(lit.score).toBe((16*2 + 10*2*2 + 2*30 + 2) * 5);
  });

  it('reserves exact IDs before categories and consumes lower ranks before higher ones', () => {
    const roomDef = room(10, 100, [
      { id: 551, count: 2 }, { id: 553, count: 1 }, { id: 247, count: 1 },
    ]);
    const table = new RoomTable([roomDef], LIMITS, rooms.starterKit, 249, rooms.review);
    const counts = new Map([[248,1], [249,1], [247,2]]);
    expect(table.match(counts)[0].satisfied).toBe(true);
    counts.delete(249);
    expect(table.match(counts)[0].missing).toMatchObject([{ objectId: 553, required: 1, have: 0 }]);
    expect(counts.get(247)).toBe(2);
  });
});
