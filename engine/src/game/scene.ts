/**
 * Chapter start / clear EventScene playback (W15) + the W16 cinematic VM steps
 * shared by EventScene and CutScene scripts.
 *
 * Data: `real/tables/chapter_scenes.json` (synced verbatim from
 * `pipeline/out/spec/scenes/chapter-scenes.json`, schema
 * `dqb-chapter-scenes/1`; spec/event-scenes.md). A scene is a contiguous run of
 * single-command rows (`BOX.EventScenePlayer$$UpdateScene`, RVA 0x446A50):
 * ids walk until a missing / `Command == 0` row.
 *
 * The port plays the **text + timed subset** and now also maps the cinematic
 * commands the engine can render:
 *
 *   TALK / TALK_ACTION / TALK_YESNO / CUT_TALK -> one dialogue line, wait for key
 *   WAIT    -> Arg0/100 seconds, auto-advance
 *   FADE*   -> Arg0/100 seconds (defaults 1.0 s; white-out 3.0 s)
 *   SE / ME -> cue by id (`SEAsset._FileName` -> cue_map where the export gives it)
 *   CAMERA_AT_TO/FROM -> look-at camera request (29/30; render/ rig in play.ts)
 *   TIMELINE / TIMELINE_SELF -> actor clip request (3/15; clip id resolved)
 *   ATTACH_BG / DETACH_BG -> flag/BG attachment (12/13)
 *   TOWN_LIGHT_PILLAR -> light-pillar effect (31)
 *   SCREEN_SHAKE -> camera shake (26)
 *   WHIRLPOOL_OPEN/CLOSE -> emissive disc effect (27/28)
 *   BGM/FIELD_BGM/CUT_BGM -> BGM cue request (50/51/60/61)
 *   CALL_CUTSCENE -> nested CutScene request (41)
 *   ENDING / ENDING_FIN -> credits request (40/73)
 *
 * The VM is pure (no DOM/three) so sequencing, waits, skip and the chapter
 * clear hold gate are unit-testable. Step semantics that the original blocks
 * on (e.g. camera rotation) can still degrade to a no-op when their assets
 * are absent. Camera and world readiness checks have a bounded wait.
 */

import { fadeCommand, fadeWaitMs, MAP_FADE_MS, type SceneFadeColor, type SceneFadeStep } from './scene-fade.ts';

export interface SceneSpeaker {
  key: number | null;
  ja: string | null;
  en: string | null;
}

export interface SceneLine {
  /** EventScene row id (`_SelfId`). */
  id: number;
  command: number;
  commandName: string;
  /** Display text: English when the export resolved it, else Japanese. */
  text: string;
  textJa: string | null;
  textEn: string | null;
  speaker: SceneSpeaker | null;
  /** TALK_ACTION arg1 (NPC gesture/sound action id; 0 = none). */
  action?: number;
  /** Text rows always wait for the player (every exported row carries `<key>`). */
  advance: 'key' | 'auto';
}

export interface SceneWait {
  /** Index into `lines` of the line this wait follows (-1 = before the first). */
  afterLine: number;
  seconds: number;
}

export interface SceneSeCue {
  id: number;
  cueName: string;
  /** Position in the script (line index after which it fires) or `end`. */
  atLine: number | 'end';
}

export interface SceneFades {
  /** Duration per transition, not the cumulative time over all camera cuts. */
  outMs: number;
  inMs: number;
}

/** StageStartEventAsset camera cut (RVA 0x462BC0 / 0x463710). */
export interface CameraShot {
  row: number;
  label: string | null;
  /** Absolute stage block coordinates (not mappable to a standalone level). */
  lookAtBlockPos: { x: number; y: number; z: number };
  /** Unity Euler angle (degrees): x is pitch, y is yaw (+180 offset). */
  angle: { x: number; y: number; z: number };
  /** Camera path offset over the shot (block units). */
  move: { x: number; y: number; z: number };
  distance: number;
  /** Cut length used by the port (StageStartEvent CUTSCENE_SHOW_TIME = 3 s). */
  seconds: number;
  /** StageStartEvent holds the first pose while the screen fades in. */
  revealSeconds?: number;
}

/**
 * CutSceneCameraAsset row mapped to a camera op
 * (`BOX.CutCameraControlCommand$$ExecCutSceneCameraCommand`, RVA 0x4312E0).
 * `command` values are `CutSceneCameraCommandId` (1..16).
 */
export interface CameraOp {
  row: number;
  command: number;
  commandName: string;
  arg0: number;
  arg1: number;
  arg2: number;
  duration: number;
  /** DioramaActor id the op resolves positions from (0 = none). */
  actor: number;
}

export type SceneStep =
  | { kind: 'line'; line: SceneLine; lineIndex: number }
  | { kind: 'wait'; seconds: number; afterLine: number }
  | (SceneFadeStep & { shot?: CameraShot; stageReveal?: boolean })
  | { kind: 'se'; id: number; cueName: string; atLine: number | 'end' }
  | { kind: 'me'; id: number; cueName: string; atLine: number | 'end' }
  | { kind: 'action'; actionId: number }
  | { kind: 'cameraAt'; to: boolean; dioramaId: number; npcIndex: number }
  | { kind: 'cameraControl'; base: number }
  | { kind: 'waitCamera' }
  | { kind: 'timeline'; actorId: number | null; self: boolean; clipId: number; clipName: string | null }
  | { kind: 'turn'; actorId: number | null; self: boolean; right: boolean; degrees: number }
  | { kind: 'showHide'; actorId: number | null; self: boolean; show: boolean }
  | { kind: 'attachBg'; bgPartId: number }
  | { kind: 'detachBg' }
  | { kind: 'lightPillar' }
  | { kind: 'shake'; seconds: number }
  | { kind: 'whirlpool'; open: boolean }
  | { kind: 'bgm'; id: number; stop: boolean; cut: boolean }
  | { kind: 'cutscene'; id: number }
  | { kind: 'ending'; fin: boolean }
  | { kind: 'playerCopy'; create: boolean; actorId?: number }
  | { kind: 'visnet'; on: boolean }
  | { kind: 'weather'; id: number }
  | { kind: 'timezone'; id: number }
  | { kind: 'noop'; command: number };

