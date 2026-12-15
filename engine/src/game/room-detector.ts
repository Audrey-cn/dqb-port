/** Door-seeded CheckRoom/Review and the legacy 3D diagnostics fill. */
import type { BlockTable } from '../world/blocks';
import type { RoomMatch, RoomTable } from './rooms';
import type { RoomPartTable } from './room-parts';

export interface VoxelSource {
  getBlock(x: number, y: number, z: number): number;
  isLoaded(x: number, y: number, z: number): boolean;
}

export interface RoomSize {
  x: number;
  y: number;
  z: number;
}

export interface RoomObjectCount {
  objectId: number;
  blockIds: number[];
  count: number;
}

export interface RoomDetection {
  enclosed: boolean;
  reason: string;
  seed: { x: number; y: number; z: number } | null;
  size: RoomSize | null;
  area: number;
  volume: number;
  objects: readonly RoomObjectCount[];
  /** Highest-score fully satisfied room, or null. */
  match: RoomMatch | null;
  /** Rooms sorted best-first, with missing requirements (for the HUD). */
  candidates: readonly RoomMatch[];
  /** True when the interior hit a limit and the fill was aborted. */
  aborted: boolean;
}

const MAX_REPORTED_CANDIDATES = 5;

export function detectRoom(
  source: VoxelSource,
  blocks: BlockTable,
  rooms: RoomTable,
  seed: { x: number; y: number; z: number },
): RoomDetection {
  const fail = (reason: string): RoomDetection => ({
    enclosed: false,
    reason,
    seed: null,
    size: null,
    area: 0,
    volume: 0,
    objects: [],
    match: null,
    candidates: [],
    aborted: false,
  });

  const start = findPassableCell(source, blocks, seed);
  if (start === null) return fail('no passable cell at the player position');

  const { maxWidth, maxArea } = rooms.limits;
  const cellCap = maxArea * maxWidth;
  const visited = new Set<string>();
  const queue: { x: number; y: number; z: number }[] = [start];
  visited.add(key(start.x, start.y, start.z));

  let minX = start.x;
  let maxX = start.x;
  let minY = start.y;
  let maxY = start.y;
  let minZ = start.z;
  let maxZ = start.z;

  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const nx = cell.x + dx;
      const ny = cell.y + dy;
      const nz = cell.z + dz;

      if (!source.isLoaded(nx, ny, nz)) {
        return {
          ...fail('room leaks into an unloaded chunk (not enclosed)'),
          aborted: true,
        };
      }

      const id = source.getBlock(nx, ny, nz);
      if (!isPassable(blocks, id)) continue;

      const cellKey = key(nx, ny, nz);
      if (visited.has(cellKey)) continue;
      visited.add(cellKey);
      queue.push({ x: nx, y: ny, z: nz });

      if (nx < minX) minX = nx;
      if (nx > maxX) maxX = nx;
      if (ny < minY) minY = ny;
      if (ny > maxY) maxY = ny;
      if (nz < minZ) minZ = nz;
      if (nz > maxZ) maxZ = nz;

      const widthX = maxX - minX + 1;
      const widthZ = maxZ - minZ + 1;
      const height = maxY - minY + 1;
      if (widthX > maxWidth || widthZ > maxWidth || height > maxWidth) {
        return {
          ...fail(`air volume exceeds room width limit ${maxWidth} (not a room)`),
          aborted: true,
        };
      }
      if (visited.size > cellCap) {
        return {
          ...fail(`air volume exceeds room cell cap ${cellCap} (not a room)`),
          aborted: true,
        };
      }
    }
  }

  const size: RoomSize = {
    x: maxX - minX + 1,
    y: maxY - minY + 1,
    z: maxZ - minZ + 1,
  };
  const area = size.x * size.z;

  if (size.x < rooms.limits.minWidth || size.z < rooms.limits.minWidth) {
    return {
      ...fail(`interior width ${size.x}x${size.z} is below the room minimum ${rooms.limits.minWidth}`),
      size,
      area,
      volume: visited.size,
      aborted: false,
    };
  }
  if (area < rooms.limits.minArea || area > rooms.limits.maxArea) {
    return {
      ...fail(`interior area ${area} is outside the room limits ${rooms.limits.minArea}..${rooms.limits.maxArea}`),
      size,
      area,
      volume: visited.size,
      aborted: false,
    };
  }

  // Enclosure is guaranteed by the fill: every non-visited 6-neighbour is a
  // solid block in a loaded chunk (air/fluid would have been visited, unloaded
  // aborts above). Count furniture-like blocks inside the interior.
  const counts = new Map<number, number>();
  const blockIdsByObject = new Map<number, Set<number>>();
  for (const cell of queue) {
    const id = source.getBlock(cell.x, cell.y, cell.z);
    if (id === 0) continue;
    const roomObject = blocks.get(id)?.roomObject ?? 0;
    if (roomObject === 0) continue;
    counts.set(roomObject, (counts.get(roomObject) ?? 0) + 1);
    let ids = blockIdsByObject.get(roomObject);
    if (ids === undefined) {
      ids = new Set<number>();
      blockIdsByObject.set(roomObject, ids);
    }
    ids.add(id);
  }

  const objects: RoomObjectCount[] = [...counts.entries()].map(([objectId, count]) => ({
    objectId,
    blockIds: [...(blockIdsByObject.get(objectId) ?? [])],
    count,
  }));
  const candidates = rooms.match(counts);
  const match = candidates.find((candidate) => candidate.satisfied) ?? null;

  return {
    enclosed: true,
    reason: match === null ? 'enclosed, but no room definition is satisfied' : `matched ${roomLabel(match)}`,
    seed: start,
    size,
    area,
    volume: visited.size,
    objects,
    match,
    candidates: candidates.slice(0, MAX_REPORTED_CANDIDATES),
    aborted: false,
  };
}

