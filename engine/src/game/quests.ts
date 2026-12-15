/**
 * Quest state machine from the synced quest tables.
 *
 * Two shapes are consumed by one parser:
 *  - `tables/quests.json` (wave 4): stage-1 only, no `stage` column.
 *  - `tables/quests_all.json` (wave 7 runtime export): 150 rows for stages 0..4
 *    with `stage`, `manualStart`, `conditionTravelDoor` and a decoded
 *    `condition {kind,target,count,targetTable,note}`.
 * Rows without a stage default to chapter 1 (backwards compatibility).
 *
 * Data facts the resolver relies on:
 *  - types 4 and 5: [itemId, count], QuestHandler.UpdateConditionItem (0x67BF70)
 *  - type 13 (craft): args = [recipeId, count] (verified: torch quest args
 *    [4,1] = CraftRecipeAsset 4 = torch)
 *  - type 7: all requested RoomAsset ids, all zero = any room. Type 9 is a
 *    DioramaAsset achievement, with an explicit lenient-room fallback.
 *  - types 3 and 11 check completed quests and town level respectively.
 *  - chapter bosses use a defeat counter for the corresponding final form.
 *  - type 6 with _StartWave waits for the specific defence battle.
 *  - unimplemented event types fall back to a documented
 *    "talk-to-complete" stand-in, with the decoded hint used for its label.
 *
 * Activation gates mirror spec/stages.md §4.2:
 *  1. `_ConditionQuests[3]` — `IsQuestCompleted`
 *  2. `_ConditionItems[2]` — `ParameterStorage.IsItemGet` ("ever acquired")
 *  3. `_ConditionTownLv` — `TownManager.GetTownLevel() >=` (when the runtime
 *     supplies a town level; unknown -> not enforced)
 *  4. `_ConditionTravelDoor` ≠ 0 — requires `QuestData.param[7]` (the
 *     travel-gate latch), exposed as `travelDoorOpen`
 *  5. `_IsManualStart` — never auto-activates (event-driven only)
 */
import type { LocalizedText } from './actors';
import { parsePatients,parseQuestBlueprint,parseQuestEvents,parseRescueSite,
  type Patient,type QuestBlueprint,type QuestEvent,type RescueSite } from './quest-event.ts';

export interface QuestSceneSet {
  begin: LocalizedText | null;
  progress: LocalizedText | null;
  complete: LocalizedText | null;
}

export interface QuestConditionHint {
  kind: string;
  target: number;
  count: number;
  targetTable: string | null;
  note: string | null;
  suggestedKind: string | null;
}

export interface QuestDefinition {
  id: number;
  name: LocalizedText;
  owner: number;
  ownerName: LocalizedText | null;
  type: number;
  /** StageAsset id = story chapter (0 opens debug rows, 5 free craft). */
  stage: number;
  /** WaveAsset id for the defence encounter, 0 for legacy tables or no wave. */
  startWave: number;
  /** `_IsManualStart`: never auto-activates (event-driven in the original). */
  manualStart: boolean;
  prerequisites: readonly number[];
  conditionItems: readonly number[];
  conditionTownLv: number;
  /** `_ConditionTravelDoor`: non-zero needs the `param[7]` gate latch. */
  conditionTravelDoor: number;
  completeArgs: readonly number[];
  rewardItem: number;
  rewardCount: number;
  rewardTownNpc: number;
  balloon: LocalizedText | null;
  scenes: QuestSceneSet;
  /** Text-only EventScene rows, stopping at a question or block end. */
  scenePages?: Partial<Record<keyof QuestSceneSet, readonly LocalizedText[]>>;
  events?:Partial<Record<keyof QuestSceneSet,QuestEvent>>;
  mapTargets?:readonly number[];
  blueprint?:QuestBlueprint;
  rescue?:RescueSite;
  patients?:Patient[];
  /** Decoded condition hint from quests_all.json (null for the wave-4 table). */
  hint: QuestConditionHint | null;
  /** True for deleted/unpublished editor rows (quests_all only). */
  placeholder: boolean;
}

export type QuestPhase = 'locked' | 'available' | 'active' | 'ready' | 'completed';

