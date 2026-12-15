/**
 * W16 CutScene VM (CutSceneAsset command blocks).
 *
 * Data: `real/tables/cutscene_scenes.json` (schema `dqb-cutscene-scenes/1`,
 * exported by `pipeline/scenes/export_cutscenes.py` from
 * `pipeline/out/data/gop/CutSceneAsset(+EN|CH|TW|KR|DE|FR|IT|ES)`,
 * `CutSceneCameraAsset`, `StageStartEventAsset`, `TimelineListAsset` and
 * `EndCreditsStaffListAssetEN`).
 *
 * Block selection is the same contiguous-id rule as the EventScene VM
 * (`BOX.CutscenePlayer$$UpdateScene`, RVA 0x434F70): walk `entry, entry+1, …`
 * until a missing or zero-command row. ch4's real ending is three blocks:
 *
 *   2220 `カット：竜王変身前撃破` (Dragonlord pre-transform defeat)
 *   2900 `カット：勧誘：選択肢前`   (invitation, block ends without CUT_END)
 *   2930 `カット：エンディング後日談` (epilogue, ends with ENDING_FIN + CUT_END)
 *
 * followed by the EndCreditsStaffListEN scroll (`credits.end`).
 *
 * See scene.ts SceneStep for supported commands. Unmapped commands stay
 * noop steps so ordering remains visible and testable.
 *
 * The module is pure (no DOM/three); `CutscenePlayer` is `ScenePlayer` from
 * scene.ts, so skip/WAIT/fade semantics are identical.
 */

import {
  CAMERA_SHOT_SECONDS,
  type CameraOp,
  type CameraShot,
  type SceneChoice,
  type SceneKind,
  type SceneLine,
  type SceneScript,
  type SceneSeCue,
  type SceneSpeaker,
  type SceneStep,
  type SceneWait,
} from './scene';
import { fadeCommand, fadeWaitMs } from './scene-fade';

// ---------------------------------------------------------------------------
// W17: weather / timezone / timeline / choice data resolvers
// ---------------------------------------------------------------------------

/**
 * WeatherAsset rows reachable from cutscenes (`_SelfId` -> `_jlabel`):
 *   62 カットシーン晴れ   (clear-cutscene, SkyDoom 0)
 *   63 カットシーン城内   (castle interior, SkyDoom 15 = black/subspace)
 *   67 カットシーン闇光   (dark light, SkyDoom 15)
 * The port has no sky-dome/lighting simulator, so a preset is a fog/background
 * substitute. `effect` drives the procedural precipitation helper in
 * cutscene-fx.ts (rain/snow), never the original WeatherEffect prefabs.
 */
export interface WeatherPreset {
  id: number;
  name: string;
  /** SkyDoomAsset row referenced by every phase of the WeatherAsset row. */
  skyDoom: number;
  effect: 'clear' | 'overcast' | 'dark' | 'rain' | 'snow';
  /** null = keep the level's authored sky colour (clear). */
  fogColor: number | null;
  fogNear: number;
  fogFar: number;
  approximated: boolean;
}

const WEATHER_PRESETS: readonly WeatherPreset[] = [
  { id: 0, name: 'none', skyDoom: 0, effect: 'clear', fogColor: null, fogNear: 45, fogFar: 170, approximated: true },
  { id: 2, name: 'テスト晴れ', skyDoom: 0, effect: 'clear', fogColor: null, fogNear: 45, fogFar: 170, approximated: true },
  { id: 3, name: 'テスト曇り', skyDoom: 9, effect: 'overcast', fogColor: 0x9aa3ad, fogNear: 30, fogFar: 120, approximated: true },
  { id: 4, name: 'テスト雨', skyDoom: 9, effect: 'rain', fogColor: 0x4a5563, fogNear: 18, fogFar: 80, approximated: true },
  { id: 5, name: 'テスト雪', skyDoom: 9, effect: 'snow', fogColor: 0xdfe6ee, fogNear: 14, fogFar: 60, approximated: true },
  { id: 62, name: 'カットシーン晴れ', skyDoom: 0, effect: 'clear', fogColor: null, fogNear: 45, fogFar: 170, approximated: true },
  { id: 63, name: 'カットシーン城内', skyDoom: 15, effect: 'dark', fogColor: 0x05070b, fogNear: 8, fogFar: 45, approximated: true },
  { id: 67, name: 'カットシーン闇光', skyDoom: 15, effect: 'dark', fogColor: 0x020206, fogNear: 6, fogFar: 38, approximated: true },
];

