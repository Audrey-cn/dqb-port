/**
 * World binary format "DQBW" v1, two variants sharing the magic:
 *
 * 1. FIXTURE (wave 1, 20-byte header) — a small documented container used only
 *    by the engine's placeholder gallery:
 *      offset 0   char[4]  magic "DQBW"
 *      offset 4   u16      version (1)
 *      offset 6   u16      chunkSize (blocks per chunk axis)
 *      offset 8   u16      sizeX
 *      offset 10  u16      sizeY
 *      offset 12  u16      sizeZ
 *      offset 14  u32      dataBytes (must equal sizeX*sizeY*sizeZ*2)
 *      offset 18  u16      flags (reserved, 0)
 *      offset 20  u16[]    block ids, x fastest, then z, then y
 *    index = x + z * sizeX + y * sizeX * sizeZ
 *
 * 2. REAL Diorama export (32-byte header + u8 cells + 8-byte records), exactly
 *    as documented in contract/world/README.md §4 and produced by
 *    pipeline/world/export_diorama.py:
 *      offset 0   char[4]  magic "DQBW"
 *      offset 4   u16      version = 1
 *      offset 6   u16      sizeX
 *      offset 8   u16      sizeY
 *      offset 10  u16      sizeZ
 *      offset 12  u16      groundHeight
 *      offset 14  6×u8     indestructible minX/minY/minZ/maxX/maxY/maxZ
 *      offset 20  u8       hasFluid
 *      offset 21  u8       reserved
 *      offset 22  u16      nNpc
 *      offset 24  u16      nMonster
 *      offset 26  u16      nBgParts
 *      offset 28  u32      nCells (= sizeX*sizeY*sizeZ)
 *      offset 32  u8[]     block ids, index = x + sizeX*(z + sizeZ*y)
 *      then 8×nNpc     u8 x,y,z,dir; u16 id; u16 pad
 *      then 8×nMonster same
 *      then 8×nBgParts same
 */
export const DQBWORLD_MAGIC = 'DQBW';
export const DQBWORLD_VERSION = 1;
export const DQBWORLD_HEADER_BYTES = 20;

export interface DqbWorld {
  version: number;
  chunkSize: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  flags: number;
  blocks: Uint16Array;
}

export function dqbWorldIndex(x: number, y: number, z: number, sizeX: number, sizeZ: number): number {
  return x + z * sizeX + y * sizeX * sizeZ;
}

export function parseDqbWorld(buffer: ArrayBuffer): DqbWorld {
  if (buffer.byteLength < DQBWORLD_HEADER_BYTES) {
    throw new Error(`DQBW: file too short (${buffer.byteLength} bytes)`);
  }

  const view = new DataView(buffer);
  const magic = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  if (magic !== DQBWORLD_MAGIC) {
    throw new Error(`DQBW: bad magic "${magic}" (expected "${DQBWORLD_MAGIC}")`);
  }

  const version = view.getUint16(4, true);
  if (version !== DQBWORLD_VERSION) {
    throw new Error(`DQBW: unsupported version ${version}`);
  }

  const chunkSize = view.getUint16(6, true);
  const sizeX = view.getUint16(8, true);
  const sizeY = view.getUint16(10, true);
  const sizeZ = view.getUint16(12, true);
  const dataBytes = view.getUint32(14, true);
  const flags = view.getUint16(18, true);

  if (sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) {
    throw new Error(`DQBW: invalid dimensions ${sizeX}x${sizeY}x${sizeZ}`);
  }
  const expectedBytes = sizeX * sizeY * sizeZ * 2;
  if (dataBytes !== expectedBytes) {
    throw new Error(`DQBW: dataBytes ${dataBytes} != expected ${expectedBytes}`);
  }
  if (buffer.byteLength < DQBWORLD_HEADER_BYTES + expectedBytes) {
    throw new Error(
      `DQBW: truncated payload (${buffer.byteLength} bytes, need ${DQBWORLD_HEADER_BYTES + expectedBytes})`,
    );
  }

  // Copy out of the (possibly larger) ArrayBuffer so ownership is unambiguous.
  const blocks = new Uint16Array(buffer, DQBWORLD_HEADER_BYTES, sizeX * sizeY * sizeZ).slice();
  return { version, chunkSize, sizeX, sizeY, sizeZ, flags, blocks };
}

// ---------------------------------------------------------------------------
// Real Diorama export
// ---------------------------------------------------------------------------

export const DIORAMA_HEADER_BYTES = 32;
export const DIORAMA_RECORD_BYTES = 8;

export interface SpawnRecord {
  /** Cell coordinates in level-local space (bytes in the file). */
  x: number;
  y: number;
  z: number;
  dir: number;
  /** npcId / monsterId / bgPartsId depending on the record block. */
  id: number;
}

export type Vec3Tuple = readonly [number, number, number];

export interface RealDiorama {
  version: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  groundHeight: number;
  indestructible: { min: Vec3Tuple; max: Vec3Tuple };
  hasFluid: number;
  reserved: number;
  npcs: SpawnRecord[];
  monsters: SpawnRecord[];
  bgParts: SpawnRecord[];
  nCells: number;
  /** u8 block ids, index = x + sizeX*(z + sizeZ*y); 255 = bgPart cell. */
  cells: Uint8Array;
}

