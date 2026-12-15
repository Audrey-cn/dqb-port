/**
 * Versioned localStorage save (pure serialization + storage abstraction so it
 * is unit-testable without a browser).
 *
 * ## Schema v4 (wave 7) — per-32x32-chunk edit pages
 *
 * {
 *   version: 4,
 *   world: "real:stage01_01_tutorial01",
 *   chapter: 1,                    // StageAsset id / story chapter (0 = unknown)
 *   savedAt: epoch ms,
 *   chunkSize: 32,                 // physical page edge (spec/stages.md 2.4)
 *   pages: { "cx,cz": "<base64>" },// ONE page per 32x32 XZ chunk
 *   inventory: { slots, overflow, selected },
 *   player: { x, y, z, yaw, pitch, mode },
 *   quests: { "1": "active"|"ready"|"completed", ... },
 *   crafted: [[recipeId, count], ...],
 *   playerHp: number,
 *   gameFlags: [bitId, ...],       // 1..256 = m_gameFlag[32] bit space
 *   deadMonsters: ["x,y,z:monsterId", ...],
 *   parts: [[key,x,y,z,dir], ...],
 *   time: { day, fraction }        // GameClock day + day fraction
 * }
 *
 * Page payload (binary, base64): `u8 version=1`, varint cell count, then per
 * cell `u8 id`, varint yDelta (absolute y, sorted, delta from the previous
 * cell), `u8 xLocal`, `u8 zLocal` (both 0..31). Sorting is (y, x, z), so the
 * y deltas are non-negative and usually 0..2. This is the spec's "world edits
 * saved per physical 32x32 chunk" in an engine-owned encoding: 4-5 bytes per
 * cell before base64 instead of ~16 JSON bytes, and chunk-scoped replay.
 *
 * The `edits` field is a DERIVED view (decoded from pages) so the provider
 * wrapper can replay edits; it is not written to storage twice.
 *
 * v3 (`dqb.save.v3:<world>`, flat `edits`) and v2/v1 still load through
 * `migrateV3ToV4`, which preserves edits, inventory, player, quests, crafted
 * counters, HP, dead monsters and placed parts.
 *
 * ## Two-layer save (spec/stages.md 2.5)
 *
 * - Per-chapter game save: this key, one per world (a chapter opens its own
 *   world). Missing vs the original: 5 manual slots + 1 auto slot, town
 *   level/score, townNpc/townRoom persistence, blueprint seeding, biome edits,
 *   GimmickData groups, yarikomi *pre* flags. See README-WAVE7.md.
 * - Cross-chapter system save: `dqb.save.system.v4` (`SystemSaveData`), which
 *   models tipsHistory, chapters cleared, the system flag bit space and the
 *   free-craft/room recipe histories that the original keep across chapters.
 */
import {readSurvival,type SurvivalData} from './field-actions';
import type { InventorySlot } from './inventory';
import {readEquipment, type EquipmentSave} from './equipment.ts';
import type { QuestPhase } from './quests';

export const SAVE_VERSION = 4;
export const SAVE_PREFIX = 'dqb.save.v4';
export const SYSTEM_SAVE_PREFIX = 'dqb.save.system.v4';
/** W10: "opening cutscene seen" map (engine-owned; not a game flag id). */
export const OPENING_SEEN_PREFIX = 'dqb.engine.opening.v1';
/** Legacy prefixes (newest first); every one is migrated on load. */
export const LEGACY_SAVE_PREFIXES = ['dqb.save.v3', 'dqb.save.v2', 'dqb.save.v1'] as const;
/** Physical edit page edge (spec/stages.md 2.4). */
export const SAVE_CHUNK_SIZE = 32;

export type EditTuple = [number, number, number, number];
export type CraftTuple = [number, number];
export type PartTuple = [number, number, number, number, number];
export type ChunkPageMap = Record<string, string>;

export interface SavedPlayer {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  mode: 'walk' | 'fly';
}

export interface SaveTime {
  day: number;
  /** Day fraction in [0, 1). */
  fraction: number;
}

export interface SaveData {
  version: typeof SAVE_VERSION;
  world: string;
  chapter: number;
  savedAt: number;
  chunkSize: number;
  /** 32x32 chunk key (`"cx,cz"`) -> packed base64 page. */
  pages: ChunkPageMap;
  /** Derived decoded edits (provider replay); not stored twice. */
  edits: EditTuple[];
  inventory: {
    slots: (InventorySlot | null)[];
    overflow: InventorySlot[];
    selected: number;
    equipment?: EquipmentSave;
  };
  player: SavedPlayer;
  quests: Record<string, QuestPhase>;
  crafted: CraftTuple[];
  playerHp: number;
  /** Set bits 1..256 in `m_gameFlag[32]` (game-scoped flags). */
  gameFlags: number[];
  deadMonsters: string[];
  /** Player-placed BGParts: [key, x, y, z, dir]. */
  parts: PartTuple[];
  time: SaveTime;
  /** Optional extension. Old v4 slots are still valid. */
  journey?: JourneyState;
  tutorial?: number;
}

