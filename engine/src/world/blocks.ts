import { FACE_TILE_ORDER } from './mesher';
import type { MesherPalette } from './mesher';
import { readMining, type MiningProfile } from '../game/mining';

export interface BlockTiles {
  top: number;
  bottom: number;
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface BlockDrop {
  item: number;
  count: number;
}

export interface BlockDefinition {
  id: number;
  name: string;
  solid: boolean;
  transparent: boolean;
  tiles: BlockTiles;
  /** Real block table extras (absent for fixtures). */
  materialId?: number;
  /** Real BlockAsset per-face variation ids, in the GOP column order. */
  variations?: Record<string, readonly number[]>;
  /** BlockParam hit points. Mining eligibility uses _DamageLevel. */
  hp?: number;
  mining?: MiningProfile;
  /** BlockParam `_PutEnableTop` / `_PutEnableSide` (1 = allowed). */
  putEnableTop?: number;
  putEnableSide?: number;
  /** BlockParam `_Item` (the item this block yields / is placed from). */
  itemId?: number;
  /** ItemUseAsset `_Block` of that item (placement mapping cross-check). */
  useBlock?: number;
  /** BlockAsset `_RoomObject` (RoomObjectAsset key). */
  roomObject?: number;
  /** BlockParam `_DropItems` / `_DropCounts` pairs (non-zero only). */
  drops?: readonly BlockDrop[];
  /** Derived fluid classification (water / magma / poison swamp). */
  fluid?: boolean;
  /**
   * BlockParamAsset `_HolyWaters` / `_HolyWaterTops` (19 entries). HolyWaterEffect
   * ConvertObject (0x5C3FA0) indexes the array with the item-use ConvertIndex
   * (`ItemUseAsset._Params[0]`, 0 for せいすい; DoUseAction 0x664F10 builds
   * m_args = [itemId, Magic0, Magic1, Magic2]). 0 means "no conversion". The
   * top column is used when the cell above is not a normal solid block.
   */
  holyWater?: readonly number[];
  holyWaterTop?: readonly number[];
}

/**
 * The block table from the pipeline. Id 0 is always air. Occlusion uses
 * "opaque = solid && !transparent"; water and glass are transparent and
 * therefore rendered in the second pass.
 */
export class BlockTable {
  readonly maxId: number;
  private readonly byId = new Map<number, BlockDefinition>();
  private readonly byName = new Map<string, BlockDefinition>();

  constructor(blocks: readonly BlockDefinition[]) {
    let maxId = 0;
    for (const block of blocks) {
      if (!Number.isInteger(block.id) || block.id <= 0) {
        throw new Error(`Block "${block.name}" has invalid id ${block.id} (id 0 is air)`);
      }
      if (this.byId.has(block.id)) throw new Error(`Duplicate block id ${block.id}`);
      this.byId.set(block.id, block);
      // Real BlockAsset names repeat (e.g. ids 3 and 4 are both 草原の土);
      // first-wins by name keeps getByName useful without rejecting real data.
      if (!this.byName.has(block.name)) this.byName.set(block.name, block);
      maxId = Math.max(maxId, block.id);
    }
    this.maxId = maxId;
  }

  get(id: number): BlockDefinition | undefined {
    return this.byId.get(id);
  }

  getByName(name: string): BlockDefinition | undefined {
    return this.byName.get(name);
  }

  get all(): readonly BlockDefinition[] {
    return Array.from(this.byId.values());
  }

  isSolid(id: number): boolean {
    return this.byId.get(id)?.solid === true;
  }

  isTransparent(id: number): boolean {
    return this.byId.get(id)?.transparent === true;
  }

  isOpaque(id: number): boolean {
    const block = this.byId.get(id);
    return block !== undefined && block.solid && !block.transparent;
  }

  /** Derived fluid flag (water/magma/poison swamp); false for fixtures. */
  isFluid(id: number): boolean {
    return this.byId.get(id)?.fluid === true;
  }