export type SceneKind = 'start' | 'farewell' | 'result' | 'complete' | 'cutscene' | 'ending';


/** Yes/no (or multi-option) prompt played after a script's last line. */
export interface SceneChoiceOption {
  id: 'accept' | 'decline';
  labelJa: string;
  labelEn: string;
  /** CutScene block this option would start (null = no branch data exported). */
  nextBlock: number | null;
}

export interface SceneChoice {
  promptJa: string;
  promptEn: string;
  options: readonly SceneChoiceOption[];
  /** True when the prompt/options were authored by the port (no branch rows). */
  approximated: boolean;
}

export interface SceneScript {
  id: number;
  stage: number;
  kind: SceneKind;
  /** Human label (chapter name / result row label). */
  title: string;
  lines: readonly SceneLine[];
  waits: readonly SceneWait[];
  fades: SceneFades;
  seCues: readonly SceneSeCue[];
  skippable: boolean;
  /** Σ 2.6 s/line + waits + fades; fallback budget when a player never inputs. */
  durationHintSec: number;
  /** Ordered execution (line/wait/fade/se/noop) built from the JSON commands. */
  steps: readonly SceneStep[];
  /** StageStartEventAsset camera cuts (start scripts only; 3 rows per chapter). */
  cameraShots?: readonly CameraShot[];
  /** CutSceneCameraAsset blocks referenced by CUT_START_CAMERA_CONTROL. */
  cameraOps?: readonly CameraOp[];
  /** CUT_START Arg0. Actor ids are scoped to this diorama. */
  dioramaId?: number;
  /** Optional post-script yes/no prompt (ch4 2900 branch point). */
  choice?: SceneChoice;
}

export interface SceneCallbacks {
  onLine?(line: SceneLine, lineIndex: number, total: number): void;
  onWait?(seconds: number): void;
  onFade?(out: boolean, ms: number, color: SceneFadeColor): void;
  /** Native FadeIn waits until the render grid is ready. Omit for an already loaded set. */
  isFadeReady?(): boolean;
  /** Install this shot behind the opaque panel, just before its FadeIn. */
  onCameraShot?(shot: CameraShot): void;
  /** State 10 starts a two-second downward pan and the final fade together. */
  onStageReveal?(): void;
  onSe?(id: number, cueName: string): void;
  /** MEAudioAsset jingle by id (ducked BGM in SoundSystem.playMe). */
  onMe?(id: number, cueName: string): void;
  /** TALK_ACTION arg1: NPC gesture/sound action id (0 = none). */
  onAction?(actionId: number): void;
  onCameraAt?(to: boolean, dioramaId: number, npcIndex: number): void;
  onCameraControl?(base: number): void;
  /** Polled by a `waitCamera` step; absent = no camera, the step clears. */
  isCameraBusy?(): boolean;
  onTimeline?(actorId: number | null, clipId: number, clipName: string | null, self: boolean): void;
  onTurn?(actorId: number | null, right: boolean, degrees: number, self: boolean): void;
  onShowHide?(actorId: number | null, show: boolean, self: boolean): void;
  onAttachBg?(bgPartId: number): void;
  onDetachBg?(): void;
  onLightPillar?(): void;
  onShake?(seconds: number): void;
  onWhirlpool?(open: boolean): void;
  onBgm?(id: number, stop: boolean, cut: boolean): void;
  onCutscene?(id: number): void;
  onEnding?(fin: boolean): void;
  onPlayerCopy?(create: boolean, actorId?: number): void;
  onVisnet?(on: boolean): void;
  onWeather?(id: number): void;
  onTimezone?(id: number): void;
  onDone?(script: SceneScript, skipped: boolean): void;
}

const NOMINAL_LINE_SECONDS = 2.6;
const TEXT_COMMANDS = new Set([2, 6, 19, 64]);
const WAIT_COMMAND = 1;
const SE_COMMAND = 4;
const ME_COMMAND = 5;
const ATTACH_BG = 12;
const DETACH_BG = 13;
const TIMELINE = 3;
const TIMELINE_SELF = 15;
const SCREEN_SHAKE = 26;
const WHIRLPOOL_OPEN = 27;
const WHIRLPOOL_CLOSE = 28;
const CAMERA_AT_TO = 29;
const CAMERA_AT_FROM = 30;
const LIGHT_PILLAR = 31;
const ENDING = 40;
const CALL_CUTSCENE = 41;
const PLAY_FIELD_BGM = 50;
const STOP_FIELD_BGM = 51;
const CUT_CAMERA_CONTROL = 58;
const WAIT_SYNC_CAMERA = 59;
const CUT_PLAY_BGM = 60;
const CUT_STOP_BGM = 61;
const SHOW_HIDE = 67;
const SHOW_HIDE_SELF = 68;
const SET_WEATHER = 69;
const SET_TIMEZONE = 70;
const TURN_R = 76;
const TURN_L = 77;
const TURN_R_SELF = 78;
const TURN_L_SELF = 79;
const ENDING_FIN = 73;
const VISNET_ON = 74;
const VISNET_OFF = 75;
const CREATE_PLAYER_COPY = 57;
const MOVE_PLAYER_COPY = 72;
/** StageStartEvent CUTSCENE_SHOW_TIME = 3 s per cut (RVA 0x463710). */
export const CAMERA_SHOT_SECONDS = 3;

// ---------------------------------------------------------------------------
// Building scripts from the exported JSON
// ---------------------------------------------------------------------------

