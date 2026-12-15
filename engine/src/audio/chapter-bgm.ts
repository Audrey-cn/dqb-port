/**
 * Chapter 2-4 BGM role map (`real/audio/chapter_bgm.json`, W11-PACK3).
 *
 * Source: `pipeline/out/pack/ch1/audio/chapter_bgm.json` (schema
 * `pack/audio-chapter-bgm/1`), emitted from `cue_map.json.stageBgmBindings`
 * rows 2/3/4. `chapters.json` sets `stageId == chapter id` for chapters 1-4,
 * so a chapter id *is* the StageAsset row; the JSON also records `stageRow`
 * for provenance.
 *
 * Everything in this module is pure parsing/lookup so the role resolver is
 * unit-testable without WebAudio or a manifest.
 *
 * Context rule (documented in README-WAVE10.md §W10c):
 *  - day/night comes from `GameClock` via `dayPhase()`;
 *  - town vs field comes from the world/level (worldUsesTownBgm in cues.ts).
 *    Each story chapter starts outside its town.
 *  - `_TownLvMax*` is not selected: the engine does not track town
 *    development level (it stays the cue_map day fallback);
 *  - a `NO_BGM` role (file null) is **silence**, never a fallback to another
 *    cue (contract/av/README §11).
 */
import type { BgmRole, DayPhase } from './cues';

/** Role order used for stable per-chapter channel identities. */
export const CHAPTER_BGM_ROLE_ORDER: readonly BgmRole[] = [
  '_TownDaytimeBGM',
  '_TownNightBGM',
  '_FieldDaytimeBGM',
  '_FieldNightBGM',
  '_TownLvMaxDaytimeBGM',
  '_TownLvMaxNightBGM',
];

export interface ChapterBgmRoleEntry {
  role: string;
  cueName: string;
  bgmId: number;
  /** Pack-relative (`audio/bgm_15.opus`); null for NO_BGM. */
  file: string | null;
  m4a: string | null;
  /** Cue-map style stream key (`av/audio/bgm_15.opus`); null for NO_BGM. */
  avFile: string | null;
  status: string;
  durationMs: number;
  loop: boolean;
  playMode: string;
}

export interface ChapterBgmChapter {
  chapter: number;
  stageRow: number;
  rowName: string;
  roles: Partial<Record<BgmRole, ChapterBgmRoleEntry>>;
}

export interface ChapterBgmMap {
  chapters: ReadonlyMap<number, ChapterBgmChapter>;
  /** Same rows keyed by StageAsset row (identical to `chapters` for 1-4). */
  byStageRow: ReadonlyMap<number, ChapterBgmChapter>;
}

export interface ChapterBgmSelection {
  chapter: number;
  stageRow: number;
  role: BgmRole;
  cueName: string | null;
  bgmId: number;
  /** Stream key into `AudioIndex.streams`; null when silent. */
  file: string | null;
  m4a: string | null;
  loop: boolean;
  durationMs: number;
  /** `NO_BGM`: fade the current cue out and stay silent. */
  silence: boolean;
}

/** The single role a chapter context asks for. */
export function chapterBgmRoleForContext(phase: DayPhase, town: boolean): BgmRole {
  const night = phase === 'night';
  if (town) return night ? '_TownNightBGM' : '_TownDaytimeBGM';
  return night ? '_FieldNightBGM' : '_FieldDaytimeBGM';
}

/** Stable channel identity for a chapter/role (negative: cue_map ids are >0). */
export function chapterBgmChannelId(chapter: number, role: BgmRole): number {
  const index = CHAPTER_BGM_ROLE_ORDER.indexOf(role);
  return -(chapter * CHAPTER_BGM_ROLE_ORDER.length + (index < 0 ? 0 : index) + 1);
}

/**
 * Resolves a chapter's role for a phase + town/field context.
 * Returns null when the map has no row or the row does not define the role;
 * the caller then falls back to the cue_map StageBGMAsset bindings.
 */