  /** BlockParam HP, or undefined when the table has no authoritative value. */
  hpOf(id: number): number | undefined {
    return this.byId.get(id)?.hp;
  }

  /**
   * Base drops. Item-id fallbacks are only for legacy tables without a profile.
   */
  dropsFor(id: number, hasItem: (itemId: number) => boolean): readonly BlockDrop[] {
    const block = this.byId.get(id);
    if (block === undefined) return [];
    if (block.mining) return block.drops ?? [];
    if (block.drops !== undefined && block.drops.length > 0) return block.drops;
    if (block.itemId !== undefined && block.itemId > 0 && hasItem(block.itemId)) {
      return [{ item: block.itemId, count: 1 }];
    }
    if (hasItem(id)) return [{ item: id, count: 1 }];
    return [];
  }

  /** Palette indexed by block id, ready for the worker/mesher. */
  toMesherPalette(): MesherPalette {
    const palette: (import('./mesher').MesherPaletteEntry | undefined)[] = new Array(this.maxId + 1);
    for (const block of this.byId.values()) {
      palette[block.id] = {
        id: block.id,
        opaque: block.solid && !block.transparent,
        transparent: block.transparent,
        fluid: block.fluid,
        tiles: FACE_TILE_ORDER.map((key) => block.tiles[key]),
      };
    }
    return palette;
  }
}

export function parseBlockTable(data: unknown): BlockTable {
  if (typeof data !== 'object' || data === null) {
    throw new Error('Block table must be an object with a "blocks" array');
  }
  const blocksRaw = (data as Record<string, unknown>).blocks;
  if (!Array.isArray(blocksRaw)) {
    throw new Error('Block table: "blocks" must be an array');
  }

  const blocks: BlockDefinition[] = [];
  for (const raw of blocksRaw) {
    if (typeof raw !== 'object' || raw === null) throw new Error('Block table: entry is not an object');
    const record = raw as Record<string, unknown>;

    // Real pipeline table (real/tables/blocks.json): name is a locale object,
    // faces carry Variation ids, and `tile` is the interim atlas tile index.
    if (typeof record.variations === 'object' || typeof record.tile === 'number') {
      blocks.push(parseRealBlock(record));
      continue;
    }

    const id = record.id;
    const name = record.name;
    const solid = record.solid;
    const transparent = record.transparent;
    const tiles = record.tiles;

    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      throw new Error('Block table: each block needs a positive integer id');
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`Block table: block ${id} needs a name`);
    }
    if (typeof solid !== 'boolean' || typeof transparent !== 'boolean') {
      throw new Error(`Block table: block "${name}" needs boolean solid/transparent flags`);
    }
    if (typeof tiles !== 'object' || tiles === null) {
      throw new Error(`Block table: block "${name}" needs a tiles object`);
    }

    const tileRecord = tiles as Record<string, unknown>;
    for (const key of FACE_TILE_ORDER) {
      const tile = tileRecord[key];
      if (typeof tile !== 'number' || !Number.isInteger(tile) || tile < 0) {
        throw new Error(`Block table: block "${name}" needs a non-negative integer tile for "${key}"`);
      }
    }

    blocks.push({
      id,
      name,
      solid,
      transparent,
      tiles: {
        top: tileRecord.top as number,
        bottom: tileRecord.bottom as number,
        north: tileRecord.north as number,
        south: tileRecord.south as number,
        east: tileRecord.east as number,
        west: tileRecord.west as number,
      },
    });
  }

  return new BlockTable(blocks);
}

