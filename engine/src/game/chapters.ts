/**
 * Chapter data + the minimal stage-clear state machine.
 *
 * Data sources:
 *  - `real/tables/chapters.json` — derived by sync-real-assets.mjs from the
 *    runtime tables (stages.json + quests_all.json + content_index.json):
 *    start level, end quest, next chapter, stats and start items per chapter.
 *  - `real/tables/content_index.json` — the 490-level attribution and the
 *    chapter-1 onboarding facts (tutorial diorama, root quest chain, flags).
 *
 * Chapter advance in the original is `StageClearEvent$$Update` (0x45D300),
 * a 16-phase machine (spec/stages.md §1.3): Yes/No prompt → stop the gate SE,
 * clear enemies, camera to the travel gate → farewell NPC walk/scene → VFX/SE
 * → hide player + fade → the persistent step (`ParameterStorage$$OnStageClear`
 * 0x62AD40 sets the per-stage flag, やりこみ pre/cur copy, StageResult recipe
 * unlock) → system save → result screen → TitleSequence to the next chapter.
 *
 * The engine's machine keeps the same ORDER but only the phases we can play:
 *
 *   announce  -> toast + chapter label ("chapter N clear")
 *   farewell  -> STUB: the farewell NPC walk + EventScene dialogue is not
 *                playable (needs NPC pathing + scene playback)
 *   fade      -> HUD curtain
 *   flag      -> persistent step: system save `chaptersCleared`,
 *                `m_systemFlag[0] |= 0x10` ("any chapter cleared"), world save
 *   result    -> STUB: StageResultAsset text/_Recipes unlock screen not exported
 *                as text; only the row id is known
 *   next      -> load the next chapter's start level (or stop after chapter 4)
 *
 * Every phase carries `stub: true` when it is a documented stand-in.
 */
import type { LocalizedText } from './actors';
import type { SystemSaveData } from './save';

export interface ChapterStartItem {
  item: number;
  count: number;
}

export interface ChapterLevel {
  name: string;
  present: boolean;
}

export interface ChapterDefinition {
  id: number;
  stageId: number;
  name: LocalizedText;
  kind: 'story' | 'free-craft';
  /** Level opened by `?chapter=N` (see README-WAVE7 for the selection rule). */
  startLevel: string;
  townLevel: string | null;
  startDiorama: number;
  townDiorama: number;
  stageStartEvent: number;
  stageResult: number;
  hp: number;
  strength: number;
  defence: number;
  startItems: readonly ChapterStartItem[];
  questIds: readonly number[];
  /** Web finale trigger selected from the boss and post-boss scene chain. */
  endQuest: number | null;
  endQuestName: string | null;
  /** Stage id of the next chapter (4 -> 5 free craft); null = story end. */
  nextChapter: number | null;
  levels: readonly ChapterLevel[];
}

export interface OnboardingRootQuest {
  id: number;
  name: string | null;
  owner: number;
  manualStart: boolean;
  gates: { conditionTownLv: number; conditionTravelDoor: number };
}

export interface OnboardingInfo {
  chapter: number;
  tutorialDiorama: { id: number; label: string | null; x: number; y: number; z: number } | null;
  stageStartEvent: number;
  rootQuests: readonly OnboardingRootQuest[];
  firstQuestChain: readonly number[];
  tipsCount: number;
}

export interface ContentChapter {
  stageId: number;
  levels: readonly { name: string; present: boolean; dioramaIds: readonly number[] }[];
  questIds: readonly number[];
}

export interface ContentIndex {
  worldLevelCount: number;
  chapters: readonly ContentChapter[];
  onboarding: OnboardingInfo | null;
  /** Levels the content index could not attribute to a chapter. */
  unattributedLevels: readonly string[];
  /**
   * Unattributed levels with the runtime's `stageGuess` (name rule, marked
   * [unverified] in content_index.json). Used as the last attribution fallback.
   */
  unattributedGuesses: readonly { name: string; stageGuess: number }[];
}