export function weatherPreset(id: number): WeatherPreset | null {
  return WEATHER_PRESETS.find((preset) => preset.id === id) ?? null;
}

/**
 * `CutWeatherCommand$$OnExecute` (RVA 0x434AA0) maps timezone 0/1/2 to
 * `TimeCourseSimulator.ToDaytime/ToEvening/ToNight`; those set time 0,
 * `GameConfig 26` (360 s) and `GameConfig 26+27` (360+60 s). The day is
 * 360+60+180 = 600 s (`GameConfig 26-28`), so the fractions are 0 / 0.6 / 0.7.
 */
const TIMEZONE_FRACTIONS: Readonly<Record<number, number>> = { 0: 0, 1: 0.6, 2: 0.7 };
const TIMEZONE_LABELS: Readonly<Record<number, string>> = {
  0: 'daytime', 1: 'evening', 2: 'night',
};

export function timezoneFraction(id: number): number | null {
  return Object.prototype.hasOwnProperty.call(TIMEZONE_FRACTIONS, id)
    ? TIMEZONE_FRACTIONS[id]
    : null;
}

export function timezoneLabel(id: number): string | null {
  return TIMEZONE_LABELS[id] ?? null;
}

/**
 * TimelineListAsset `_File` -> procedural action family. The shipped human
 * GLBs carry `cbbm_id0` / `cbbm_walk` / `cbbm_run`; monster GLBs carry
 * `cbbm_dmg` / `cbbm_ded` / `cbbm_atk0`. Named event clips
 * (`hum_event_flag_op`, `mon_chimera_enco`, ...) are not exported as separate
 * motions, so the port recognises their semantics and plays a procedural
 * stand-in that never blocks text.
 */
export type TimelineMotion =
  | 'idle' | 'walk' | 'run' | 'flag' | 'hurt' | 'death' | 'pop' | 'attack' | 'gesture';

export function timelineMotion(clipName: string | null): TimelineMotion {
  if (clipName === null) return 'gesture';
  const lower = clipName.toLowerCase();
  if (lower.includes('idle') || lower.includes('id0')) return 'idle';
  if (lower.includes('walk')) return 'walk';
  if (lower.includes('run')) return 'run';
  if (lower.includes('flag')) return 'flag';
  if (lower.includes('ded') || lower.includes('die') || lower.includes('dead')) return 'death';
  if (lower.includes('dmg') || lower.includes('damage') || lower.includes('hurt')) return 'hurt';
  if (lower.includes('enco') || lower.includes('pop') || lower.includes('warp_in')) return 'pop';
  if (
    lower.includes('atk') || lower.includes('attack') || lower.includes('begirama') ||
    lower.includes('magic') || lower.includes('charge') || lower.includes('swd') ||
    lower.includes('sld')
  ) {
    return 'attack';
  }
  return 'gesture';
}

/**
 * The 2900 block ends on the authored invitation line; the table has no
 * row 2920/YESNO/branch block, so the port authors the prompt and routes the
 * accept path to 2930 (the only exported outcome). Documented approximation.
 */
const SYNTHETIC_CHOICES: Readonly<Record<number, SceneChoice>> = {
  2900: {
    promptJa: '竜王の誘いを受けるか？',
    promptEn: "Will you accept the Dragonlord's offer?",
    options: [
      { id: 'accept', labelJa: '受ける', labelEn: 'I accept', nextBlock: 2930 },
      { id: 'decline', labelJa: '断る', labelEn: 'I refuse', nextBlock: null },
    ],
    approximated: true,
  },
};

