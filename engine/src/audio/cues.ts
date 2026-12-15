/**
 * Cue-map + audio-index tables (contract/av/PLAYBACK.md §2-§5).
 *
 * Everything here is pure parsing/lookup over the synced JSON tables; the
 * WebAudio side lives in `system.ts`. Cue ids are the original ACB cue names,
 * never paths, so the codec selection below the loader cannot change cue
 * identity.
 */

export type CueKind =
  | 'bgm' | 'se' | 'me' | 'footstep' | 'footstep_land' | 'voice' | 'unknown';

export type PlayMode = 'single' | 'select' | 'layered';

export interface CueVariant {
  streamIndex: number;
  file: string;
  durationMs: number;
  loop: boolean;
  loopStartMs: number | null;
  loopEndMs: number | null;
}

export interface CueEntry {
  volume?: number;
  table: string;
  rowId: number | string;
  name: string | null;
  kind: CueKind;
  cueName: string | null;
  cueId: number;
  streamIndex: number | null;
  file: string | null;
  durationMs: number | null;
  loop: boolean | null;
  loopStartMs: number | null;
  loopEndMs: number | null;
  playMode: PlayMode;
  variants: CueVariant[];
  role: string | null;
}

export interface BgmBindingTarget {
  bgmId: number;
  cueName: string | null;
  file: string | null;
}

export interface StageBgmBinding {
  rowId: number;
  name: string | null;
  bindings: Record<string, BgmBindingTarget>;
}

export type DayPhase = 'day' | 'evening' | 'night';

export type BgmRole =
  | '_TownDaytimeBGM' | '_TownNightBGM'
  | '_FieldDaytimeBGM' | '_FieldNightBGM'
  | '_TownLvMaxDaytimeBGM' | '_TownLvMaxNightBGM';

/** The requested role and progressively looser fallbacks, in order. */
export function bgmRoleCandidates(phase: DayPhase, town: boolean): BgmRole[] {
  const night = phase === 'night';
  const primary: BgmRole = town
    ? (night ? '_TownNightBGM' : '_TownDaytimeBGM')
    : (night ? '_FieldNightBGM' : '_FieldDaytimeBGM');
  const counterpart: BgmRole = town
    ? (night ? '_FieldNightBGM' : '_FieldDaytimeBGM')
    : (night ? '_TownNightBGM' : '_TownDaytimeBGM');
  const dayFallback: BgmRole = town ? '_TownLvMaxDaytimeBGM' : '_FieldDaytimeBGM';
  const otherDay: BgmRole = town ? '_FieldDaytimeBGM' : '_TownDaytimeBGM';
  const list: BgmRole[] = [primary, counterpart];
  if (night) list.push(dayFallback, otherDay);
  else list.push(dayFallback);
  return [...new Set(list)];
}

export interface BgmIntent {
  /** BGMAsset id; 26 (`NO_BGM`) means silence. */
  bgmId: number;
  cueName: string | null;
  file: string | null;
  role: BgmRole;
}

/**
 * StageBGMAsset row for a world. The island is treated as the chapter-1
 * world, real `stage0N_*` levels use chapter N, free-craft uses its own mode
 * row (7) and the pub/boss test levels use the debug row (0).
 */
export function bgmBindingRowForWorld(kind: 'fixture' | 'island' | 'real', levelName: string | null): number {
  if (kind === 'fixture') return 0;
  if (kind === 'island') return 1;
  if (levelName === null) return 0;
  if (levelName.startsWith('freecraft_')) return 7;
  if (levelName.startsWith('pub')) return 0;
  const match = /^stage0?(\d)_/.exec(levelName);
  if (match !== null) {
    const chapter = Number(match[1]);
    return chapter >= 1 && chapter <= 4 ? chapter : 1;
  }
  return levelName.startsWith('boss') ? 1 : 0;
}

/**
 * chapters.json identifies the story towns as stage0N_XX_town. The other
 * story dioramas include the tutorial, starting point, field and dungeons.
 * They are outside that town and must not inherit its silent night role.
 */
export function levelUsesFieldBgm(levelName: string | null): boolean {
  if (levelName === null) return false;
  if (/^stage0?[1-4]_/.test(levelName)) return !levelName.endsWith('_town');
  return /^(field|dungeon)_/.test(levelName) || levelName.includes('_field');
}

/**
 * Keep town BGM for free-build and unclassified maps.
 */
export function worldUsesTownBgm(kind: 'fixture' | 'island' | 'real', levelName: string | null = null): boolean {
  if (kind === 'island') return false;
  if (kind === 'fixture') return false;
  return !levelUsesFieldBgm(levelName);
}

export class CueMap {
  readonly entries: readonly CueEntry[];
  readonly stageBindings: readonly StageBgmBinding[];
  readonly fadeProfiles: readonly { rowId: number; name: string | null; fadeDuration: number; blankDuration: number }[];
  private readonly byName = new Map<string, CueEntry>();
  private readonly bgmById = new Map<number, CueEntry>();
  private readonly meById = new Map<number, CueEntry>();
  private readonly footstepRows = new Map<string, CueEntry>();