export class ChapterTable {
  private readonly byId = new Map<number, ChapterDefinition>();
  private readonly levelToChapter = new Map<string, number>();

  constructor(chapters: readonly ChapterDefinition[]) {
    for (const chapter of chapters) {
      this.byId.set(chapter.id, chapter);
      for (const level of chapter.levels) this.levelToChapter.set(level.name, chapter.id);
      if (chapter.startLevel.length > 0) this.levelToChapter.set(chapter.startLevel, chapter.id);
      if (chapter.townLevel !== null) this.levelToChapter.set(chapter.townLevel, chapter.id);
    }
  }

  get(id: number): ChapterDefinition | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.byId.size;
  }

  all(): readonly ChapterDefinition[] {
    return [...this.byId.values()];
  }

  /** Level-name -> chapter via the attributed content-index level lists. */
  chapterForLevel(levelName: string | null): number | null {
    if (levelName === null) return null;
    return this.levelToChapter.get(levelName) ?? null;
  }
}

export function parseChapterTable(data: unknown): ChapterTable {
  const root = asObject(data, 'chapters');
  const rows = root.chapters;
  if (!Array.isArray(rows)) throw new Error('Chapter table: "chapters" must be an array');
  const chapters: ChapterDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'chapter');
    const itemsRaw = Array.isArray(record.startItems) ? record.startItems : [];
    const startItems: ChapterStartItem[] = [];
    for (const entry of itemsRaw) {
      const object = asObject(entry, 'chapter.startItem');
      const item = optionalNumber(object, 'item') ?? 0;
      const count = optionalNumber(object, 'count') ?? 0;
      if (item > 0 && count > 0) startItems.push({ item, count });
    }
    const levelsRaw = Array.isArray(record.levels) ? record.levels : [];
    const levels: ChapterLevel[] = [];
    for (const entry of levelsRaw) {
      if (typeof entry === 'string') {
        levels.push({ name: entry, present: true });
        continue;
      }
      const object = asObject(entry, 'chapter.level');
      if (typeof object.name !== 'string') continue;
      levels.push({ name: object.name, present: object.present !== false });
    }
    chapters.push({
      id: numberField(record, 'id'),
      stageId: numberField(record, 'stageId'),
      name: localized(record.name),
      kind: record.kind === 'free-craft' ? 'free-craft' : 'story',
      startLevel: typeof record.startLevel === 'string' ? record.startLevel : '',
      townLevel: typeof record.townLevel === 'string' ? record.townLevel : null,
      startDiorama: optionalNumber(record, 'startDiorama') ?? 0,
      townDiorama: optionalNumber(record, 'townDiorama') ?? 0,
      stageStartEvent: optionalNumber(record, 'stageStartEvent') ?? 0,
      stageResult: optionalNumber(record, 'stageResult') ?? 0,
      hp: optionalNumber(record, 'hp') ?? 50,
      strength: optionalNumber(record, 'strength') ?? 5,
      defence: optionalNumber(record, 'defence') ?? 2,
      startItems,
      questIds: numberArray(record.questIds),
      endQuest: optionalNumber(record, 'endQuest'),
      endQuestName: typeof record.endQuestName === 'string' ? record.endQuestName : null,
      nextChapter: optionalNumber(record, 'nextChapter'),
      levels,
    });
  }
  return new ChapterTable(chapters);
}