export interface JourneyState {
  seenItems: number[];
  gates: number[];
  claimed: string[];
  /** Highest town score recorded in a single inspection of the base. */
  townScore: number;
  /** Level-local harvested anchors, never copied between levels. */
  harvested: string[];
  /** Switched-off lamps belong to this area just like the harvested origins. */
  offLights?: string[];
  /** Absent on islands generated before the stage-aware stamp pass. */
  islandStamps?: boolean;
  survival?:SurvivalData;
  storage?:Record<string,InventorySlot[]>;
  field?: {seed:number;level:string|null;visited:string[];discovered?:number[];safeSite?:number;target?:number};
}

function readJourney(value: unknown): JourneyState | undefined {
  const j = asRecord(value);
  if (!j) return undefined;
  const survival=readSurvival(j.survival);
  const storage:Record<string,InventorySlot[]>={};
  for(const [key,raw] of Object.entries(asRecord(j.storage)??{})){
    if(!Array.isArray(raw)||!/^(-?\d+,-?\d+,-?\d+|town)$/.test(key))continue;
    const slots:InventorySlot[]=[];
    for(const slot of raw){
      const item=asRecord(slot);
      if(item && typeof item.item==='number' && Number.isSafeInteger(item.item) && item.item>0 &&
          typeof item.count==='number' && Number.isSafeInteger(item.count) && item.count>0)
        slots.push({item:item.item,count:item.count});
    }
    if(slots.length)storage[key]=slots;
  }
  const f=asRecord(j.field);
  const field:JourneyState['field']=f && typeof f.seed==='number' && f.seed===(f.seed>>>0)
    ? {seed:f.seed,level:typeof f.level==='string'?f.level:null,visited:[...new Set(readDeadMonsters(f.visited))],
        ...(Array.isArray(f.discovered)?{discovered:[...new Set(f.discovered.filter(Number.isSafeInteger))]}:{}),
        ...(typeof f.safeSite==='number' && Number.isSafeInteger(f.safeSite)?{safeSite:f.safeSite}:{}),
        ...(typeof f.target==='number' && Number.isSafeInteger(f.target)?{target:f.target}:{})} : undefined;
  const ids = (xs: unknown): number[] => Array.isArray(xs)
    ? [...new Set(xs.filter((x): x is number => Number.isSafeInteger(x) && x > 0))] : [];
  return {
    ...(field?{field}:{}),
    ...(survival?{survival}:{}),
    ...(Object.keys(storage).length?{storage}:{}),
    seenItems: ids(j.seenItems),
    gates: ids(j.gates).filter((n) => n <= 4),
    claimed: readDeadMonsters(j.claimed),
    harvested: readDeadMonsters(j.harvested),
    ...(Array.isArray(j.offLights) ? {offLights:readDeadMonsters(j.offLights)} : {}),
    ...(j.islandStamps === true ? {islandStamps:true} : {}),
    townScore: typeof j.townScore === 'number' && Number.isSafeInteger(j.townScore) ? Math.max(0, j.townScore) : 0,
  };
}