export function resolveChapterBgm(
  map: ChapterBgmMap,
  chapter: number,
  phase: DayPhase,
  town: boolean,
): ChapterBgmSelection | null {
  const row = map.chapters.get(chapter) ?? map.byStageRow.get(chapter);
  if (row === undefined) return null;
  const role = chapterBgmRoleForContext(phase, town);
  const entry = row.roles[role];
  if (entry === undefined) return null;
  const silent = entry.status === 'NO_BGM' || entry.file === null;
  return {
    chapter: row.chapter,
    stageRow: row.stageRow,
    role,
    cueName: silent && entry.cueName.length === 0 ? null : entry.cueName,
    bgmId: entry.bgmId,
    file: silent ? null : (entry.avFile ?? toAvFile(entry.file)),
    m4a: silent ? null : entry.m4a,
    loop: entry.loop !== false,
    durationMs: entry.durationMs,
    silence: silent,
  };
}

/** `audio/bgm_15.opus` -> `av/audio/bgm_15.opus` (the audio-index key). */
export function toAvFile(file: string | null): string | null {
  if (file === null || file.length === 0) return null;
  if (file.startsWith('av/')) return file;
  const name = file.startsWith('audio/') ? file.slice('audio/'.length) : file;
  return `av/audio/${name}`;
}

export function parseChapterBgm(data: unknown): ChapterBgmMap {
  const root = asObject(data, 'chapter_bgm');
  const chaptersRaw = root.chapters;
  if (typeof chaptersRaw !== 'object' || chaptersRaw === null || Array.isArray(chaptersRaw)) {
    throw new Error('chapter_bgm: "chapters" must be an object');
  }
  const chapters = new Map<number, ChapterBgmChapter>();
  const byStageRow = new Map<number, ChapterBgmChapter>();
  for (const [key, raw] of Object.entries(chaptersRaw as Record<string, unknown>)) {
    const record = asObject(raw, `chapter ${key}`);
    const chapter = numberOr(record, 'chapter', Number(key));
    const stageRow = numberOr(record, 'stageRow', chapter);
    const rolesRaw = record.roles;
    const roles: Partial<Record<BgmRole, ChapterBgmRoleEntry>> = {};
    if (typeof rolesRaw === 'object' && rolesRaw !== null && !Array.isArray(rolesRaw)) {
      for (const [roleKey, roleRaw] of Object.entries(rolesRaw as Record<string, unknown>)) {
        if (!(CHAPTER_BGM_ROLE_ORDER as readonly string[]).includes(roleKey)) continue;
        const roleRecord = asObject(roleRaw, `chapter ${key} role ${roleKey}`);
        roles[roleKey as BgmRole] = {
          role: typeof roleRecord.role === 'string' ? roleRecord.role : roleKey,
          cueName: typeof roleRecord.cueName === 'string' ? roleRecord.cueName : 'NO_BGM',
          bgmId: numberOr(roleRecord, 'bgmId', 0),
          file: typeof roleRecord.file === 'string' ? roleRecord.file : null,
          m4a: typeof roleRecord.m4a === 'string' ? roleRecord.m4a : null,
          avFile: typeof roleRecord.avFile === 'string'
            ? roleRecord.avFile
            : toAvFile(typeof roleRecord.file === 'string' ? roleRecord.file : null),
          status: typeof roleRecord.status === 'string' ? roleRecord.status : 'unset',
          durationMs: numberOr(roleRecord, 'durationMs', 0),
          loop: roleRecord.loop !== false,
          playMode: typeof roleRecord.playMode === 'string' ? roleRecord.playMode : 'single',
        };
      }
    }
    const row: ChapterBgmChapter = {
      chapter,
      stageRow,
      rowName: typeof record.rowName === 'string' ? record.rowName : '',
      roles,
    };
    chapters.set(chapter, row);
    if (!byStageRow.has(stageRow)) byStageRow.set(stageRow, row);
  }
  return { chapters, byStageRow };
}

function numberOr(source: Record<string, unknown>, key: string, fallback: number): number {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`chapter_bgm: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}
