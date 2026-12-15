/**
 * Quest-owner body catalog (W9): parsed from `tables/town_npc_bodies.json`.
 *
 * The catalog resolves `TownNpc._Name` → `DioramaActorAsset._Name` →
 * `_BodyModel` → `CharacterModelAsset._Path` for all 25 quest owners, plus the
 * `modelStandIns` map for model rows whose prefab is absent from the Chara
 * bundle (e.g. `c003/e998 → c003/e008`).
 *
 * Engine model ids follow the manifest convention used by the sync script:
 * a human body path `gra/chara/human/c004/e303/e303` is shipped (or would be
 * shipped) as `character:npc_c004_e303`. The runtime only spawns a body when
 * that id exists in the manifest; otherwise it walks
 *   owner body → modelStandIn → actors.json body → documented c003/e008 fallback.
 * (W10-PACK2 ships all 25 owner bodies (ch1 6/6, ch2 5/6, ch3 6/6, ch4 7/7);
 * the scary-looking "not part of the payload" comment from W9 no longer
 * applies — the manifest is lazy and only placed bodies are fetched.)
 */

export interface NpcBodyPart {
  modelId: number | null;
  path: string;
  glb: string | null;
  exported: boolean;
}

export interface NpcBodyOwner {
  ownerId: number;
  actorName: string;
  name: string;
  /** DioramaActorAsset id the owner resolves through (may be shared). */
  actor: number | null;
  actorLabel: string;
  bodyGlb: string | null;
  bodyPath: string;
  hair: NpcBodyPart | null;
  face: NpcBodyPart | null;
  standIn: string | null;
  resolved: boolean;
}

export interface NpcStandIn {
  path: string;
  standIn: string | null;
  exportedGlb: boolean;
  label: string;
}

export interface NpcModelChoice {
  modelId: string;
  source: 'owner-body' | 'model-standin' | 'owner-body-unexported' | 'standin-unexported'
    | 'actors-table' | 'fallback-c003-e008';
}