function parseRealBlock(record: Record<string, unknown>): BlockDefinition {
  const id = record.id;
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
    throw new Error('Block table: each real block needs a positive integer id');
  }
  if (typeof record.solid !== 'boolean' || typeof record.transparent !== 'boolean') {
    throw new Error(`Block table: real block ${id} needs boolean solid/transparent flags`);
  }
  const tile = record.tile;
  if (typeof tile !== 'number' || !Number.isInteger(tile) || tile < 0) {
    throw new Error(`Block table: real block ${id} needs a non-negative integer tile`);
  }

  const nameRaw = record.name;
  let name: string;
  if (typeof nameRaw === 'string' && nameRaw.length > 0) {
    name = nameRaw;
  } else if (typeof nameRaw === 'object' && nameRaw !== null) {
    const localized = nameRaw as Record<string, unknown>;
    const ja = typeof localized.ja === 'string' && localized.ja.length > 0 ? localized.ja : null;
    const en = typeof localized.en === 'string' && localized.en.length > 0 ? localized.en : null;
    name = ja ?? en ?? `block_${id}`;
  } else {
    name = `block_${id}`;
  }

  const variations: Record<string, readonly number[]> = {};
  if (typeof record.variations === 'object' && record.variations !== null) {
    for (const [key, value] of Object.entries(record.variations as Record<string, unknown>)) {
      if (Array.isArray(value)) variations[key] = value.filter((v): v is number => typeof v === 'number');
    }
  }

  const materialId = typeof record.materialId === 'number' ? record.materialId : undefined;
  const numeric = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  const hp = numeric(record.hp);
  const putEnableTop = numeric(record.putEnableTop);
  const putEnableSide = numeric(record.putEnableSide);
  const itemId = numeric(record.itemId);
  const useBlock = numeric(record.useBlock);
  const roomObject = numeric(record.roomObject);
  const fluid = record.fluid === true;
  const numericArray = (value: unknown): number[] | undefined => {
    if (!Array.isArray(value)) return undefined;
    const rows = value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return rows.length ? rows : undefined;
  };
  const holyWater = numericArray(record.holyWater);
  const holyWaterTop = numericArray(record.holyWaterTop);
  const drops: BlockDrop[] = [];
  if (Array.isArray(record.drops)) {
    for (const raw of record.drops) {
      if (typeof raw !== 'object' || raw === null) continue;
      const entry = raw as Record<string, unknown>;
      const item = numeric(entry.item);
      const count = numeric(entry.count);
      if (item !== undefined && item > 0 && count !== undefined && count > 0) {
        drops.push({ item, count });
      }
    }
  }

  // Per-face base tiles from the real block atlas are preferred; `tile` is the
  // interim all-faces fallback (and remains the top-face value for parity).
  const tilesRaw =
    typeof record.tiles === 'object' && record.tiles !== null
      ? (record.tiles as Record<string, unknown>)
      : {};
  const face = (key: string, fallback: number): number => {
    const value = tilesRaw[key];
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : fallback;
  };
  const tiles = {
    top: face('top', tile),
    bottom: face('bottom', tile),
    north: face('north', tile),
    south: face('south', tile),
    east: face('east', tile),
    west: face('west', tile),
  };

  return {
    id,
    name,
    solid: record.solid,
    transparent: record.transparent,
    tiles,
    ...(materialId !== undefined ? { materialId } : {}),
    ...(Object.keys(variations).length > 0 ? { variations } : {}),
    ...(hp !== undefined ? { hp } : {}),
    mining: readMining(record.mining),
    ...(putEnableTop !== undefined ? { putEnableTop } : {}),
    ...(putEnableSide !== undefined ? { putEnableSide } : {}),
    ...(itemId !== undefined ? { itemId } : {}),
    ...(useBlock !== undefined ? { useBlock } : {}),
    ...(roomObject !== undefined ? { roomObject } : {}),
    ...(connectedDrops(drops) ? { drops } : {}),
    ...(fluid ? { fluid } : {}),
    ...(holyWater !== undefined ? { holyWater } : {}),
    ...(holyWaterTop !== undefined ? { holyWaterTop } : {}),
  };
}

function connectedDrops(drops: readonly BlockDrop[]): boolean {
  return drops.length > 0;
}