  constructor(
    entries: readonly CueEntry[],
    stageBindings: readonly StageBgmBinding[],
    fadeProfiles: readonly { rowId: number; name: string | null; fadeDuration: number; blankDuration: number }[],
  ) {
    this.entries = entries;
    this.stageBindings = stageBindings;
    this.fadeProfiles = fadeProfiles;
    for (const entry of entries) {
      if (entry.cueName !== null && !this.byName.has(entry.cueName)) this.byName.set(entry.cueName, entry);
      if (entry.table === 'BGMAsset') this.bgmById.set(entry.rowId as number, entry);
      if (entry.table === 'MEAsset') this.meById.set(entry.rowId as number, entry);
      if (entry.table === 'FootstepsAsset') this.footstepRows.set(String(entry.rowId), entry);
    }
  }

  /** Any cue by ACB name (SE/voice/footstep children/BGM/ME). */
  entry(name: string): CueEntry | undefined {
    return this.byName.get(name);
  }

  bgm(id: number): CueEntry | undefined {
    return this.bgmById.get(id);
  }

  me(id: number): CueEntry | undefined {
    return this.meById.get(id);
  }

  /** `FootstepsAsset` row: `${materialKey}.${role}` (e.g. `1.FootstepsSe`). */
  footstep(material: number, role = 'FootstepsSe'): CueEntry | undefined {
    return this.footstepRows.get(`${material}.${role}`);
  }

  binding(rowId: number): StageBgmBinding | undefined {
    return this.stageBindings.find((binding) => binding.rowId === rowId);
  }

  /**
   * Ordered BGM intents for a world/phase. Each candidate is a real
   * `StageBGMAsset` binding; a null file (or `NO_BGM`) means silence. The
   * runtime walks the list and uses the first cue whose stream it shipped.
   */
  bgmIntents(rowId: number, phase: DayPhase, town: boolean): BgmIntent[] {
    const binding = this.binding(rowId);
    if (binding === undefined) return [];
    const intents: BgmIntent[] = [];
    for (const role of bgmRoleCandidates(phase, town)) {
      const target = binding.bindings[role];
      if (target === undefined) continue;
      if (target.bgmId === 0) continue;
      if (target.cueName === 'NO_BGM' || target.file === null) {
        intents.push({ bgmId: 26, cueName: 'NO_BGM', file: null, role });
        continue;
      }
      intents.push({ bgmId: target.bgmId, cueName: target.cueName, file: target.file, role });
    }
    return intents;
  }

  /** Fade-out profile seconds for an event (rows 1-8, spec §4 table). */
  fadeProfile(rowId: number): { fadeDuration: number; blankDuration: number } {
    const profile = this.fadeProfiles.find((row) => row.rowId === rowId);
    return profile === undefined
      ? { fadeDuration: 0, blankDuration: 0 }
      : { fadeDuration: profile.fadeDuration, blankDuration: profile.blankDuration };
  }
}

export function parseCueMap(data: unknown): CueMap {
  const root = asObject(data, 'cue_map');
  const rows = root.entries;
  if (!Array.isArray(rows)) throw new Error('cue_map: "entries" must be an array');

  const entries: CueEntry[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'cue entry');
    if (typeof record.cueName !== 'string' && record.cueName !== null) continue;
    if (typeof record.table !== 'string') continue;
    const variants = Array.isArray(record.variants)
      ? record.variants.map((variant) => parseVariant(variant))
      : [];
    entries.push({
      table: record.table,
      volume: typeof record.volume === 'number' ? record.volume : 1,
      rowId: typeof record.rowId === 'number' ? record.rowId : String(record.rowId ?? ''),
      name: typeof record.name === 'string' ? record.name : null,
      kind: kindOf(record.kind),
      cueName: typeof record.cueName === 'string' ? record.cueName : null,
      cueId: numberOr(record.cueId, 0),
      streamIndex: typeof record.streamIndex === 'number' ? record.streamIndex : null,
      file: typeof record.file === 'string' ? record.file : null,
      durationMs: typeof record.durationMs === 'number' ? record.durationMs : null,
      loop: typeof record.loop === 'boolean' ? record.loop : null,
      loopStartMs: typeof record.loopStartMs === 'number' ? record.loopStartMs : null,
      loopEndMs: typeof record.loopEndMs === 'number' ? record.loopEndMs : null,
      playMode: record.playMode === 'select' || record.playMode === 'layered' ? record.playMode : 'single',
      variants,
      role: typeof record.role === 'string' ? record.role : null,
    });
  }

  const bindings: StageBgmBinding[] = [];
  if (Array.isArray(root.stageBgmBindings)) {
    for (const raw of root.stageBgmBindings) {
      const record = asObject(raw, 'stage binding');
      if (typeof record.rowId !== 'number') continue;
      const targetRecord = asObject(record.bindings ?? {}, 'binding roles');
      const targets: Record<string, BgmBindingTarget> = {};
      for (const [role, value] of Object.entries(targetRecord)) {
        const target = asObject(value, 'binding target');
        targets[role] = {
          bgmId: numberOr(target.bgmId, 0),
          cueName: typeof target.cueName === 'string' ? target.cueName : null,
          file: typeof target.file === 'string' ? target.file : null,
        };
      }
      bindings.push({
        rowId: record.rowId,
        name: typeof record.name === 'string' ? record.name : null,
        bindings: targets,
      });
    }
  }

  const profiles = Array.isArray(root.fadeProfiles)
    ? root.fadeProfiles.map((raw) => {
      const record = asObject(raw, 'fade profile');
      return {
        rowId: numberOr(record.rowId, 0),
        name: typeof record.name === 'string' ? record.name : null,
        fadeDuration: numberOr(record.fadeDuration, 0),
        blankDuration: numberOr(record.blankDuration, 0),
      };
    })
    : [];

  return new CueMap(entries, bindings, profiles);
}