export interface RawChoiceOption {
  id: 'accept' | 'decline';
  labelJa: string;
  labelEn: string;
  nextBlock: number | null;
}

interface RawChoice {
  entry: number;
  promptJa: string;
  promptEn: string;
  options: readonly RawChoiceOption[];
}


export interface CreditLine {
  text: string;
  page: number;
  time: number;
  height: number;
  fontSize: number;
  centering: number;
}

export interface CutSceneEnding {
  chapter: number;
  blocks: number[];
  credits: CreditLine[];
}

interface RawCutCommand {
  id: number;
  command: number;
  commandName: string;
  args: readonly number[];
  label: string | null;
  textJa: string | null;
  textEn: string | null;
  speaker: SceneSpeaker | null;
}

interface RawCutScene {
  entry: number;
  label: string | null;
  terminator: number;
  commandCount: number;
  commands: readonly RawCutCommand[];
  cameraControls: readonly number[];
  timelines: readonly { sceneId: number; command: string; actorId: number; id: number }[];
}

interface RawCameraBlock {
  base: number;
  label: string | null;
  rows: CameraOp[];
}

export interface CameraActor {
  id: number;
  x: number;
  y: number;
  z: number;
  dir: number;
  model: string | null;
  scale: number;
}

export interface CameraDiorama {
  id: number;
  level: string;
  actors: readonly CameraActor[];
}

interface RawStageCameras {
  stage: number;
  base: number;
  rows: CameraShot[];
}

const TEXT_COMMANDS = new Set([2, 6, 19, 64]);

export class CutSceneTable {
  private readonly scenes = new Map<number, RawCutScene>();
  private readonly cameraBlocks = new Map<number, CameraOp[]>();
  private readonly dioramas = new Map<number, CameraDiorama>();
  private readonly stageCameras = new Map<number, CameraShot[]>();
  private readonly timelineFiles = new Map<number, string | null>();
  private readonly seFiles: Map<number, string>;
  private readonly meFiles: Map<number, string>;
  private readonly bgmFiles: Map<number, string>;
  private readonly creditsRows: CreditLine[];
  private readonly endings = new Map<number, CutSceneEnding>();
  private readonly choices = new Map<number, RawChoice>();
  private readonly cache = new Map<number, SceneScript | null>();

  constructor(data: unknown) {
    const root = asRecord(data, 'cutscene scenes');
    if (root.schema !== 'dqb-cutscene-scenes/1') {
      throw new Error(`Cut scene table: unsupported schema ${String(root.schema)}`);
    }
    if (!Array.isArray(root.scenes)) throw new Error('Cut scene table: "scenes" must be an array');
    for (const raw of root.scenes) {
      const scene = parseCutScene(raw);
      if (scene !== null) this.scenes.set(scene.entry, scene);
    }
    for (const raw of Array.isArray(root.cameraBlocks) ? root.cameraBlocks : []) {
      const block = parseCameraBlock(raw);
      if (block !== null) this.cameraBlocks.set(block.base, block.rows);
    }
    for (const raw of Array.isArray(root.cameraDioramas) ? root.cameraDioramas : []) {
      const set = asRecordOrNull(raw);
      const id = numberOrNull(set?.id);
      const level = textOrNull(set?.level);
      if (id === null || !level || !Array.isArray(set?.actors)) continue;
      const actors: CameraActor[] = [];
      for (const item of set.actors) {
        const mark = asRecordOrNull(item);
        const key = numberOrNull(mark?.id);
        const x = numberOrNull(mark?.x);
        const y = numberOrNull(mark?.y);
        const z = numberOrNull(mark?.z);
        if (key === null || x === null || y === null || z === null) continue;
        const scale = numberOrNull(mark?.scale) ?? 1;
        actors.push({ id: key, x, y, z, dir: numberOrNull(mark?.dir) ?? 0,
          scale: scale > 0 ? scale : 1, model: textOrNull(mark?.model) });
      }
      this.dioramas.set(id, { id, level, actors });
    }
    for (const raw of Array.isArray(root.stageStartCameras) ? root.stageStartCameras : []) {
      const stage = parseStageCameras(raw);
      if (stage !== null) this.stageCameras.set(stage.stage, stage.rows);
    }
    for (const raw of Array.isArray(root.timelineList) ? root.timelineList : []) {
      const record = asRecordOrNull(raw);
      if (record === null) continue;
      const id = numberOrNull(record.id);
      if (id === null || id <= 0) continue;
      this.timelineFiles.set(id, textOrNull(record.file));
    }
    this.seFiles = parseNameMap(root.seFiles);
    this.meFiles = parseNameMap(root.meFiles);
    this.bgmFiles = parseNameMap(root.bgmFiles);
    this.creditsRows = parseCreditLines(asRecordOrNull(root.credits)?.end);
    for (const raw of Array.isArray(root.choices) ? root.choices : []) {
      const choice = parseChoice(raw);
      if (choice !== null) this.choices.set(choice.entry, choice);
    }
    const endingsRaw = asRecordOrNull(root.endings) ?? {};
    for (const [key, value] of Object.entries(endingsRaw)) {
      const chapter = Number.parseInt(key, 10);
      const record = asRecordOrNull(value);
      if (!Number.isFinite(chapter) || record === null) continue;
      const blocks = Array.isArray(record.blocks)
        ? record.blocks.filter((v): v is number => typeof v === 'number' && Number.isInteger(v))
        : [];
      this.endings.set(chapter, { chapter, blocks, credits: record.credits === true ? this.creditsRows : [] });
    }
  }

