/**
 * Chapter/stage rows.
 *
 * Two shapes are parsed by one reader:
 *  - `tables/stages.json` (wave 4, `joined/stage.jsonl`): id/name/hp/strength/
 *    defence/startItems.
 *  - `tables/stages_all.json` (wave 7 runtime export): the same plus
 *    `chapter`, `biomeMap`, `startDiorama`, `townDiorama`, `stageStartEvent`,
 *    `stageResult`, `questIds`, `dioramas[]` and `levels[]`.
 *
 * Chapter = StageAsset id (spec/stages.md §1.2): 1..4 = story chapters,
 * 5 = free craft, 0/6 = debug/editor. Player stats and start items are the
 * StageAsset row written by NewGame; start items are granted once per fresh
 * save (the wave-4 weapon-only filter was a stand-in and is gone).
 */
import type { LocalizedText } from './actors';

export interface StageItem {
  item: number;
  count: number;
}

export interface StageDiorama {
  id: number;
  label: string | null;
  level: string | null;
  levelArea: number;
  biome: number;
  contents: number;
  fixed: { x: number; y: number; z: number };
  levelPresent: boolean;
}

export interface StageDefinition {
  id: number;
  /** Story chapter (1..4); null for debug/editor/free-craft rows. */
  chapter: number | null;
  name: LocalizedText;
  hp: number;
  strength: number;
  defence: number;
  startItems: readonly StageItem[];
  biomeMap: string | null;
  startDiorama: number;
  townDiorama: number;
  waveDiorama: number;
  waveCenter: number;
  stageStartEvent: number;
  stageResult: number;
  questIds: readonly number[];
  dioramas: readonly StageDiorama[];
  levels: readonly string[];
}

export class StageTable {
  private readonly byId = new Map<number, StageDefinition>();

  constructor(stages: readonly StageDefinition[]) {
    for (const stage of stages) this.byId.set(stage.id, stage);
  }

  get(id: number): StageDefinition | undefined {
    return this.byId.get(id);
  }

  /** Looks a row up by its story chapter number (1..4). */
  getByChapter(chapter: number): StageDefinition | undefined {
    for (const stage of this.byId.values()) {
      if (stage.chapter === chapter) return stage;
    }
    return undefined;
  }

  get count(): number {
    return this.byId.size;
  }

  all(): readonly StageDefinition[] {
    return [...this.byId.values()];
  }
}

export function parseStageTable(data: unknown): StageTable {
  const root = asObject(data, 'stages');
  const rows = root.stages;
  if (!Array.isArray(rows)) throw new Error('Stage table: "stages" must be an array');
  const stages: StageDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'stage');
    const itemsRaw = Array.isArray(record.startItems) ? record.startItems : [];
    const startItems: StageItem[] = [];
    for (const entry of itemsRaw) {
      const object = asObject(entry, 'stage.startItem');
      const item = numberField(object, 'item');
      const count = numberField(object, 'count');
      if (item > 0 && count > 0) startItems.push({ item, count });
    }
    const id = numberField(record, 'id');
    const chapterRaw = record.chapter;
    const chapter = typeof chapterRaw === 'number' && Number.isInteger(chapterRaw)
      ? chapterRaw
      // Legacy joined table has no chapter column: 1..4 are story chapters.
      : id >= 1 && id <= 4 ? id : null;
    const dioramasRaw = Array.isArray(record.dioramas) ? record.dioramas : [];
    const dioramas: StageDiorama[] = [];
    for (const entry of dioramasRaw) {
      const object = asObject(entry, 'stage.diorama');
      const fixed = asObject(object.fixed, 'stage.diorama.fixed');
      dioramas.push({
        id: numberField(object, 'id'),
        label: typeof object.label === 'string' ? object.label : null,
        level: typeof object.level === 'string' ? object.level : null,
        levelArea: optionalNumber(object, 'levelArea') ?? 0,
        biome: optionalNumber(object, 'biome') ?? 0,
        contents: optionalNumber(object, 'contents') ?? 0,
        fixed: {
          x: optionalNumber(fixed, 'x') ?? -1,
          y: optionalNumber(fixed, 'y') ?? 0,
          z: optionalNumber(fixed, 'z') ?? -1,
        },
        levelPresent: object.levelPresent !== false,
      });
    }
    const levelsRaw = Array.isArray(record.levels) ? record.levels : [];
    const levels = levelsRaw
      .map((entry) => (typeof entry === 'string' ? entry : null))
      .filter((entry): entry is string => entry !== null);
    stages.push({
      id,
      chapter,
      name: localized(record.name),
      hp: numberField(record, 'hp'),
      strength: numberField(record, 'strength'),
      defence: numberField(record, 'defence'),
      startItems,
      biomeMap: typeof record.biomeMap === 'string' ? record.biomeMap : null,
      startDiorama: optionalNumber(record, 'startDiorama') ?? 0,
      townDiorama: optionalNumber(record, 'townDiorama') ?? 0,
      waveDiorama: optionalNumber(record, 'waveDiorama') ?? 0,
      waveCenter: optionalNumber(record, 'waveCenter') ?? 0,
      stageStartEvent: optionalNumber(record, 'stageStartEvent') ?? 0,
      stageResult: optionalNumber(record, 'stageResult') ?? 0,
      questIds: numberArray(record.questIds),
      dioramas,
      levels,
    });
  }
  return new StageTable(stages);
}

/**
 * Maps a synced level name to a StageAsset row by the exported name pattern.
 * This is the [unverified] name-rule fallback for levels that the content
 * index cannot attribute; chapter selection uses the joined tables instead.
 * `pub03_*` / micro test levels use the debug row (0 does not exist in the
 * wave-4 synced file, so stage 1 is the fallback).
 */
export function stageIdForLevel(levelName: string | null): number {
  if (levelName === null) return 1;
  const match = /^stage0(\d)_/.exec(levelName);
  if (match !== null) {
    const value = Number(match[1]);
    return value >= 1 && value <= 6 ? value : 1;
  }
  if (levelName.startsWith('freecraft_')) return 5;
  if (levelName.startsWith('pub')) return 0;
  if (levelName.startsWith('boss')) return 1;
  return 1;
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Stage table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Stage table: "${key}" must be a number`);
  return value;
}

function optionalNumber(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numberArray(value: unknown): readonly number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is number => typeof entry === 'number' && Number.isInteger(entry));
}

function localized(value: unknown): LocalizedText {
  if (typeof value !== 'object' || value === null) return { ja: null, en: null };
  const record = value as Record<string, unknown>;
  return {
    ja: typeof record.ja === 'string' && record.ja.length > 0 ? record.ja : null,
    en: typeof record.en === 'string' && record.en.length > 0 ? record.en : null,
  };
}
