/**
 * RoomAsset + RoomObjectAsset. TownRoomManager.Review (0x56F930) scores
 * material and furniture separately from the room definition bonus.
 * GetRoomId (0x56B390) reserves exact object requirements before ranked ones.
 */
export interface RoomReviewObject {
  score: number;
  category: number;
  rank: number;
}

// GameConfigAsset rows 162, 163, 164 and 165, respectively.
const RATE = { furniture: 500, duplicate: 100, wall: 500, floor: 500 };

function ranked(id: number): boolean { return id >= 551 && id <= 600; }

export interface RoomRequirementObject {
  id: number;
  count: number;
  name: string | null;
  blocks: readonly number[];
  bgParts: readonly number[];
}

export interface RoomDefinition {
  id: number;
  type: number;
  score: number;
  name: { ja: string | null; zh: string | null; en: string | null };
  kind: { ja: string | null; zh: string | null; en: string | null };
  objects: readonly RoomRequirementObject[];
}

export interface RoomLimits {
  minWidth: number;
  maxWidth: number;
  minArea: number;
  maxArea: number;
  source: string;
}

export interface StarterKit {
  shellItem: number;
  shellBlockId: number;
  shellCount: number;
  derivation: string;
}

export interface RoomMissingRequirement {
  objectId: number;
  name: string | null;
  required: number;
  have: number;
  /** True when some BlockAsset carries this _RoomObject (runtime-countable). */
  blockRepresentable: boolean;
}

export interface RoomMatch {
  room: RoomDefinition;
  satisfied: boolean;
  missing: readonly RoomMissingRequirement[];
}

export class RoomTable {
  readonly rooms: readonly RoomDefinition[];
  readonly limits: RoomLimits;
  readonly starterKit: StarterKit;
  /** Approximate light-source block id (wave 5 QA stand-in, default 249). */
  readonly lampBlockId: number;

  readonly review: ReadonlyMap<number, RoomReviewObject>;

  constructor(
    rooms: readonly RoomDefinition[], limits: RoomLimits, starterKit: StarterKit,
    lampBlockId = 249, review: ReadonlyMap<number, RoomReviewObject> = new Map(),
  ) {
    this.review = review;
    this.rooms = rooms;
    this.limits = limits;
    this.starterKit = starterKit;
    this.lampBlockId = lampBlockId;
  }

  get(id: number): RoomDefinition | undefined {
    return this.rooms.find((room) => room.id === id);
  }

  /** Review final integer arithmetic, including the duplicate rate before division. */
  score(
    counts: ReadonlyMap<number, number>, match: RoomMatch | null, wall: number, floor: number,
  ): number {
    let furniture = 0;
    for (const [id, count] of counts) {
      if (count <= 0) continue;
      const value = this.review.get(id)?.score ?? 0;
      furniture += value * (100 + (count - 1) * RATE.duplicate);
    }
    return Math.trunc(floor * RATE.floor / 100) + Math.trunc(wall * RATE.wall / 100) +
      Math.trunc(Math.trunc(furniture / 100) * RATE.furniture / 100) + (match?.room.score ?? 0);
  }