function parseVariant(raw: unknown): CueVariant {
  const record = asObject(raw, 'variant');
  return {
    streamIndex: numberOr(record.streamIndex, 0),
    file: typeof record.file === 'string' ? record.file : '',
    durationMs: numberOr(record.durationMs, 0),
    loop: record.loop === true,
    loopStartMs: typeof record.loopStartMs === 'number' ? record.loopStartMs : null,
    loopEndMs: typeof record.loopEndMs === 'number' ? record.loopEndMs : null,
  };
}

function kindOf(value: unknown): CueKind {
  return value === 'bgm' || value === 'se' || value === 'me' || value === 'footstep' ||
    value === 'footstep_land' || value === 'voice'
    ? value
    : 'unknown';
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`cue_map: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// audio index (paths, bytes, codecs)
// ---------------------------------------------------------------------------

export type AudioCodec = 'opus' | 'aac';

export interface AudioStream {
  /** Source path in cue_map (`av/audio/<name>.opus`). */
  source: string;
  bank: string;
  streamIndex: number;
  cueName: string | null;
  durationMs: number;
  channels: number;
  sampleRate: number;
  loop: boolean | null;
  opus: string;
  opusBytes: number;
  aac: string;
  aacBytes: number;
}

export interface AudioIndex {
  base: string;
  streams: ReadonlyMap<string, AudioStream>;
  probe: { opus: string; aac: string; bytes: number; durationMs: number } | null;
  codecFallback: { preferred: AudioCodec; fallback: AudioCodec; detectionMime: string } | null;
}

export function parseAudioIndex(data: unknown): AudioIndex {
  const root = asObject(data, 'audio index');
  const base = typeof root.base === 'string' ? root.base : 'real/audio/';
  const streamRows = asObject(root.streams ?? {}, 'audio streams');
  const streams = new Map<string, AudioStream>();
  for (const [source, raw] of Object.entries(streamRows)) {
    const record = asObject(raw, `audio stream ${source}`);
    if (typeof record.opus !== 'string' || typeof record.aac !== 'string') continue;
    streams.set(source, {
      source,
      bank: typeof record.bank === 'string' ? record.bank : '',
      streamIndex: numberOr(record.streamIndex, 0),
      cueName: typeof record.cueName === 'string' ? record.cueName : null,
      durationMs: numberOr(record.durationMs, 0),
      channels: numberOr(record.channels, 1),
      sampleRate: numberOr(record.sampleRate, 0),
      loop: typeof record.loop === 'boolean' ? record.loop : null,
      opus: record.opus,
      opusBytes: numberOr(record.opusBytes, 0),
      aac: record.aac,
      aacBytes: numberOr(record.aacBytes, 0),
    });
  }
  const probeRaw = typeof root.probe === 'object' && root.probe !== null
    ? root.probe as Record<string, unknown>
    : null;
  const probe = probeRaw !== null && typeof probeRaw.opus === 'string' && typeof probeRaw.aac === 'string'
    ? {
      opus: probeRaw.opus,
      aac: probeRaw.aac,
      bytes: numberOr(probeRaw.bytes, 0),
      durationMs: numberOr(probeRaw.durationMs, 0),
    }
    : null;
  const fallbackRaw = typeof root.codecFallback === 'object' && root.codecFallback !== null
    ? root.codecFallback as Record<string, unknown>
    : null;
  const codecFallback = fallbackRaw !== null
    ? {
      preferred: fallbackRaw.preferred === 'aac' ? 'aac' as const : 'opus' as const,
      fallback: fallbackRaw.fallback === 'opus' ? 'opus' as const : 'aac' as const,
      detectionMime: typeof fallbackRaw.detectionMime === 'string'
        ? fallbackRaw.detectionMime
        : 'audio/ogg; codecs=opus',
    }
    : null;

  return { base, streams, probe, codecFallback };
}

/** `/assets/` + `real/audio/` + `bgm_22.opus`. */
export function resolveAudioUrl(assetBase: string, indexBase: string, file: string): string {
  const base = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
  const dir = indexBase.endsWith('/') ? indexBase : `${indexBase}/`;
  return base + dir + file;
}

/** Codec-specific file name for a shipped stream. */
export function streamFile(stream: AudioStream, codec: AudioCodec): string {
  return codec === 'aac' ? stream.aac : stream.opus;
}