  get count(): number {
    return this.scenes.size;
  }

  has(entry: number): boolean {
    return this.scenes.has(entry);
  }

  entryPoints(): readonly number[] {
    return [...this.scenes.keys()].sort((a, b) => a - b);
  }

  label(entry: number): string | null {
    return this.scenes.get(entry)?.label ?? null;
  }

  /** Builds the SceneScript for a CutScene block (cached). */
  script(entry: number): SceneScript | null {
    if (this.cache.has(entry)) return this.cache.get(entry) ?? null;
    const raw = this.scenes.get(entry);
    if (raw === undefined) {
      this.cache.set(entry, null);
      return null;
    }
    const built = buildCutScript(raw, this);
    this.cache.set(entry, built);
    return built;
  }

  /** All CutSceneCameraAsset ops of a `CUT_START_CAMERA_CONTROL` block. */
  cameraBlock(base: number): readonly CameraOp[] {
    return this.cameraBlocks.get(base) ?? [];
  }

  cameraBlockCount(): number {
    return this.cameraBlocks.size;
  }

  cameraDiorama(id: number): CameraDiorama | null {
    return this.dioramas.get(id) ?? null;
  }

  /** StageStartEventAsset cuts (3 per stage/chapter). */
  stageShots(stage: number): readonly CameraShot[] {
    return this.stageCameras.get(stage) ?? [];
  }

  timelineFile(id: number): string | null {
    return this.timelineFiles.get(id) ?? null;
  }

  seCueName(id: number): string | null {
    return this.seFiles.get(id) ?? null;
  }

  meCueName(id: number): string | null {
    return this.meFiles.get(id) ?? null;
  }

  bgmCueName(id: number): string | null {
    return this.bgmFiles.get(id) ?? null;
  }

  credits(): readonly CreditLine[] {
    return this.creditsRows;
  }

  /** Optional yes/no prompt after a block (`cutscene-scenes.json#choices`). */
  choice(entry: number): SceneChoice | null {
    const raw = this.choices.get(entry);
    if (raw !== undefined) {
      return {
        promptJa: raw.promptJa,
        promptEn: raw.promptEn,
        options: raw.options,
        approximated: false,
      };
    }
    return SYNTHETIC_CHOICES[entry] ?? null;
  }

  /** ch4 ending: 2220 -> 2900 -> 2930 + credits, or null. */
  ending(chapter: number): CutSceneEnding | null {
    return this.endings.get(chapter) ?? null;
  }

  endingScripts(chapter: number): SceneScript[] {
    const ending = this.endings.get(chapter);
    if (ending === undefined) return [];
    const scripts: SceneScript[] = [];
    for (const block of ending.blocks) {
      const script = this.script(block);
      if (script !== null) scripts.push(script);
    }
    return scripts;
  }
}