export interface QuestContext {
  inventoryCount(itemId: number): number;
  /** EventScene TRADE. A read-only context can still evaluate conditions. */
  deliver?(itemId: number, count: number): boolean;
  craftedCount(recipeId: number): number;
  roomEnclosed: boolean;
  roomMatchId: number | null;
  /** Optional legacy mode for old packs. Story mode uses specific room ids. */
  lenientRoom: boolean;
  /** Town level for `_ConditionTownLv`; omitted = gate not enforced. */
  townLevel?: number;
  /** The chapter-one town does not exist until its banner is raised. */
  bannerRaised?: boolean;
  /** `ParameterStorage.IsItemGet` (ever acquired, not inventory count). */
  everHadItem?(itemId: number): boolean;
  /** `QuestData.param[7]` travel-gate latch (set when a gate is placed). */
  travelDoorOpen?: boolean;
  hasTravelDoor?(gateId: number): boolean;
  manualStartAllowed?(questId: number): boolean;
  hasRoom?(roomId: number): boolean;
  achievedDiorama?(dioramaId: number): boolean;
  defeatedCount?(monsterId: number): number;
  waveCleared?(waveId: number): boolean;
  hasBlueprint?(blueprintId:number):boolean;
  rescued?(townNpcId:number):boolean;
  inTreatment?(townNpcId:number):boolean;
  curedCount?:number;
}

export interface QuestGate {
  ok: boolean;
  blockers: readonly string[];
}

export type QuestConditionKind = 'gather' | 'craft' | 'room' | 'talk' | 'chain' | 'town' | 'diorama' | 'boss' | 'wave'
  |'blueprint'|'rescue'|'treatment'|'zombie';

export interface QuestCondition {
  kind: QuestConditionKind;
  satisfied: boolean;
  label: string;
  /** Progress values for the HUD, when numeric. */
  have?: number;
  need?: number;
  itemId?: number;
  trade?: boolean;
  acquiredBefore?: boolean;
  itemIds?: readonly number[];
  recipeId?: number;
  roomId?: number;
  monsterId?: number;
  waveId?: number;
}

export type QuestPhases = Map<number, QuestPhase>;

export interface QuestReward {
  item: number;
  count: number;
}

export interface QuestTurnIn {
  reward: QuestReward | null;
  townNpc: number;
}

export interface QuestGrant extends QuestReward {
  /** Unique per event + row + slot. Persist this key for one-shot field grants. */
  source: string;
  repeatable?: boolean;
  requiresItem?: number;
  /** Web adapter for a scene whose original event trigger is unavailable. */
  activeQuest?: number;
  afterQuest?: number;
}

type GrantPhase = 'begin' | 'turnIn';
type GrantIndex = Map<string, readonly QuestGrant[]>;

// TownLevelAsset._NextScoreOfStages, indexed by [level-1][stage-1].
// The Web adapter interprets the score as a cumulative total. The original
// town score accounting (including demolition and penalties) is separate.
const TOWN_SCORES = [
  [1700, 2300, 3000, 10000],
  [5000, 6000, 7000, 14000],
  [10000, 10000, 13000, 20000],
  [17000, 17000, 20000, 0],
] as const;

export function nextTownScore(chapter: number, level: number): number | null {
  return TOWN_SCORES[level - 1]?.[chapter - 1] || null;
}

export function townLevelForScore(chapter: number, score: number): number {
  let level = 1;
  while (Number.isFinite(score)) {
    const next = nextTownScore(chapter, level);
    if (next === null || score < next) break;
    ++level;
  }
  return level;
}

/** QuestHandler.OnPutTravelDoor, 0x67B421..0x67B472. Ordinary doors return 0. */
export function travelDoorForPart(partId: number): number {
  switch (partId) {
    case 202: return 1;
    case 203: return 2;
    case 204: return 3;
    case 193: return 4;
    default: return 0;
  }
}

export interface QuestBoss {
  monster: number;
  level: string;
  diorama: number;
}

