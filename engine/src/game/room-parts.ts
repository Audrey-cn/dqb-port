/**
 * BGParts metadata needed by the real room algorithm (`tables/room_parts.json`).
 *
 * BGParts._Param → BlockParam._Gimmick → BlockGimmick._Type.
 * Room seeds are ordinary doors (6) and gates (10). Travel portals use
 * a different interaction even when the translated name contains "door".
 */
export interface RoomPartSize {
  x: number;
  y: number;
  z: number;
}

export interface RoomPart {
  id: number;
  label: string | null;
  cell: number;
  size: RoomPartSize;
  roomObject: number;
  light: boolean;
  door: boolean;
  kind?: number;
  gimmick?: number;
  stationIds?: readonly number[];
  /** Curated art GLB path (relative to /assets), null when not copied. */
  glb: string | null;
}

export class RoomPartTable {
  private readonly byId = new Map<number, RoomPart>();

  constructor(parts: readonly RoomPart[]) {
    for (const part of parts) this.byId.set(part.id, part);
  }

  get(id: number): RoomPart | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.byId.size;
  }

  door(id: number): boolean {
    return this.byId.get(id)?.door === true;
  }

  isLight(id: number): boolean {
    return this.byId.get(id)?.light === true;
  }

  /** BGPartsAsset `_RoomObject` for the part (0 when unknown/absent). */
  roomObject(id: number): number {
    return this.byId.get(id)?.roomObject ?? 0;
  }
}

export function parseRoomParts(data: unknown): RoomPartTable {
  const root = asObject(data, 'room_parts');
  const rows = root.parts;
  if (!Array.isArray(rows)) throw new Error('Room parts: "parts" must be an array');
  const parts: RoomPart[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'part');
    const sizeRaw = asObject(record.size, 'part.size');
    const id = numberField(record, 'id');
    parts.push({
      id,
      label: typeof record.label === 'string' && record.label.length > 0 ? record.label : null,
      cell: numberField(record, 'cell'),
      size: {
        x: numberField(sizeRaw, 'x'),
        y: numberField(sizeRaw, 'y'),
        z: numberField(sizeRaw, 'z'),
      },
      roomObject: numberField(record, 'roomObject'),
      light: record.isLight === true ||
        record.isLightSwitch === 1 ||
        (typeof record.pointLightRadius === 'number' && record.pointLightRadius > 0),
      kind: typeof record.kind==='number' ? record.kind : undefined,
      gimmick: typeof record.gimmick==='number' ? record.gimmick : undefined,
      stationIds: Array.isArray(record.stationIds) && record.stationIds.every(Number.isInteger)
        ? record.stationIds : undefined,
      door: record.kind===undefined ? record.door === true : record.kind===6 || record.kind===10,
      glb: typeof record.glb === 'string' && record.glb.length > 0 ? record.glb : null,
    });
  }
  return new RoomPartTable(parts);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Room parts: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Room parts: "${key}" must be a number`);
  return value;
}