export type WorldFile =
  | { format: 'fixture'; world: DqbWorld }
  | { format: 'real'; diorama: RealDiorama };

export function dioramaIndex(x: number, y: number, z: number, sizeX: number, sizeZ: number): number {
  return x + sizeX * (z + sizeZ * y);
}

function magicOf(view: DataView): string {
  return String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
}

/**
 * True when the buffer matches the REAL 32-byte header: version 1, positive
 * dimensions, nCells == sizeX*sizeY*sizeZ, and enough bytes for cells + all
 * spawn records. The fixture variant fails these checks because at offset 28
 * it holds the first two u16 block ids, not a u32 cell count.
 */
export function looksLikeDiorama(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < DIORAMA_HEADER_BYTES) return false;
  const view = new DataView(buffer);
  if (magicOf(view) !== DQBWORLD_MAGIC) return false;
  if (view.getUint16(4, true) !== DQBWORLD_VERSION) return false;

  const sizeX = view.getUint16(6, true);
  const sizeY = view.getUint16(8, true);
  const sizeZ = view.getUint16(10, true);
  if (sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) return false;

  const nNpc = view.getUint16(22, true);
  const nMonster = view.getUint16(24, true);
  const nBgParts = view.getUint16(26, true);
  const nCells = view.getUint32(28, true);
  if (nCells !== sizeX * sizeY * sizeZ) return false;

  const needed =
    DIORAMA_HEADER_BYTES + nCells + DIORAMA_RECORD_BYTES * (nNpc + nMonster + nBgParts);
  return buffer.byteLength >= needed;
}

export function parseDioramaWorld(buffer: ArrayBuffer): RealDiorama {
  if (buffer.byteLength < DIORAMA_HEADER_BYTES) {
    throw new Error(`DQBW: file too short (${buffer.byteLength} bytes)`);
  }
  const view = new DataView(buffer);
  const magic = magicOf(view);
  if (magic !== DQBWORLD_MAGIC) {
    throw new Error(`DQBW: bad magic "${magic}" (expected "${DQBWORLD_MAGIC}")`);
  }
  const version = view.getUint16(4, true);
  if (version !== DQBWORLD_VERSION) {
    throw new Error(`DQBW: unsupported version ${version}`);
  }

  const sizeX = view.getUint16(6, true);
  const sizeY = view.getUint16(8, true);
  const sizeZ = view.getUint16(10, true);
  const groundHeight = view.getUint16(12, true);
  const indestructible = {
    min: [view.getUint8(14), view.getUint8(15), view.getUint8(16)] as Vec3Tuple,
    max: [view.getUint8(17), view.getUint8(18), view.getUint8(19)] as Vec3Tuple,
  };
  const hasFluid = view.getUint8(20);
  const reserved = view.getUint8(21);
  const nNpc = view.getUint16(22, true);
  const nMonster = view.getUint16(24, true);
  const nBgParts = view.getUint16(26, true);
  const nCells = view.getUint32(28, true);

  if (sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) {
    throw new Error(`DQBW: invalid dimensions ${sizeX}x${sizeY}x${sizeZ}`);
  }
  if (nCells !== sizeX * sizeY * sizeZ) {
    throw new Error(`DQBW: nCells ${nCells} != ${sizeX}x${sizeY}x${sizeZ}`);
  }
  const needed =
    DIORAMA_HEADER_BYTES + nCells + DIORAMA_RECORD_BYTES * (nNpc + nMonster + nBgParts);
  if (buffer.byteLength < needed) {
    throw new Error(
      `DQBW: truncated diorama (${buffer.byteLength} bytes, need ${needed})`,
    );
  }

  const cells = new Uint8Array(buffer, DIORAMA_HEADER_BYTES, nCells).slice();

  const readRecords = (offset: number, count: number): SpawnRecord[] => {
    const records: SpawnRecord[] = [];
    for (let i = 0; i < count; i++) {
      const at = offset + i * DIORAMA_RECORD_BYTES;
      records.push({
        x: view.getUint8(at),
        y: view.getUint8(at + 1),
        z: view.getUint8(at + 2),
        dir: view.getUint8(at + 3),
        id: view.getUint16(at + 4, true),
      });
    }
    return records;
  };

  let offset = DIORAMA_HEADER_BYTES + nCells;
  const npcs = readRecords(offset, nNpc);
  offset += DIORAMA_RECORD_BYTES * nNpc;
  const monsters = readRecords(offset, nMonster);
  offset += DIORAMA_RECORD_BYTES * nMonster;
  const bgParts = readRecords(offset, nBgParts);

  return {
    version,
    sizeX,
    sizeY,
    sizeZ,
    groundHeight,
    indestructible,
    hasFluid,
    reserved,
    npcs,
    monsters,
    bgParts,
    nCells,
    cells,
  };
}

/** Dispatches on the header shape; see `looksLikeDiorama` for the discriminator. */
export function parseWorldFile(buffer: ArrayBuffer): WorldFile {
  if (looksLikeDiorama(buffer)) {
    return { format: 'real', diorama: parseDioramaWorld(buffer) };
  }
  return { format: 'fixture', world: parseDqbWorld(buffer) };
}