interface RawCommand {
  id: number;
  command: number;
  commandName: string;
  args: readonly number[];
  textJa: string | null;
  textEn: string | null;
  speaker: SceneSpeaker | null;
}

interface RawSceneBlock {
  entry: number;
  commands: readonly RawCommand[];
  lines: readonly RawCommand[];
}

interface RawSceneEntry {
  kind: string;
  entry: number;
  commands?: readonly RawCommand[];
  lines?: readonly RawCommand[];
}

interface RawChapterScene {
  chapter: number;
  stage: number;
  name: unknown;
  tutorial: readonly RawSceneBlock[];
  startScene: { entries: readonly RawSceneEntry[]; cameraRows?: readonly CameraShot[] };
  endScene: {
    completeScene: RawSceneBlock;
    farewellScene: RawSceneBlock | null;
  };
  resultScene: {
    base: number;
    rows: readonly { row: number; textId: number; textJa: string | null; textEn: string | null; recipes: readonly number[] }[];
  };
  audio: { se?: readonly { id: number; cueName: string }[] };
  /** TIMELINE ids this chapter uses (id -> TimelineListAsset `_File`). */
  timelines?: readonly { id: number; file: string | null }[];
}

/**
 * Pure parser for `dqb-chapter-scenes/1`. Throws on an unexpected schema or a
 * missing scene array; individual malformed scene rows are skipped defensively.
 */
export class SceneTable {
  private readonly scenes = new Map<number, RawChapterScene>();
  private readonly cache = new Map<string, SceneScript | null>();

  constructor(data: unknown) {
    const root = asRecord(data, 'chapter scenes');
    if (root.schema !== 'dqb-chapter-scenes/1') {
      throw new Error(`Scene table: unsupported schema ${String(root.schema)}`);
    }
    if (!Array.isArray(root.scenes)) throw new Error('Scene table: "scenes" must be an array');
    for (const raw of root.scenes) {
      const scene = parseChapterScene(raw);
      if (scene !== null) this.scenes.set(scene.chapter, scene);
    }
    // EventSceneFreeAsset is a separate, start-only record in schema 1.
    const free = parseChapterScene(root.freeCraft);
    if (free?.chapter === 5 && free.stage === 5 && free.startScene.entries.length) {
      this.scenes.set(5, free);
    }
  }

  get count(): number {
    return this.scenes.size;
  }

  chapters(): readonly number[] {
    return [...this.scenes.keys()].sort((a, b) => a - b);
  }

  has(chapter: number): boolean {
    return this.scenes.has(chapter);
  }

  /** DioramaTutorialModule owns the scenes before the Chapter 1 title.
   * They already carry their own fades, and must never pan to the town. */
  tutorial(entry: number): SceneScript | null {
    const scene = this.scenes.get(1);
    const block = scene?.tutorial.find((b) => b.entry === entry);
    if (!scene || !block?.commands.length) return null;
    const script = buildScript(scene, 'start', {
      id: entry, blocks: [block], synthFadeOutMs: 0, synthFadeInMs: 0, addFixedWarpSe: false,
    }, '');
    return script.steps.length ? { ...script, cameraShots: [] } : null;
  }

  /** Chapter display name (English preferred). */
  chapterName(chapter: number): string {
    const scene = this.scenes.get(chapter);
    if (scene === undefined) return `chapter ${chapter}`;
    const name = localized(scene.name);
    return name.en ?? name.ja ?? `chapter ${chapter}`;
  }

  /** StageStartEvent msg0/msg1 text and camera shots. Null when absent. */
  start(chapter: number): SceneScript | null {
    return this.build(chapter, 'start', (scene) => {
      const entries = scene.startScene.entries;
      if (!Array.isArray(entries) || entries.length === 0) return null;
      const blocks: RawSceneBlock[] = [];
      for (const entry of entries) {
        const commands = Array.isArray(entry.commands)
          ? entry.commands
          : Array.isArray(entry.lines) ? entry.lines : [];
        if (commands.length > 0) blocks.push({ entry: entry.entry, commands, lines: [] });
      }
      if (blocks.length === 0) return null;
      return {
        id: blocks[0].entry,
        blocks,
        synthFadeOutMs: MAP_FADE_MS,
        synthFadeInMs: MAP_FADE_MS,
        addFixedWarpSe: false,
      };
    });
  }

  /** StageClearEvent farewell block; null when the stage has no row (ch4). */
  farewell(chapter: number): SceneScript | null {
    return this.build(chapter, 'farewell', (scene) => {
      const block = scene.endScene?.farewellScene;
      if (block === null || block === undefined) return null;
      if (!Array.isArray(block.commands) || block.commands.length === 0) return null;
      return {
        id: block.entry,
        blocks: [block],
        synthFadeOutMs: MAP_FADE_MS, // StageClear FadeOut(0x5880, 1.0 s) after the farewell.
        synthFadeInMs: 0,
        addFixedWarpSe: true, // SE 287 se_ev_warp at the fade.
      };
    });
  }

  /** StageResultAsset rows 1..5 as text-only lines (no EventScene commands). */
  result(chapter: number): SceneScript | null {
    return this.build(chapter, 'result', (scene) => {
      const rows = scene.resultScene?.rows;
      if (!Array.isArray(rows) || rows.length === 0) return null;
      const stage = scene.stage;
      const lines: SceneLine[] = [];
      for (const row of rows) {
        const ja = textOrNull(row.textJa);
        const en = textOrNull(row.textEn);
        const text = en ?? ja;
        if (text === null) continue;
        lines.push({
          id: row.textId,
          command: 0,
          commandName: 'RESULT',
          text,
          textJa: ja,
          textEn: en,
          speaker: null,
          advance: 'key',
        });
      }
      if (lines.length === 0) return null;
      const steps: SceneStep[] = lines.map((line, lineIndex) => ({ kind: 'line', line, lineIndex }));
      const script: SceneScript = {
        id: scene.resultScene.base,
        stage,
        kind: 'result',
        title: this.chapterName(chapter),
        lines,
        waits: [],
        fades: { outMs: 0, inMs: 0 },
        seCues: [],
        skippable: true,
        steps,
        cameraShots: [],
        cameraOps: [],
        durationHintSec: Math.round(lines.length * NOMINAL_LINE_SECONDS * 10) / 10,
      };
      return script;
    });
  }

