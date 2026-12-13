/**
 * Diorama actors (NPCs) parsed from the synced `tables/actors.json`.
 *
 * Join fact: a diorama header's `npcId` indexes **DioramaActorAsset**, not
 * TownNpcAsset (verified: stage01_01 npcId 28 = actor ピリン / Pippa). The
 * actor row carries hair/face/body model ids and its own display label; the
 * runtime uses the body GLB only (part assembly needs attachments the art
 * pipeline has not exported — c003/e998 is even absent from the catalog).
 * TownNpc rows are joined by exact Japanese name to give quest owners and idle
 * talk sequences.
 */
export interface LocalizedText {
  zh?: string | null;
  ja: string | null;
  en: string | null;
}

export interface ActorClips {
  idle: string | null;
  walk: string | null;
  run: string | null;
  attack: string | null;
  damage: string | null;
  death: string | null;
}

export interface ActorDefinition {
  id: number;
  name: LocalizedText;
  nameResolved: boolean;
  glb: string;
  clips: ActorClips;
  modelScale: number;
  defaultTimeline: number;
  bodyPath: string;
  bodyPathDeclared: string;
  modelAssembled: boolean;
  townNpcKey: number | null;
  idleLines: readonly LocalizedText[];
  missing?: boolean;
}

export class ActorTable {
  private readonly byId = new Map<number, ActorDefinition>();

  constructor(actors: readonly ActorDefinition[]) {
    for (const actor of actors) {
      if (!Number.isInteger(actor.id) || actor.id <= 0) throw new Error(`Actor table: invalid id ${actor.id}`);
      this.byId.set(actor.id, actor);
    }
  }

  get(id: number): ActorDefinition | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.byId.size;
  }

  all(): readonly ActorDefinition[] {
    return [...this.byId.values()];
  }

  name(id: number): string {
    const actor = this.byId.get(id);
    if (actor === undefined) return `actor ${id}`;
    return actor.name.en ?? actor.name.ja ?? `actor ${id}`;
  }
}

export function parseActorTable(data: unknown): ActorTable {
  const root = asObject(data, 'actors');
  const rows = root.actors;
  if (!Array.isArray(rows)) throw new Error('Actor table: "actors" must be an array');
  const actors: ActorDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'actor');
    if (record.missing === true) continue;
    const id = numberField(record, 'id');
    const name = localized(record.name);
    actors.push({
      id,
      name,
      nameResolved: record.nameResolved === true,
      glb: textField(record, 'glb') ?? '',
      clips: {
        idle: clipName(record.clips, 'idle'),
        walk: clipName(record.clips, 'walk'),
        run: clipName(record.clips, 'run'),
        attack: clipName(record.clips, 'attack'),
        damage: clipName(record.clips, 'damage'),
        death: clipName(record.clips, 'death'),
      },
      modelScale: typeof record.modelScale === 'number' ? record.modelScale : 1,
      defaultTimeline: typeof record.defaultTimeline === 'number' ? record.defaultTimeline : 0,
      bodyPath: textField(record, 'bodyPath') ?? '',
      bodyPathDeclared: textField(record, 'bodyPathDeclared') ?? '',
      modelAssembled: record.modelAssembled === true,
      townNpcKey: typeof record.townNpcKey === 'number' && record.townNpcKey > 0 ? record.townNpcKey : null,
      idleLines: Array.isArray(record.idleLines)
        ? record.idleLines.map((line) => localized(line))
        : [],
    });
  }
  return new ActorTable(actors);
}

/** Strips EventScene markup: `<key>`, `<speaker(Name)>`, `<pname>`, `<br>`, … */
export function cleanDialogueText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<pname>/gi, 'you')
    .replace(/<[^>]*>/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Picks the best available line for the current UI locale. */
export function dialogueText(line: LocalizedText | null | undefined, locale: 'en' | 'ja' = 'en'): string | null {
  if (line === null || line === undefined) return null;
  const primary = locale === 'en' ? line.en : line.ja;
  const fallback = locale === 'en' ? line.ja : line.en;
  const chosen = typeof primary === 'string' && primary.length > 0 ? primary : fallback;
  if (typeof chosen !== 'string' || chosen.length === 0) return null;
  return cleanDialogueText(chosen);
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Actor table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Actor table: "${key}" must be a number`);
  return value;
}

function textField(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function clipName(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  return textField(record, key);
}

export function localized(value: unknown): LocalizedText {
  if (typeof value !== 'object' || value === null) return { ja: null, en: null };
  const record = value as Record<string, unknown>;
  return { ja: textField(record, 'ja'), en: textField(record, 'en') };
}