export function parseCutScenes(data: unknown): CutSceneTable {
  return new CutSceneTable(data);
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

function buildCutScript(scene: RawCutScene, table: CutSceneTable): SceneScript {
  const lines: SceneLine[] = [];
  const waits: SceneWait[] = [];
  const steps: SceneStep[] = [];
  const seCues: SceneSeCue[] = [];
  const cameras: CameraOp[] = [];
  let endsWithFinish = false;

  for (const command of scene.commands) {
    const step = cutStep(command, lines, waits, table);
    if (step === null) continue;
    if (step.kind === 'se') {
      seCues.push({ id: step.id, cueName: step.cueName, atLine: step.atLine });
    }
    if (step.kind === 'cameraControl') {
      for (const op of table.cameraBlock(step.base)) cameras.push(op);
    }
    if (step.kind === 'ending' && step.fin) endsWithFinish = true;
    steps.push(step);
  }

  const waitSeconds = waits.reduce((acc, wait) => acc + wait.seconds, 0);
  const fadeSeconds = steps.reduce(
    (acc, step) => (step.kind === 'fade' ? acc + fadeWaitMs(step) / 1000 : acc),
    0,
  );
  const kind: SceneKind = endsWithFinish ? 'ending' : 'cutscene';
  const choice = table.choice(scene.entry);
  return {
    id: scene.entry,
    stage: 0,
    kind,
    title: scene.label ?? `cutscene ${scene.entry}`,
    lines,
    waits,
    fades: { outMs: 0, inMs: 0 },
    seCues,
    skippable: true,
    steps,
    cameraShots: [],
    cameraOps: cameras,
    dioramaId: scene.commands.find((row) => row.command === 55)?.args[0],
    durationHintSec: Math.round((lines.length * 2.6 + waitSeconds + fadeSeconds) * 10) / 10,
    ...(choice === null ? {} : { choice }),
  };
}

function cutStep(
  command: RawCutCommand,
  lines: SceneLine[],
  waits: SceneWait[],
  table: CutSceneTable,
): SceneStep | null {
  const cmd = command.command;
  const args = command.args;
  const a0 = args[0] ?? 0;
  const a1 = args[1] ?? 0;
  if (TEXT_COMMANDS.has(cmd)) {
    const ja = textOrNull(command.textJa);
    const en = textOrNull(command.textEn);
    const text = en ?? ja;
    if (text === null) return null;
    const line: SceneLine = {
      id: command.id,
      command: cmd,
      commandName: command.commandName,
      text,
      textJa: ja,
      textEn: en,
      speaker: command.speaker,
      action: cmd === 6 ? a1 : 0,
      advance: 'key',
    };
    const lineIndex = lines.length;
    lines.push(line);
    return { kind: 'line', line, lineIndex };
  }
  const fade = fadeCommand(cmd, a0);
  if (fade) return fade;
  switch (cmd) {
    case 1: {
      const seconds = a0 / 100;
      if (!(seconds > 0)) return null;
      const afterLine = lines.length - 1;
      waits.push({ afterLine, seconds });
      return { kind: 'wait', seconds, afterLine };
    }
    case 4:
    case 5: {
      if (cmd === 5) {
        const cueName = table.meCueName(a0) ?? `me_${a0}`;
        return { kind: 'me', id: a0, cueName, atLine: lines.length - 1 };
      }
      const cueName = table.seCueName(a0) ?? `se_${a0}`;
      return { kind: 'se', id: a0, cueName, atLine: lines.length - 1 };
    }
    case 3:
    case 15:
      return {
        kind: 'timeline',
        actorId: null,
        self: cmd === 15,
        clipId: a0,
        clipName: table.timelineFile(a0),
      };
    case 65:
    case 66:
      // 0x434700 uses Arg1 to find the actor, then requests timeline Arg0.
      return {
        kind: 'timeline',
        actorId: cmd === 66 ? null : a1,
        self: cmd === 66,
        clipId: a0,
        clipName: table.timelineFile(a0),
      };
    case 29:
    case 30:
      return { kind: 'cameraAt', to: cmd === 29, dioramaId: a0, npcIndex: a1 };
    case 58:
      return { kind: 'cameraControl', base: a0 };
    case 59:
      return { kind: 'waitCamera' };
    case 12:
      return { kind: 'attachBg', bgPartId: a0 };
    case 13:
      return { kind: 'detachBg' };
    case 31:
      return { kind: 'lightPillar' };
    case 26:
      return { kind: 'shake', seconds: a0 > 0 ? a0 / 100 : 0.6 };
    case 27:
    case 28:
      return { kind: 'whirlpool', open: cmd === 27 };
    case 50:
    case 51:
    case 60:
    case 61:
      return {
        kind: 'bgm',
        id: a0,
        stop: cmd === 51 || cmd === 61,
        cut: cmd === 60 || cmd === 61,
      };
    case 41:
      return { kind: 'cutscene', id: a0 };
    case 40:
    case 73:
      return { kind: 'ending', fin: cmd === 73 };
    case 67:
    case 68:
      return {
        kind: 'showHide',
        actorId: cmd === 68 ? null : a1,
        self: cmd === 68,
        show: a0 !== 0, // SetHideFlag(..., Arg0 == 0, ...), 0x433DC0.
      };
    case 69:
      return { kind: 'weather', id: a0 };
    case 70:
      return { kind: 'timezone', id: a0 };
    case 76:
    case 77:
    case 78:
    case 79:
      return {
        kind: 'turn',
        actorId: cmd === 78 || cmd === 79 ? null : a1,
        self: cmd === 78 || cmd === 79,
        right: cmd === 76 || cmd === 78,
        degrees: a0,
      };
    case 74:
    case 75:
      return { kind: 'visnet', on: cmd === 74 };
    case 57:
    case 72:
      return { kind: 'playerCopy', create: cmd === 57, actorId: a0 };
    default:
      // CUT_START/CUT_END markers, weather/visnet body details, boss camera
      // initialisers and timeline signal ids stay visible as no-ops.
      return { kind: 'noop', command: cmd };
  }
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function parseCutScene(raw: unknown): RawCutScene | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const entry = numberOrNull(record.entry);
  if (entry === null) return null;
  const commands: RawCutCommand[] = [];
  for (const item of Array.isArray(record.commands) ? record.commands : []) {
    const command = parseCutCommand(item);
    if (command !== null) commands.push(command);
  }
  if (commands.length === 0) return null;
  return {
    entry,
    label: textOrNull(record.label),
    terminator: numberOrNull(record.terminator) ?? entry + commands.length,
    commandCount: numberOrNull(record.commandCount) ?? commands.length,
    commands,
    cameraControls: Array.isArray(record.cameraControls)
      ? record.cameraControls.filter((v): v is number => typeof v === 'number' && v > 0)
      : [],
    timelines: Array.isArray(record.timelines)
      ? record.timelines.map((v) => {
        const t = asRecordOrNull(v);
        return {
          sceneId: numberOrNull(t?.sceneId) ?? 0,
          command: typeof t?.command === 'string' ? t.command : '',
          actorId: numberOrNull(t?.actorId) ?? 0,
          id: numberOrNull(t?.id) ?? 0,
        };
      })
      : [],
  };
}

function parseCutCommand(raw: unknown): RawCutCommand | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const id = numberOrNull(record.id);
  const command = numberOrNull(record.command);
  if (id === null || command === null) return null;
  return {
    id,
    command,
    commandName: typeof record.commandName === 'string' ? record.commandName : `cmd_${command}`,
    args: Array.isArray(record.args)
      ? record.args.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      : [],
    label: textOrNull(record.label),
    textJa: textOrNull(record.textJa),
    textEn: textOrNull(record.textEn),
    speaker: parseSpeaker(record.speaker),
  };
}