  /** endQuest complete scene (already playable through the quest dialogue). */
  complete(chapter: number): SceneScript | null {
    return this.build(chapter, 'complete', (scene) => {
      const block = scene.endScene?.completeScene;
      if (block === null || block === undefined) return null;
      if (!Array.isArray(block.commands) || block.commands.length === 0) return null;
      return {
        id: block.entry,
        blocks: [block],
        synthFadeOutMs: 0,
        synthFadeInMs: 0,
        addFixedWarpSe: false,
      };
    });
  }

  private build(
    chapter: number,
    kind: SceneKind,
    make: (scene: RawChapterScene) => BuildData | SceneScript | null,
  ): SceneScript | null {
    const cacheKey = `${chapter}:${kind}`;
    if (this.cache.has(cacheKey)) return this.cache.get(cacheKey) ?? null;
    const scene = this.scenes.get(chapter);
    if (scene === undefined) {
      this.cache.set(cacheKey, null);
      return null;
    }
    const built = make(scene);
    if (built === null) {
      this.cache.set(cacheKey, null);
      return null;
    }
    const script = isSceneScript(built)
      ? built
      : buildScript(scene, kind, built, this.chapterName(chapter));
    this.cache.set(cacheKey, script);
    return script;
  }
}

interface BuildData {
  id: number;
  blocks: readonly RawSceneBlock[];
  synthFadeOutMs: number;
  synthFadeInMs: number;
  addFixedWarpSe: boolean;
}

function isSceneScript(value: BuildData | SceneScript): value is SceneScript {
  return Array.isArray((value as SceneScript).steps);
}

function buildScript(
  scene: RawChapterScene,
  kind: SceneKind,
  data: BuildData,
  title: string,
): SceneScript {
  const steps: SceneStep[] = [];
  const lines: SceneLine[] = [];
  const waits: SceneWait[] = [];
  const seCues: SceneSeCue[] = [];
  const audioCues = new Map<number, string>();
  for (const cue of scene.audio?.se ?? []) {
    if (typeof cue.id === 'number' && typeof cue.cueName === 'string') audioCues.set(cue.id, cue.cueName);
  }
  const timelines = new Map<number, string | null>();
  for (const timeline of scene.timelines ?? []) {
    if (typeof timeline.id === 'number' && timeline.id > 0) timelines.set(timeline.id, timeline.file ?? null);
  }

  const shots = kind === 'start' && data.synthFadeInMs > 0 ? (scene.startScene.cameraRows ?? []) : [];
  for (const block of data.blocks) {
    if (kind === 'start' && data.synthFadeInMs > 0) {
      // StageStartEvent.Start 0x463340: ch4 area 0 enters state 22 -> 8,
      // bypassing the title shots. The merged table's 3580 begins area 1.
      const secondArea = scene.chapter === 4 && block.entry === 3580;
      if (secondArea) steps.push({ kind: 'fade', out: true, ms: data.synthFadeOutMs, color: 'black' });
      if ((scene.chapter !== 4 && block === data.blocks[0]) || secondArea) {
        // Update 0x463710, states 3..7: set camera, reveal, move, cover.
        for (const shot of shots) {
          steps.push({
            kind: 'fade', out: false, ms: data.synthFadeInMs, color: 'black',
            shot: { ...shot, revealSeconds: data.synthFadeInMs / 1000 },
          });
          steps.push({ kind: 'wait', seconds: shot.seconds, afterLine: lines.length - 1 });
          steps.push({ kind: 'fade', out: true, ms: data.synthFadeOutMs, color: 'black' });
        }
      }
      // State 10 reveals the world before states 17 and 19 issue dialogue.
      if (block === data.blocks[0] || secondArea) {
        steps.push({ kind: 'fade', out: false, ms: data.synthFadeInMs, color: 'black', stageReveal: true });
        steps.push({ kind: 'wait', seconds: 2 - data.synthFadeInMs / 1000, afterLine: lines.length - 1 });
      }
    }
    for (const command of block.commands) {
      const step = commandToStep(command, lines, waits, audioCues, timelines);
      if (step !== null) steps.push(step);
    }
  }

  if (data.addFixedWarpSe && !seCues.some((cue) => cue.id === 287)) {
    const cue: SceneSeCue = { id: 287, cueName: audioCues.get(287) ?? 'se_ev_warp', atLine: 'end' };
    seCues.push(cue);
    steps.push({ kind: 'se', id: cue.id, cueName: cue.cueName, atLine: 'end' });
  }
  if (kind === 'farewell' && data.synthFadeOutMs > 0) {
    steps.push({ kind: 'fade', out: true, ms: data.synthFadeOutMs, color: 'black' });
  }

  const waitSeconds = steps.reduce((sum, step) => sum + (step.kind === 'wait' ? step.seconds : 0), 0);
  const fadeSeconds = steps.reduce((sum, step) => sum + (step.kind === 'fade' ? fadeWaitMs(step) / 1000 : 0), 0);
  const durationHintSec = Math.round((lines.length * NOMINAL_LINE_SECONDS + waitSeconds + fadeSeconds) * 10) / 10;

  return {
    id: data.id,
    stage: scene.stage,
    kind,
    title,
    lines,
    waits,
    fades: { outMs: data.synthFadeOutMs, inMs: data.synthFadeInMs },
    seCues,
    skippable: true,
    durationHintSec,
    steps,
    cameraShots: shots,
    cameraOps: [],
  };
}