// BossContents 1/2/3 use the town as the centre of a multi-tile arena.
// In the Web adapter we use the standalone town. q125 explicitly points
// to diorama 658 and its args [120,1] match the last form (BossContents 6).
export function questBoss(questId: number): QuestBoss | undefined {
  switch (questId) {
    case 203: return { monster: 80, level: 'stage01_01_town', diorama: 38 };
    case 65: return { monster: 90, level: 'stage02_01_town', diorama: 201 };
    case 176: return { monster: 102, level: 'stage03_01_town', diorama: 401 };
    case 125: return { monster: 120, level: 'stage04_04_dragonlordcastle', diorama: 658 };
    default: return undefined;
  }
}

/**
 * Board substitutes for authored stage events. The order comes from
 * ZombieEventModule, Stage2Internal and Stage4SenarioModule (W18 report).
 * The zombie event is driven by the three patient encounters after wave 16.
 */
export function manualQuestReady(questId: number, phases: QuestPhases): boolean {
  switch (questId) {
    case 77: return phases.get(74) === 'completed'; // wave 16 → zombie event
    case 67: return phases.get(75) === 'completed'; // wave 17 → Elle falls ill
    case 111: return true; // first area, after the opening talk in the original
    case 112: return phases.get(111) === 'completed';
    default: return false;
  }
}

export class QuestBook {
  readonly quests: readonly QuestDefinition[];
  private readonly byId = new Map<number, QuestDefinition>();
  private readonly grantIndex: GrantIndex;

  constructor(quests: readonly QuestDefinition[], grantIndex: GrantIndex = new Map()) {
    this.quests = quests;
    this.grantIndex = grantIndex;
    for (const quest of quests) {
      if (this.byId.has(quest.id)) throw new Error(`Quest book: duplicate quest id ${quest.id}`);
      this.byId.set(quest.id, quest);
    }
  }