export function roomLabel(match: RoomMatch): string {
  const room = match.room;
  const name = room.kind.en ?? room.kind.ja ?? room.name.en ?? room.name.ja ?? `room ${room.id}`;
  return `${name} (row ${room.id}, score ${room.score})`;
}

function findPassableCell(
  source: VoxelSource,
  blocks: BlockTable,
  seed: { x: number; y: number; z: number },
): { x: number; y: number; z: number } | null {
  if (!source.isLoaded(seed.x, seed.y, seed.z)) return null;
  const offsets = [0, 1, -1, 2, -2];
  for (const dy of offsets) {
    const y = seed.y + dy;
    if (!source.isLoaded(seed.x, y, seed.z)) continue;
    if (isPassable(blocks, source.getBlock(seed.x, y, seed.z))) {
      return { x: seed.x, y, z: seed.z };
    }
  }
  return null;
}

function isPassable(blocks: BlockTable, id: number): boolean {
  if (id === 0) return true;
  if (blocks.isFluid(id)) return true;
  return false;
}

function key(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

const NEIGHBOURS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

// ===========================================================================
// Wave 5: real algorithm (spec/gameplay.md §4): door-seeded 2D footprint.
// ===========================================================================

/** Transparent set from the decompiled IsWall predicate (252/253 are walls). */
export const ROOM_TRANSPARENT = new Set<number>([0, 18, 249, 250, 251, 254, 255]);

/** QA approximation: a placed block with this id counts as a room light. */
export const DEFAULT_LAMP_BLOCK_ID = 249;

export interface DoorSeed {
  /** Door cell (header bgParts record). */
  x: number;
  y: number;
  z: number;
  /** Header dir / BGParts rotation, 0..3. */
  dir: number;
  /** BGPartsCell.SizeX (1/2/4…). */
  width: number;
  partId?: number;
}

export interface RoomFootprint {
  doorY: number;
  cells: ReadonlySet<string>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface DoorRoomOptions {
  rooms: RoomTable;
  parts: RoomPartTable;
  /** Existing room footprints for the overlap check (Y ±2). */
  existing?: readonly RoomFootprint[];
  /** Other resolved doors that can also seal this room. */
  doors?: readonly DoorSeed[];
  lampBlockId?: number;
  /** False = strict spec (parts light only). True = lamp block stand-in. */
  lightApproximation?: boolean;
  /**
   * Cell -> BGParts id for placed parts. The runtime builds this from the
   * header m_bgParts records + qa door/lamp helpers.
   */
  partAt?: (x: number, y: number, z: number) => number | undefined;
}

export interface DoorRoomResult {
  ok: boolean;
  reason: string;
  door: DoorSeed;
  side: -1 | 1;
  footprint: RoomFootprint | null;
  size: { x: number; z: number } | null;
  area: number;
  objects: readonly RoomObjectCount[];
  match: RoomMatch | null;
  candidates: readonly RoomMatch[];
  light: boolean;
  /** Review result. A complete shell without a light has score zero. */
  score?: number;
  /**
   * How far the check got (0 frame, 1 passage, 2 flood, 3 size, 4 perimeter,
   * 5 overlap, 6 light, 7 ok). Used to report the most informative failure.
   */
  progress: number;
}

const DOOR_DIRS: readonly { dx: number; dz: number; px: number; pz: number }[] = [
  { dx: 1, dz: 0, px: 0, pz: 1 },
  { dx: 0, dz: -1, px: 1, pz: 0 },
  { dx: -1, dz: 0, px: 0, pz: -1 },
  { dx: 0, dz: 1, px: -1, pz: 0 },
];

const EIGHT = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
] as const;

function cellKey(x: number, z: number): string {
  return `${x},${z}`;
}

export function isRoomTransparent(id: number): boolean {
  return ROOM_TRANSPARENT.has(id);
}

/** Wall-like column: both blocks at doorY and doorY+1 are non-transparent. */
export function roomColumnIsWallLike(source: VoxelSource, x: number, doorY: number, z: number): boolean {
  if (!source.isLoaded(x, doorY, z) || !source.isLoaded(x, doorY + 1, z)) return false;
  return !isRoomTransparent(source.getBlock(x, doorY, z)) && !isRoomTransparent(source.getBlock(x, doorY + 1, z));
}

function columnTransparent(source: VoxelSource, x: number, doorY: number, z: number): boolean {
  if (!source.isLoaded(x, doorY, z) || !source.isLoaded(x, doorY + 1, z)) return false;
  return isRoomTransparent(source.getBlock(x, doorY, z)) || isRoomTransparent(source.getBlock(x, doorY + 1, z));
}

/**
 * Runs the real CheckRoom pass for one door side. 2D flood at the door Y band;
 * no height concept; light required.
 */
export function detectDoorRoom(
  source: VoxelSource,
  blocks: BlockTable,
  door: DoorSeed,
  options: DoorRoomOptions,
  side: -1 | 1 = -1,
): DoorRoomResult {
  const { rooms } = options;
  const dir = DOOR_DIRS[(door.dir & 3)] ?? DOOR_DIRS[0];
  const width = Math.max(1, Math.round(door.width));
  const doorY = door.y;
  // A placed part records just one 255 anchor. Only registered doors
  // seal their width at doorY and doorY+1. Furniture stays transparent.
  const doors = new Map<string, DoorSeed>();
  for (const entry of [...(options.doors ?? []), door]) {
    if (entry.y !== doorY) continue;
    const axis = DOOR_DIRS[entry.dir & 3];
    for (let i = 0; i < Math.max(1, Math.round(entry.width)); i++) {
      doors.set(cellKey(entry.x + axis.dx * i, entry.z + axis.dz * i), entry);
    }
  }
  const wallAt = (x: number, z: number): boolean =>
    doors.has(cellKey(x, z)) || roomColumnIsWallLike(source, x, doorY, z);
  const base = (i: number): { x: number; z: number } => ({
    x: door.x + i * dir.dx + side * dir.px,
    z: door.z + i * dir.dz + side * dir.pz,
  });

  // Stage reached by the CheckRoom state machine (reported on failure).
  let progress = 0;

  const fail = (reason: string): DoorRoomResult => ({
    ok: false, reason, door, side, footprint: null, size: null, area: 0,
    objects: [], match: null, candidates: [], light: false, progress, score: 0,
  });

  // Phase 0: door frame pillars.
  if (!roomColumnIsWallLike(source, door.x - dir.dx, doorY, door.z - dir.dz) ||
      !roomColumnIsWallLike(source, door.x + width * dir.dx, doorY, door.z + width * dir.dz)) {
    return fail('door frame pillars are not walls');
  }
  progress = 1;

  let seed: { x: number; z: number } | null = null;
  for (let i = 0; i < width; i++) {
    const cell = base(i);
    if (!doors.has(cellKey(cell.x, cell.z)) && columnTransparent(source, cell.x, doorY, cell.z)) {
      seed = cell;
      break;
    }
  }
  if (seed === null) return fail('no transparent passage cell along the door width');
  progress = 2;

  // Phase 1: 2D 8-way flood; wall-like columns stop the fill.
  const visited = new Set<string>();
  visited.add(cellKey(seed.x, seed.z));
  const queue: { x: number; z: number }[] = [seed];
  const minCell = 50;
  const limit = Math.min(minCell, rooms.limits.maxWidth);
  let minX = seed.x, maxX = seed.x, minZ = seed.z, maxZ = seed.z;

  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    for (const [dx, dz] of EIGHT) {
      const nx = cell.x + dx;
      const nz = cell.z + dz;
      if (visited.has(cellKey(nx, nz))) continue;
      if (!source.isLoaded(nx, doorY, nz) || !source.isLoaded(nx, doorY + 1, nz)) {
        return fail('room leaks into an unloaded chunk (not enclosed)');
      }
      if (Math.abs(nx - seed.x) > limit || Math.abs(nz - seed.z) > limit) {
        return fail(`room exceeds the seed limit ${limit}`);
      }
      if (wallAt(nx, nz)) continue;
      visited.add(cellKey(nx, nz));
      queue.push({ x: nx, z: nz });
      minX = Math.min(minX, nx); maxX = Math.max(maxX, nx);
      minZ = Math.min(minZ, nz); maxZ = Math.max(maxZ, nz);
      if (maxX - minX + 1 > rooms.limits.maxWidth || maxZ - minZ + 1 > rooms.limits.maxWidth) {
        return fail(`room width exceeds ${rooms.limits.maxWidth}`);
      }
      if (queue.length > 199) return fail('interior exceeds the 199-cell queue cap');
    }
  }

  const area = visited.size;
  const size = { x: maxX - minX + 1, z: maxZ - minZ + 1 };
  progress = 3;
  if (size.x < rooms.limits.minWidth || size.z < rooms.limits.minWidth) {
    return { ...fail(`interior width ${size.x}x${size.z} is below the room minimum ${rooms.limits.minWidth}`), size, area };
  }
  if (area < rooms.limits.minArea || area > rooms.limits.maxArea) {
    return { ...fail(`interior area ${area} is outside ${rooms.limits.minArea}..${rooms.limits.maxArea}`), size, area };
  }

  // Phase 2: door perimeter + channel.
  progress = 4;
  for (let i = -1; i <= width; i++) {
    const cell = base(i);
    const isChannel = i >= 0 && i < width;
    const interior = visited.has(cellKey(cell.x, cell.z));
    const wall = wallAt(cell.x, cell.z);
    if (isChannel && !interior) return { ...fail(`door channel cell ${i} is not interior`), size, area };
    if (!isChannel && !interior && !wall) return { ...fail(`door perimeter cell ${i} is neither interior nor wall`), size, area };
  }

  // Phase 2: overlap with existing rooms (Y ±2).
  progress = 5;
  const existing = options.existing ?? [];
  for (const room of existing) {
    if (Math.abs(room.doorY - doorY) > 2) continue;
    for (const key of visited) {
      if (room.cells.has(key)) return { ...fail('room overlaps an existing room (Y ±2)'), size, area };
    }
  }

  // Phase 3. Include the actual doorY anchor used by the port, in
  // addition to the two surrounding heights used in CheckRoom.
  progress = 6;
  const footprint: RoomFootprint = { doorY, cells: visited, minX, maxX, minZ, maxZ };
  const lampBlockId = options.lampBlockId ?? rooms.lampBlockId;
  const lightApproximation = options.lightApproximation ?? true;
  const partAt = options.partAt ?? (() => undefined);
  const light = queue.some(({ x, z }) => {
    for (let y = doorY - 1; y <= doorY + 1; y++) {
      if (!source.isLoaded(x, y, z)) continue;
      const id = source.getBlock(x, y, z);
      const part = partAt(x, y, z);
      if (part !== undefined && options.parts.isLight(part)) return true;
      if (lightApproximation && part === undefined && id === lampBlockId) return true;
    }
    return false;
  });
  if (!light) return { ...fail('no light found inside the room'), footprint, size, area };

  // Review 0x56F930. Scan the interior plus its 8-connected perimeter.
  // Native also checks a secondary block layer which our voxel source
  // does not expose. A multi-cell door contributes once at its anchor.
  const counts = new Map<number, number>();
  const blockIdsByObject = new Map<number, Set<number>>();
  let wallScore = 0, floorScore = 0;
  for (let z = minZ - 1; z <= maxZ + 1; z++) {
    for (let x = minX - 1; x <= maxX + 1; x++) {
      const key = cellKey(x, z);
      const inside = visited.has(key);
      if (!inside && !EIGHT.some(([dx, dz]) => visited.has(cellKey(x + dx, z + dz)))) continue;
      for (let y = doorY - 1; y <= doorY + 1; y++) {
        if (!source.isLoaded(x, y, z)) continue;
        const id = source.getBlock(x, y, z);
        const frame = y === doorY ? doors.get(key) : undefined;
        const anchor = frame && x === frame.x && z === frame.z ? frame.partId : undefined;
        const part = anchor ?? partAt(x, y, z);
        const object = part === undefined ? (id > 0 && id < 249 ? blocks.get(id)?.roomObject : 0)
          : options.parts.roomObject(part);
        if (!object) continue;
        const info = rooms.review.get(object);
        const category = info?.category;
        if (y === doorY - 1 && info && (part === undefined || category === 5) && category !== 3 && category !== 4) {
          floorScore += info.score;
        }
        if (!inside) {
          if (y >= doorY && info && category !== 3 && category !== 5 && (anchor !== undefined || !isRoomTransparent(id))) {
            wallScore += info.score;
          }
          continue;
        }
        if (category === 4 || category === 5) continue;
        if (part === undefined && category !== 3 && rooms.review.size > 0) continue;
        // Old packs had no categories, so only include their in-room blocks.
        if (!info && y < doorY) continue;
        counts.set(object, (counts.get(object) ?? 0) + 1);
        if (part !== undefined) continue;
        let ids = blockIdsByObject.get(object);
        if (ids === undefined) { ids = new Set(); blockIdsByObject.set(object, ids); }
        ids.add(id);
      }
    }
  }
  const objects: RoomObjectCount[] = [...counts.entries()].map(([objectId, count]) => ({
    objectId, blockIds: [...(blockIdsByObject.get(objectId) ?? [])], count,
  }));
  const candidates = rooms.match(counts);
  const match = candidates.find((candidate) => candidate.satisfied) ?? null;

  progress = 7;
  return {
    ok: true,
    reason: match === null ? 'enclosed room (no room row matched)' : `matched ${roomLabel(match)}`,
    door, side,
    footprint,
    score: rooms.score(counts, match, wallScore, floorScore),
    size, area, objects, match,
    candidates: candidates.slice(0, 5),
    light: true,
    progress,
  };
}