/** `…/human/c004/e303/e303[.glb]` → `character:npc_c004_e303`. */
export function engineModelIdForBodyPath(bodyPath: string): string | null {
  const cleaned = bodyPath.replace(/^art\/characters\//, '').replace(/\.glb$/, '');
  const parts = cleaned.split('/');
  if (parts.length < 3) return null;
  const family = parts[parts.length - 3];
  const body = parts[parts.length - 2];
  if (!/^c\d{3}$/.test(family) || !/^[a-z]\d{3}$/.test(body)) return null;
  return `character:npc_${family}_${body}`;
}

export class NpcBodyTable {
  private readonly byOwner = new Map<number, NpcBodyOwner>();
  private readonly byActor = new Map<number, NpcBodyOwner>();
  private readonly standIns = new Map<string, NpcStandIn>();

  constructor(owners: readonly NpcBodyOwner[], standIns: ReadonlyMap<string, NpcStandIn> = new Map()) {
    for (const owner of owners) {
      this.byOwner.set(owner.ownerId, owner);
      if (owner.actor !== null && !this.byActor.has(owner.actor)) this.byActor.set(owner.actor, owner);
    }
    for (const [path, standIn] of standIns) this.standIns.set(normalizeBodyPath(path), standIn);
  }

  get count(): number {
    return this.byOwner.size;
  }

  owner(ownerId: number): NpcBodyOwner | undefined {
    return this.byOwner.get(ownerId);
  }

  ownerForActor(actorId: number): NpcBodyOwner | undefined {
    return this.byActor.get(actorId);
  }

  standInFor(bodyPath: string): NpcStandIn | undefined {
    return this.standIns.get(normalizeBodyPath(bodyPath));
  }

  /** Owner body path for a DioramaActor id (null when the actor owns nothing). */
  bodyPathForActor(actorId: number): string | null {
    return this.byActor.get(actorId)?.bodyPath ?? null;
  }

  owners(): readonly NpcBodyOwner[] {
    return [...this.byOwner.values()];
  }
}

/** Picks the spawn model id with the documented precedence. Pure. */
export function resolveNpcModelChoice(args: {
  actorId: number;
  /** actors.json body id for this actor (may be null for later chapters). */
  actorsTableModelId: string | null;
  bodies: NpcBodyTable | null;
  /** Owner key from actor_dialogue when the actor row is absent from actors.json. */
  ownerKey?: number | null;
  /** True when the id is present in the shipped manifest. */
  isShipped(modelId: string): boolean;
}): NpcModelChoice | null {
  const { bodies, isShipped } = args;
  const fallback = 'character:npc_c003_e008';
  const owner = bodies?.ownerForActor(args.actorId)
    ?? (args.ownerKey !== null && args.ownerKey !== undefined && bodies !== null
      ? bodies.owner(args.ownerKey)
      : undefined);

  if (owner !== undefined) {
    const ownerModel = engineModelIdForBodyPath(owner.bodyPath);
    if (ownerModel !== null && isShipped(ownerModel)) return { modelId: ownerModel, source: 'owner-body' };
    const standInPath = owner.standIn ?? bodies?.standInFor(owner.bodyPath)?.standIn ?? null;
    const standInModel = standInPath === null ? null : engineModelIdForBodyPath(standInPath);
    if (standInModel !== null && isShipped(standInModel)) {
      return { modelId: standInModel, source: 'model-standin' };
    }
  }

  if (args.actorsTableModelId !== null && isShipped(args.actorsTableModelId)) {
    return { modelId: args.actorsTableModelId, source: 'actors-table' };
  }
  if (args.actorId > 0 && isShipped(fallback)) return { modelId: fallback, source: 'fallback-c003-e008' };
  return null;
}

export function parseNpcBodyTable(data: unknown): NpcBodyTable {
  const root = asObject(data, 'town_npc_bodies');
  const ownersRaw = root.owners;
  if (!Array.isArray(ownersRaw)) throw new Error('Npc body table: "owners" must be an array');
  const owners: NpcBodyOwner[] = [];
  for (const raw of ownersRaw) {
    const record = asObject(raw, 'owner');
    const bodyPath = typeof record.bodyPath === 'string'
      ? record.bodyPath
      : typeof record.bodyGlb === 'string'
        ? record.bodyGlb
        : '';
    owners.push({
      ownerId: numberField(record, 'ownerId'),
      actorName: typeof record.actorName === 'string' ? record.actorName : '',
      name: typeof record.name === 'string' ? record.name : '',
      actor: typeof record.actor === 'number' ? record.actor : null,
      actorLabel: typeof record.actorLabel === 'string' ? record.actorLabel : '',
      bodyGlb: typeof record.bodyGlb === 'string' ? record.bodyGlb : null,
      bodyPath,
      hair: partOf(record.hair),
      face: partOf(record.face),
      standIn: typeof record.standIn === 'string' ? record.standIn : null,
      resolved: record.resolved === true,
    });
  }
  const standInsRaw = root.modelStandIns;
  const standIns = new Map<string, NpcStandIn>();
  if (typeof standInsRaw === 'object' && standInsRaw !== null && !Array.isArray(standInsRaw)) {
    for (const [path, raw] of Object.entries(standInsRaw as Record<string, unknown>)) {
      const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      standIns.set(normalizeBodyPath(path), {
        path,
        standIn: typeof record.standIn === 'string' ? record.standIn : null,
        exportedGlb: record.exportedGlb === true,
        label: typeof record.label === 'string' ? record.label : '',
      });
    }
  }
  return new NpcBodyTable(owners, standIns);
}

function partOf(value: unknown): NpcBodyPart | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.path !== 'string') return null;
  return {
    modelId: typeof record.modelId === 'number' ? record.modelId : null,
    path: record.path,
    glb: typeof record.glb === 'string' ? record.glb : null,
    exported: record.exported === true,
  };
}

function normalizeBodyPath(path: string): string {
  return path.replace(/^art\/characters\//, '').replace(/\.glb$/, '');
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Npc body table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Npc body table: "${key}" must be a number`);
  }
  return value;
}