/** Cross-chapter system layer (SystemSaveData subset; see README-WAVE7). */
export interface SystemSaveData {
  version: typeof SAVE_VERSION;
  savedAt: number;
  tipsHistory: number[];
  /** Story chapters marked clear (1..4). */
  chaptersCleared: number[];
  /** Set bits in the system flag space (ids 10001..10256 map to bit 1..256). */
  systemFlags: number[];
  /** Yarikomi completionism bridge: chapter -> flag numbers (stand-in ids). */
  yarikomi: Record<string, number[]>;
  /** Free-craft / room recipes unlocked across chapters (StageResult rows). */
  freeCraftRecipes: number[];
  roomRecipes: number[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// ---------------------------------------------------------------------------
// Chunk page codec (delta + varint packed cells, base64)
// ---------------------------------------------------------------------------

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_INDEX = new Map<string, number>(
  [...BASE64].map((char, index) => [char, index]),
);

export function chunkPageKey(x: number, z: number, size: number = SAVE_CHUNK_SIZE): string {
  return `${Math.floor(x / size)},${Math.floor(z / size)}`;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
    out += BASE64[(n >>> 18) & 63] + BASE64[(n >>> 12) & 63] + BASE64[(n >>> 6) & 63] + BASE64[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] * 65536;
    out += BASE64[(n >>> 18) & 63] + BASE64[(n >>> 12) & 63] + '==';
  } else if (rest === 2) {
    const n = bytes[i] * 65536 + bytes[i + 1] * 256;
    out += BASE64[(n >>> 18) & 63] + BASE64[(n >>> 12) & 63] + BASE64[(n >>> 6) & 63] + '=';
  }
  return out;
}

export function base64ToBytes(text: string): Uint8Array {
  if (typeof text !== 'string') throw new Error('page must be a base64 string');
  const padded = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const core = padded > 0 ? text.slice(0, -padded) : text;
  const remainder = core.length % 4;
  if (remainder === 1) throw new Error('bad base64 length');
  if ((padded === 2 && remainder !== 2) || (padded === 1 && remainder !== 3) || (padded === 0 && remainder !== 0)) {
    throw new Error('base64 padding mismatch');
  }
  const valueOf = (char: string): number => {
    const value = BASE64_INDEX.get(char);
    if (value === undefined) throw new Error(`bad base64 character ${JSON.stringify(char)}`);
    return value;
  };
  const bytes: number[] = [];
  const fullGroups = Math.floor(core.length / 4);
  for (let group = 0; group < fullGroups; group++) {
    const i = group * 4;
    const n = valueOf(core[i]) * 262144 + valueOf(core[i + 1]) * 4096 +
      valueOf(core[i + 2]) * 64 + valueOf(core[i + 3]);
    bytes.push((n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  }
  const tail = core.slice(fullGroups * 4);
  if (tail.length === 2) {
    const v0 = valueOf(tail[0]);
    const v1 = valueOf(tail[1]);
    bytes.push((v0 << 2) | (v1 >> 4));
  } else if (tail.length === 3) {
    const v0 = valueOf(tail[0]);
    const v1 = valueOf(tail[1]);
    const v2 = valueOf(tail[2]);
    bytes.push((v0 << 2) | (v1 >> 4), ((v1 & 15) << 4) | (v2 >> 2));
  }
  return Uint8Array.from(bytes);
}

function encodeVarint(value: number, out: number[]): void {
  if (!Number.isInteger(value) || value < 0) throw new Error(`cannot varint-encode ${value}`);
  while (value >= 0x80) {
    out.push((value & 0x7f) | 0x80);
    value = Math.floor(value / 128);
  }
  out.push(value & 0x7f);
}

function decodeVarint(bytes: Uint8Array, cursor: { index: number }): number {
  let result = 0;
  let scale = 1;
  for (let group = 0; group < 5; group++) {
    if (cursor.index >= bytes.length) throw new Error('truncated varint');
    const byte = bytes[cursor.index++];
    result += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return result;
    scale *= 128;
  }
  throw new Error('varint overflow');
}

interface LocalCell {
  x: number;
  y: number;
  z: number;
  id: number;
}

/** Encodes one page of local (0..size-1) cells into a base64 string. */
export function packPage(cells: readonly LocalCell[], size: number = SAVE_CHUNK_SIZE): string {
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z);
  const out: number[] = [1];
  encodeVarint(sorted.length, out);
  let prevY = 0;
  for (const cell of sorted) {
    if (!Number.isInteger(cell.id) || cell.id < 0 || cell.id > 255) throw new Error(`bad block id ${cell.id}`);
    if (!Number.isInteger(cell.y) || cell.y < 0 || cell.y > 65535) throw new Error(`bad y ${cell.y}`);
    if (!Number.isInteger(cell.x) || cell.x < 0 || cell.x >= size) throw new Error(`bad local x ${cell.x}`);
    if (!Number.isInteger(cell.z) || cell.z < 0 || cell.z >= size) throw new Error(`bad local z ${cell.z}`);
    out.push(cell.id);
    encodeVarint(cell.y - prevY, out);
    out.push(cell.x, cell.z);
    prevY = cell.y;
  }
  return bytesToBase64(Uint8Array.from(out));
}

/** Decodes one page back into absolute-coordinate edit tuples. */
export function unpackPage(key: string, encoded: string, size: number = SAVE_CHUNK_SIZE): EditTuple[] {
  const match = /^(-?\d+),(-?\d+)$/.exec(key);
  if (match === null) throw new Error(`bad chunk page key ${JSON.stringify(key)}`);
  const cx = Number(match[1]);
  const cz = Number(match[2]);
  const bytes = base64ToBytes(encoded);
  const cursor = { index: 0 };
  if (bytes.length === 0 || bytes[0] !== 1) throw new Error('unsupported page version');
  cursor.index = 1;
  const count = decodeVarint(bytes, cursor);
  if (count > size * size * 1024) throw new Error(`implausible page cell count ${count}`);
  const edits: EditTuple[] = [];
  let y = 0;
  for (let i = 0; i < count; i++) {
    if (cursor.index >= bytes.length) throw new Error('truncated page cell');
    const id = bytes[cursor.index++];
    y += decodeVarint(bytes, cursor);
    if (y > 65535) throw new Error('page y out of range');
    if (cursor.index + 1 >= bytes.length) throw new Error('truncated page coordinates');
    const localX = bytes[cursor.index++];
    const localZ = bytes[cursor.index++];
    if (localX >= size || localZ >= size) throw new Error('page coordinate outside the chunk');
    edits.push([cx * size + localX, y, cz * size + localZ, id]);
  }
  if (cursor.index !== bytes.length) throw new Error('trailing page bytes');
  return edits;
}

/**
 * Groups a flat edit journal into 32x32 chunk pages (spec/stages.md 2.4).
 * A cell's page is determined by its X/Z only; Y stays absolute inside it.
 */
export function groupEditsByChunk(
  edits: readonly EditTuple[],
  size: number = SAVE_CHUNK_SIZE,
): ChunkPageMap {
  const buckets = new Map<string, { cx: number; cz: number; cells: LocalCell[] }>();
  for (const [x, y, z, id] of edits) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) {
      throw new Error(`edit coordinates must be integers: ${x},${y},${z}`);
    }
    if (!Number.isInteger(id) || id < 0 || id > 255) throw new Error(`edit block id out of range: ${id}`);
    const cx = Math.floor(x / size);
    const cz = Math.floor(z / size);
    const key = `${cx},${cz}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { cx, cz, cells: [] };
      buckets.set(key, bucket);
    }
    bucket.cells.push({ x: x - cx * size, y, z: z - cz * size, id });
  }
  const pages: ChunkPageMap = {};
  for (const [key, bucket] of buckets) pages[key] = packPage(bucket.cells, size);
  return pages;
}

/** Decodes every page back to the flat edit list used by the provider. */
export function editsFromPages(pages: ChunkPageMap, size: number = SAVE_CHUNK_SIZE): EditTuple[] {
  const edits: EditTuple[] = [];
  for (const [key, page] of Object.entries(pages)) edits.push(...unpackPage(key, page, size));
  return edits;
}

// ---------------------------------------------------------------------------
// v3 -> v4 migration
// ---------------------------------------------------------------------------

interface RawSave extends Record<string, unknown> {}

function asRecord(value: unknown): RawSave | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as RawSave;
}

function readInventory(raw: unknown): SaveData['inventory'] | null {
  const record = asRecord(raw);
  if (record === null) return null;
  if (!Array.isArray(record.slots) || !Array.isArray(record.overflow)) return null;
  if (typeof record.selected !== 'number' || !Number.isInteger(record.selected)) return null;
  return {
    slots: record.slots as (InventorySlot | null)[],
    overflow: record.overflow as InventorySlot[],
    selected: record.selected,
    equipment: readEquipment(record.equipment),
  };
}

function readPlayer(raw: unknown): SavedPlayer | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const finite = (key: string): number | null => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const x = finite('x');
  const y = finite('y');
  const z = finite('z');
  const yaw = finite('yaw');
  const pitch = finite('pitch');
  const mode = record.mode === 'fly' ? 'fly' : record.mode === 'walk' ? 'walk' : null;
  if (x === null || y === null || z === null || yaw === null || pitch === null || mode === null) return null;
  return { x, y, z, yaw, pitch, mode };
}

function readEdits(raw: unknown): EditTuple[] | null {
  if (!Array.isArray(raw)) return null;
  const edits: EditTuple[] = [];
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 4) return null;
    const [x, y, z, id] = entry;
    if (
      typeof x !== 'number' || !Number.isInteger(x) ||
      typeof y !== 'number' || !Number.isInteger(y) ||
      typeof z !== 'number' || !Number.isInteger(z) ||
      typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id > 255
    ) {
      return null;
    }
    edits.push([x, y, z, id]);
  }
  return edits;
}

function readQuests(raw: unknown): Record<string, QuestPhase> {
  const quests: Record<string, QuestPhase> = {};
  const record = asRecord(raw);
  if (record === null) return quests;
  for (const [id, phase] of Object.entries(record)) {
    if (!Number.isInteger(Number(id))) continue;
    if (phase === 'active' || phase === 'ready' || phase === 'completed') quests[id] = phase;
  }
  return quests;
}

function readCrafted(raw: unknown): CraftTuple[] {
  const crafted: CraftTuple[] = [];
  if (!Array.isArray(raw)) return crafted;
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [recipe, count] = entry;
    if (typeof recipe !== 'number' || !Number.isInteger(recipe) || recipe <= 0) continue;
    if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) continue;
    crafted.push([recipe, count]);
  }
  return crafted;
}

function readParts(raw: unknown): PartTuple[] {
  const parts: PartTuple[] = [];
  if (!Array.isArray(raw)) return parts;
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length < 5) continue;
    const [key, px, py, pz, dir] = entry;
    if (typeof key !== 'number' || !Number.isInteger(key) || key <= 0) continue;
    if (typeof px !== 'number' || !Number.isInteger(px)) continue;
    if (typeof py !== 'number' || !Number.isInteger(py)) continue;
    if (typeof pz !== 'number' || !Number.isInteger(pz)) continue;
    if (typeof dir !== 'number' || !Number.isInteger(dir)) continue;
    parts.push([key, px, py, pz, dir & 3]);
  }
  return parts;
}

function readDeadMonsters(raw: unknown): string[] {
  const dead: string[] = [];
  if (!Array.isArray(raw)) return dead;
  for (const entry of raw) {
    if (typeof entry === 'string' && entry.length > 0) dead.push(entry);
  }
  return dead;
}

function readFlags(raw: unknown): number[] {
  const flags = new Set<number>();
  if (!Array.isArray(raw)) return [];
  for (const entry of raw) {
    if (typeof entry !== 'number' || !Number.isInteger(entry)) continue;
    if (entry >= 1 && entry <= 256) flags.add(entry);
  }
  return [...flags].sort((a, b) => a - b);
}

function readTime(raw: unknown): SaveTime {
  const record = asRecord(raw);
  if (record === null) return { day: 0, fraction: 0 };
  const day = typeof record.day === 'number' && Number.isFinite(record.day) && record.day >= 0
    ? Math.floor(record.day) : 0;
  const fractionRaw = record.fraction;
  const fraction = typeof fractionRaw === 'number' && Number.isFinite(fractionRaw)
    ? Math.min(1, Math.max(0, fractionRaw)) : 0;
  return { day, fraction };
}

/**
 * Migrates a v1/v2/v3 flat-edit save to the v4 chunk-page container. Returns
 * null on a wrong world or malformed record. Exported so tests can call it
 * directly (the load path uses it automatically).
 */
export function migrateV3ToV4(value: unknown, world: string, chunkSize: number = SAVE_CHUNK_SIZE): SaveData | null {
  const record = asRecord(value);
  if (record === null) return null;
  if (record.version !== 1 && record.version !== 2 && record.version !== 3) return null;
  if (typeof record.world !== 'string' || record.world !== world) return null;
  const edits = readEdits(record.edits);
  if (edits === null) return null;
  const inventory = readInventory(record.inventory);
  const player = readPlayer(record.player);
  if (inventory === null || player === null) return null;

  return {
    version: SAVE_VERSION,
    world: record.world,
    // v3 had no chapter field; 0 = unknown. PlaySession supplies the resolved
    // chapter from the level table when it bootstraps the world.
    chapter: typeof record.chapter === 'number' && Number.isInteger(record.chapter) ? record.chapter : 0,
    savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0,
    chunkSize,
    pages: groupEditsByChunk(edits, chunkSize),
    edits,
    inventory,
    player,
    journey: readJourney(record.journey),
    tutorial: typeof record.tutorial === 'number' && Number.isInteger(record.tutorial) && record.tutorial >= 0 ? record.tutorial : undefined,
    quests: readQuests(record.quests),
    crafted: readCrafted(record.crafted),
    playerHp: typeof record.playerHp === 'number' && Number.isFinite(record.playerHp) && record.playerHp > 0
      ? record.playerHp : 0,
    gameFlags: readFlags(record.gameFlags),
    deadMonsters: readDeadMonsters(record.deadMonsters),
    parts: readParts(record.parts),
    time: readTime(record.time),
  };
}

/** Validates a v4 record (and migrates v1..v3 records). */
export function validateSave(value: unknown, world: string): SaveData | null {
  const record = asRecord(value);
  if (record === null) return null;
  if (record.version === 1 || record.version === 2 || record.version === 3) {
    return migrateV3ToV4(record, world);
  }
  if (record.version !== SAVE_VERSION) return null;
  if (typeof record.world !== 'string' || record.world !== world) return null;

  const chunkSize = typeof record.chunkSize === 'number' && Number.isInteger(record.chunkSize) &&
    record.chunkSize >= 8 && record.chunkSize <= 64
    ? record.chunkSize : SAVE_CHUNK_SIZE;

  let edits: EditTuple[] | null = null;
  if (asRecord(record.pages) !== null) {
    try {
      edits = editsFromPages(record.pages as ChunkPageMap, chunkSize);
    } catch {
      return null;
    }
  } else {
    // Tolerate a v4-marked record with a flat edit list (older writer).
    edits = readEdits(record.edits);
  }
  if (edits === null) return null;

  const inventory = readInventory(record.inventory);
  const player = readPlayer(record.player);
  if (inventory === null || player === null) return null;

  return {
    version: SAVE_VERSION,
    world: record.world,
    chapter: typeof record.chapter === 'number' && Number.isInteger(record.chapter) ? record.chapter : 0,
    savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0,
    journey: readJourney(record.journey),
    tutorial: typeof record.tutorial === 'number' && Number.isInteger(record.tutorial) && record.tutorial >= 0 ? record.tutorial : undefined,
    chunkSize,
    pages: groupEditsByChunk(edits, chunkSize),
    edits,
    inventory,
    player,
    quests: readQuests(record.quests),
    crafted: readCrafted(record.crafted),
    playerHp: typeof record.playerHp === 'number' && Number.isFinite(record.playerHp) && record.playerHp > 0
      ? record.playerHp : 0,
    gameFlags: readFlags(record.gameFlags),
    deadMonsters: readDeadMonsters(record.deadMonsters),
    parts: readParts(record.parts),
    time: readTime(record.time),
  };
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export type SaveRead<T> =
  | { state: 'ok'; data: T }
  | { state: 'empty' }
  | { state: 'corrupt' }
  | { state: 'read-error' };

export class SaveStore {
  // Once a session loaded fallback state, it must not write it over the old
  // slot, even if storage later starts responding. Explicit clear is the
  // only way to unlock that slot for this session.
  private readonly blockedWorlds = new Set<string>();
  private blockedSystem = false;
  private readonly validatedWorldBytes = new Map<string, string>();
  private readonly storage: StorageLike | null;
  private readonly prefix: string;
  private readonly systemPrefix: string;
  private readonly openingPrefix: string;

  constructor(
    storage: StorageLike | null,
    prefix: string = SAVE_PREFIX,
    systemPrefix: string = SYSTEM_SAVE_PREFIX,
    openingPrefix: string = OPENING_SEEN_PREFIX,
  ) {
    this.storage = storage;
    this.prefix = prefix;
    this.systemPrefix = systemPrefix;
    this.openingPrefix = openingPrefix;
  }

  keyFor(world: string): string {
    return `${this.prefix}:${world}`;
  }

  /** A pointer, not another copy of the inventory. Only written after a
   * successful save, for an attributed chapter level (never a sandbox). */
  lastArea(chapter: number): SaveData | null {
    try {
      const world = this.storage?.getItem(this.keyFor(`last-area:${chapter}`));
      if (!world?.startsWith('real:')) return null;
      const result = this.load(world);
      return result?.chapter === chapter ? result : null;
    } catch { return null; }
  }

  rememberArea(payload: SaveData): void {
    if (payload.chapter < 1 || payload.chapter > 5 || !payload.world.startsWith('real:')) return;
    try {
      this.storage?.setItem(this.keyFor(`last-area:${payload.chapter}`), payload.world);
    } catch { /* The individual world save remains usable. */ }
  }

  readWorld(world: string): SaveRead<SaveData> {
    const result = this.readValidated(
      [this.keyFor(world), ...(this.prefix === SAVE_PREFIX ? LEGACY_SAVE_PREFIXES.map(prefix => `${prefix}:${world}`) : [])],
      value => validateSave(value, world),
      (key, raw) => { if (key === this.keyFor(world)) this.validatedWorldBytes.set(world, raw); },
    );
    if (result.state === 'corrupt' || result.state === 'read-error') this.blockedWorlds.add(world);
    return result;
  }

  private readValidated<T>(keys: string[], validate: (value: unknown) => T | null, onValid?: (key: string, raw: string) => void): SaveRead<T> {
    if (this.storage === null) return { state: 'read-error' };
    for (const key of keys) {
      let raw: string | null;
      try { raw = this.storage.getItem(key); } catch { return { state: 'read-error' }; }
      if (raw === null) continue;
      try {
        const data = validate(JSON.parse(raw));
        if (data === null) return { state: 'corrupt' };
        onValid?.(key, raw);
        return { state: 'ok', data };
      } catch { return { state: 'corrupt' }; }
    }
    return { state: 'empty' };
  }

  load(world: string): SaveData | null {
    const result = this.readWorld(world);
    if (result.state !== 'ok') return null;
    // Keep the legacy bytes; promote only after a clean read and never on a
    // blocked session or on storage exceptions.
    if (!this.blockedWorlds.has(world) && this.storage !== null) {
      try {
        const key = this.keyFor(world);
        const current = this.storage.getItem(key);
        if (current === null || JSON.parse(current).version !== SAVE_VERSION) {
          this.storage.setItem(key, JSON.stringify(serializeSave(result.data)));
        }
      } catch { /* read remains usable; do not require migration to succeed */ }
    }
    return result.data;
  }

  save(world: string, data: {
    edits?: EditTuple[];
    pages?: ChunkPageMap;
    inventory: SaveData['inventory'];
    player: SavedPlayer;
    savedAt?: number;
    chapter?: number;
    chunkSize?: number;
    quests?: Record<string, QuestPhase>;
    crafted?: CraftTuple[];
    playerHp?: number;
    gameFlags?: number[];
    deadMonsters?: string[];
    parts?: PartTuple[];
    time?: SaveTime;
    journey?: JourneyState;
    tutorial?: number;
  }): SaveData | null {
    if (this.storage === null || this.blockedWorlds.has(world)) return null;
    // A normal repeated autosave checks bytes but does not decode the old
    // chunk pages again. Changed bytes from another tab go through validation.
    try {
      const current = this.storage.getItem(this.keyFor(world));
      if (current === null || current !== this.validatedWorldBytes.get(world)) {
        const status = this.readWorld(world).state;
        if (status === 'corrupt' || status === 'read-error') return null;
      }
    } catch {
      this.blockedWorlds.add(world);
      return null;
    }
    const chunkSize = data.chunkSize ?? SAVE_CHUNK_SIZE;
    let edits: EditTuple[];
    let pages: ChunkPageMap;
    if (data.edits !== undefined) {
      edits = data.edits;
      pages = groupEditsByChunk(edits, chunkSize);
    } else if (data.pages !== undefined) {
      pages = data.pages;
      edits = editsFromPages(pages, chunkSize);
    } else {
      edits = [];
      pages = {};
    }
    const payload: SaveData = {
      version: SAVE_VERSION,
      world,
      chapter: data.chapter ?? 0,
      savedAt: data.savedAt ?? Date.now(),
      chunkSize,
      pages,
      edits,
      inventory: data.inventory,
      player: data.player,
      quests: data.quests ?? {},
      crafted: data.crafted ?? [],
      playerHp: data.playerHp ?? 0,
      gameFlags: data.gameFlags ?? [],
      deadMonsters: data.deadMonsters ?? [],
      parts: data.parts ?? [],
      journey: data.journey,
      tutorial: data.tutorial,
      time: data.time ?? { day: 0, fraction: 0 },
    };
    try {
      const raw = JSON.stringify(serializeSave(payload));
      this.storage.setItem(this.keyFor(world), raw);
      this.validatedWorldBytes.set(world, raw);
      return payload;
    } catch {
      return null;
    }
  }

  clear(world: string): void {
    if (this.storage === null) return;
    try {
      this.storage.removeItem(this.keyFor(world));
      for (const prefix of this.prefix === SAVE_PREFIX ? LEGACY_SAVE_PREFIXES : []) this.storage.removeItem(`${prefix}:${world}`);
      this.blockedWorlds.delete(world);
      this.validatedWorldBytes.delete(world);
    } catch {
      // storage unavailable; nothing to clear
    }
  }

  // -- cross-chapter system layer -------------------------------------------

  readSystem(): SaveRead<SystemSaveData> {
    const result = this.readValidated([this.systemPrefix], validateSystem);
    if (result.state === 'corrupt' || result.state === 'read-error') this.blockedSystem = true;
    return result;
  }

  loadSystem(): SystemSaveData | null {
    const result = this.readSystem();
    return result.state === 'ok' ? result.data : null;
  }

  saveSystem(data: Partial<Omit<SystemSaveData, 'version' | 'savedAt'>> = {}): SystemSaveData | null {
    if (this.storage === null || this.blockedSystem) return null;
    const current = this.loadSystem();
    if (this.blockedSystem) return null;
    const payload: SystemSaveData = {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      tipsHistory: data.tipsHistory ?? current?.tipsHistory ?? [],
      chaptersCleared: data.chaptersCleared ?? current?.chaptersCleared ?? [],
      systemFlags: data.systemFlags ?? current?.systemFlags ?? [],
      yarikomi: data.yarikomi ?? current?.yarikomi ?? {},
      freeCraftRecipes: data.freeCraftRecipes ?? current?.freeCraftRecipes ?? [],
      roomRecipes: data.roomRecipes ?? current?.roomRecipes ?? [],
    };
    try {
      this.storage.setItem(this.systemPrefix, JSON.stringify(payload));
      return payload;
    } catch {
      return null;
    }
  }

  clearSystem(): void {
    if (this.storage === null) return;
    try {
      this.storage.removeItem(this.systemPrefix);
      this.blockedSystem = false;
    } catch {
      // storage unavailable
    }
  }

  // -- W10 opening cutscene "seen" map --------------------------------------

  /**
   * True when the opening movie identified by `videoId` was already watched
   * or skipped on this browser. Kept next to the system save (cross-chapter,
   * survives ?fresh=1) because it is presentation state, not a game flag.
   */
  openingSeen(videoId: string): boolean {
    if (this.storage === null) return false;
    try {
      const raw = this.storage.getItem(this.openingPrefix);
      if (raw === null) return false;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
      const seen = (parsed as { seen?: unknown }).seen;
      return typeof seen === 'object' && seen !== null && (seen as Record<string, unknown>)[videoId] === true;
    } catch {
      return false;
    }
  }

  /** Records the opening as seen (idempotent; storage failures are ignored). */
  markOpeningSeen(videoId: string): void {
    if (this.storage === null) return;
    try {
      let seen: Record<string, unknown> = {};
      const raw = this.storage.getItem(this.openingPrefix);
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          const candidate = (parsed as { seen?: unknown }).seen;
          if (typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)) {
            seen = { ...(candidate as Record<string, unknown>) };
          }
        }
      }
      seen[videoId] = true;
      this.storage.setItem(this.openingPrefix, JSON.stringify({ version: 1, seen }));
    } catch {
      // storage unavailable/quota: the movie simply plays again next boot
    }
  }
}

/** Storage form: pages, never the derived edit list (avoids writing edits twice). */
function serializeSave(payload: SaveData): Record<string, unknown> {
  return {
    version: payload.version,
    world: payload.world,
    chapter: payload.chapter,
    savedAt: payload.savedAt,
    chunkSize: payload.chunkSize,
    pages: payload.pages,
    inventory: payload.inventory,
    player: payload.player,
    quests: payload.quests,
    crafted: payload.crafted,
    playerHp: payload.playerHp,
    gameFlags: payload.gameFlags,
    deadMonsters: payload.deadMonsters,
    parts: payload.parts,
    journey: payload.journey,
    tutorial: payload.tutorial,
    time: payload.time,
  };
}

function validateSystem(value: unknown): SystemSaveData | null {
  const record = asRecord(value);
  if (record === null || record.version !== SAVE_VERSION) return null;
  const numberList = (raw: unknown, min: number, max: number): number[] => {
    const out = new Set<number>();
    if (!Array.isArray(raw)) return [];
    for (const entry of raw) {
      if (typeof entry === 'number' && Number.isInteger(entry) && entry >= min && entry <= max) out.add(entry);
    }
    return [...out].sort((a, b) => a - b);
  };
  const yarikomi: Record<string, number[]> = {};
  if (asRecord(record.yarikomi) !== null) {
    for (const [key, raw] of Object.entries(record.yarikomi as Record<string, unknown>)) {
      if (!Number.isInteger(Number(key))) continue;
      yarikomi[key] = numberList(raw, 1, 256);
    }
  }
  return {
    version: SAVE_VERSION,
    savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0,
    tipsHistory: numberList(record.tipsHistory, 0, 103),
    chaptersCleared: numberList(record.chaptersCleared, 1, 5),
    systemFlags: numberList(record.systemFlags, 1, 256),
    yarikomi,
    freeCraftRecipes: numberList(record.freeCraftRecipes, 1, 100000),
    roomRecipes: numberList(record.roomRecipes, 1, 100000),
  };
}

// ---------------------------------------------------------------------------
// Edit journal (unchanged surface: the provider wrapper replays these)
// ---------------------------------------------------------------------------

export interface EditRecord {
  x: number;
  y: number;
  z: number;
  id: number;
}

/**
 * Sparse journal of player edits. The provider wrapper applies matching entries
 * when a chunk loads, so saved edits survive chunk unload/reload. The journal
 * is the source of truth; SaveStore groups it into 32x32 pages on save.
 */
export class EditJournal {
  private readonly edits = new Map<string, EditRecord>();

  get size(): number {
    return this.edits.size;
  }

  record(x: number, y: number, z: number, id: number): void {
    this.edits.set(`${x},${y},${z}`, { x, y, z, id });
  }

  get(x: number, y: number, z: number): number | undefined {
    return this.edits.get(`${x},${y},${z}`)?.id;
  }

  load(tuples: readonly EditTuple[]): void {
    for (const [x, y, z, id] of tuples) this.edits.set(`${x},${y},${z}`, { x, y, z, id });
  }

  serialize(): EditTuple[] {
    return [...this.edits.values()].map((edit) => [edit.x, edit.y, edit.z, edit.id]);
  }

  all(): readonly EditRecord[] {
    return [...this.edits.values()];
  }
}