  get(id: number): QuestDefinition | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.quests.length;
  }

  /** These are separate from _RewardItem. Grant only on a successful transition. */
  grants(questId: number, phase: GrantPhase): readonly QuestGrant[] {
    return this.grantIndex.get(`q:${questId}:${phase}`) ?? [];
  }

  /** Supply phases while playing. Omitting phases lists all sources for audits. */
  fieldGrants(chapter: number, levelName: string, phases?: QuestPhases): readonly QuestGrant[] {
    const grants = this.grantIndex.get(`f:${chapter}:${levelName}`) ?? [];
    if (phases === undefined) return grants;
    return grants.filter((g) => {
      if (g.afterQuest && phases.get(g.afterQuest) !== 'completed') return false;
      if (!g.activeQuest) return true;
      const phase = phases.get(g.activeQuest);
      return phase === 'active' || phase === 'ready';
    });
  }

  forOwner(townNpcKey: number): readonly QuestDefinition[] {
    return this.quests.filter((quest) => quest.owner === townNpcKey);
  }

  /** The quest set of one chapter (`_Stage` column filter, spec §1.4). */
  forChapter(chapter: number): readonly QuestDefinition[] {
    return this.quests.filter((quest) => quest.stage === chapter);
  }

  forOwnerInChapter(townNpcKey: number, chapter: number): readonly QuestDefinition[] {
    return this.quests.filter((quest) => quest.owner === townNpcKey && quest.stage === chapter);
  }

  name(quest: QuestDefinition): string {
    return quest.name.en ?? quest.name.ja ?? `quest ${quest.id}`;
  }

  prerequisitesMet(quest: QuestDefinition, phases: QuestPhases): boolean {
    return quest.prerequisites.every((id) => id === 0 || phases.get(id) === 'completed');
  }

  /**
   * Full activation predicate (spec/stages.md §4.2). `blockers` is what the QA
   * HUD can show; `ok` means the quest can be offered/auto-activated.
   */
  gates(quest: QuestDefinition, phases: QuestPhases, ctx: QuestContext): QuestGate {
    const blockers: string[] = [];
    if (quest.placeholder) blockers.push('unpublished quest');
    if (quest.manualStart && !ctx.manualStartAllowed?.(quest.id)) {
      blockers.push('manual start (event-driven; no auto-activation)');
    }
    for (const id of quest.prerequisites) {
      if (id === 0) continue;
      if (phases.get(id) !== 'completed') blockers.push(`needs quest ${id}`);
    }
    for (const itemId of quest.conditionItems) {
      if (itemId === 0) continue;
      const everHad = ctx.everHadItem !== undefined
        ? ctx.everHadItem(itemId)
        : ctx.inventoryCount(itemId) >= 1;
      if (!everHad) blockers.push(`needs item ${itemId} ever acquired (IsItemGet)`);
    }
    if (quest.stage === 1 && quest.conditionTownLv > 0 && ctx.bannerRaised === false) {
      blockers.push('先在据点的台座上插下希望旗帜');
    } else if (ctx.townLevel !== undefined && quest.conditionTownLv > ctx.townLevel) {
      blockers.push(`needs town level ${quest.conditionTownLv}`);
    }
    if (quest.conditionTravelDoor !== 0 &&
        !(ctx.hasTravelDoor?.(quest.conditionTravelDoor) ?? ctx.travelDoorOpen)) {
      const gate = ['','blue','red','green','yellow'][quest.conditionTravelDoor] ?? quest.conditionTravelDoor;
      blockers.push(`place the ${gate} teleportal`);
    }
    return { ok: blockers.length === 0, blockers };
  }

  phaseOf(quest: QuestDefinition, phases: QuestPhases, ctx?: QuestContext): QuestPhase {
    const stored = phases.get(quest.id);
    if (stored === 'completed' || stored === 'active' || stored === 'ready') return stored;
    // Without a context the legacy "prerequisites only" gate is used.
    if (ctx === undefined) return this.prerequisitesMet(quest, phases) ? 'available' : 'locked';
    return this.gates(quest, phases, ctx).ok ? 'available' : 'locked';
  }

  /** Resolved completion condition for a quest type. */
  condition(quest: QuestDefinition, ctx: QuestContext, phases?: QuestPhases): QuestCondition {
    // _ConditionItems belongs exclusively to CanActivate. For example q120
    // and q121 require having seen item 67, then crafting different recipes.
    const arg0 = quest.completeArgs[0] ?? 0;
    const arg1 = quest.completeArgs[1] ?? 0;

    // QuestHandler.CanComplete (0x677A40) cases 0, 9, 11, 13. Legacy
    // text-only content lacks both the originals and the associated actions.
    if(quest.type===1&&quest.blueprint){
      const required=quest.completeArgs.filter(id=>id>0);
      return {kind:'blueprint',satisfied:required.length>0&&required.every(id=>ctx.hasBlueprint?.(id)),
        label:'在据点完成设计图 #'+arg0};
    }
    if(quest.type===12&&quest.patients){
      const have=ctx.curedCount??0;
      return {kind:'treatment',satisfied:have>=arg0,have,need:arg0,label:'已治疗 '+have+' / '+arg0+' 人'};
    }
    if((quest.type===10||quest.type===14)&&quest.rescue){
      const bed=quest.type===14;
      const rescued=bed?ctx.inTreatment?.(arg0):ctx.rescued?.(arg0);
      if(!rescued||quest.id!==118){
        return {kind:'rescue',satisfied:rescued===true,
          label:bed?'将'+quest.rescue.name+'安置到病房':'营救'+quest.rescue.name+'并带回据点'};
      }
    }

    if (quest.id===77 && quest.stage===2) {
      const have=ctx.defeatedCount?.(88)??0;
      return {kind:'zombie',monsterId:88,have,need:3,satisfied:have>=3,label:'调查病房，击败变异的病人'};
    }
    if (quest.type === 6 && quest.startWave > 0) {
      const satisfied = ctx.waveCleared?.(quest.startWave) === true;
      return {
        kind: 'wave', waveId: quest.startWave, satisfied,
        label: `defend the town against wave ${quest.startWave}`,
      };
    }

    const boss = questBoss(quest.id);
    if (boss && (quest.type === 8 || quest.type === 2)) {
      const have = ctx.defeatedCount?.(boss.monster) ?? 0;
      const need = quest.type === 2 ? Math.max(1, arg1) : 1;
      return {
        kind: 'boss',
        satisfied: have >= need,
        label: `defeat boss ${boss.monster} in ${boss.level} (${have}/${need})`,
        have, need, monsterId: boss.monster,
      };
    }

    // EventScene4 5103 gives the Sunstone before advancing rescue 118.
    // A plain dialogue turn-in would close its only grant and strand q120+.
    if (quest.id === 118 && quest.type === 10) {
      const have = ctx.inventoryCount(67);
      const acquiredBefore = have === 0 && ctx.everHadItem?.(67) === true;
      return {
        kind: 'gather', itemId: 67, have, need: 1, acquiredBefore,
        satisfied: have > 0 || acquiredBefore,
        label: 'rescue the sage at stage04_03_refugees02_2 and obtain the Sunstone (67)',
      };
    }

    if (quest.type === 3) {
      const required = quest.completeArgs.filter((id) => id > 0);
      const missing = required.filter((id) => phases?.get(id) !== 'completed');
      return {
        kind: 'chain',
        satisfied: missing.length === 0,
        label: missing.length ? `complete quests ${missing.join(', ')}` : 'quests complete',
        have: required.length - missing.length,
        need: required.length,
      };
    }

    if (quest.type === 11) {
      const have = ctx.townLevel ?? 1;
      return {
        kind: 'town',
        satisfied: have >= arg0,
        label: `town-level ${have} / ${arg0}`,
        have,
        need: arg0,
      };
    }

    if ((quest.type === 4 || quest.type === 5) && arg0 > 0) {
      const need = arg1 > 0 ? arg1 : 1;
      const have = ctx.inventoryCount(arg0);
      return {
        kind: 'gather',
        satisfied: have >= need,
        label: `carry item ${arg0} ×${need} (have ${have})`,
        trade: quest.type === 4,
        have,
        need,
        itemId: arg0,
      };
    }

    if (quest.type === 13 && arg0 > 0) {
      const need = arg1 > 0 ? arg1 : 1;
      const have = ctx.craftedCount(arg0);
      return {
        kind: 'craft',
        satisfied: have >= need,
        label: `craft recipe ${arg0} ×${need} (crafted ${have})`,
        have,
        need,
        recipeId: arg0,
      };
    }

    if (quest.type === 9 && (ctx.achievedDiorama || !ctx.lenientRoom)) {
      const ids = quest.completeArgs.filter((id) => id > 0);
      return {
        kind: 'diorama',
        satisfied: ids.length > 0 && ids.every((id) => ctx.achievedDiorama?.(id)),
        label: `complete the event at diorama ${ids.join(', ')}`,
      };
    }

    if (quest.type === 7 || quest.type === 9) {
      const required = quest.completeArgs.filter((id) => id > 0);
      const satisfied = ctx.lenientRoom || !required.length
        ? ctx.roomEnclosed
        : required.every((id) => ctx.hasRoom?.(id) ?? (ctx.roomEnclosed && ctx.roomMatchId === id));
      return {
        kind: 'room',
        satisfied,
        label: !required.length ? 'any room' : ctx.lenientRoom
          ? `any enclosed room (proxy for ${quest.type === 9 ? 'diorama' : 'room'} ${required.join(', ')})`
          : `room ${required.join(', ')}`,
        roomId: quest.type === 7 && arg0 > 0 ? arg0 : undefined,
      };
    }

    // quests_all.json carries a decoded hint even for the opaque types. Use it
    // to resolve conditions whose system the engine already has; otherwise keep
    // the honest talk-to-complete stand-in but label it with the real evidence.
    const hint = quest.hint;
    if (hint !== null) {
      if (hint.kind === 'gather' && hint.target > 0) {
        const need = hint.count > 0 ? hint.count : 1;
        const have = ctx.inventoryCount(hint.target);
        return {
          kind: 'gather',
          satisfied: have >= need,
          label: `carry item ${hint.target} ×${need} (have ${have})`,
          have,
          need,
          itemId: hint.target,
        };
      }
      if (hint.kind === 'craft' && hint.target > 0) {
        const need = hint.count > 0 ? hint.count : 1;
        const have = ctx.craftedCount(hint.target);
        return {
          kind: 'craft',
          satisfied: have >= need,
          label: `craft recipe ${hint.target} ×${need} (crafted ${have})`,
          have,
          need,
          recipeId: hint.target,
        };
      }
      if (hint.kind === 'room') {
        const satisfied = ctx.roomEnclosed && (ctx.lenientRoom || ctx.roomMatchId === hint.target);
        return {
          kind: 'room',
          satisfied,
          label: ctx.lenientRoom
            ? `any enclosed room (target ${hint.targetTable ?? '?'} ${hint.target}; lenient)`
            : `room/diorama achievement ${hint.target}`,
          roomId: hint.target,
        };
      }
      const suggested = hint.suggestedKind ?? hint.kind;
      return {
        kind: 'talk',
        satisfied: true,
        label: `talk to complete (type ${quest.type}, ${suggested}; engine system missing)`,
      };
    }

    return {
      kind: 'talk',
      satisfied: true,
      label: `talk to complete (quest type ${quest.type} is opaque in the tables)`,
    };
  }

  /** Promotes active→ready / demotes ready→active as the context changes. */
  evaluate(quest: QuestDefinition, phases: QuestPhases, ctx: QuestContext): QuestPhase {
    const phase = this.phaseOf(quest, phases, ctx);
    if (phase !== 'active' && phase !== 'ready') return phase;
    const condition = this.condition(quest, ctx, phases);
    if (condition.satisfied) {
      phases.set(quest.id, 'ready');
      return 'ready';
    }
    phases.set(quest.id, 'active');
    return 'active';
  }

  evaluateAll(phases: QuestPhases, ctx: QuestContext, chapter?: number): void {
    const quests = chapter === undefined ? this.quests : this.forChapter(chapter);
    for (const quest of quests) this.evaluate(quest, phases, ctx);
  }

  accept(quest: QuestDefinition, phases: QuestPhases, ctx: QuestContext): boolean {
    if (this.phaseOf(quest, phases, ctx) !== 'available') return false;
    phases.set(quest.id, 'active');
    this.evaluate(quest, phases, ctx);
    return true;
  }

  /** null means rejected. A zero-item turn-in still succeeds and advances the chapter. */
  turnIn(quest: QuestDefinition, phases: QuestPhases, ctx: QuestContext): QuestTurnIn | null {
    if (this.evaluate(quest, phases, ctx) !== 'ready') return null;
    // All 15 story TRADE_ITEM rows have a matching TRADE command in the
    // completion scene. GET_ITEM (type 5) only checks possession.
    if (quest.type === 4 && quest.completeArgs[0] &&
        !ctx.deliver?.(quest.completeArgs[0], quest.completeArgs[1] || 1)) return null;
    phases.set(quest.id, 'completed');
    const reward = quest.rewardItem > 0 && quest.rewardCount > 0
      ? { item: quest.rewardItem, count: quest.rewardCount }
      : null;
    return { reward, townNpc: quest.rewardTownNpc };
  }

  /** Legacy reward-only API. Use turnIn when the caller needs to test success. */
  complete(quest: QuestDefinition, phases: QuestPhases, ctx: QuestContext): QuestReward | null {
    return this.turnIn(quest, phases, ctx)?.reward ?? null;
  }

  serialize(phases: QuestPhases): Record<string, QuestPhase> {
    const out: Record<string, QuestPhase> = {};
    for (const [id, phase] of phases) out[String(id)] = phase;
    return out;
  }

  deserialize(value: unknown): QuestPhases {
    const phases: QuestPhases = new Map();
    if (typeof value !== 'object' || value === null) return phases;
    for (const [key, phase] of Object.entries(value as Record<string, unknown>)) {
      const id = Number(key);
      if (!Number.isInteger(id)) continue;
      if (phase === 'active' || phase === 'ready' || phase === 'completed') phases.set(id, phase);
    }
    return phases;
  }
}