function parseChoice(raw: unknown): RawChoice | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const entry = numberOrNull(record.entry);
  if (entry === null) return null;
  const promptJa = textOrNull(record.promptJa) ?? '';
  const promptEn = textOrNull(record.promptEn) ?? '';
  if (promptJa.length === 0 && promptEn.length === 0) return null;
  const options: RawChoiceOption[] = [];
  for (const item of Array.isArray(record.options) ? record.options : []) {
    const option = asRecordOrNull(item);
    if (option === null) continue;
    const id = option.id === 'accept' || option.id === 'decline' ? option.id : null;
    if (id === null) continue;
    options.push({
      id,
      labelJa: textOrNull(option.labelJa) ?? id,
      labelEn: textOrNull(option.labelEn) ?? id,
      nextBlock: numberOrNull(option.nextBlock),
    });
  }
  if (options.length === 0) return null;
  return { entry, promptJa, promptEn, options };
}

function parseCameraBlock(raw: unknown): RawCameraBlock | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const base = numberOrNull(record.base);
  if (base === null) return null;
  const rows: CameraOp[] = [];
  for (const item of Array.isArray(record.rows) ? record.rows : []) {
    const row = asRecordOrNull(item);
    if (row === null) continue;
    const rowId = numberOrNull(row.row);
    const command = numberOrNull(row.command);
    if (rowId === null || command === null) continue;
    rows.push({
      row: rowId,
      command,
      commandName: typeof row.commandName === 'string' ? row.commandName : `camcmd_${command}`,
      arg0: numberOrNull(row.arg0) ?? 0,
      arg1: numberOrNull(row.arg1) ?? 0,
      arg2: numberOrNull(row.arg2) ?? 0,
      duration: numberOrNull(row.duration) ?? 0,
      actor: numberOrNull(row.actor) ?? 0,
    });
  }
  return { base, label: textOrNull(record.label), rows };
}