function commandToStep(
  command: RawCommand,
  lines: SceneLine[],
  waits: SceneWait[],
  audioCues: Map<number, string>,
  timelines: Map<number, string | null>,
): SceneStep | null {
  const id = command.id;
  const cmd = command.command;
  if (TEXT_COMMANDS.has(cmd) || command.commandName === 'CUT_TALK') {
    const ja = textOrNull(command.textJa);
    const en = textOrNull(command.textEn);
    const text = en ?? ja;
    if (text === null) return null;
    const line: SceneLine = {
      id,
      command: cmd,
      commandName: command.commandName,
      text,
      textJa: ja,
      textEn: en,
      speaker: command.speaker ?? null,
      action: cmd === 6 ? command.args[1] ?? 0 : 0,
      advance: 'key',
    };
    const lineIndex = lines.length;
    lines.push(line);
    return { kind: 'line', line, lineIndex };
  }
  if (cmd === WAIT_COMMAND) {
    const seconds = (command.args[0] ?? 0) / 100;
    if (!(seconds > 0)) return null;
    const afterLine = lines.length - 1;
    waits.push({ afterLine, seconds });
    return { kind: 'wait', seconds, afterLine };
  }
  const fade = fadeCommand(cmd, command.args[0]);
  if (fade) return fade;
  if (cmd === 18 && command.args[0] === 133) {
    return { kind: 'se', id: 133, cueName: 'se_evbg_cave', atLine: lines.length - 1 };
  }
  if (cmd === SE_COMMAND || cmd === ME_COMMAND) {
    const seId = command.args[0] ?? 0;
    if (cmd === ME_COMMAND) {
      return { kind: 'me', id: seId, cueName: `me_${seId}`, atLine: lines.length - 1 };
    }
    const cueName = audioCues.get(seId) ?? `se_${seId}`;
    return { kind: 'se', id: seId, cueName, atLine: lines.length - 1 };
  }
  if (cmd === TIMELINE || cmd === TIMELINE_SELF) {
    const clipId = command.args[0] ?? 0;
    return {
      kind: 'timeline',
      actorId: null,
      self: cmd === TIMELINE_SELF,
      clipId,
      clipName: timelines.get(clipId) ?? null,
    };
  }
  if (cmd === CAMERA_AT_TO || cmd === CAMERA_AT_FROM) {
    // The legacy npcIndex field holds the header's npcId (0x4300D0).
    return {
      kind: 'cameraAt',
      to: cmd === CAMERA_AT_TO,
      dioramaId: command.args[0] ?? 0,
      npcIndex: command.args[1] ?? 0,
    };
  }
  if (cmd === CUT_CAMERA_CONTROL) {
    return { kind: 'cameraControl', base: command.args[0] ?? 0 };
  }
  if (cmd === WAIT_SYNC_CAMERA) return { kind: 'waitCamera' };
  if (cmd === ATTACH_BG) return { kind: 'attachBg', bgPartId: command.args[0] ?? 0 };
  if (cmd === DETACH_BG) return { kind: 'detachBg' };
  if (cmd === LIGHT_PILLAR) return { kind: 'lightPillar' };
  if (cmd === SCREEN_SHAKE) {
    // ScreenShakeCommand has no verified arg semantics; Arg0/100 s is the
    // documented port convention (README-WAVE16 §4).
    const seconds = command.args[0] !== undefined && command.args[0] > 0
      ? command.args[0] / 100
      : 0.6;
    return { kind: 'shake', seconds };
  }
  if (cmd === WHIRLPOOL_OPEN || cmd === WHIRLPOOL_CLOSE) {
    return { kind: 'whirlpool', open: cmd === WHIRLPOOL_OPEN };
  }
  if (cmd === PLAY_FIELD_BGM || cmd === STOP_FIELD_BGM || cmd === CUT_PLAY_BGM || cmd === CUT_STOP_BGM) {
    return {
      kind: 'bgm',
      id: command.args[0] ?? 0,
      stop: cmd === STOP_FIELD_BGM || cmd === CUT_STOP_BGM,
      cut: cmd === CUT_PLAY_BGM || cmd === CUT_STOP_BGM,
    };
  }
  if (cmd === CALL_CUTSCENE) return { kind: 'cutscene', id: command.args[0] ?? 0 };
  if (cmd === ENDING || cmd === ENDING_FIN) return { kind: 'ending', fin: cmd === ENDING_FIN };
  if (cmd === SHOW_HIDE || cmd === SHOW_HIDE_SELF) {
    return {
      kind: 'showHide',
      actorId: cmd === SHOW_HIDE_SELF ? null : command.args[1] ?? 0,
      self: cmd === SHOW_HIDE_SELF,
      show: (command.args[0] ?? 0) !== 0,
    };
  }
  if (cmd === SET_WEATHER) return { kind: 'weather', id: command.args[0] ?? 0 };
  if (cmd === SET_TIMEZONE) return { kind: 'timezone', id: command.args[0] ?? 0 };
  if (cmd === TURN_R || cmd === TURN_L || cmd === TURN_R_SELF || cmd === TURN_L_SELF) {
    return {
      kind: 'turn',
      actorId: cmd === TURN_R_SELF || cmd === TURN_L_SELF ? null : command.args[1] ?? 0,
      self: cmd === TURN_R_SELF || cmd === TURN_L_SELF,
      right: cmd === TURN_R || cmd === TURN_R_SELF,
      degrees: command.args[0] ?? 90,
    };
  }
  if (cmd === VISNET_ON || cmd === VISNET_OFF) return { kind: 'visnet', on: cmd === VISNET_ON };
  if (cmd === CREATE_PLAYER_COPY || cmd === MOVE_PLAYER_COPY) {
    return { kind: 'playerCopy', create: cmd === CREATE_PLAYER_COPY, actorId: command.args[0] };
  }
  // Trade/item/etc. commands have no display content in the chapter blocks.
  return { kind: 'noop', command: cmd };
}