export function parseQuestBook(data: unknown): QuestBook {
  const root = asObject(data, 'quests');
  const rows = root.quests;
  if (!Array.isArray(rows)) throw new Error('Quest book: "quests" must be an array');
  const quests: QuestDefinition[] = [];
  for (const raw of rows) {
    const record = asObject(raw, 'quest');
    quests.push({
      id: numberField(record, 'id'),
      name: localized(record.name),
      owner: numberField(record, 'owner'),
      ownerName: record.ownerName === null ? null : localized(record.ownerName),
      type: numberField(record, 'type'),
      // Wave-4 quests.json has no stage column: every row is chapter 1.
      stage: optionalNumber(record, 'stage') ?? 1,
      startWave: optionalNumber(record, 'startWave') ?? 0,
      manualStart: record.manualStart === true,
      prerequisites: numberArray(record.prerequisites),
      conditionItems: numberArray(record.conditionItems),
      conditionTownLv: numberField(record, 'conditionTownLv'),
      conditionTravelDoor: optionalNumber(record, 'conditionTravelDoor') ?? 0,
      completeArgs: numberArray(record.completeArgs),
      rewardItem: numberField(record, 'rewardItem'),
      rewardCount: numberField(record, 'rewardCount'),
      rewardTownNpc: numberField(record, 'rewardTownNpc'),
      balloon: record.balloon === null ? null : localized(record.balloon),
      scenes: {
        begin: scene(record.scenes, 'begin'),
        progress: scene(record.scenes, 'progress'),
        complete: scene(record.scenes, 'complete'),
      },
      scenePages: parseScenePages(record.scenePages),
      events:parseQuestEvents(record.events,record.scenePages,numberField(record,'type'),numberArray(record.completeArgs)),
      mapTargets:numberArray((record.markers as {dioramas?:number[]}|undefined)?.dioramas).filter(Boolean),
      blueprint:parseQuestBlueprint(record.blueprint),
      rescue:record.rescue?parseRescueSite(record.rescue):undefined,
      patients:parsePatients(record.patients),
      hint: conditionHint(record.condition),
      placeholder: record.placeholder === true,
    });
  }
  return new QuestBook(quests, parseGrants(root.grants));
}