/** Finds the first/best door inside the scan window and checks both sides. */
export function detectDoorRoomsAround(
  source: VoxelSource,
  blocks: BlockTable,
  doors: readonly DoorSeed[],
  origin: { x: number; y: number; z: number },
  options: DoorRoomOptions,
): DoorRoomResult[] {
  const windowXZ = options.rooms.limits.maxWidth + 5;
  const results: DoorRoomResult[] = [];
  for (const door of doors) {
    if (Math.abs(door.x - origin.x) > windowXZ || Math.abs(door.z - origin.z) > windowXZ) continue;
    if (Math.abs(door.y - origin.y) > 10) continue;
    for (const side of [-1, 1] as const) {
      results.push(detectDoorRoom(source, blocks, door, { ...options, doors }, side));
    }
  }
  return results;
}

/**
 * Door anchor resolver (wave 6): the exported 8-byte bgPart record (pos/dir)
 * does not always equal StartCheckRoom's instance anchor+rotation. Search the
 * record's neighbourhood (±2 cells), both Y offsets (record y / y+1) and all
 * four rotations, and pick the candidate whose frame pillars are wall-like and
 * whose width passage is transparent on at least one room side.
 * Scoring prefers: exact record dir, no Y shift, smaller xz shift.
 */
export interface ResolvedDoor {
  seed: DoorSeed;
  shifted: boolean;
  dy: number;
  rot: number;
  distance: number;
}