// ---------------------------------------------------------------------------
// Player (pure sequencing)
// ---------------------------------------------------------------------------

/**
 * Pure scene runner. `start()` enters the first step; text lines wait for
 * `advance()` (key), WAIT/FADE steps auto-advance in `tick(dt)`; SE/no-op steps
 * chain immediately. `skip()` (when `skippable`) jumps to the end, flushes only
 * the `atLine:'end'` cues (so se_ev_warp still fires once) and calls onDone.
 */
export class ScenePlayer {
  readonly script: SceneScript;
  private callbacks: SceneCallbacks;
  private stepIndex = 0;
  private elapsed = 0;
  private enteredIndex = -1;
  private runningFlag = false;
  private doneFlag = false;
  private lineIndex = -1;
  /** Host suspended after a blocking CALL_CUTSCENE step (nested scene runs). */
  private blockedFlag = false;
  private readinessSeconds = 0;
  private fastFadeMs: number | null = null;
  /** Re-entrancy guard: callbacks may finish a nested scene synchronously. */
  private settling = false;
  private readonly firedCues = new Set<string>();

  constructor(script: SceneScript, callbacks: SceneCallbacks = {}) {
    this.script = script;
    this.callbacks = callbacks;
    if (script.steps.length === 0) {
      // An empty scene is legal (ch4 farewell): start() will finish immediately.
      this.doneFlag = true;
    }
  }

  setCallbacks(callbacks: SceneCallbacks): void {
    this.callbacks = callbacks;
  }

  get running(): boolean {
    return this.runningFlag;
  }

  get done(): boolean {
    return this.doneFlag;
  }

  get currentStep(): SceneStep | null {
    return this.runningFlag ? this.script.steps[this.stepIndex] ?? null : null;
  }

  get currentLine(): SceneLine | null {
    if (this.lineIndex < 0) return null;
    return this.script.lines[this.lineIndex] ?? null;
  }

  get lineNumber(): number {
    return this.lineIndex >= 0 ? this.lineIndex + 1 : 0;
  }

  get lineCount(): number {
    return this.script.lines.length;
  }

  /** True while a nested CALL_CUTSCENE owns the screen and this player waits. */
  get blocked(): boolean {
    return this.blockedFlag;
  }

  /**
   * Called by the host from `onCutscene` when a nested CutScene actually
   * started: the current step is consumed, but the player stops advancing so
   * the caller's remaining rows survive until `resume()`.
   */
  hold(): void {
    if (this.runningFlag) this.blockedFlag = true;
  }

  /** Desktop skip may omit the parent's next waits, while retaining the
   * sound, actor events and a brief reveal before the next readable line. */
  resume(options?: { toNextLine: boolean; fadeMs: number }): void {
    if (!this.blockedFlag) return;
    this.fastFadeMs = options?.toNextLine && Number.isFinite(options.fadeMs)
      ? Math.max(0, options.fadeMs) : null;
    this.blockedFlag = false;
    if (!this.runningFlag || this.settling) return;
    this.runToSettled();
  }

  /** Starts the scene and returns the first displayed line (or null). */
  start(): SceneLine | null {
    if (this.runningFlag) return this.currentLine;
    if (this.doneFlag && this.script.steps.length === 0) {
      this.callbacks.onDone?.(this.script, false);
      return null;
    }
    this.runningFlag = true;
    this.doneFlag = false;
    this.blockedFlag = false;
    this.stepIndex = 0;
    this.elapsed = 0;
    this.readinessSeconds = 0;
    this.fastFadeMs = null;
    this.firedCues.clear();
    this.enteredIndex = -1;
    this.lineIndex = -1;
    this.runToSettled();
    return this.currentLine;
  }

  /**
   * Key advance. Returns false when the current step is not a waiting line
   * (auto steps advance themselves; the caller should not consume input).
   */
  advance(): boolean {
    if (!this.runningFlag || this.blockedFlag) return false;
    const step = this.currentStep;
    if (step === null || step.kind !== 'line' || step.line.advance !== 'key') return false;
    // TALK_ACTION: the NPC action runs when the read line is dismissed.
    if ((step.line.action ?? 0) > 0) this.callbacks.onAction?.(step.line.action ?? 0);
    this.moveNext();
    return true;
  }