function parseStageCameras(raw: unknown): RawStageCameras | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const stage = numberOrNull(record.stage);
  if (stage === null) return null;
  const rows: CameraShot[] = [];
  for (const item of Array.isArray(record.rows) ? record.rows : []) {
    const row = asRecordOrNull(item);
    if (row === null) continue;
    const rowId = numberOrNull(row.row);
    const lookAt = vec3(row.lookAtBlockPos);
    const angle = vec3(row.angle);
    const move = vec3(row.move);
    if (rowId === null || lookAt === null || angle === null || move === null) continue;
    rows.push({
      row: rowId,
      label: textOrNull(row.label),
      lookAtBlockPos: lookAt,
      angle,
      move,
      distance: numberOrNull(row.distance) ?? 30,
      seconds: CAMERA_SHOT_SECONDS,
    });
  }
  return { stage, base: numberOrNull(record.base) ?? 0, rows };
}

function parseCreditLines(raw: unknown): CreditLine[] {
  const out: CreditLine[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const record = asRecordOrNull(item);
    if (record === null) continue;
    const text = textOrNull(record.text);
    if (text === null) continue;
    out.push({
      text,
      page: numberOrNull(record.page) ?? 0,
      time: numberOrNull(record.time) ?? 0,
      height: numberOrNull(record.height) ?? 0,
      fontSize: numberOrNull(record.fontSize) ?? 0,
      centering: numberOrNull(record.centering) ?? 0,
    });
  }
  return out;
}

function parseNameMap(raw: unknown): Map<number, string> {
  const out = new Map<number, string>();
  const record = asRecordOrNull(raw);
  if (record === null) return out;
  for (const [key, value] of Object.entries(record)) {
    const id = Number.parseInt(key, 10);
    if (Number.isFinite(id) && typeof value === 'string' && value.length > 0) out.set(id, value);
  }
  return out;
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
  if (record === null) throw new Error(`Cut scene table: "${where}" must be an object`);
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

function vec3(raw: unknown): { x: number; y: number; z: number } | null {
  const record = asRecordOrNull(raw);
  if (record === null) return null;
  const x = numberOrNull(record.x);
  const y = numberOrNull(record.y);
  const z = numberOrNull(record.z);
  if (x === null || y === null || z === null) return null;
  return { x, y, z };
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
