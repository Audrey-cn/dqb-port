/**
 * Item icon table from `tables/../icons/index.json` (item -> icon id; PNGs live
 * at `real/icons/<icon>.png`). HUD hotbar uses these instead of a shared
 * placeholder sprite.
 */
export interface IconEntry {
  item: number;
  icon: number;
  png: string;
}

export class IconTable {
  private readonly byItem = new Map<number, IconEntry>();
  private readonly baseUrl: string;

  constructor(entries: readonly IconEntry[], baseUrl = '/assets/') {
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    for (const entry of entries) this.byItem.set(entry.item, entry);
  }

  get count(): number {
    return this.byItem.size;
  }

  /** Same-origin URL for the item icon, or null when the item has none. */
  url(itemId: number): string | null {
    const entry = this.byItem.get(itemId);
    if (entry === undefined) return null;
    return `${this.baseUrl}${entry.png}`;
  }
}

export function parseIconTable(data: unknown, baseUrl = '/assets/'): IconTable {
  const root = asObject(data, 'icons');
  const rows = root.items;
  if (!Array.isArray(rows)) throw new Error('Icon table: "items" must be an array');
  const entries: IconEntry[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'icon');
    const item = record.item;
    const icon = record.icon;
    const png = record.png;
    if (typeof item !== 'number' || typeof icon !== 'number' || typeof png !== 'string') continue;
    entries.push({ item, icon, png });
  }
  return new IconTable(entries, baseUrl);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Icon table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}