  /** Advances WAIT/FADE timers. Key lines ignore dt. */
  tick(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0) return;
    // Carry frame remainder through timed steps, never through input, a
    // suspended parent, or time spent loading the visible scene.
    while (this.runningFlag && !this.blockedFlag && !this.settling) {
      const step = this.currentStep;
      if (step === null) return this.finish(false);
      if (step.kind === 'waitCamera') {
        this.elapsed += dt;
        if (!(this.callbacks.isCameraBusy?.() ?? false) || this.elapsed >= 10) this.moveNext();
        return;
      }
      if (step.kind !== 'wait' && step.kind !== 'fade') return;
      if (step.kind === 'fade' && this.enteredIndex !== this.stepIndex) {
        this.readinessSeconds += dt;
        this.runToSettled();
        // A newly available frame starts at full opacity.
        return;
      }
      const duration = step.kind === 'wait' ? step.seconds
        : Math.min(fadeWaitMs(step), this.fastFadeMs ?? Infinity) / 1000;
      const remaining = duration - this.elapsed;
      if (dt + 1e-9 < remaining) {
        this.elapsed += dt;
        return;
      }
      dt = Math.max(0, dt - remaining);
      this.moveNext();
      if (dt === 0) return;
    }
  }

  skip(): boolean {
    if (!this.runningFlag || !this.script.skippable) return false;
    this.flushEndCues();
    this.finish(true);
    return true;
  }

  // -- internals -----------------------------------------------------------

  private moveNext(): void {
    this.stepIndex++;
    this.elapsed = 0;
    this.readinessSeconds = 0;
    this.enteredIndex = -1;
    if (this.stepIndex >= this.script.steps.length) {
      this.finish(false);
      return;
    }
    this.runToSettled();
  }

  private runToSettled(): void {
    // Re-entrant calls (a nested scene finishing synchronously inside a
    // callback) must let the outer loop continue instead of restarting.
    if (this.settling) return;
    this.settling = true;
    try {
      this.settleLoop();
    } finally {
      this.settling = false;
    }
  }

  private settleLoop(): void {
    // Guard against pathological scripts (all instant steps).
    for (let guard = 0; guard <= this.script.steps.length + 1; guard++) {
      if (!this.runningFlag || this.blockedFlag) return;
      const step = this.script.steps[this.stepIndex];
      if (step === undefined) {
        this.finish(false);
        return;
      }
      if (isInstantStep(step)) {
        this.fireStep(step);
        this.stepIndex++;
        this.enteredIndex = -1;
        this.elapsed = 0;
        // A cutscene step may have suspended us: the nested scene now owns
        // the screen, and `resume()` continues from here.
        if (this.blockedFlag) return;
        if (this.stepIndex >= this.script.steps.length) {
          this.finish(false);
          return;
        }
        continue;
      }
      if (this.fastFadeMs !== null && (step.kind === 'wait' || step.kind === 'waitCamera')) {
        this.stepIndex++;
        continue;
      }
      if (this.enteredIndex !== this.stepIndex) {
        // ScreenEffectCommand 0x458A90 waits for world render-grid creation
        // only on FadeIn. Cap failures like waitCamera to avoid a soft lock.
        if (step.kind === 'fade' && !step.out && this.readinessSeconds < 10 &&
          this.callbacks.isFadeReady?.() === false) return;
        this.enteredIndex = this.stepIndex;
        this.elapsed = 0;
        if (step.kind === 'line') {
          this.fastFadeMs = null;
          this.lineIndex = step.lineIndex;
          this.callbacks.onLine?.(step.line, step.lineIndex, this.script.lines.length);
        } else if (step.kind === 'fade') {
          if (step.shot) this.callbacks.onCameraShot?.(step.shot);
          if (step.stageReveal) this.callbacks.onStageReveal?.();
          const ms = Math.min(step.ms, this.fastFadeMs ?? Infinity);
          this.callbacks.onFade?.(step.out, ms, step.color ?? 'black');
          if (ms === 0) {
            this.stepIndex++;
            this.readinessSeconds = 0;
            continue;
          }
        } else if (step.kind === 'wait') {
          this.callbacks.onWait?.(step.seconds);
        }
      }
      return;
    }
    throw new Error(`Scene ${this.script.id}: step chain did not settle`);
  }

  /** Fires a non-blocking cinematic request exactly once. */
  private fireStep(step: SceneStep): void {
    const cb = this.callbacks;
    switch (step.kind) {
      case 'se':
        this.fireSe(step.id, step.cueName, step.atLine);
        return;
      case 'me':
        cb.onMe?.(step.id, step.cueName);
        return;
      case 'action':
        if (step.actionId > 0) cb.onAction?.(step.actionId);
        return;
      case 'cameraAt':
        cb.onCameraAt?.(step.to, step.dioramaId, step.npcIndex);
        return;
      case 'cameraControl':
        cb.onCameraControl?.(step.base);
        return;
      case 'timeline':
        cb.onTimeline?.(step.actorId, step.clipId, step.clipName, step.self);
        return;
      case 'turn':
        cb.onTurn?.(step.actorId, step.right, step.degrees, step.self);
        return;
      case 'showHide':
        cb.onShowHide?.(step.actorId, step.show, step.self);
        return;
      case 'attachBg':
        cb.onAttachBg?.(step.bgPartId);
        return;
      case 'detachBg':
        cb.onDetachBg?.();
        return;
      case 'lightPillar':
        cb.onLightPillar?.();
        return;
      case 'shake':
        cb.onShake?.(step.seconds);
        return;
      case 'whirlpool':
        cb.onWhirlpool?.(step.open);
        return;
      case 'bgm':
        cb.onBgm?.(step.id, step.stop, step.cut);
        return;
      case 'cutscene':
        cb.onCutscene?.(step.id);
        return;
      case 'ending':
        cb.onEnding?.(step.fin);
        return;
      case 'playerCopy':
        cb.onPlayerCopy?.(step.create, step.actorId);
        return;
      case 'visnet':
        cb.onVisnet?.(step.on);
        return;
      case 'weather':
        cb.onWeather?.(step.id);
        return;
      case 'timezone':
        cb.onTimezone?.(step.id);
        return;
      case 'noop':
        return;
      default:
        return;
    }
  }

  private fireSe(id: number, cueName: string, atLine: number | 'end'): void {
    const key = `${atLine}:${id}:${cueName}`;
    if (this.firedCues.has(key)) return;
    this.firedCues.add(key);
    this.callbacks.onSe?.(id, cueName);
  }

  private flushEndCues(): void {
    for (const cue of this.script.seCues) {
      if (cue.atLine === 'end') this.fireSe(cue.id, cue.cueName, cue.atLine);
    }
  }

  private finish(skipped: boolean): void {
    if (!this.runningFlag && this.doneFlag) return;
    this.runningFlag = false;
    this.doneFlag = true;
    this.blockedFlag = false;
    this.callbacks.onDone?.(this.script, skipped);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A step that fires a request and immediately chains to the next step. */
function isInstantStep(
  step: SceneStep,
): step is Exclude<SceneStep, { kind: 'line' | 'wait' | 'fade' | 'waitCamera' }> {
  return step.kind !== 'line' && step.kind !== 'wait' && step.kind !== 'fade' && step.kind !== 'waitCamera';
}

function parseChapterScene(raw: unknown): RawChapterScene | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const chapter = numberOrNull(record.chapter);
  const stage = numberOrNull(record.stage);
  if (chapter === null || stage === null) return null;
  const startScene = asRecordOrNull(record.startScene);
  const startOnly = chapter === 5 && stage === 5;
  const endScene = startOnly ? {} : asRecordOrNull(record.endScene);
  const resultScene = startOnly ? {} : asRecordOrNull(record.resultScene);
  if (startScene === null || endScene === null || resultScene === null) return null;
  const startEntries = Array.isArray(startScene.entries) ? startScene.entries : [];
  return {
    chapter,
    stage,
    name: record.name,
    tutorial: Array.isArray(record.tutorial)
      ? record.tutorial.map(parseSceneBlock).filter((b): b is RawSceneBlock => b !== null) : [],
    startScene: {
      entries: startEntries.map(parseSceneEntry).filter((e): e is RawSceneEntry => e !== null),
      cameraRows: parseCameraShots(startScene.cameraRows),
    },
    endScene: {
      completeScene: parseSceneBlock(endScene.completeScene) ?? { entry: 0, commands: [], lines: [] },
      farewellScene: parseSceneBlock(endScene.farewellScene),
    },
    resultScene: {
      base: numberOrNull(resultScene.base) ?? 0,
      rows: Array.isArray(resultScene.rows)
        ? resultScene.rows.map(parseResultRow).filter((r): r is RawChapterScene['resultScene']['rows'][number] => r !== null)
        : [],
    },
    audio: {
      se: Array.isArray(asRecordOrNull(record.audio)?.se)
        ? (asRecordOrNull(record.audio) as Record<string, unknown>).se as { id: number; cueName: string }[]
        : [],
    },
    timelines: parseTimelines(record.timelines),
  };
}