  /**
   * Matches room-object counts against every room definition, best (highest
   * score) first. The real GetRoomId skips rows whose `_Type` is 0; room 1
   * (空き部屋) is type 1 and remains the empty-room default.
   */
  match(counts: ReadonlyMap<number, number>): readonly RoomMatch[] {
    const results: RoomMatch[] = [];
    // The native scan consumes lower ranks first. IDs 551..600 are
    // predicates, never tangible objects in the player's inventory.
    const concrete = [...counts.keys()].filter(id => !ranked(id) && this.review.has(id))
      .sort((a, b) => this.review.get(a)!.rank - this.review.get(b)!.rank);
    for (const room of this.rooms) {
      if (room.type === 0) continue;
      const missing: RoomMissingRequirement[] = [];
      const available = new Map(counts);
      const ordered = [
        ...room.objects.filter(req => !ranked(req.id)),
        ...room.objects.filter(req => ranked(req.id)),
      ];
      for (const requirement of ordered) {
        const predicate = ranked(requirement.id) ? this.review.get(requirement.id) : undefined;
        let have = 0;
        if (predicate) {
          for (const id of concrete) {
            const obj = this.review.get(id)!;
            if (obj.category !== predicate.category || obj.rank < predicate.rank) continue;
            const left = available.get(id) ?? 0;
            const take = Math.min(left, requirement.count - have);
            available.set(id, left - take);
            have += take;
            if (have === requirement.count) break;
          }
        } else {
          const left = available.get(requirement.id) ?? 0;
          have = Math.min(left, requirement.count);
          available.set(requirement.id, left - have);
        }
        if (have < requirement.count) {
          missing.push({
            objectId: requirement.id,
            name: requirement.name,
            required: requirement.count,
            have,
            blockRepresentable: requirement.blocks.length > 0,
          });
        }
      }
      results.push({ room, satisfied: missing.length === 0, missing });
    }
    results.sort((a, b) => {
      if (a.satisfied !== b.satisfied) return a.satisfied ? -1 : 1;
      if (b.room.score !== a.room.score) return b.room.score - a.room.score;
      return a.room.id - b.room.id;
    });
    return results;
  }
}

export function parseRoomTable(data: unknown): RoomTable {
  const root = asObject(data, 'rooms');
  const limitsRaw = asObject(root.limits, 'rooms.limits');
  const starterRaw = asObject(root.starterKit, 'rooms.starterKit');
  const rows = root.rooms;
  if (!Array.isArray(rows)) throw new Error('Room table: "rooms" must be an array');

  const rooms: RoomDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'room');
    const objectsRaw = record.objects;
    const objects: RoomRequirementObject[] = [];
    if (Array.isArray(objectsRaw)) {
      for (const entry of objectsRaw) {
        const object = asObject(entry, 'room.object');
        objects.push({
          id: numberField(object, 'id'),
          count: numberField(object, 'count'),
          name: textOrNull(object.name),
          blocks: numberArray(object.blocks),
          bgParts: numberArray(object.bgParts),
        });
      }
    }
    rooms.push({
      id: numberField(record, 'id'),
      type: numberField(record, 'type'),
      score: numberField(record, 'score'),
      name: localized(record.name),
      kind: localized(record.kind),
      objects,
    });
  }

  // Earlier offline packs contain only the room definitions.
  const review = new Map<number, RoomReviewObject>();
  if (root.review !== undefined) {
    if (!Array.isArray(root.review)) throw new Error('Room table: review must be an array');
    for (const row of root.review) {
      if (!Array.isArray(row) || row.length !== 4 || !row.every(Number.isInteger)) {
        throw new Error('Room table: expected [id, score, category, rank] in review');
      }
      const [id, score, category, rank] = row;
      review.set(id, { score, category, rank });
    }
  }

  return new RoomTable(
    rooms,
    {
      minWidth: numberField(limitsRaw, 'minWidth'),
      maxWidth: numberField(limitsRaw, 'maxWidth'),
      minArea: numberField(limitsRaw, 'minArea'),
      maxArea: numberField(limitsRaw, 'maxArea'),
      source: textOrNull(limitsRaw.source) ?? 'GameConfigAsset rows 166-169',
    },
    {
      shellItem: numberField(starterRaw, 'shellItem'),
      shellBlockId: numberField(starterRaw, 'shellBlockId'),
      shellCount: numberField(starterRaw, 'shellCount'),
      derivation: textOrNull(starterRaw.derivation) ?? '',
    },
    typeof root.lampBlockId === 'number' ? root.lampBlockId : 249,
    review,
  );
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Room table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Room table: "${key}" must be a finite number`);
  }
  return value;
}

function numberArray(value: unknown): readonly number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is number => typeof entry === 'number');
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function localized(value: unknown): { ja: string | null; zh: string | null; en: string | null } {
  if (typeof value !== 'object' || value === null) return { ja: null, zh: null, en: null };
  const record = value as Record<string, unknown>;
  return {
    ja: textOrNull(record.ja),
    zh: textOrNull(record.zh),
    en: textOrNull(record.en),
  };
}