export function parseContentIndex(data: unknown): ContentIndex {
  const root = asObject(data, 'content_index');
  const chaptersRaw = root.chapters;
  const chapters: ContentChapter[] = [];
  if (typeof chaptersRaw === 'object' && chaptersRaw !== null) {
    for (const value of Object.values(chaptersRaw as Record<string, unknown>)) {
      const record = asObject(value, 'content.chapter');
      const levelsRaw = Array.isArray(record.levels) ? record.levels : [];
      const levels = levelsRaw.map((entry) => {
        const object = asObject(entry, 'content.level');
        return {
          name: typeof object.name === 'string' ? object.name : '',
          present: object.present !== false,
          dioramaIds: numberArray(object.dioramaIds),
        };
      }).filter((entry) => entry.name.length > 0);
      chapters.push({
        stageId: optionalNumber(record, 'stageId') ?? 0,
        levels,
        questIds: numberArray(record.questIds),
      });
    }
  }
  const unattributedRaw = Array.isArray(root.unattributedLevels) ? root.unattributedLevels : [];
  const unattributedLevels: string[] = [];
  const unattributedGuesses: { name: string; stageGuess: number }[] = [];
  for (const entry of unattributedRaw) {
    if (typeof entry === 'string') {
      unattributedLevels.push(entry);
      continue;
    }
    const object = asObject(entry, 'content.unattributed');
    if (typeof object.name !== 'string') continue;
    unattributedLevels.push(object.name);
    unattributedGuesses.push({
      name: object.name,
      stageGuess: optionalNumber(object, 'stageGuess') ?? 0,
    });
  }

  let onboarding: OnboardingInfo | null = null;
  if (typeof root.onboarding === 'object' && root.onboarding !== null) {
    const record = root.onboarding as Record<string, unknown>;
    const tutorial = record.tutorialDiorama;
    const tutorialObject = typeof tutorial === 'object' && tutorial !== null
      ? tutorial as Record<string, unknown> : null;
    const fixed = tutorialObject !== null && typeof tutorialObject.fixed === 'object' && tutorialObject.fixed !== null
      ? tutorialObject.fixed as Record<string, unknown> : null;
    const rootsRaw = Array.isArray(record.rootQuests) ? record.rootQuests : [];
    const rootQuests: OnboardingRootQuest[] = [];
    for (const entry of rootsRaw) {
      const object = asObject(entry, 'content.rootQuest');
      const gates = typeof object.gates === 'object' && object.gates !== null
        ? object.gates as Record<string, unknown> : {};
      rootQuests.push({
        id: optionalNumber(object, 'id') ?? 0,
        name: typeof object.name === 'string' ? object.name : null,
        owner: optionalNumber(object, 'owner') ?? 0,
        manualStart: gates.manualStart === true,
        gates: {
          conditionTownLv: optionalNumber(gates, 'conditionTownLv') ?? 0,
          conditionTravelDoor: optionalNumber(gates, 'conditionTravelDoor') ?? 0,
        },
      });
    }
    onboarding = {
      chapter: optionalNumber(record, 'chapter') ?? 1,
      tutorialDiorama: tutorialObject === null
        ? null
        : {
          id: optionalNumber(tutorialObject, 'id') ?? 0,
          label: typeof tutorialObject.label === 'string' ? tutorialObject.label : null,
          x: fixed === null ? -1 : optionalNumber(fixed, 'x') ?? -1,
          y: fixed === null ? 0 : optionalNumber(fixed, 'y') ?? 0,
          z: fixed === null ? -1 : optionalNumber(fixed, 'z') ?? -1,
        },
      stageStartEvent: optionalNumber(
        typeof record.stageStartEvent === 'object' && record.stageStartEvent !== null
          ? record.stageStartEvent as Record<string, unknown>
          : {},
        'id',
      ) ?? 0,
      rootQuests,
      firstQuestChain: numberArray(record.firstQuestChainHint),
      tipsCount: optionalNumber(record, 'tipsCount') ?? 0,
    };
  }

  return {
    worldLevelCount: optionalNumber(root, 'worldLevelCount') ?? 0,
    chapters,
    onboarding,
    unattributedLevels,
    unattributedGuesses,
  };
}

/**
 * Chapter attribution for a level: content index first, then the chapter
 * table's own level lists. Returns null for unattributed levels (the caller
 * may then use the [unverified] name rule).
 */