function parseCameraShots(raw: unknown): CameraShot[] {
  if (!Array.isArray(raw)) return [];
  const shots: CameraShot[] = [];
  for (const entry of raw) {
    const record = asRecordOrNull(entry);
    if (record === null) continue;
    const row = numberOrNull(record.row);
    const lookAt = vec3(record.lookAtBlockPos);
    const angle = vec3(record.angle);
    const move = vec3(record.move);
    if (row === null || lookAt === null || angle === null || move === null) continue;
    shots.push({
      row,
      label: textOrNull(record.label),
      lookAtBlockPos: lookAt,
      angle,
      move,
      distance: numberOrNull(record.distance) ?? 30,
      seconds: CAMERA_SHOT_SECONDS,
    });
  }
  return shots;
}

function vec3(raw: unknown): { x: number; y: number; z: number } | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const x = numberOrNull(record.x);
  const y = numberOrNull(record.y);
  const z = numberOrNull(record.z);
  if (x === null || y === null || z === null) return null;
  return { x, y, z };
}

function parseTimelines(raw: unknown): { id: number; file: string | null }[] {
  if (!Array.isArray(raw)) return [];
  const out: { id: number; file: string | null }[] = [];
  for (const entry of raw) {
    const record = asRecordOrNull(entry);
    if (record === null) continue;
    const id = numberOrNull(record.id);
    if (id === null || id <= 0) continue;
    out.push({ id, file: textOrNull(record.file) });
  }
  return out;
}

function parseSceneEntry(raw: unknown): RawSceneEntry | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const entry = numberOrNull(record.entry);
  if (entry === null) return null;
  return {
    kind: typeof record.kind === 'string' ? record.kind : '',
    entry,
    commands: Array.isArray(record.commands) ? record.commands.map(parseCommand).filter((c): c is RawCommand => c !== null) : [],
    lines: Array.isArray(record.lines) ? record.lines.map(parseCommand).filter((c): c is RawCommand => c !== null) : [],
  };
}

function parseSceneBlock(raw: unknown): RawSceneBlock | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const entry = numberOrNull(record.entry);
  if (entry === null) return null;
  return {
    entry,
    commands: Array.isArray(record.commands) ? record.commands.map(parseCommand).filter((c): c is RawCommand => c !== null) : [],
    lines: Array.isArray(record.lines) ? record.lines.map(parseCommand).filter((c): c is RawCommand => c !== null) : [],
  };
}

function parseCommand(raw: unknown): RawCommand | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const id = numberOrNull(record.id);
  const command = numberOrNull(record.command);
  if (id === null || command === null) return null;
  const args = Array.isArray(record.args)
    ? record.args.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    : [];
  return {
    id,
    command,
    commandName: typeof record.commandName === 'string' ? record.commandName : `cmd_${command}`,
    args,
    textJa: textOrNull(record.textJa),
    textEn: textOrNull(record.textEn),
    speaker: parseSpeaker(record.speaker),
  };
}

function parseResultRow(raw: unknown): RawChapterScene['resultScene']['rows'][number] | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const row = numberOrNull(record.row);
  const textId = numberOrNull(record.textId);
  if (row === null || textId === null) return null;
  return {
    row,
    textId,
    textJa: textOrNull(record.textJa),
    textEn: textOrNull(record.textEn),
    recipes: Array.isArray(record.recipes)
      ? record.recipes.filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      : [],
  };
}

function parseSpeaker(raw: unknown): SceneSpeaker | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  return {
    key: numberOrNull(record.key),
    ja: textOrNull(record.ja),
    en: textOrNull(record.en),
  };
}

function asRecord(value: unknown, where: string): Record<string, unknown> {
  const record = asRecordOrNull(value);
  if (record === null) throw new Error(`Scene table: "${where}" must be an object`);
  return record;
}

function asRecordOrNull(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function localized(value: unknown): { ja: string | null; en: string | null } {
  const record = asRecordOrNull(value);
  if (record === null) return { ja: null, en: null };
  return { ja: textOrNull(record.ja), en: textOrNull(record.en) };
}

export function parseChapterScenes(data: unknown): SceneTable {
  return new SceneTable(data);
}
