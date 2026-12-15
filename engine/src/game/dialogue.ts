/**
 * Actor dialogue table (W9): parsed from the synced `tables/actor_dialogue.json`
 * (spec/dialogue.md, built by pipeline/data/build_dialogue.py).
 *
 * Data fact: a world header's `npcId` indexes **DioramaActorAsset**, not
 * TownNpcAsset. Only 16 of the 155 placed actors have TownNpcTalk rows; the
 * other 139 are position markers/dummies with no authored idle chatter. This
 * table gives every placed actor a usable line through a documented resolution
 * order:
 *
 *   townnpctalk  → owner's TownNpcTalkAsset sequences (up to 3 lines)
 *   quest_begin  → the owned quest's begin scene text
 *   baloon       → deterministic BalloonAsset row `keys[actorId % 1247]`
 *   generic      → port stand-in greeting (never reached for placed actors)
 *
 * Lines keep the raw EventScene markup; `dialogueText`/`cleanDialogueText` in
 * actors.ts strips it at render time, exactly like the talk rows.
 */
import { cleanDialogueText } from './actors';
import type { LocalizedText } from './actors';

export type DialogueKind = 'townnpctalk' | 'quest_begin' | 'baloon' | 'generic';

export interface DialogueQuestRef {
  id: number;
  type: number;
  begin: LocalizedText | null;
  complete: LocalizedText | null;
}

export interface DialogueActor {
  actorId: number;
  /** DioramaActor label (may be a marker/dummy name like 汎用座標7). */
  label: string;
  /** Resolved character name (null for markers/dummies). */
  name: LocalizedText | null;
  kind: DialogueKind;
  lines: readonly LocalizedText[];
  /** TownNpcAsset key when the actor is a quest owner (from the owner match). */
  ownerKey: number | null;
  ownerName: LocalizedText | null;
  quests: readonly DialogueQuestRef[];
}

export interface DialogueCounts {
  actors: number;
  byKind: Partial<Record<DialogueKind, number>>;
  withOwner: number;
  withQuests: number;
}

export class DialogueTable {
  private readonly byId = new Map<number, DialogueActor>();
  readonly genericGreeting: LocalizedText;
  readonly counts: DialogueCounts;

  constructor(
    actors: readonly DialogueActor[],
    genericGreeting: LocalizedText = { ja: 'こんにちは！', en: 'Hello!' },
    counts?: DialogueCounts,
  ) {
    for (const actor of actors) this.byId.set(actor.actorId, actor);
    this.genericGreeting = genericGreeting;
    this.counts = counts ?? {
      actors: actors.length,
      byKind: {},
      withOwner: actors.filter((actor) => actor.ownerKey !== null).length,
      withQuests: actors.filter((actor) => actor.quests.length > 0).length,
    };
  }

  get(actorId: number): DialogueActor | undefined {
    return this.byId.get(actorId);
  }

  get count(): number {
    return this.byId.size;
  }

  all(): readonly DialogueActor[] {
    return [...this.byId.values()];
  }

  /** UI text for one line: the interface locale, falling back to the other. */
  line(actorId: number, locale: 'en' | 'ja' = 'en', index = 0): string | null {
    const actor = this.byId.get(actorId);
    if (actor === undefined || actor.lines.length === 0) {
      return locale === 'ja' ? cleanDialogueText(this.genericGreeting.ja ?? '') || null : null;
    }
    const line = actor.lines[index % actor.lines.length];
    const primary = locale === 'ja' ? line.ja : line.en;
    const fallback = locale === 'ja' ? line.en : line.ja;
    const chosen = primary ?? fallback;
    if (chosen === null) return null;
    return cleanDialogueText(chosen);
  }

  /** All lines of one actor in the UI locale (talk rows first, then balloons). */
  lines(actorId: number, locale: 'en' | 'ja' = 'en'): string[] {
    const actor = this.byId.get(actorId);
    if (actor === undefined) return [];
    const out: string[] = [];
    for (const line of actor.lines) {
      const primary = locale === 'ja' ? line.ja : line.en;
      const fallback = locale === 'ja' ? line.en : line.ja;
      const chosen = primary ?? fallback;
      if (chosen !== null) out.push(cleanDialogueText(chosen));
    }
    return out;
  }

  questIds(actorId: number): readonly number[] {
    return this.byId.get(actorId)?.quests.map((quest) => quest.id) ?? [];
  }

  kind(actorId: number): DialogueKind | null {
    return this.byId.get(actorId)?.kind ?? null;
  }
}

export function parseDialogueTable(data: unknown): DialogueTable {
  const root = asObject(data, 'actor_dialogue');
  const rows = root.actors;
  if (!Array.isArray(rows)) throw new Error('Dialogue table: "actors" must be an array');
  const actors: DialogueActor[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'actor');
    const actorId = numberField(record, 'actorId');
    const kind = kindField(record.kind);
    const owner = asOptionalObject(record.owner);
    const ownerKey = owner !== null && typeof owner.townNpc === 'number' ? owner.townNpc : null;
    actors.push({
      actorId,
      label: typeof record.label === 'string' ? record.label : `actor ${actorId}`,
      name: record.name === null || record.name === undefined ? null : localized(record.name),
      kind,
      lines: Array.isArray(record.lines)
        ? record.lines.map((line) => localized(line)).filter((line) => line.ja !== null || line.en !== null)
        : [],
      ownerKey,
      ownerName: owner === null ? null : localized(owner.name),
      quests: Array.isArray(record.quests)
        ? record.quests.map((rawQuest) => {
          const quest = asObject(rawQuest, 'quest');
          return {
            id: numberField(quest, 'id'),
            type: typeof quest.type === 'number' ? quest.type : 0,
            begin: quest.begin === null || quest.begin === undefined ? null : localized(quest.begin),
            complete: quest.complete === null || quest.complete === undefined ? null : localized(quest.complete),
          };
        })
        : [],
    });
  }
  const countsRaw = asOptionalObject(root.counts);
  const counts: DialogueCounts | undefined = countsRaw === null
    ? undefined
    : {
      actors: typeof countsRaw.actors === 'number' ? countsRaw.actors : actors.length,
      byKind: asOptionalObject(countsRaw.byKind) as Partial<Record<DialogueKind, number>> ?? {},
      withOwner: typeof countsRaw.withOwner === 'number' ? countsRaw.withOwner : 0,
      withQuests: typeof countsRaw.withQuests === 'number' ? countsRaw.withQuests : 0,
    };
  return new DialogueTable(actors, localized(root.genericGreeting), counts);
}

function kindField(value: unknown): DialogueKind {
  return value === 'townnpctalk' || value === 'quest_begin' || value === 'baloon' || value === 'generic'
    ? value
    : 'generic';
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Dialogue table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function asOptionalObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Dialogue table: "${key}" must be a number`);
  }
  return value;
}

function localized(value: unknown): LocalizedText {
  if (typeof value !== 'object' || value === null) return { ja: null, en: null };
  const record = value as Record<string, unknown>;
  return {
    ja: typeof record.ja === 'string' && record.ja.length > 0 ? record.ja : null,
    en: typeof record.en === 'string' && record.en.length > 0 ? record.en : null,
  };
}