function parseScenePages(raw: unknown): QuestDefinition['scenePages'] {
  if (raw == null) return undefined;
  const data = asObject(raw, 'scenePages');
  const pages: NonNullable<QuestDefinition['scenePages']> = {};
  for (const phase of ['begin','progress','complete'] as const) {
    const rows = data[phase];
    if (Array.isArray(rows)) pages[phase] = rows.map(localized).filter(row=>row.en || row.ja);
  }
  return pages;
}

function parseGrants(data: unknown): GrantIndex {
  const index: GrantIndex = new Map();
  if (data === undefined) return index; // old local packs
  for (const [key, entries] of Object.entries(asObject(data, 'grants'))) {
    if (!Array.isArray(entries)) throw new Error(`Quest book: bad grant list ${key}`);
    const seen = new Set<string>();
    const rows = entries.map((entry) => {
      const r = asObject(entry, key);
      const source = optionalString(r, 'source');
      const item = numberField(r, 'item');
      const count = numberField(r, 'count');
      if (!source || seen.has(source) || !Number.isSafeInteger(item) || !Number.isSafeInteger(count) ||
          item < 1 || count < 1) throw new Error(`Quest book: invalid or duplicate grant in ${key}`);
      seen.add(source);
      return {
        source, item, count,
        repeatable: r.repeatable === true,
        requiresItem: optionalNumber(r, 'requiresItem') ?? undefined,
        activeQuest: optionalNumber(r, 'activeQuest') ?? undefined,
        afterQuest: optionalNumber(r, 'afterQuest') ?? undefined,
      };
    });
    index.set(key, rows);
  }
  return index;
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Quest book: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Quest book: "${key}" must be a number`);
  return value;
}

function optionalNumber(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function optionalString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function conditionHint(value: unknown): QuestConditionHint | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.kind !== 'string') return null;
  return {
    kind: record.kind,
    target: optionalNumber(record, 'target') ?? 0,
    count: optionalNumber(record, 'count') ?? 0,
    targetTable: optionalString(record, 'targetTable'),
    note: optionalString(record, 'note'),
    suggestedKind: optionalString(record, 'suggestedKind'),
  };
}

function numberArray(value: unknown): readonly number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is number => typeof entry === 'number');
}

function localized(value: unknown): LocalizedText {
  if (typeof value !== 'object' || value === null) return { ja: null, en: null };
  const record = value as Record<string, unknown>;
  return {
    ja: typeof record.ja === 'string' && record.ja.length > 0 ? record.ja : null,
    en: typeof record.en === 'string' && record.en.length > 0 ? record.en : null,
  };
}

function scene(value: unknown, key: string): LocalizedText | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const raw = record[key];
  if (typeof raw !== 'object' || raw === null) return null;
  return localized(raw);
}
