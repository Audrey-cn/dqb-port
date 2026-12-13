/**
 * Runtime item table, parsed from the synced real `tables/items.json`.
 *
 * IMPORTANT data fact: no GOP table has a stack/max-stack field (searched all
 * 400 exported tables). The original inventory therefore has no per-kind stack
 * cap in the data; the runtime models one slot per item kind with an uncapped
 * count and an overflow list for pickups that do not fit the 9 hotbar slots.
 * `block`/`bgPart` are the placement targets from ItemUseAsset.
 */
import {readGear, type Gear} from './equipment.ts';

export interface LocalizedText {
  ja: string | null;
  zh: string | null;
  en: string | null;
}

export interface ItemWeaponData {
  id: number;
  attack: number;
  attackToBlock: number;
  attribute?: number;
  level: number;
  durability: number;
}

export interface ItemDefinition {
  id: number;
  name: LocalizedText;
  category: number;
  kind: number;
  sort: number;
  use: number;
  /** Block id this item places (ItemUseAsset `_Block`), 0 = not a block. */
  block: number;
  /** BGParts id this item places (ItemUseAsset `_BGParts`), 0 = not a prop. */
  bgPart: number;
  /** ItemWeaponAsset row for weapons, null otherwise. */
  weapon: ItemWeaponData | null;
  equipment?: Gear;
}

export type Locale = 'en' | 'ja' | 'zh';

export function localizedName(value: LocalizedText | null | undefined, locale: Locale = 'en'): string {
  if (value === null || value === undefined) return '';
  const order: readonly (keyof LocalizedText)[] =
    locale === 'en' ? ['en', 'ja', 'zh'] : locale === 'zh' ? ['zh', 'en', 'ja'] : ['ja', 'en', 'zh'];
  for (const key of order) {
    const text = value[key];
    if (typeof text === 'string' && text.length > 0) return text;
  }
  return '';
}

export class ItemTable {
  private readonly byId = new Map<number, ItemDefinition>();
  private readonly partNames = new Map<number, LocalizedText>();

  readonly locale: Locale;
  constructor(items: readonly ItemDefinition[], locale: Locale = 'en') {
    this.locale = locale;
    for (const item of items) {
      if (!Number.isInteger(item.id) || item.id <= 0) {
        throw new Error(`Item table: invalid id ${item.id}`);
      }
      if (this.byId.has(item.id)) throw new Error(`Item table: duplicate item id ${item.id}`);
      this.byId.set(item.id, item);
      // Seeds can share a BGPart with the mature decorative item. Only
      // use this reverse lookup for labels, never to award a drop.
      if (item.bgPart > 0) this.partNames.set(item.bgPart, item.name);
    }
  }

  get count(): number {
    return this.byId.size;
  }

  get(id: number): ItemDefinition | undefined {
    return this.byId.get(id);
  }

  has(id: number): boolean {
    return this.byId.has(id);
  }

  partName(key: number): string {
    return localizedName(this.partNames.get(key), this.locale);
  }

  all(): readonly ItemDefinition[] {
    return Array.from(this.byId.values());
  }

  name(id: number, locale: Locale = this.locale): string {
    const item = this.byId.get(id);
    if (item === undefined) return `item ${id}`;
    if (locale === 'zh' && !item.name.zh) {
      if (id === 1108) return '温泉水块';
      if (id === 1112) return '水块';
    }
    const text = localizedName(item.name, locale);
    return text.length > 0 ? text : `item ${id}`;
  }

  /** Block id placed by this item, or 0. */
  blockOf(itemId: number): number {
    const block = this.byId.get(itemId)?.block ?? 0;
    return block > 0 && block !== 255 ? block : 0;
  }
}

export function parseItemTable(data: unknown, locale: Locale = 'en'): ItemTable {
  const root = asObject(data, 'items');
  const rows = root.items;
  if (!Array.isArray(rows)) throw new Error('Item table: "items" must be an array');

  const items: ItemDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'item');
    const id = integer(record, 'id');
    if (id <= 0) throw new Error(`Item table: item id must be > 0 (got ${id})`);
    items.push({
      id,
      name: {
        ja: text(record.name, 'ja'),
        zh: text(record.name, 'zh'),
        en: text(record.name, 'en'),
      },
      category: numberField(record, 'category'),
      kind: numberField(record, 'kind'),
      sort: numberField(record, 'sort'),
      use: numberField(record, 'use'),
      block: numberField(record, 'block'),
      bgPart: numberField(record, 'bgPart'),
      weapon: parseWeapon(record.weapon),
      equipment: readGear(record.equipment),
    });
  }
  return new ItemTable(items,locale);
}

function parseWeapon(value: unknown): ItemWeaponData | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const numberOr = (key: string, fallback: number): number =>
    typeof record[key] === 'number' && Number.isFinite(record[key] as number) ? (record[key] as number) : fallback;
  const id = numberOr('id', 0);
  if (id <= 0) return null;
  return {
    id,
    attack: numberOr('attack', 0),
    attackToBlock: numberOr('attackToBlock', 0),
    attribute: numberOr('attribute', 0),
    level: numberOr('level', 0),
    durability: numberOr('durability', 0),
  };
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Item table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function integer(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`Item table: "${key}" must be an integer`);
  }
  return value;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Item table: "${key}" must be a finite number`);
  }
  return value;
}

function text(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = (value as Record<string, unknown>)[key];
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}