export function chapterForLevel(
  index: ContentIndex | null,
  chapters: ChapterTable,
  levelName: string | null,
): number | null {
  if (levelName === null) return null;
  if (index !== null) {
    for (const chapter of index.chapters) {
      if (chapter.levels.some((level) => level.name === levelName)) return chapter.stageId;
    }
  }
  const fromTable = chapters.chapterForLevel(levelName);
  if (fromTable !== null) return fromTable;
  // Last resort: the runtime's [unverified] name-rule stageGuess (0 = debug).
  if (index !== null) {
    const guess = index.unattributedGuesses.find((entry) => entry.name === levelName);
    if (guess !== undefined && guess.stageGuess >= 1 && guess.stageGuess <= 5) return guess.stageGuess;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Stage-clear state machine
// ---------------------------------------------------------------------------

export type ChapterClearPhase =
  | 'announce'
  | 'farewell'
  | 'fade'
  | 'flag'
  | 'result'
  | 'next'
  | 'done';

/** W15 hold gate: the machine waits for an overlay/script before advancing. */
export type ChapterPhaseGate = 'scene' | 'result';

export interface ChapterPhaseStep {
  phase: ChapterClearPhase;
  duration: number;
  /** Documented stand-in (needs a scene/system the engine does not have). */
  stub: boolean;
  /**
   * W15: phases that must be held until the caller releases them (farewell
   * EventScene / StageResult text). Null/absent = timer-driven as before.
   */
  gate?: ChapterPhaseGate | null;
  label: string;
}

/** Exact order/approximation notes live in the module header. */
export const CHAPTER_CLEAR_PHASES: readonly ChapterPhaseStep[] = [
  {
    phase: 'announce',
    duration: 1.2,
    stub: false,
    label: 'chapter clear announce (toast + chapter label)',
  },
  {
    phase: 'farewell',
    duration: 0.9,
    stub: false,
    gate: 'scene',
    label: 'farewell EventScene dialogue (text-only; NPC walk/VFX are no-ops)',
  },
  {
    phase: 'fade',
    duration: 0.8,
    stub: false,
    label: 'fade to black (seq 9-0xd; VFX no-op, se_ev_warp fires with the farewell)',
  },
  {
    phase: 'flag',
    duration: 0.4,
    stub: false,
    label: 'persistent step: OnStageClear flag + system save (seq 0xe-0xf)',
  },
  {
    phase: 'result',
    duration: 1.2,
    stub: false,
    gate: 'result',
    label: 'StageResultAsset text rows + _FreeCraft recipe unlock (seq 0x10)',
  },
  {
    phase: 'next',
    duration: 0.6,
    stub: false,
    label: 'TitleSequence -> next chapter (seq 0x12)',
  },
];

/**
 * Timer-driven state machine. `tick(dt)` returns the phase ENTERED during the
 * step (null while staying inside one phase), and `done` once all phases ran.
 * Side effects (HUD, flags, navigation) belong to the caller so the machine is
 * unit-testable without a DOM.
 *
 * W15: `hold()` freezes the timer while a gate phase ('scene'/'result') is
 * running (the caller releases it when the scene reports done). A held tick
 * returns null and does not accumulate time.
 */
export class ChapterClearMachine {
  private readonly steps: readonly ChapterPhaseStep[];
  private index = 0;
  private elapsed = 0;
  private active = false;
  private finished = false;
  private entered: ChapterClearPhase = 'done';
  private heldFlag = false;

  constructor(steps: readonly ChapterPhaseStep[] = CHAPTER_CLEAR_PHASES) {
    if (steps.length === 0) throw new Error('chapter clear machine needs at least one phase');
    this.steps = steps;
  }

  /** Starts the machine and returns the first phase (idempotent). */
  start(): ChapterClearPhase {
    if (!this.active && !this.finished) {
      this.active = true;
      this.index = 0;
      this.elapsed = 0;
      this.heldFlag = false;
      this.entered = this.steps[0].phase;
    }
    return this.phase;
  }

  /**
   * Holds the machine at the current gate phase until `release()`. Safe to call
   * on any phase (the caller only holds when it actually started a script).
   */
  hold(): void {
    if (this.active) this.heldFlag = true;
  }

  release(): void {
    this.heldFlag = false;
  }

  get held(): boolean {
    return this.heldFlag;
  }

  /** The gate attached to the current phase, if any. */
  get gate(): ChapterPhaseGate | null {
    return this.step?.gate ?? null;
  }

  get running(): boolean {
    return this.active;
  }

  get done(): boolean {
    return this.finished;
  }

  get phase(): ChapterClearPhase {
    return this.active ? this.steps[this.index].phase : 'done';
  }

  get step(): ChapterPhaseStep | null {
    return this.active ? this.steps[this.index] : null;
  }

  /** Fraction of the current phase elapsed (0..1), for HUD curtains. */
  get progress(): number {
    if (!this.active) return 1;
    const step = this.steps[this.index];
    return Math.min(1, this.elapsed / step.duration);
  }

  tick(dt: number): ChapterClearPhase | null {
    if (!this.active) return null;
    if (!Number.isFinite(dt) || dt < 0) return null;
    if (this.heldFlag) return null;
    this.elapsed += dt;
    let entered: ChapterClearPhase | null = null;
    while (this.active && this.elapsed >= this.steps[this.index].duration) {
      this.elapsed -= this.steps[this.index].duration;
      this.index++;
      if (this.index >= this.steps.length) {
        this.active = false;
        this.finished = true;
        this.entered = 'done';
        entered = 'done';
        break;
      }
      this.entered = this.steps[this.index].phase;
      entered = this.entered;
    }
    return entered;
  }
}

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

/**
 * `m_systemFlag[0] |= 0x10` = "any chapter cleared" (spec/stages.md §4.4).
 * 0x10 is bit 4 (zero-based) → 1-based bit id 5 in our 256-bit space.
 */
export const SYSTEM_FLAG_ANY_CHAPTER_CLEARED = 5;

export function addGameFlag(flags: readonly number[], id: number): number[] {
  if (!Number.isInteger(id) || id < 1 || id > 256) throw new Error(`game flag id out of range: ${id}`);
  const set = new Set(flags);
  set.add(id);
  return [...set].sort((a, b) => a - b);
}

/** Pure persistent step for a chapter clear (used by PlaySession + tests). */
export function applyChapterClear(system: SystemSaveData, chapter: number, savedAt = Date.now()): SystemSaveData {
  const cleared = new Set(system.chaptersCleared);
  cleared.add(chapter);
  const flags = new Set(system.systemFlags);
  flags.add(SYSTEM_FLAG_ANY_CHAPTER_CLEARED);
  return {
    ...system,
    savedAt,
    chaptersCleared: [...cleared].sort((a, b) => a - b),
    systemFlags: [...flags].sort((a, b) => a - b),
  };
}

/**
 * W15 StageResult recipe unlock
 * (`ParameterStorage$$OnAcquireFreeCraftRecipeStageResult`, RVA 0x62A8E0):
 * every CraftRecipeAsset row with `_FreeCraft == stage` is acquired. The pure
 * helper takes the already-selected recipe ids (recipes.ts resolves them) and
 * unions them into the cross-chapter system save.
 */
export function applyFreeCraftUnlock(
  system: SystemSaveData,
  recipeIds: readonly number[],
  savedAt = Date.now(),
): SystemSaveData {
  const unlocked = new Set(system.freeCraftRecipes);
  for (const id of recipeIds) {
    if (Number.isInteger(id) && id > 0) unlocked.add(id);
  }
  return {
    ...system,
    savedAt,
    freeCraftRecipes: [...unlocked].sort((a, b) => a - b),
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Chapter table: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Chapter table: "${key}" must be a number`);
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
    zh: typeof record.zh === 'string' && record.zh.length > 0 ? record.zh : null,
    en: typeof record.en === 'string' && record.en.length > 0 ? record.en : null,
  };
}