export function resolveDoorSeed(
  source: VoxelSource,
  raw: DoorSeed,
): ResolvedDoor | null {
  const width = Math.max(1, Math.round(raw.width));
  let best: ResolvedDoor | null = null;
  for (let rot = 0; rot < 4; rot++) {
    const dir = DOOR_DIRS[rot];
    for (let dy = 0; dy <= 1; dy++) {
      const y = raw.y + dy;
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const x = raw.x + ox;
          const z = raw.z + oz;
          const p1 = { x: x - dir.dx, z: z - dir.dz };
          const p2 = { x: x + width * dir.dx, z: z + width * dir.dz };
          if (!roomColumnIsWallLike(source, p1.x, y, p1.z)) continue;
          if (!roomColumnIsWallLike(source, p2.x, y, p2.z)) continue;
          let sideOk = false;
          for (const s of [-1, 1] as const) {
            let all = true;
            for (let i = 0; i < width; i++) {
              const cx = x + i * dir.dx + s * dir.px;
              const cz = z + i * dir.dz + s * dir.pz;
              if (!source.isLoaded(cx, y, cz) || !source.isLoaded(cx, y + 1, cz)) { all = false; break; }
              const id0 = source.getBlock(cx, y, cz);
              const id1 = source.getBlock(cx, y + 1, cz);
              if (!isRoomTransparent(id0) && !isRoomTransparent(id1)) { all = false; break; }
            }
            if (all) { sideOk = true; break; }
          }
          if (!sideOk) continue;

          const rotDistance = Math.min((rot - raw.dir + 4) % 4, (raw.dir - rot + 4) % 4);
          const distance = Math.abs(ox) + Math.abs(oz) + dy * 0.5 + rotDistance * 1.5;
          if (best === null || distance < best.distance) {
            best = {
              seed: { x, y, z, dir: rot, width, partId: raw.partId },
              shifted: ox !== 0 || oz !== 0 || dy !== 0 || rot !== (raw.dir & 3),
              dy,
              rot,
              distance,
            };
          }
        }
      }
    }
  }
  return best;
}
