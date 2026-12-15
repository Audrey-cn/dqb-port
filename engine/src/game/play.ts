/**
 * Playable-loop session: block editing, hotbar/inventory, crafting, room scan,
 * NPC dialogue, stage-1 quests, combat, and persistence.
 *
 * Pure rules live in edit-rules / room-detector / inventory / recipes / quests /
 * combat; this file is the three.js + DOM + input wiring.
 */
import {
  SphereGeometry,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three/webgpu';
import {FireShot} from './fire-sword';
import {FIRE_CLIP_SECONDS,FireSprites} from '../render/fire-sword';
import type { Scene, Sprite } from 'three/webgpu';
import type { AssetRegistry } from '../assets/registry';
import {CombatSounds} from '../audio/combat-sounds';
import {actionFor,attackVolume,cellsIn,frontCell,meleeSet,monsterBody,StrikeQueue,type Contact,type Direction,type Strike,type Volume} from './melee';
import type { SoundSystem } from '../audio/system';
import { musicArea, SceneAudio } from '../audio/scene-audio';
import { footstepForBlock } from '../audio/footsteps';
import { leaveMap } from '../ui/map-transition';
import { SceneFade, MAP_FADE_MS, type SceneFadeColor } from './scene-fade';
import { dialogueSoundForActor, sceneSoundForLine } from './dialogue-reveal';
import { impactCue, dependentBreakCue, placementCue, placementErrorCue, itemUseErrorCue, pickupSounds } from './impact-audio';
import type { InputManager } from '../core/input';
import type { EngineConfig } from '../core/config';
import type { GameClock } from '../core/clock';
import { createTaskQueue } from '../core/concurrency';
import { ACTIONS, gait, type HeroAction } from '../player/gait';
import type { Player } from '../player/player';
import type { BlockTable } from '../world/blocks';
import { chunkCoord } from '../world/chunk-store';
import { freeCraftAllows } from '../world/building-area';
import type { ChunkStore } from '../world/chunk-store';
import type { ChunkManager } from '../world/chunk-manager';
import {FieldMap} from '../ui/field-map';
import {canTill,Survival,chestMarker,moveStack,chooseCatch,fishingRule} from './field-actions';
import {MEALS,SURVIVAL,RAINBOW} from './field-rules';
import {FieldStream} from './field-stream';
import type { ChapterSite, SpawnMarker, WorldSource } from '../world/sources';
import type { CraftEntry, DialogueView, Hud, QuestEntryView } from '../ui/hud';
import { dialogueText } from './actors';
import type { ActorTable } from './actors';
import { Cast, type MonsterEntity, type NpcEntity } from './cast';
import { BgPartRenderer, type BgPartTable, type BgPartDefinition } from './bgparts';
import { PartOccupancy, canOverwrite, type Occupant } from './part-occupancy';
import { breakDependents, supportError, type SupportCell, type SupportLookup } from './harvest';
import { createPartCollider, intersectsPartBody } from '../world/part-collision';
import { partShape } from '../world/part-shapes';
import { bgPartModelCentre, bgPartDirForYaw, bgPartFootprint, type BgPartCellCoord } from './bgpart-geometry';
import type { DialogueTable } from './dialogue';
import type { NpcBodyTable } from './npc-bodies';
import { inventoryScreenData, mapTimeScreenData, type InventoryScreenData, type MapTimeView } from '../ui/uilab/data';
import type { UiScreens } from '../ui/screens';
import type { IconTable } from './icons';
import type { ItemTable } from './items';
import { physicalRoll, CHARGE_SECONDS, dayPhase, fixedDamage, MONSTER_IFRAMES,
  normalDamage, PLAYER_IFRAMES, rollDrops, type DayPhase } from './combat';
import { dropsForBlock, isTargetable, planMiningHit, planPlace, type BreakRules } from './edit-rules';
import { isProtectedCell, miningDrops, miningTool, MAGIC_BALL, MAGIC_BALL_HIT, surveyHarvest } from './mining';
import { Inventory } from './inventory';
import type {EquipmentLook} from './equipment';
import {EquipmentMenu} from '../ui/equipment';
import type { MonsterTable } from './monsters';
import type { CraftOptions, RecipeBook, RecipeDefinition } from './recipes';
import { craftStatus, targetStock } from '../ui/item-counts';
import { PoisonStatus, DEFAULT_POISON_ROW, isPoisonBlock } from './status-aliment';
import { HOLY_WATER_CONVERT_INDEX, holyWaterTarget, holyWaterTopExposed, type HolyWaterRow } from './holy-water';
import { hint as H, hintLabel as HL, hintBadge as HB, pressHint, type ActionId } from '../ui/hints';
import { inputMode } from '../core/input/mode';
import { activateFocused, focusStep } from '../ui/focus-nav';
import { touchUi } from '../ui/touch-mode';
import { detectDoorRoom, resolveDoorSeed, roomLabel, type DoorRoomResult, type DoorSeed, type RoomFootprint, type VoxelSource } from './room-detector';
import type { RoomPartTable } from './room-parts';
import type { RoomTable } from './rooms';
import { withChinese } from './chinese';
import { BANNER_ITEM, BANNER_BASE, TOWN_ONE, PIPPA_ARRIVAL, PIPPA_OWNER, bannerSet, plantBanner,
  recoverBanner, pippaLines, repairProgress, REPAIR_CLAIM, REPAIR_TOTAL } from './chapter-one';
import {
  desktopTutorialText, directionHint, inRange, markerPoint, nextTutorialEntry,
  exitInstruction, tutorialDoorAllowed, tutorialLanding, reachableTutorial, resumeTutorial, tutorialHint, tutorialNeed, tutorialReady, TUTORIAL_LEVEL,
} from './tutorial';
import { TownCeremony, sampleTownCamera } from './town-ceremony';
import { TutorialGuide } from '../render/tutorial-guide';
import { zombieEpisode,zombieBattle,zombiesDefeated,ZOMBIE_EVENT } from './zombie-event';
import { Defence, battlePoint, defenceLevel } from './defence';
import { BossFight,bossKit,battleStats } from './boss';
import { cannonBall, cannonExplode, CannonShot, CANNON_BLAST_RADIUS, type Vec3 } from './cannon';
import { railRidePlan, RailCart, type RailPoint } from './rail';
import {BODIES,FIREPROOF} from './melee-data';
import { RULE, RECOVERY } from './battle-data';
import { JourneyMenu, type JourneyAction } from '../ui/journey';
import { levelInChapter } from './journey';
import { manualQuestReady, nextTownScore, questBoss, townLevelForScore, travelDoorForPart } from './quests';
import type { QuestBook, QuestCondition, QuestContext, QuestDefinition, QuestPhase } from './quests';
import { QuestSchedule,questDelay,parseQuestEvents, type QuestChapterPhase, type QuestEvent,type QuestOp } from './quest-event';
import { applyFieldTask,curedCount,fieldTasks,taskItem,taskKey,type FieldTask } from './quest-field';
import { commitBlueprint,findBlueprint,previewBlueprint,type BlueprintWorld } from './quest-blueprint';
import {stationInReach} from './craft-station';
import { showBlueprint } from '../ui/quest-blueprint';
import type { SaveData, SaveStore, EditJournal, SystemSaveData } from './save';
import { stageIdForLevel, type StageDefinition, type StageTable } from './stages';
import {
  CHAPTER_CLEAR_PHASES,
  ChapterClearMachine,
  applyChapterClear,
  applyFreeCraftUnlock,
  type ChapterClearPhase,
  type ChapterDefinition,
  type ChapterTable,
} from './chapters';
import { ScenePlayer, type CameraShot, type SceneChoice, type SceneKind, type SceneLine, type SceneScript, type SceneTable } from './scene';
import {
  parseCutScenes,
  timelineMotion,
  timezoneFraction,
  timezoneLabel,
  weatherPreset,
  type CutSceneTable,
  type TimelineMotion,
} from './cutscene';
import { CinematicCamera, type ActorLookup, type CameraPose } from '../render/cutscene-camera';
import { CutsceneStage, cameraCell } from '../render/cutscene-stage';
import type { BlockMaterials } from '../render/block-material';
import { CutsceneFx } from '../render/cutscene-fx';
import { ChoicePrompt, CinematicOverlay, CreditsOverlay, cinematicChinese } from '../ui/credits';
import type { VoxelHit } from './voxel-raycast';
import { raycastScene } from './part-raycast';
// W15 Stage 5: near-hole smart snap + 3D ghost block preview (2026-12-14 #2).
import { GhostPreview } from './ghost-preview';
import {
  BUILD_REACH, ghostStateFor, snapPlacement,
} from './placement-snap';
// W15 Stage 3F: world direct-tap ray + trigger capsules.
import { tapRayDirection } from '../core/input/world-tap';
import type { TouchCapsuleItem, TouchCapsules } from '../ui/touch-capsules';
import { doorAutoOpen, doorCenter, doorKey, doorShouldClose, doorSpec, lockTarget, stepDoor } from './door-motion';

/** Auto-save interval (engine choice; no GOP table defines one). */
const AUTO_SAVE_SECONDS = 20;
const ROOM_RESCAN_DELAY_MS = 500;
const TALK_RANGE = 3;

export interface PlaySessionOptions {
  protectedRegion?: WorldSource['indestructible'];
  scene: Scene;
  cinematicMaterials?: BlockMaterials;
  cinematicAtlas?: { width: number; height: number };
  store: ChunkStore;
  manager: ChunkManager;
  player: Player;
  input: InputManager;
  hud: Hud;
  blockTable: BlockTable;
  items: ItemTable;
  recipes: RecipeBook;
  rooms: RoomTable;
  roomParts: RoomPartTable;
  bgParts: BgPartTable;
  icons: IconTable;
  /** Header m_bgParts records (doors/lights/furniture markers). */
  bgMarkers: readonly SpawnMarker[];
  chapterMap?:WorldSource['chapterMap'];
  actors: ActorTable;
  monsters: MonsterTable;
  quests: QuestBook;
  stages: StageTable;
  /** Wave 9: actor_dialogue runtime table (owner keys + per-actor lines). */
  dialogue: DialogueTable | null;
  /** Wave 9: quest-owner body catalog + stand-ins. */
  bodies: NpcBodyTable | null;
  /** Wave 9: vendored inventory (I) / map-time (M) screens; null = disabled. */
  screens?: UiScreens | null;
  /** v1.5: custom touch-layout editor; open pauses the world. */
  touchEditorOpen?: () => boolean;
  /** v1.5 Stage 3F: trigger capsules (main.ts injects; reuses aimedInteraction {prompt,use}). */
  touchCapsules?: TouchCapsules;
  /** v1.5: entry from the journey/system menu. */
  onCustomizeTouch?: () => void;
  /** Wave 7: derived chapter table (`tables/chapters.json`); null = legacy. */
  chapters: ChapterTable | null;
  /** W15: chapter start/clear EventScene scripts (`tables/chapter_scenes.json`). */
  chapterScenes?: SceneTable | null;
  /**
   * W16: CutScene VM table (`tables/cutscene_scenes.json`). Undefined = load
   * lazily from the registry base on first `spawnWorld`; null = disabled.
   */
  cutscene?: CutSceneTable | null;
  /** Resolved story chapter (StageAsset id; 0 = debug/unattributed). */
  chapter: number;
  /** Cross-chapter system layer; the session persists it on chapter clear. */
  system: SystemSaveData | null;
  /** Navigation hook (browser reloads the next chapter; tests may omit it). */
  heroModel?:string;
  onHeroAction?: (name:HeroAction,timeline?:number,yaw?:number) => void;
  onEquipment?: (value:EquipmentLook) => void;
  cameraEye?:()=>CameraPoint;
  onViewChange?: () => void;
  onClimbChange?: (enabled:boolean) => void;
  onChapterAdvance?: (nextChapter: number, startLevel: string) => void;
  registry: AssetRegistry;
  journal: EditJournal;
  save: SaveStore;
  worldId: string;
  /** Real level name (for StageAsset mapping); null for the island. */
  levelName: string | null;
  config: EngineConfig;
  rules: BreakRules;
  daySegments: { day: number; evening: number; night: number };
  clock: GameClock;
  spawnPoint: { x: number; y: number; z: number };
  saved: SaveData | null;
  /** Real audio system (null when tables are unavailable or fixture mode). */
  audio?: SoundSystem | null;
  /** StageBGMAsset row for this world (see bgmBindingRowForWorld). */
  audioBindingRow?: number;
  /** Town (true) vs field (false) BGM family. */
  audioTown?: boolean;
}

interface DialogueState {
  npc: Pick<NpcEntity,'actorId'|'townNpcKey'|'name'>;
  target?:NpcEntity;
  event?:QuestEvent;
  queue?:QuestSchedule;
  completing?:boolean;
  camera?:boolean;
  quest?:QuestDefinition;
  lines: string[];
  index: number;
  action: { label: string; run: () => void } | null;
}

/** A suspended EventScene waiting for a nested CALL_CUTSCENE to finish. */
interface SceneFrame {
  player: ScenePlayer;
  kind: SceneKind;
  caption: string;
  sceneNpc: NpcEntity | null;
}

/** Saved level sky/time state restored when a cutscene block finishes. */
interface EnvironmentSnapshot {
  day: number;
  fraction: number;
  background: number | null;
  fogColor: number | null;
  fogNear: number;
  fogFar: number;
}

const TOWN_PENDING='town:1:ceremony-pending';
const TOWN_FOUNDED='town:1:ceremony-founded';
type CameraPoint={x:number;y:number;z:number};

export class PlaySession {
  private townCeremony:TownCeremony|null=null;
  private townCamera:{start:CameraPoint;look:CameraPoint;anchor:SpawnMarker;seconds:number;last:CameraPoint}|null=null;
  private readonly music: SceneAudio;
  private sceneChangedMusic = false;
  private actionSeconds = 0;
  private readonly combatSounds:CombatSounds;
  private readonly strikes=new StrikeQueue();
  private readonly priority=new WeakMap<MonsterEntity,number>();
  private readonly contacts=new Map<Contact,{hits:Set<MonsterEntity>;volume:Volume}>();
  private strikeFace={x:0,z:-1};
  private readonly flames:FireSprites;
  private readonly shots=new Set<{shot:FireShot;hits:Set<MonsterEntity>;sprite?:Sprite}>();
  private launchAt=-1;
  /** Chapter 3 gimmicks: fired cannon projectiles and their fade-out blasts. */
  private readonly cannonBalls=new Set<{shot:CannonShot;mesh:Mesh}>();
  private readonly blasts:{mesh:Mesh;material:MeshBasicMaterial;time:number;total:number}[]=[];
  private cannonGeometry?:SphereGeometry;
  private blastGeometry?:SphereGeometry;
  private ride:{cart:RailCart;atEnd:boolean}|null=null;

  private heroAction(name: HeroAction): void {
    this.actionSeconds = ACTIONS[name].duration;
    this.options.onHeroAction?.(name);
  }
  readonly inventory: Inventory;
  private readonly options: PlaySessionOptions;
  /** Stage 5: 3D glowing ghost block preview (replaces the old 2D face patch). */
  private readonly ghost: GhostPreview;
  private buildHover: VoxelHit | null = null;
  private readonly buildEye = new Vector3();
  private readonly voxels: VoxelSource;
  private readonly direction = new Vector3();
  private readonly damage = new Map<string, number>();
  private readonly questPhases: Map<number, QuestPhase>;
  /** Ingredient units for the same objective as the visible HUD quest. */
  private readonly trackedNeeds = new Map<number,number>();
  private readonly crafted: Map<number, number>;
  private readonly stage: StageDefinition | null;
  private readonly chapterDefinition: ChapterDefinition | null;
  private readonly gameFlags = new Set<number>();
  /** IsItemGet stand-in: items seen in this session (seeded from inventory). */
  private readonly seenItems = new Set<number>();
  private system: SystemSaveData;
  private readonly gates = new Set<number>();
  private readonly claimed = new Set<string>();
  private readonly harvested = new Set<string>();
  private readonly pendingParts = new Set<string>();
  private readonly travel = new JourneyMenu();
  private readonly equipmentMenu = new EquipmentMenu();
  private townScore = 0;
  private bossLoading = false;
  private boss:BossFight|null=null;
  private charge=0;
  private holdingCharge=false;
  get moveBlocked():boolean {
    const s=this.strikes.current;
    return (!!s&&s.time<s.action.move) || this.ride!==null;
  }
  private gadgetCooldown=0;
  private hurtTimer=0;
  private defence: Defence | null = null;
  private guide?: Record<string, string[]>;
  private requestedGuide = false;
  private chapterClear: ChapterClearMachine | null = null;
  private chapterCleared = false;
  /** W15 scene overlay (start intro / farewell / result). */
  private scenePlayer: ScenePlayer | null = null;
  private sceneKind: SceneKind | null = null;
  private sceneCaption = '';
  private sceneFallbackLogged = false;
  /** W17 nested CALL_CUTSCENE return stack (parent EventScene resumes after). */
  private readonly sceneStack: SceneFrame[] = [];
  /** W17 ch4 2900 yes/no prompt. */
  private choicePrompt: ChoicePrompt | null = null;
  private pendingChoice: SceneChoice | null = null;
  private lastSceneChoice: SceneChoice | null = null;
  private lastSceneId: number | null = null;
  /** W17 CutScene environment override (weather/timezone) + restore snapshot. */
  private environmentSnapshot: EnvironmentSnapshot | null = null;
  private weatherId: number | null = null;
  private timezoneId: number | null = null;
  /** W17 cutscene BGM/ME playback state (QA + restore). */
  private cutsceneBgmId: number | null = null;
  private cutsceneBgmCue: string | null = null;
  private cutsceneBgmPlaying = false;
  private lastMeId: number | null = null;
  private lastMeCue: string | null = null;
  private lastTimelineClip: string | null = null;
  private lastTimelineMotion: TimelineMotion | null = null;
  private readonly missingCutsceneStreams = new Set<string>();
  /** Latest ATTACH_BG load request (a stale async model must not attach). */
  private bgAttachToken = 0;
  /** W16 CutScene VM table (loaded lazily in spawnWorld; null = absent). */
  private cutsceneTable: CutSceneTable | null = null;
  private cutsceneLoadAttempted = false;
  private sceneNpc: NpcEntity | null = null;
  /** W16 camera override (StageStartEvent shots, CAMERA_AT_TO, CutScene ops). */
  private readonly cameraRig = new CinematicCamera();
  private cameraOverride = false;
  private cutStage: CutsceneStage | null = null;
  private preparedGate: CutsceneStage | null = null;
  private fx: CutsceneFx | null = null;
  private cinematic: CinematicOverlay | null = null;
  private creditsOverlay: CreditsOverlay | null = null;
  /** ch4 ending sequence: 2220 -> 2900 -> 2930 -> credits. */
  private endingQueue: SceneScript[] = [];
  private endingActive = false;
  private endingIndex = 0;
  private creditsPending = false;
  /** Farewell NPC walk-to-door phase (StageClearEvent UpdateNpcMove ~2 s). */
  private farewellWalk: {
    npc: NpcEntity;
    fromX: number;
    fromY: number;
    fromZ: number;
    toX: number;
    toZ: number;
    elapsed: number;
    seconds: number;
  } | null = null;
  private readonly npcMotions: {
    npc: NpcEntity;
    kind: 'walk' | 'run' | 'turn' | 'gesture' | 'hurt' | 'death' | 'pop' | 'attack';
    elapsed: number;
    seconds: number;
    fromX: number;
    fromZ: number;
    toX: number;
    toZ: number;
    fromYaw: number;
    toYaw: number;
    scale: number;
  }[] = [];
  private hover: VoxelHit | null = null;
  private cast: Cast | null = null;
  private bgRenderer: BgPartRenderer | null = null;
  private readonly placedPartTuples: [number, number, number, number, number][] = [];
  private dialogue: DialogueState | null = null;
  /** True when the level places at least one quest owner of this chapter. */
  private chapterOwnerPlaced = false;
  private readonly nonOwnerLogged = new Set<number>();
  private stationless = false;
  private selectedStation = 0;
  private readonly switchLocks = new Map<string,number>();
  private lastPlate = '';
  private readonly locks = new Map<string,Occupant>();
  private readonly doors = new Map<string,{owner:Occupant; center:BgPartCellCoord; open:boolean; angle:number}>();
  private lightsReady = false;
  private saveClock = 0;
  private roomClock = 0;
  private roomDirty = false;
  private lastRoomKey = '';
  private roomEnclosed = false;
  private roomMatchId: number | null = null;
  private readonly rawDoors: DoorSeed[] = [];
  private readonly qaDoors: DoorSeed[] = [];
  private readonly partAtCell = new PartOccupancy();
  private playerMaxHp: number;
  private tutorial = 0;
  private tutorialWalked = 0;
  private tutorialGuide: TutorialGuide | null = null;
  private playerHp: number;
  private promptText = '';
  private manualSaveBound: (event: KeyboardEvent) => void;

  constructor(options: PlaySessionOptions) {
    this.options = options;
    this.combatSounds=new CombatSounds(options.audio);
    this.flames=new FireSprites(options.scene,options.registry);
    const saved = options.saved;
    this.survival=new Survival(saved?.journey?.survival);
    for(const [key,slots] of Object.entries(saved?.journey?.storage??{})){
      const box=new Inventory();
      box.addDrops(slots);
      this.storage.set(key,box);
    }
    if(options.chapterMap){
      const map=options.chapterMap,f=saved?.journey?.field;
      this.activeSite=map.at(options.player.position.x,options.player.position.z);
      for(const n of f?.visited??[])this.visited.add(n);
      if(f?.discovered)for(const id of f.discovered)this.discovered.add(id);
      else for(const name of this.visited){
        const site=map.site(name);
        if(site)this.discovered.add(site.id);
      }
      if(this.activeSite){this.visited.add(this.activeSite.level);this.discovered.add(this.activeSite.id);}
      this.safeSite=this.activeSite??map.sites.find(s=>s.id===f?.safeSite)??map.site(options.chapters?.get(options.chapter)?.startLevel??'');
      this.waypoint=options.chapterMap.sites.find(s=>s.id===saved?.journey?.field?.target);
    }
    // Chapter resolves through the derived table; the legacy level-name rule
    // stays as the [unverified] fallback for debug/unattributed levels.
    this.stage = options.stages.getByChapter(options.chapter)
      ?? options.stages.get(stageIdForLevel(options.levelName))
      ?? null;
    this.chapterDefinition = options.chapters?.get(options.chapter) ?? null;
    this.music = new SceneAudio(options.audio ?? null, musicArea(
      options.chapter, options.levelName, options.audioBindingRow ?? 0, options.audioTown === true,
      this.chapterDefinition?.townLevel, this.stage?.dioramas,
    ));
    this.system = options.system ?? {
      version: 4,
      savedAt: 0,
      tipsHistory: [],
      chaptersCleared: [],
      systemFlags: [],
      yarikomi: {},
      freeCraftRecipes: [],
      roomRecipes: [],
    };
    this.chapterCleared = this.system.chaptersCleared.includes(options.chapter);
    this.tutorial = resumeTutorial(options.chapter, options.levelName, saved?.tutorial);
    for (const flag of saved?.gameFlags ?? []) this.gameFlags.add(flag);
    this.questPhases = options.quests.deserialize(saved?.quests);
    this.crafted = new Map(saved?.crafted ?? []);

    for (const item of saved?.journey?.seenItems ?? []) this.seenItems.add(item);
    for (const key of saved?.journey?.claimed ?? []) this.claimed.add(key);
    for (const gate of saved?.journey?.gates ?? []) this.gates.add(gate);
    for (const key of saved?.journey?.harvested ?? []) this.harvested.add(key);
    this.townScore = saved?.journey?.townScore ?? 0;
    for (const marker of options.bgMarkers) {
      if (marker.kind !== 'bgpart' || this.harvested.has([marker.x,marker.y,marker.z].join(','))) continue;
      const def = options.bgParts.get(marker.id);
      if (def) this.registerBody(def,marker.x,marker.y,marker.z,marker.dir);
      const part = options.roomParts.get(marker.id);
      if (part?.door === true && !travelDoorForPart(marker.id)) {
        this.rawDoors.push({
          x: marker.x, y: marker.y, z: marker.z,
          dir: marker.dir, width: Math.max(1, Math.round(part.size.x)),
          partId: marker.id,
        });
      }
    }

    this.inventory = saved !== null ? Inventory.fromJSON(saved.inventory) : new Inventory(9);
    // NewGame grants the StageAsset start items (wave 4 kept only weapons).
    if (saved === null && this.stage !== null) {
      for (const start of this.stage.startItems) {
        if (!options.items.has(start.item)) continue;
        this.inventory.add(start.item, start.count);
        this.seenItems.add(start.item);
      }
    }
    this.tutorial = reachableTutorial(this.tutorial, this.inventory);
    if(this.safeSite)options.spawnPoint=this.safeSite.level===TUTORIAL_LEVEL&&!this.tutorial?this.safeSite.surface:this.safeSite.spawn;
    if (options.chapter === 1 && saved && (options.levelName || options.chapterMap)) {
      recoverBanner(this.inventory,this.seenItems,this.claimed,this.questPhases);
    }
    this.inventory.loadEquipment(options.items);
    this.playerMaxHp = this.maxHealth();
    this.playerHp = saved !== null && saved.playerHp > 0
      ? Math.min(saved.playerHp, this.playerMaxHp)
      : this.playerMaxHp;
    options.onEquipment?.(this.inventory.equipment!.look);
    for (const slot of [...this.inventory.slots, ...this.inventory.overflow]) {
      if (slot !== null) this.seenItems.add(slot.item);
    }
    for (const part of saved?.parts ?? []) {
      this.placedPartTuples.push([...part]);
      this.registerPart(...part);
    }

    if (saved !== null) {
      // A pre-update flight save might be inside a wall or over a void.
      if (saved.player.mode !== 'fly' || options.player.allowFlight) {
        options.player.teleport(saved.player.x, saved.player.y, saved.player.z);
      }
      options.player.yaw = saved.player.yaw;
      options.player.pitch = saved.player.pitch;
      options.player.mode = options.player.allowFlight ? saved.player.mode : 'walk';
      // Save v4 `time` restores the clock (day + fraction).
      options.clock.restore(saved.time.day, saved.time.fraction);
    }

    this.voxels = {
      getBlock: (x, y, z) => options.store.getBlock(x, y, z),
      isLoaded: (x, y, z) =>
        options.store.getChunk(
          chunkCoord(x, options.store.size),
          chunkCoord(y, options.store.size),
          chunkCoord(z, options.store.size),
        ) !== undefined,
    };

    // Stage 5: the whole target cell is previewed as a glowing 3D wireframe
    // plus translucent fill, so a placement reads as a volume in free camera
    // instead of a sticker on one wall face. Colour encodes validity.
    this.ghost = new GhostPreview(options.scene);

    this.manualSaveBound = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
        event.preventDefault();
        this.saveNow('manual');
      }
    };
    window.addEventListener('keydown', this.manualSaveBound);

    this.options.hud.setSaveStatus(
      saved !== null
        ? `save: restored (${saved.edits.length} edits · ${Object.keys(saved.pages).length} chunk pages, chapter ${saved.chapter || options.chapter}, ${new Date(saved.savedAt).toLocaleTimeString()})`
        : 'save: none yet',
    );
    this.options.hud.setChapterLabel(this.chapterLabelText());
    this.options.hud.setPlayerHp(this.playerHp, this.playerMaxHp);
    this.options.hud.setPrompt('');
    this.options.hud.setQuestLine('');
    this.refreshHotbar();
    this.options.hud.setTarget('');
    this.refreshCraftEntries();
    this.refreshQuests();
    // A save whose chapter end quest is already complete (and whose chapter is
    // not in the system save) resumes the clear flow on first update.
    // A fresh tutorial opens on the throne scene. Let its WAIT and
    // CUT_PLAY_BGM own the channel, even while the world is loading.
    if (saved || options.levelName !== TUTORIAL_LEVEL) this.restoreStageBgm();
    this.checkChapterEnd();
  }

  // Fresh chapter 1 opens on a separate stage. Its first line is the first
  // safe point to stream the hidden tomb props without competing with the
  // speaking actor. Collision and markers already exist in the constructor.
  private loadTomb?: () => Promise<void>;
  private warmingTomb?: Promise<void>;
  private warmTomb(): void {
    const start=this.loadTomb;
    if (!start) return;
    this.loadTomb=undefined;
    this.warmingTomb=start().catch(error=>console.warn('[tutorial] prop loading failed',error))
      .finally(()=>{this.warmingTomb=undefined;});
  }

  /** Loads the real NPC/monster models for the markers of the current level. */
  async spawnWorld(markers: readonly SpawnMarker[], onProgress?: (done: number, total: number) => void,
    startIntro=false): Promise<void> {
    const {chapterMap,player}=this.options;
    const here=chapterMap?.at(player.position.x,player.position.z);
    if(chapterMap){
      markers=here?.markers??[];
      this.options.manager.warmup(player.position.x,player.position.z,24);
    }
    await this.loadCutscenes();
    // Wave 8: one bounded queue (6 in flight) shared by the cast and the BGP
    // loaders so their fetches overlap without unbounded concurrency.
    const queue = createTaskQueue(6);
    const castMarkers = markers.filter((marker) => marker.kind === 'npc' || marker.kind === 'monster');
    const bgpMarkers = markers.filter(marker => marker.kind === 'bgpart'
      && !this.harvested.has([marker.x,marker.y,marker.z].join(',')));
    const total = castMarkers.length + bgpMarkers.length;
    let castDone = 0;
    let bgpDone = 0;
    const report = (): void => { onProgress?.(Math.min(castDone + bgpDone, total), total); };

    const cast = new Cast({
      scene: this.options.scene,
      store: this.options.store,
      blocks: this.options.blockTable,
      actors: this.options.actors,
      monsters: this.options.monsters,
      registry: this.options.registry,
      dialogue: this.options.dialogue,
      interactWithCoordinates: !chapterMap && !this.isFirstTown && this.options.levelName!==TUTORIAL_LEVEL,
      bodies: this.options.bodies,
      queue,
    });
    const bgRenderer = new BgPartRenderer(this.options.scene, this.options.registry, this.options.bgParts, queue);
    this.bgRenderer = bgRenderer;
    bgRenderer.setFlagRaised(chapterMap && this.options.chapter===1 ? this.bannerRaised && !this.claimed.has(TOWN_PENDING) : this.townReady);
    const deferTomb = startIntro && this.options.chapter===1 && this.options.levelName===TUTORIAL_LEVEL &&
      !this.options.saved && !this.tutorial && !!this.options.chapterScenes?.tutorial(14011)?.steps.length;
    if (deferTomb) {
      this.loadTomb=async()=>{
        await bgRenderer.renderMarkers(bgpMarkers);
        if(this.bgRenderer===bgRenderer) this.lightsReady=true;
      };
    }

    await Promise.all([
      cast.spawn(markers, this.options.saved?.deadMonsters ?? [], (done) => {
        castDone = done;
        report();
      }),
      deferTomb ? undefined : bgRenderer.renderMarkers(bgpMarkers, (done) => {
        bgpDone = done;
        report();
      }),
    ]);
    this.cast = cast;
    if (this.fx === null) this.fx = new CutsceneFx(this.options.scene);
    this.chapterOwnerPlaced = cast.npcs.some((npc) =>
      npc.townNpcKey !== null &&
      this.options.quests.forOwnerInChapter(npc.townNpcKey, this.options.chapter).length > 0,
    );
    report();
    // Re-render parts the player placed before the reload.
    for (const [key, x, y, z, dir] of this.options.saved?.parts ?? []) {
      await bgRenderer.place(key, x, y, z, dir, true);
    }
    for (const key of this.options.saved?.journey?.offLights ?? []) bgRenderer.setLight(key,false);
    this.lightsReady = !deferTomb;
    if(chapterMap)this.stream=new FieldStream(chapterMap,cast,bgRenderer,this.harvested,here,this.options.saved?.journey?.offLights,
      (m,add)=>this.fieldBody(m,add));
    this.roomDirty = true;
    if (this.needsBanner) this.startLightPillar();
    if (this.isFirstTown && this.bannerRaised) {
      // On reload the actor is reconstructed before main warms the spawn.
      // Resolve the actual saved terrain and nearby blockers at the plinth.
      const centre=this.pillarPosition();
      this.options.manager.warmup(centre.x,centre.z,9);
      if(this.claimed.has(TOWN_PENDING)||this.claimed.has(TOWN_FOUNDED)) this.startTownCeremony();
      else await this.finishTownCeremony();
    }
  }

  /**
   * W16: the CutScene VM table is loaded lazily (one fetch per session) from the
   * registry base; the file is optional and a pre-W16 pack keeps the W15
   * behaviour (chapter scenes only). `options.cutscene === null` disables it
   * explicitly (fixtures/tests).
   */
  private async loadCutscenes(): Promise<void> {
    if (this.cutsceneLoadAttempted) return;
    this.cutsceneLoadAttempted = true;
    const provided = this.options.cutscene;
    if (provided !== undefined) {
      this.cutsceneTable = provided;
      return;
    }
    if (!this.options.chapterMap && this.options.levelName === null) return;
    try {
      const url = `${this.options.registry.baseUrl}real/tables/cutscene_scenes.json`;
      const response = await fetch(url, { cache: 'force-cache' });
      if (!response.ok) {
        console.info(`[scenes] cutscene table ${url} unavailable (HTTP ${response.status})`);
        return;
      }
      this.cutsceneTable = parseCutScenes(withChinese(await response.json()));
    } catch (error) {
      console.info('[scenes] cutscene table not loaded:', error);
    }
  }

  private fieldBody(m:SpawnMarker,add:boolean):boolean {
    const {x,y,z,id,dir}=m,key=[x,y,z].join(',');
    const {journal,bgParts,store}=this.options;
    if(journal.get(x,y,z)!==undefined)return false;
    if(add){
      const def=bgParts.get(id);
      if(!def || this.partAtCell.get(key)!==undefined)return false;
      this.registerBody(def,x,y,z,dir);
    }else{
      if(this.partAtCell.get(key)!==id)return false;
      this.partAtCell.remove(key);
      store.parts.remove(x,y,z);
      this.locks.delete(key);this.doors.delete(key);
    }
    return true;
  }

  private registerBody(def:BgPartDefinition,x:number,y:number,z:number,dir:number): void {
    const p=this.partAtCell.register(def,x,y,z,dir);
    const spec=doorSpec(def.key);
    this.options.store.parts.register(def.key,x,y,z,dir,!!spec);
    if (doorKey(def.key)) this.locks.set(p.key,p);
    if (spec) this.doors.set(p.key,{owner:p,center:doorCenter(def.key,p,p.dir),open:false,angle:0});
  }

  private lockFor(p:Occupant): Occupant | undefined {
    if (doorKey(p.target.key)) return p;
    if (!this.doors.has(p.key)) return;
    for (const lock of this.locks.values()) {
      const t=lockTarget(lock);
      if (doorKey(lock.target.key,p.target.key) && this.partAtCell.allAt(t.x,t.y,t.z).includes(p)) return lock;
    }
  }

  private unlock(lock:Occupant): void {
    const item=doorKey(lock.target.key);
    if (!item || this.locks.get(lock.key)!==lock) return;
    if (!this.inventory.remove(item,1)) return this.toast('需要'+this.options.items.name(item,'zh'),'warn');
    this.removeObject(lock);
    void this.playUnlock();
    this.afterInventoryChange();
    this.toast('锁已打开','good');
  }

  private async playUnlock():Promise<void> {
    // LockGimmick.ExecItemTrigger confirms a successful key handoff first.
    const audio=this.options.audio;
    if (!audio) return;
    await audio.playSe('se_kettei',{volume:.55});
    await audio.playSe('se_lock');
  }

  private moveDoor(p:Occupant,open:boolean):void {
    const door=this.doors.get(p.key), spec=doorSpec(p.target.key);
    if (!door || !spec || door.open===open || (open && !tutorialDoorAllowed(this.tutorial,!!this.lockFor(p)))) return;
    door.open=open;
    this.options.store.parts.register(p.target.key,p.x,p.y,p.z,p.dir,!open);
    void this.options.audio?.playSe(open ? spec.openSe : spec.closeSe);
  }

  private updateDoors(dt:number):void {
    if (!this.doors.size) return;
    const {player,input}=this.options;
    const feet=player.position, c=Math.cos(player.yaw), s=Math.sin(player.yaw);
    const scale=(input.slowWalk ? .5 : 1) / Math.max(1,Math.hypot(input.moveX,input.moveY));
    const move={x:(c*input.moveX-s*input.moveY)*scale,z:(-s*input.moveX-c*input.moveY)*scale};
    for (const d of this.doors.values()) {
      const p=d.owner,id=p.target.key;
      if(!d.open && !d.angle && (Math.abs(p.x-feet.x)>6 || Math.abs(p.z-feet.z)>6))continue;
      if (d.open) {
        if (doorShouldClose(id,d.center,feet) && doorShouldClose(id,d.center,feet,
          this.cast?.npcs.filter(n=>n.scene.visible && !/汎用座標/.test(n.name)).map(n=>n.scene.position),p.dir)) {
          this.moveDoor(p,false);
        }
      } else if (tutorialDoorAllowed(this.tutorial,false) && player.mode==='walk' && Math.abs(feet.x-d.center.x)<4 &&
        Math.abs(feet.z-d.center.z)<4 && doorAutoOpen(id,d.center,p.dir,feet,move,false,
          0)) this.moveDoor(p,true);
      const a=stepDoor(d.angle,d.open,dt);
      if (a!==d.angle) {
        d.angle=a;
        this.bgRenderer?.setDoorAngle(p.key,id,a);
      }
    }
  }

  /** Tracks a placed part for room detection (light/door seeds). */
  private registerPart(key: number, x: number, y: number, z: number, dir: number): void {
    const gate = travelDoorForPart(key);
    if (gate) this.gates.add(gate);
    const def = this.options.bgParts.get(key);
    if (def) this.registerBody(def,x,y,z,dir);
    const roomPart = this.options.roomParts.get(key);
    if (!gate && roomPart?.door === true) {
      this.rawDoors.push({
        x, y, z,
        dir: dir & 3,
        width: Math.max(1, Math.round(roomPart.size.x)),
        partId: key,
      });
    }
  }

  private get battling():boolean { return !!(this.boss || this.defence); }

  private clearBattle(message?:string):void {
    this.defence=null;
    this.boss=null;
    this.bossLoading=false;
    this.charge=0;
    this.holdingCharge=false;
    this.gadgetCooldown=0;
    const cast=this.cast;
    if (cast) for (const m of [...cast.monsters]) if (m.event) cast.dismissEvent(m);
    if (message) this.toast(message,'warn');
  }

  private encounterPoint(id:number,angle:number,min:number,max:number,wave:boolean) {
    const {player,store,blockTable,chapterMap}=this.options;
    const p=player.position;
    const clearance=wave?2:Math.max(2,(battleStats(id)?.radius??0)*(BODIES[id]?.[0]??1)+.5);
    const area=wave ? chapterMap?.site(defenceLevel(this.defence?.wave,this.chapterDefinition?.townLevel ?? '',this.stage)) : undefined;
    const origin=area ? {x:(area.bounds.minX+area.bounds.maxX)/2,z:(area.bounds.minZ+area.bounds.maxZ)/2} : p;
    // World streaming already owns the terrain, including placed and removed
    // parts. Probe only loaded cells with support and two clear cells above.
    let route:ReturnType<Cast['eventRoute']>;
    // Keep an upper bound when every possible site is walled off.
    let probes=0;
    const ground=(x:number,z:number)=>{
      if (probes>=16 || !this.voxels.isLoaded(x,Math.floor(p.y),z) || Math.hypot(x+.5-p.x,z+.5-p.z)<clearance) return;
      for (let y=Math.floor(p.y)+5;y>=Math.max(1,Math.floor(p.y)-12);y--) {
        if (store.collisionHeightAt(x,y-1,z,blockTable)>0 &&
            !store.collisionHeightAt(x,y,z,blockTable) && !store.collisionHeightAt(x,y+1,z,blockTable)) {
          probes++;
          route=this.cast?.eventRoute(id,wave,{x:x+.5,y,z:z+.5},p);
          if (route) return y;
          break;
        }
      }
      return;
    };
    const safe=Math.ceil(clearance+.6);
    let tile=battlePoint(origin,angle,Math.max(safe,min),Math.max(safe,max),ground);
    if (!tile) {probes=0;tile=battlePoint(p,angle,safe,safe,ground);}
    return tile && {tile,route};
  }

  private bossGear(id:number):boolean {
    if (this.inventory.count(id)>0) return true;
    const part=this.options.items.get(id)?.bgPart;
    return !!part && id!==1397 && this.placedPartTuples.some(([key])=>key===part);
  }

  private async challenge(monster:number):Promise<void> {
    if (this.battling || !this.cast) return;
    const kit=bossKit(monster);
    if (kit && (kit.count>1 ? this.inventory.count(kit.item)<kit.count : !this.bossGear(kit.item))) {
      this.toast('请准备'+this.options.items.name(kit.item)+' ×'+kit.count+'，再从 T 发起挑战','warn');
      return;
    }
    this.boss=new BossFight(monster);
    await this.loadBossStage(this.boss);
  }

  private async loadBossStage(boss:BossFight):Promise<void> {
    const cast=this.cast;
    if (!cast || boss!==this.boss) return;
    this.bossLoading=true;
    this.toast('首领正在接近…');
    const phase=boss.index;
    try {
      await Promise.all(boss.group.map(async (id,i)=>{
        const angle=Math.PI+this.options.player.yaw+(i===0?0:i===1?-.48:.48);
        const p=this.encounterPoint(id,angle,i===0?6:4,i===0?6:4,false);
        if (!p) throw new Error('首领战场没有可用地面');
        const m=await cast.spawnEvent({kind:'monster',id,dir:0,...p.tile},false,p.route);
        if (!m) throw new Error('首领数据缺失 '+id);
        if (boss!==this.boss || this.cast!==cast || phase!==boss.index) cast.dismissEvent(m);
      }));
      if (this.boss===boss) {
        this.bossLoading=false;
        this.toast(boss.hint);
      }
    } catch (error) {
      console.warn('[boss] stage failed',error);
      if (this.boss===boss) this.clearBattle('首领未能登场，请移至开阔处后重试（'+H('journey')+'）');
    }
  }

  private endGroup():void {
    const cast=this.cast;
    if (cast) for (const m of [...cast.monsters]) if (m.event==='wave') cast.dismissEvent(m);
  }

  private advanceDefence(dt:number):void {
    const cast=this.cast;
    if (!cast) return this.advanceStrikes(dt);
    this.hurtTimer=Math.max(0,this.hurtTimer-dt);
    this.gadgetCooldown=Math.max(0,this.gadgetCooldown-dt);
    const boss=this.boss;
    if (boss) {
      if (!this.bossLoading) boss.tick(dt);
      for (const m of cast.monsters) if (m.event==='boss') {
        m.frozen=this.bossLoading || boss.pacified;
        m.flying=boss.state==='flying';
      }
    }
    const keys=this.options.input.keyboard;
    const input=this.options.input;
    if (!this.tutorial && keys.takeEdge('KeyH')) this.recoverHealth(this.inventory.count(2)?2:1);
    const skill=this.battling||(!this.tutorial&&(this.options.chapter!==1||this.questPhases.get(26)==='completed'));
    const released=input.takeAttackRelease();
    if (skill && !this.bossLoading && (keys.isDown('KeyY') || keys.takeEdge('KeyY') || input.takePad('weapon'))) {
      this.holdingCharge=false;
      this.battleAction(dt);
    } else if(skill&&this.holdingCharge&&!this.bossLoading){
      if(input.attackHeld)this.buildCharge(dt);
      else {
        if(released&&this.charge>=CHARGE_SECONDS&&this.options.player.grounded)
          this.strikes.request(this.inventory.equippedToolId,'charge',this.attackLevel(),false);
        this.charge=0;
        this.holdingCharge=false;
      }
    } else {this.charge=0;this.holdingCharge=false;}
    this.advanceStrikes(dt);
    const state=this.defence;
    const phase=state?.tick(dt);
    if (!state || !phase) return;
    const index=state.index;
    const pack=phase.monsters.flatMap(m=>Array<number>(m.count).fill(m.id));
    this.toast('据点防卫　'+(index+1)+' / '+state.groups.length+'　敌人接近中','warn');
    void Promise.allSettled(pack.map(async (id,i)=>{
      const angle=(phase.popPosition-1)*Math.PI/4+(i-(pack.length-1)/2)*.16;
      const p=this.encounterPoint(id,angle,phase.minDistance,phase.maxDistance,true);
      if (!p) throw new Error('防御战场没有可用地面');
      const m=await cast.spawnEvent({kind:'monster',id,dir:0,...p.tile},true,p.route);
      if (!m) throw new Error('无法加载敌人 '+id);
      if (state!==this.defence || state.index!==index || this.cast!==cast) cast.dismissEvent(m);
    })).then(results=>{
      state.loading=false;
      if (state!==this.defence || state.index!==index) return;
      if (results.some(r=>r.status==='rejected')) this.clearBattle('敌人未能登场，请移至开阔处后重试（'+H('journey')+'）');
    });
  }

  private battleAction(dt:number):void {
    if (this.gadgetCooldown>0 || !this.cast || this.strikes.busy) return;
    const boss=this.boss;
    const {player,chapter}=this.options;
    const distance=(m:MonsterEntity)=>Math.hypot(m.x-player.position.x,m.z-player.position.z);

    const kit=boss?.head===80 ? 5 : boss?.head===90 && boss.state==='flying' ? 224 :
      (boss?.final===102 || (this.battling && !boss && (chapter===3 || chapter===4))) && this.bossGear(1364) ? 47 : 0;
    if (kit) {
      // Keep a single target for a shot. A charge can pass through the
      // approaching group. Break the guardian hands before targeting a head.
      const foes=this.cast.monsters.filter(m=>m.alive && m.event && m.hitRecovery<=0).sort((a,b)=>distance(a)-distance(b));
      const targets=foes.filter(m=>distance(m)<=(kit===5?5:kit===47?12:20) && this.cast?.reachable(m,player.position,true) &&
        !(boss?.final===102 && m.monsterId===boss.head && this.handsAlive()));
      if (!targets.length) return;
      if (kit===5 && (boss?.state!=='down' || !this.inventory.remove(1397,1))) return;
      this.heroAction('attack');
      this.gadgetCooldown=kit===47?(RULE[323]+RULE[324]+RULE[325]+RULE[326])/100:MONSTER_IFRAMES;
      void this.options.audio?.playSe(kit===5?'se_bomb_explosion':kit===47?'se_supercar_crash':'se_arrow_L1');
      for (const m of kit===47 ? targets : targets.slice(0,1)) this.hitEnemy(m,kit,fixedDamage(kit));
      if (kit===5) this.afterInventoryChange();
      return;
    }
    const tool=this.inventory.equippedToolId;
    if (!actionFor(tool,'charge')) return;
    this.buildCharge(dt);
    if (this.charge<CHARGE_SECONDS || !player.grounded) return;
    if(this.strikes.request(tool,'charge',this.attackLevel(),false))this.charge=0;
  }

  private buildCharge(dt:number):void {
    const old=this.charge;
    this.charge=old+dt>=CHARGE_SECONDS-1e-7?CHARGE_SECONDS:old+dt;
    const tell=RULE[117]/100;
    if(old<tell&&this.charge>=tell)this.combatSounds.charge('start');
    if(old<CHARGE_SECONDS&&this.charge>=CHARGE_SECONDS)this.combatSounds.charge('ready');
  }

  private handsAlive():boolean {
    return !!this.boss && this.cast?.monsters.some(m=>m.alive && m.event==='boss' && m.monsterId!==this.boss?.head)===true;
  }

  private meleeHit(m:MonsterEntity,fx:Contact):void {
    if(fx.kind!=='actor')return;
    const tool=this.options.items.get(this.inventory.equippedToolId)?.weapon;
    const strength=(this.stage?.strength ?? 5)+(tool?.attack ?? 0)+this.inventory.equipmentBonus.attack;
    const attack=strength+this.survival.bonus('attack',strength);
    const immune=(fx.damage===38||fx.damage===39)&&FIREPROOF.has(m.monsterId);
    const roll=immune?{damage:0,critical:false}:physicalRoll(attack,m.definition.defence,fx.damage);
    this.hitEnemy(m,fx.damage,roll.damage,roll.critical,fx.priority);
  }

  private hitEnemy(m:MonsterEntity,action:number,raw:number,critical=false,priority=0,from:CameraPoint=this.options.player.position):void {
    const cast=this.cast;
    if (!cast || !m.alive || (m.hitRecovery>0 && priority<=(this.priority.get(m)??0)) || (m.event==='boss' && this.bossLoading)) return;
    this.priority.set(m,priority);
    const boss=m.event==='boss'?this.boss:null;
    const damage=boss ? boss.damage(m.monsterId,m.hp,action,raw,this.handsAlive()) : raw;
    const name=m.definition.name.zh ?? m.name;
    if (damage<=0) {
      m.hitRecovery=priority===128?0:MONSTER_IFRAMES;
      cast.blockedMonster(m,action,from);
      this.combatSounds.hit(action,0);
      if(boss)this.toast(boss.hint);
      return;
    }
    const dead=cast.damageMonster(m,damage,action,critical,from);
    this.combatSounds.hit(action,damage,dead?m.monsterId:0,critical);
    if (!dead) return;
    if (m.event) cast.dismissEvent(m);
    if (boss && boss.advance(m.monsterId,this.handsAlive())) {
      if (boss.complete) {
        this.claimed.add('defeated:'+boss.final);
        this.clearBattle();
      } else void this.loadBossStage(boss);
    }
    if (m.event==='wave' && this.defence?.defeated(m.monsterId)) {
      this.endGroup();
      if (this.defence.complete) {
        if (this.defence.wave.id===ZOMBIE_EVENT) {
          const episode=zombieEpisode(this.claimed);
          if (episode.fight && m.monsterId===88) this.claimed.add(episode.claim);
          this.clearBattle();
          this.refreshQuests();
          this.saveNow('auto');
          this.startZombieEvent();
          return;
        }
        this.claimed.add('wave:'+this.defence.wave.id);
        this.clearBattle();
      }
    }
    const drops=rollDrops(m.definition.drops);
    if (drops.length) { this.inventory.addDrops(drops); void this.pickupFeedback(); }
    const list=drops.map(drop=>this.options.items.name(drop.item)+' ×'+drop.count).join('、');
    const result=m.event && !this.battling ? (boss?'首领战胜利！':'据点防卫成功！')+'　可交付委托' : '击败 '+name;
    this.toast(result+(list?'　'+list:''),'good');
    this.afterInventoryChange();
    if (m.event && !this.battling) this.saveNow('auto');
  }

  private readonly atlas=new FieldMap();
  private readonly survival:Survival;
  private poison: PoisonStatus | null = null;
  private poisonNoticeAt = 0;
  private fullnessLabel='';
  private readonly storage=new Map<string,Inventory>();
  private fishing?:{wait:number;window:number;pool:number;x:number;z:number};
  private dryLand?:{x:number;y:number;z:number};
  private lastShoreCheck=0;
  private stream?:FieldStream;
  private visited=new Set<string>();
  private discovered=new Set<number>();
  private activeSite?:ChapterSite;
  private safeSite?:ChapterSite;
  private waypoint?:ChapterSite;
  private travelling=false;
  private get localMarkers():readonly SpawnMarker[]{
    const {chapterMap:map,player,levelName,bgMarkers}=this.options;
    if(!map)return bgMarkers;
    const site=map.at(player.position.x,player.position.z);
    return (site?.level===levelName?site:map.site(levelName??''))?.markers??[];
  }

  private placeName(site:ChapterSite):string{
    const d=this.chapterDefinition;
    if(site.level===d?.townLevel)return '据点';
    if(site.level===d?.startLevel)return '出发地';
    const label=this.stage?.dioramas.find(r=>r.id===site.id)?.label;
    return (label || '地点 '+site.id).replace(/^ステージ\d+_?(レ(\d+)_)?/,'')
      .replace(/旅の扉/g,'旅行之门').replace(/難民/g,'避难者').replace(/休憩エリア/g,'休息处')
      .replace(/クエスト/g,'委托').replace(/ダンジョン/g,'地牢').replace(/おおきづち家/g,'大木槌之家')
      .replace(/アクセント/g,'').replace(/イベント/g,'事件').replace(/砂漠/g,'沙漠').replace(/コンテンツ/g,'探索点')
      .replace(/中継ポイント/g,'中继点').replace(/ボスマップ/g,'首领战场').replace(/キメラ/g,'奇美拉')
      .replace(/クレーター/g,'陨石坑').replace(/オアシス/g,'绿洲').replace(/モモガキの木/g,'桃子树')
      .replace(/狩場/g,'狩猎场').replace(/拠点/g,'据点').replace(/の/g,'之');
  }

  private syncRegion(force=false):void{
    const o=this.options,map=o.chapterMap;
    if(!map)return;
    const {x,z}=o.player.position;
    this.stream?.update(x,z,force);
    const site=map.at(x,z), name=site?.level??null;
    if(!force && site===this.activeSite && name===o.levelName)return;
    this.activeSite=site;
    o.levelName=name;
    if(site){
      const fresh=!this.discovered.has(site.id);
      this.discovered.add(site.id);
      this.safeSite=site;
      this.visited.add(site.level);
      if(this.waypoint===site)this.waypoint=undefined;
      if(fresh)o.hud.toast('发现　'+this.placeName(site),'good');
      o.spawnPoint=site.level===TUTORIAL_LEVEL&&!this.tutorial?site.surface:site.spawn;
      if(this.needsBanner)this.startLightPillar();
      if(this.isFirstTown && this.bannerRaised){
        if(this.claimed.has(TOWN_PENDING)||this.claimed.has(TOWN_FOUNDED))this.startTownCeremony();
        else void this.finishTownCeremony();
      }
    }
    this.music.setArea(musicArea(o.chapter,name,o.chapter===5?7:o.chapter,false,this.chapterDefinition?.townLevel,this.stage?.dioramas));
    this.restoreStageBgm();
    this.roomDirty=true;
    this.refreshCraftEntries();
    this.refreshQuests();
  }

  private gateDestination(id:number):ChapterSite|undefined{
    const {chapterMap:map,chapter,levelName}=this.options;
    const gate=travelDoorForPart(id);
    if(!gate||!map)return;
    if(chapter===5){
      const n={193:1,204:2,203:3,202:4}[id];
      return n?map.site('freecraft_0'+n+(levelName?.endsWith(n+'_travelgate')?'h':'')+'_travelgate'):undefined;
    }
    const outbound=map.site('stage0'+chapter+'_0'+(gate+1)+'_travelgate');
    if(levelName===outbound?.level)return map.site(this.chapterDefinition?.townLevel??'');
    return this.gates.has(gate)?outbound:undefined;
  }

  private stacks(bag:Inventory){
    return [...bag.slots,...bag.overflow].flatMap(s=>s?[{item:s.item,count:s.count}]:[]);
  }
  private openStorage(key:string):void{
    const box=this.storage.get(key)??new Inventory();
    this.storage.set(key,box);
    const make=(deposit:boolean)=>{
      const [from,to]=deposit?[this.inventory,box]:[box,this.inventory];
      return this.stacks(from).flatMap(({item,count})=>{
        const equipped=deposit&&[0,1,2,3,4,5].some(n=>from.equippedId(n)===item);
        const label=this.options.items.name(item);
        if(equipped || (deposit && item===BANNER_ITEM))return [{label,note:equipped?'请先卸下装备':'剧情道具'}];
        return [1,...(count>1?[count]:[])].map(n=>({
          label:(deposit?'存入　':'取出　')+label+' ×'+n,
          note:'共 '+count, key:(deposit?'store-':'take-')+item+'-'+n,
          run:()=>{
            if(!moveStack(from,to,item,n))return;
            this.afterInventoryChange();
            this.saveNow('auto');
            this.openStorage(key);
          }
        }));
      });
    };
    this.travel.show({title:key==='town'?'据点仓库':'收纳箱',
      detail:'选取随身物品存入，或从下方取回。收纳箱拆除时，物品会回到行囊。',
      controls:[],localTitle:'随身物品',searchHint:'搜索已存入的物品',local:make(true),destinations:make(false)});
  }

  private hasChest(source:string):boolean{
    const id=chestMarker(source);
    const p=this.localMarkers.find(m=>m.kind==='npc'&&m.id===id);
    return !!p && !this.harvested.has([p.x,p.y,p.z].join(',')) &&
      [113,215,256,281].includes(this.partAtCell.at(p.x,p.y,p.z)?.target.key??0);
  }

  private chest(p:BgPartCellCoord){
    const {chapter,quests,chapterMap}=this.options;
    const level=chapterMap?.at(p.x,p.z)?.level??this.options.levelName;
    if(!level)return;
    const markers=chapterMap?.at(p.x,p.z)?.markers??this.localMarkers;
    const match=(source:string)=>{
      const id=chestMarker(source);
      return !!id&&markers.some(m=>m.kind==='npc'&&m.id===id&&m.x===p.x&&m.y===p.y&&m.z===p.z);
    };
    const contents=quests.fieldGrants(chapter,level).filter(g=>match(g.source));
    if(!contents.length)return;
    const pending=contents.map(g=>({...g,key:[chapter,level,g.source].join(':')})).filter(g=>!this.claimed.has(g.key));
    const allowed=new Set(quests.fieldGrants(chapter,level,this.questPhases).map(g=>g.source));
    return {pending:pending.length,rewards:pending.filter(g=>allowed.has(g.source))};
  }
  private openChest(p:BgPartCellCoord):void{
    const chest=this.chest(p),rewards=chest?.rewards;
    if(chest?.pending&&!rewards?.length)return this.toast('请先推进相关委托');
    if(!rewards?.length)return this.toast('宝箱里没有可领取的物品');
    for(const item of rewards)this.claimed.add(item.key);
    this.inventory.addDrops(rewards);
    this.afterInventoryChange();
    void this.options.audio?.playSe('se_takara');
    this.toast('获得　'+rewards.map(g=>this.options.items.name(g.item)+' ×'+g.count).join('、'),'good');
    this.saveNow('auto');
  }

  private get zombiePending():boolean {
    return this.options.chapter===2 && this.questPhases.get(74)==='completed'
      && this.questPhases.get(77)!=='completed';
  }

  /** ZombieEventModule.canStart requires the town. Closing a page or
   * losing a fight leaves the last confirmed scene in the chapter save. */
  private startZombieEvent():void {
    if(!this.zombiePending || this.battling || this.dialogue || this.travelling)return;
    const {quests,hud,clock}=this.options;
    const q=quests.get(77);
    if (!q) return;
    if(this.options.levelName!==this.chapterDefinition?.townLevel)
      return this.toast('请先返回据点，在病房调查异变','warn');
    if(hud.isQuestOpen)hud.toggleQuests(false);
    if(quests.phaseOf(q,this.questPhases,this.questContext())==='available'){
      if(!quests.accept(q,this.questPhases,this.questContext()))return;
      this.refreshQuests();
      this.saveNow('auto');
    }
    const episode=zombieEpisode(this.claimed);
    const actorId=episode.start===2012?10019:10014;
    this.dialogue={npc:{actorId,townNpcKey:actorId,name:episode.speaker},quest:q,
      lines:episode.lines,index:0,action:{label:episode.label,run:()=>{
        this.closeDialogue();
        if(episode.final){
          clock.restore(clock.day+1,0);
          this.turnInQuest(q);
          return;
        }
        if(episode.fight){
          this.defence=new Defence(zombieBattle());
          return;
        }
        if(episode.start===1922){
          this.playerHp=this.playerMaxHp;
          hud.setPlayerHp(this.playerHp,this.playerMaxHp);
        }
        this.claimed.add(episode.claim);
        this.saveNow('auto');
        this.startZombieEvent();
      }}};
    this.refreshDialogueView();
  }

  private sleepAtBed():void{
    if(this.zombiePending && this.options.levelName===this.chapterDefinition?.townLevel && !this.battling)
      return this.startZombieEvent();
    const {clock,player,hud}=this.options;
    if(this.options.chapterMap && this.options.chapter===1 && this.questPhases.get(5)!=='completed')
      return this.toast('请先完成据点里的委托');
    if(this.battling || this.cast?.monsters.some(m=>m.alive && Math.hypot(m.x-player.position.x,m.z-player.position.z)<7))
      return this.toast('附近有魔物，无法休息','warn');
    if(this.travelling)return;
    this.cancelStrike(true);
    this.travelling=true;
    this.startFade(true,700,'black','休息到天亮');
    window.setTimeout(()=>{
      if(!this.cast)return;
      clock.restore(clock.day+1,0);
      this.playerHp=this.playerMaxHp;
      hud.setPlayerHp(this.playerHp,this.playerMaxHp);
      this.restoreStageBgm();
      this.startFade(false,700);
      this.travelling=false;
      this.saveNow('auto');
    },750);
  }

  private eat(item:number):void{
    const food=MEALS.get(item);
    if(!food)return;
    if(this.survival.fullness>=SURVIVAL[19]&&(!food[1]||this.playerHp>=this.playerMaxHp)&&!food[2])return this.toast('已经吃饱了');
    if(!this.inventory.remove(item,1))return;
    this.playerHp=Math.min(this.playerMaxHp,this.playerHp+this.survival.consume(item));
    this.afterInventoryChange();
    this.options.hud.setPlayerHp(this.playerHp,this.playerMaxHp);
    void this.options.audio?.playSe('se_eat');
    this.toast(this.options.items.name(item)+'　饱食度 +'+food[0]/100+'%','good');
    this.saveNow('auto');
  }

  private ocean(x:number,z:number):boolean{
    const m=this.options.chapterMap;
    if(!m)return false;
    const a=Math.floor(x/m.scale),b=Math.floor(z/m.scale);
    return a>=0&&b>=0&&a<m.map.width&&b<m.map.height&&!m.map.flags[a+b*m.map.width];
  }
  // Stage1Internal.Notify, ON_END_QUEST: time opens after #5 and
  // SatietyInternal starts after #6. Menus keep the field clock paused.
  get timeRunning():boolean{
    if(!this.options.chapterMap)return true;
    return !this.menuOpen && (this.options.chapter!==1 || this.questPhases.get(5)==='completed');
  }
  private poisonTick(dt:number):void{
    const {hud,player,store}=this.options;
    if(player.mode!=='walk')return;
    const x=Math.floor(player.position.x),z=Math.floor(player.position.z);
    const feet=Math.floor(player.position.y+0.05);
    const onPoison=isPoisonBlock(store.getBlock(x,feet,z))||isPoisonBlock(store.getBlock(x,feet-1,z));
    if(onPoison){
      if(!this.poison){this.poison=new PoisonStatus(DEFAULT_POISON_ROW);this.poison.enter();this.toast('中毒　生命值持续下降','warn');}
      const hit=this.poison.tick(dt,this.playerHp);
      if(hit.damage>0){this.playerHp=hit.hp;hud.setPlayerHp(this.playerHp,this.playerMaxHp);
        const now=performance.now();if(now-this.poisonNoticeAt>4000){this.poisonNoticeAt=now;this.toast('中毒　'+hit.damage+' 伤害','warn');}}
      if(this.playerHp<=0)this.playerHp=1;
    }else if(this.poison){
      const hit=this.poison.tick(dt,this.playerHp);
      if(hit.damage>0){this.playerHp=hit.hp;hud.setPlayerHp(this.playerHp,this.playerMaxHp);}
      if(!this.poison.active)this.poison=null;
    }
  }

  private curePoison(item:number):void{
    if(!this.inventory.remove(item,1))return this.placementError(this.options.items.name(item)+'不足');
    this.poison?.cure();this.poison=null;
    this.options.hud.setPlayerHp(this.playerHp,this.playerMaxHp);
    this.toast(this.options.items.name(item)+'　中毒解除','good');
  }

  private survivalTick(dt:number){
    const {hud,player,store,blockTable,manager}=this.options;
    if(player.mode!=='walk')return;
    const unlocked=this.options.chapter!==1 || this.questPhases.get(6)==='completed';
    const moving=player.groundSpeed>.001 || Math.abs(player.velocity.y)>.001;
    const harm=this.survival.tick(dt,this.playerMaxHp,unlocked&&moving);
    const percent=Math.ceil(this.survival.fullness/100);
    const buff=(this.survival.bonus('attack',100)?' 攻↑':'')+(this.survival.bonus('defence',100)?' 防↑':'');
    if(unlocked && this.fullnessLabel!==percent+buff){
      this.fullnessLabel=percent+buff;
      hud.setFullness?.(percent,buff);
    }
    if(harm){
      this.playerHp=Math.max(1,this.playerHp-harm);
      hud.setPlayerHp(this.playerHp,this.playerMaxHp);
      this.toast('肚子饿了，选择食物后'+this.press('place')+'使用','warn');
    }
    this.lastShoreCheck-=dt;
    if(this.lastShoreCheck>0)return;
    this.lastShoreCheck=.12;
    const {x,y,z}=player.position;
    if(y<1.8 && this.ocean(x,z)){
      const p=this.dryLand??this.options.spawnPoint;
      this.playerHp=Math.max(1,this.playerHp-Math.floor(this.playerMaxHp*SURVIVAL[133]/1000));
      hud.setPlayerHp(this.playerHp,this.playerMaxHp);
      this.fishing=undefined;
      manager.warmup(p.x,p.z,24);
      player.teleport(p.x,p.y,p.z);
      this.toast('落入深海，已返回岸边','warn');
      this.syncRegion(true);
    }else if(player.grounded && !this.ocean(x,z) && store.isSolidAt(Math.floor(x),Math.floor(y-.01),Math.floor(z),blockTable)){
      this.dryLand={x,y,z};
    }
  }

  private waterNearby(){
    const {store,player}=this.options;
    const p=player.position;
    for(let d=0;d<=4;d++){
      const x=Math.floor(p.x-Math.sin(player.yaw)*d),z=Math.floor(p.z-Math.cos(player.yaw)*d);
      if(this.ocean(x,z)&&p.y<=6)return 1;
      for(let y=Math.floor(p.y);y>=p.y-3;y--){
        const b=store.getBlock(x,y,z);
        if(b===80||b===120)return 2;
        if(b===61)return 3;
        if(b && b!==255)break;
      }
    }
    return 0;
  }
  private waterAction(item:31|32):void{
    if(this.fishing)return this.reel();
    const water=this.waterNearby();
    if(!water)return this.toast('请在岸边面向水面','warn');
    const {player,chapter,chapterMap:map,levelName,items,audio}=this.options;
    if(item===31){
      const drops=water===3?[1108]:water===2?[481,1112]:[1112];
      const actions=drops.filter(id=>items.has(id)).map(id=>({label:'装取　'+items.name(id),key:'water-'+id,run:()=>{
        this.travel.close();
        this.inventory.add(id,1);
        this.afterInventoryChange();
        void audio?.playSe('se_fishing_water');
        this.toast('获得　'+items.name(id),'good');
        this.saveNow('auto');
      }}));
      if(actions.length===1)return actions[0].run();
      this.travel.show({title:'木桶',detail:'选择要装取的水',controls:[],local:actions,destinations:[]});
      return;
    }
    const {x,z}=player.position;
    const cell=map?Math.floor(x/map.scale)+Math.floor(z/map.scale)*map.map.width:0;
    const area=map?.map.flags[cell]||Number(/_0(\d)_/.exec(levelName??'')?.[1])||1;
    const rule=fishingRule(chapter,area,water===1?1:2);
    if(!rule)return this.toast('这里无法钓鱼');
    const [pool,min,max,input]=rule;
    this.fishing={x,z,pool,wait:(min+Math.random()*(max-min))/100,window:input/100};
    void audio?.playSe('se_fishing_start');
  }
  private fishingTick(dt:number){
    const f=this.fishing;
    if(!f)return;
    const {player,audio}=this.options;
    if(Math.hypot(player.position.x-f.x,player.position.z-f.z)>1.5||this.inventory.selectedSlot?.item!==32){
      this.fishing=undefined;return;
    }
    if(f.wait>0){
      f.wait-=dt;
      if(f.wait<=0)void audio?.playSe('se_fishing_hit');
    }else if((f.window-=dt)<=0){
      this.fishing=undefined;this.toast('鱼跑掉了');
    }
  }
  private reel():void{
    const f=this.fishing;
    if(!f)return;
    this.fishing=undefined;
    if(f.wait>0)return this.toast('收起了鱼竿');
    const item=chooseCatch(f.pool,Math.random());
    if(!item || !this.options.items.has(item))return this.toast('鱼跑掉了');
    this.inventory.add(item,1);
    this.afterInventoryChange();
    void this.options.audio?.playSe('se_fishing_get');
    this.toast('钓到了　'+this.options.items.name(item),'good');
    this.saveNow('auto');
  }

  /** ItemUse 37. WarpEvent.GetTargetPosition (0x4683F0) switches at
   * StageLevelArea 27, the fourth island, not only inside diorama 606. */
  private rainbowWarp():void{
    const {chapterMap:map,player,chapter}=this.options;
    if(!map||chapter!==4||!this.inventory.count(37))return this.toast(RAINBOW.locked);
    if(this.battling||this.travelling)return this.toast('战斗或旅行中无法使用');
    const gate=map.sites.find(s=>s.id===606);
    if(!gate)return this.toast('无法定位龙王之岛','warn');
    const p=player.position;
    const cell=Math.floor(p.x/map.scale)+Math.floor(p.z/map.scale)*map.map.width;
    const back=map.map.flags[cell]===gate.levelArea;
    // Stage4FlagType.AcceptDragonlordQuest / KilledDragonlord2 (2 / 6).
    if(this.claimed.has('defeated:120') || this.questPhases.get(125)==='completed' ||
      (!back && this.questPhases.get(125)!=='active' && !this.claimed.has('rainbow:arrival')))return this.toast(RAINBOW.locked);
    const dest=back?map.site(this.chapterDefinition?.townLevel??''):gate;
    if(!dest)return;
    const text=back?RAINBOW.back:RAINBOW.out;
    const npc={actorId:0,townNpcKey:null,name:this.options.items.name(37)};
    const run=async()=>{
      this.closeDialogue();
      if(!this.inventory.count(37)||this.battling)return;
      void this.options.audio?.playSe('se_rainbow',{volume:.7});
      await this.goToSite(dest,true);
      if(back||this.activeSite!==dest||this.claimed.has('rainbow:arrival')||!this.cast)return;
      const event=parseQuestEvents({begin:RAINBOW.begin},{},0,[])!.begin!;
      this.claimed.add('rainbow:arrival');
      this.saveNow('auto');
      this.dialogue={npc:{...npc,name:'？？？'},event,lines:event.pages.map(r=>r.text),index:0,action:null};
      this.refreshDialogueView();
    };
    this.dialogue={npc,lines:[text],index:0,action:{label:'是',run:()=>void run()},
      event:{pages:[{id:back?3453:3452,text,args:[0,0],before:[],off:true,choice:{kind:'yesNo'}}],after:[]}};
    this.refreshDialogueView();
  }

  private canTravel(site:ChapterSite):boolean{
    if(this.tutorial || this.battling)return false;
    if(this.discovered.has(site.id))return true;
    const gate=/_(\d\d)_travelgate$/.exec(site.level);
    return !!gate && (this.options.chapter===5 || this.gates.has(Number(gate[1])-1));
  }

  private async goToSite(site:ChapterSite,throughGate=false):Promise<void>{
    if(this.travelling)return;
    if(this.battling)return this.toast('战斗中无法旅行','warn');
    if(!throughGate && !this.canTravel(site)){
      this.waypoint=site;
      this.saveNow('auto');
      this.options.hud.toast('已标记　'+this.placeName(site),'good');
      return;
    }
    if(!this.saveNow('manual'))return;
    const {manager,player,store,blockTable}=this.options;
    const p=site.level===TUTORIAL_LEVEL?site.surface:site.spawn;
    this.cancelStrike(true);
    this.travelling=true;
    this.startFade(true,MAP_FADE_MS);
    try{
      await new Promise(r=>setTimeout(r,MAP_FADE_MS));
      if(!this.cast)return;
      manager.warmup(p.x,p.z,48);
      await this.stream?.load(site);
      if(!this.cast)return;
      const x=Math.floor(p.x),z=Math.floor(p.z);
      let y=Math.floor(p.y);
      while(y<site.bounds.maxY+8 && (store.isSolidAt(x,y,z,blockTable)||store.isSolidAt(x,y+1,z,blockTable)))y++;
      this.dryLand=undefined;
      this.fishing=undefined;
      player.teleport(p.x,y,p.z);
      player.yaw=p.yaw;
      player.pitch=p.pitch;
      this.hover=null;
      this.buildHover=null;
      this.syncRegion(true);
      this.saveNow('auto');
    }catch(err){
      console.error('[field] travel',err);
      this.toast('无法抵达该地点','warn');
    }finally{
      this.startFade(false,MAP_FADE_MS);
      this.travelling=false;
    }
  }

  private goalSites(q:QuestDefinition):ChapterSite[]{
    const {chapterMap:map,monsters}=this.options;
    if(!map)return [];
    const town=this.chapterDefinition?.townLevel??'';
    const marks=new Set<ChapterSite>();
    const add=(site?:ChapterSite)=>{if(site)marks.add(site);};
    const byId=(id:number)=>add(map.sites.find(s=>s.id===id));
    if(this.options.quests.phaseOf(q,this.questPhases,this.questContext())==='ready')add(map.site(town));
    else{
      for(const task of fieldTasks(q,this.claimed)){
        if(task.kind==='find')byId(task.target.site);
        else add(map.site(town));
      }
      if(q.id===77)add(map.site(town));
      if(q.id===118&&!this.seenItems.has(67))byId(630);
      if(q.id===125&&!this.discovered.has(606))byId(606);
      const wave=monsters.waveForQuest(q.id);
      if(wave)add(map.site(defenceLevel(wave,town,this.stage)));
      if(q.blueprint||q.type===7||q.type===11)add(map.site(town));
      const boss=questBoss(q.id);
      if(boss)add(map.site(boss.level));
      if(q.type===9)for(const id of q.completeArgs)if(id&&!this.claimed.has('diorama:'+id))byId(id);
      if(!q.rescue&&!q.patients)for(const id of q.mapTargets??[])byId(id);
    }
    return [...marks];
  }

  openJourney(): void {
    const {quests, items, chapter, levelName, hud, screens} = this.options;
    if (this.townCeremony || this.scenePlayer || this.chapterClear || this.creditsOverlay || this.dialogue) return;
    if (hud.isCraftOpen) hud.toggleCraft(false);
    if (hud.isQuestOpen) hud.toggleQuests(false);
    screens?.closeAll();
    const def = this.chapterDefinition;
    const here = levelName ?? '';
    const level = townLevelForScore(chapter,this.townScore);
    const next = nextTownScore(chapter,level);
    const bag = this.inventory.overflow;
    const controls: JourneyAction[] = [
      {key:'auto-climb',label:'自动攀爬一格（网页）　'+(this.options.player.autoClimb?'开':'关'),
        note:this.options.player.autoClimb?'原版默认，正常移动即可上土块':'整格需'+this.press('jump')+'，楼梯可直走',
        run:()=>{
          const player=this.options.player;
          player.autoClimb=!player.autoClimb;
          this.options.onClimbChange?.(player.autoClimb);
          this.openJourney();
        }},
      {label:H('viewmode'),run:() => {this.options.onViewChange?.();this.travel.close();}},
      {label:H('inventory'),run:() => {this.travel.close();this.toggleInventoryScreen();}},
      {label:H('equip'),run:() => {this.travel.close();this.toggleEquipment();}},
      {label:H('map'),run:() => {this.travel.close();this.toggleMapTimeScreen();}},
      {label:H('room'),run:() => {this.travel.close();this.scanRoom(true);}},
      {label:H('customize'),note:'拖动圆键、缩放与透明度',run:() => {this.travel.close();this.options.onCustomizeTouch?.();}},
      {label:'保存并返回标题', run:() => {if (this.saveNow('manual')) {
        this.travel.close();
        const next=new URL(location.href);
        for(const key of [...next.searchParams.keys()])if(!['qa','field','standalone','seed','webgl','ui'].includes(key))next.searchParams.delete(key);
        leaveMap(next.pathname+next.search,()=>this.options.audio?.setVolume('master',0,MAP_FADE_MS));
      } else this.travel.close();}},
    ];
    const local: JourneyAction[] = [];
    if(chapter===4&&this.inventory.count(37)&&this.options.chapterMap)local.push({
      key:'rainbow',label:'使用'+items.name(37),note:'往返龙王之岛与据点',run:()=>{this.travel.close();this.rainbowWarp();}
    });
    const destinations: JourneyAction[] = [];
    const grantKey = (name:string, source:string) => [chapter,name,source].join(':');
    const grants = (name:string) => quests.fieldGrants(chapter,name,this.questPhases)
      .filter(g => g.repeatable || !this.claimed.has(grantKey(name,g.source)));
    const active = this.chapterQuests().filter(q => this.questPhases.get(q.id) === 'active');
    const targets = new Set<string>();
    const describe = (name: string) => {
      if(!name)return '旷野';
      const area = this.stage?.dioramas.find(d => d.level === name);
      const label = name === def?.townLevel ? '据点' : name === def?.startLevel ? '出发地' :
        area?.label?.replace(/^ステージ\d+_?レ?(\d+)?_?/, '') || name;
      return (area ? '#' + area.id + '　' : '') + label;
    };
    if (def && (this.options.chapterMap || levelInChapter(def,here))) {
      if(this.zombiePending && def.townLevel && !this.battling){
        targets.add(def.townLevel);
        if(here===def.townLevel)local.push({key:'zombie-77',label:'调查病房的异变',
          note:'艾儿与肯洛瓦　病人 '+zombiesDefeated(this.claimed)+'/3',
          run:()=>{this.travel.close();this.startZombieEvent();}});
      }
      for (const q of active) {
        for(const s of this.goalSites(q))targets.add(s.level);
        this.addQuestVisits(q,here,targets,local);
        const boss = questBoss(q.id);
        const wave = this.options.monsters.waveForQuest(q.id);
        if (wave && def.townLevel) {
          const arena=defenceLevel(wave,def.townLevel,this.options.chapterMap ? this.stage : null);
          targets.add(arena);
          if (arena === here) local.push({
            label:this.defence ? '防卫进行中' : '保卫据点　' + quests.name(q),
            key:'defend-' + wave.id,
            note:H('gadget')+'蓄力群攻　'+H('heal')+'用药　'+H('retreat')+'撤退',
            run:this.battling ? undefined : () => {
              this.travel.close();
              this.defence = new Defence(wave);
            },
          });
        }
        if (boss) {
          targets.add(boss.level);
          if (boss.level === here) local.push({label:'迎战首领　' + quests.name(q),key:'boss-'+boss.monster,
            note:bossKit(boss.monster)?.help ?? '近身攻击或按住战技蓄力　'+H('heal')+'用药',
            run:this.battling ? undefined : () => {
            this.travel.close(); void this.challenge(boss.monster);
          }});
        }
        if (q.type !== 9) continue;
        for (const id of q.completeArgs.filter(Boolean)) {
          const target = this.stage?.dioramas.find(d => d.id === id)?.level;
          if (target) targets.add(target);
          if (target !== here || this.claimed.has('diorama:' + id)) continue;
          if (id === 38) local.push({label:'检查修补的房屋',run:() => {this.travel.close();this.scanRoom(true);}});
          else local.push({label:'调查任务地点 #' + id,run:() => {
            this.claimed.add('diorama:' + id);
            this.refreshQuests();
            this.saveNow('auto');
            this.travel.close();
            this.toggleQuestPanel();
          }});
        }
      }
      if (this.battling) local.push({label:this.defence?'撤退并重置本场防卫':'撤退并重置首领战',key:'retreat',run:() => {
        this.clearBattle();
        this.openJourney();
      }});
      const available = grants(here).filter(g=>!this.options.chapterMap || !chestMarker(g.source) || !this.hasChest(g.source));
      const tool = miningTool(this.options.rules, items.get(this.inventory.equippedToolId)?.weapon);
      const needs = new Map<number, string[]>();
      const ready = available.flatMap(g => {
        if ((g.requiresItem && !this.inventory.count(g.requiresItem)) || g.source.startsWith('Bucket/')) return [];
        const [survey, type, id] = g.source.split('/');
        if (survey !== 'Survey' || (type !== 'Block' && type !== 'BGParts')) return [g];
        const target = type === 'Block' ? this.options.blockTable.get(+id) : this.options.bgParts.get(+id);
        if (!target?.mining) return [];
        const reward = surveyHarvest(g, target, tool);
        if (reward) return [{ ...g, ...reward }];
        const level = target.mining.level;
        const ball = level === 120 ? surveyHarvest(g, target, MAGIC_BALL_HIT) : null;
        if (ball) {
          local.push({label:'消耗' + items.name(MAGIC_BALL) + ' ×1 采集' + items.name(ball.item) + ' ×' + ball.count,
            note:'矿石硬度 ' + level + '　持有 ' + this.inventory.count(MAGIC_BALL),
            run:this.inventory.count(MAGIC_BALL) ? () => {
              if (!this.inventory.remove(MAGIC_BALL,1)) return;
              this.inventory.add(ball.item,ball.count);
              this.afterInventoryChange();
              this.saveNow('auto');
              this.openJourney();
            } : undefined});
        } else {
          if (!needs.has(level)) needs.set(level,[]);
          needs.get(level)!.push(items.name(g.item));
        }
        return [];
      });
      for (const g of available.filter(g => g.source.startsWith('Bucket/') && g.requiresItem && this.inventory.count(g.requiresItem))) {
        local.push({label:'用木桶取水 · ' + items.name(g.item) + ' ×' + g.count,
          note:'持有 ' + this.inventory.count(g.item), run:() => {
          this.inventory.add(g.item,g.count);
          this.afterInventoryChange();
          this.openJourney();
        }});
      }
      const goods = new Map<number,number>();
      for (const g of ready) goods.set(g.item, (goods.get(g.item) ?? 0) + g.count);
      if (ready.length) local.push({label:this.options.chapterMap?'辅助调查并采集':'调查并采集', key:'gather',
        note:'本次可得 ' + [...goods].map(([id,n]) => items.name(id) + ' ×' + n).join('、'),
        run:() => {
          this.inventory.addDrops(ready);
          void this.pickupFeedback();
          for (const g of ready) if (!g.repeatable) this.claimed.add(grantKey(here,g.source));
          this.afterInventoryChange();
          this.saveNow('auto');
          this.openJourney();
        }});
      for (const id of new Set(available.filter(g=>g.requiresItem && !this.inventory.count(g.requiresItem)).map(g=>g.requiresItem!))) {
        local.push({label:'需要携带 ' + items.name(id)});
      }
      for (const [level, names] of needs) local.push({
        label:tool.level < level ? '需要等级 ' + level + ' 的工具' : '请换用普通工具',
        note:names.join('、') + '　'+H('equip')+' / '+H('weapon'),
      });
      const rank = (name:string) => targets.has(name) ? 0 : name === def.townLevel ? 1 : name === def.startLevel ? 2 : grants(name).length ? 3 : 4;
      const locations = def.levels.filter(l => l.present && l.name !== here && (this.options.player.allowFlight || !l.name.includes('debug'))).sort((a,b) => rank(a.name)-rank(b.name));
      for (const {name} of locations) {
        const sources = [...new Set(grants(name).map(g => items.name(g.item)))];
        const site=this.options.chapterMap?.site(name);
        if(site){
          const can=this.canTravel(site);
          destinations.push({label:(targets.has(name)?'◆ ':'')+'#'+site.id+'　'+this.placeName(site),key:name,
            note:(can?'快速旅行　':'标记路线　')+directionHint(this.options.player.position,this.options.player.yaw,site.surface)
              +(sources.length?'　'+sources.join('、'):''),
            run:()=>{this.travel.close();void this.goToSite(site);}});
          continue;
        }
        if(this.options.chapterMap && (this.tutorial || !(targets.has(name)||sources.length)))continue;
        destinations.push({label:(targets.has(name) ? '◆ ' : '') + describe(name), key:name,
          note:sources.length ? sources.join('、') : name, run:() => {
            this.travel.close();
            if (this.saveNow('manual')) this.options.onChapterAdvance?.(chapter,name);
          }});
      }
    }
    const slot = this.inventory.selected + 1;
    if (bag.length) controls.splice(1,0,{label:'行囊换位 (' + bag.length + ' 种)',run:() => {
      this.travel.show({title:'随身行囊',detail:'选取物品，与快捷栏第 ' + slot + ' 格交换。'+this.press('hotbar')+'可先切换目标格。',
        controls:[{label:'返回旅行',run:() => this.openJourney()}],local:[],
        destinations:bag.map((s,i)=>({label:items.name(s.item),note:'×' + s.count,run:() => {
          if (this.inventory.equipFromBag(i)) this.afterInventoryChange();
          this.travel.close();
        }}))});
    }});
    this.travel.show({
      title:def ? (def.name.zh ?? '自由建造') + '　' + describe(here) : '探索岛屿',
      detail:(chapter===1 && def && levelInChapter(def,here) && !this.bannerRaised ? '据点尚未建立　' : def ? '据点 Lv.' + level + '　' + this.townScore + (next ? ' / ' + next : '') + ' 分　' : '') +
        (this.controlHelp()),
      controls,local,destinations,
    });
  }

  get sceneWeather(): boolean { return this.weatherId !== null; }

  /** The cave guide addresses the playable builder in the live level.
   * The Dragonlord flashback owns its own actors and hides the builder. */
  get showBuilderInScene(): boolean {
    const script = this.scenePlayer?.script;
    return !!this.townCeremony || script?.kind === 'start' && script.stage === 1 && script.id >= 14011 && script.id < 14201;
  }

  get dialogueInput():boolean {
    return !!(this.dialogue || this.scenePlayer || this.townCeremony) && !this.choicePrompt && !this.creditsOverlay;
  }

  get inFilm(): boolean {
    return !!(this.townCeremony || this.scenePlayer || this.chapterClear || this.creditsOverlay || this.farewellWalk || this.choicePrompt);
  }

  get menuOpen(): boolean {
    return this.atlas.open || this.travelling || this.equipmentMenu.open || this.travel.open || this.options.hud.isMenuOpen || this.dialogue !== null || this.chapterClear !== null ||
      this.townCeremony !== null || this.scenePlayer !== null || this.choicePrompt !== null ||
      this.farewellWalk !== null || this.creditsOverlay !== null ||
      (this.options.screens?.isOpen ?? false) || (this.options.touchEditorOpen?.() ?? false);
  }

  update(dt: number): void {
    const { input, player, hud, config } = this.options;
    // v1.5 Stage 3F: hide the combat layer entirely while any menu is open;
    // the layout editor keeps it visible so the balls stay draggable.
    input.touch.setCombatLayerVisible(!this.menuOpen || (this.options.touchEditorOpen?.() ?? false));

    if(this.menuOpen && (this.strikes.current||this.holdingCharge||this.charge))this.cancelStrike();
    if (this.fade.active) {
      const opacity=this.fade.tick(dt);
      if (!this.fade.active) hud.setChapterCurtain(opacity,this.fadeCaption,this.fade.color);
    }
    hud.tickDialogue(dt);
    if (this.pickups.length) this.tickPickups(dt);
    // v1.5: D-Pad drives focus in every open DOM modal before the early
    // returns; A clicks the focused control, B reuses the keyboard close path.
    if (this.menuOpen && !this.dialogueInput && !this.inFilm) this.updatePadMenus();
    if (this.atlas.open || this.travel.open || this.equipmentMenu.open || this.travelling) {
      input.pointer.consumeClicks();
      input.consumeTouchActions();
      return;
    }
    // W16 credits own the screen (Esc/click skips, then the chapter machine
    // resumes at the result phase).
    if (this.creditsOverlay !== null) {
      this.updateCredits(dt);
      this.updateCameraOverride(dt);
      return;
    }

    // W17 ch4 2900 yes/no prompt: the chapter machine stays held until an
    // answer arrives; both answers continue the single exported outcome.
    if (this.choicePrompt !== null) {
      this.cutStage?.cast.updateAnimations(dt);
      this.updateChoice(dt);
      this.updateCameraOverride(dt);
      this.updateCutsceneFx(dt);
      return;
    }

    // StageClearEvent phase 5 walks the friend to the gate before phase 7 dialogue.
    if (this.farewellWalk !== null) {
      this.cutStage?.cast.updateAnimations(dt);
      this.updateFarewellWalk(dt);
      this.updateNpcMotions(dt);
      this.updateCutsceneFx(dt);
      if (this.farewellWalk !== null && this.shouldHandleHotkeys()) {
        if (input.keyboard.takeEdge('Escape') || input.takePad('cancel')) this.skipScene();
        else if (['Space', 'Enter', 'KeyE'].some((code) => input.keyboard.takeEdge(code)) ||
          input.takePad('confirm') || input.takePad('interact')) this.finishFarewellWalk();
      }
      if (this.farewellWalk !== null) {
        const clicks = input.pointer.consumeClicks();
        const touch = input.consumeTouchActions();
        if (clicks.left + clicks.right + touch.interact + touch.attack + touch.dig + touch.place > 0) {
          this.finishFarewellWalk();
        }
      }
      return;
    }

    // W15: a running chapter scene owns input (key advance, Esc/canvas skip) and
    // freezes gameplay until it reports done.
    if (this.scenePlayer !== null || this.townCeremony) {
      this.updateScene(dt);
      return;
    }

    if (this.dialogue) {
      const clicks=input.pointer.consumeClicks(),touch=input.consumeTouchActions();
      input.pointer.consumeWheel();
      if(this.dialogue.target)this.updateNpcMotions(dt);
      if(this.dialogue.camera)this.updateCameraOverride(dt);
      const take=(code:string)=>input.keyboard.takeEdge(code);
      const cancel=take('Escape')||input.takePad('cancel'),no=take('KeyN'),yes=take('KeyY');
      const advance=[take('KeyE'),take('Enter'),take('Space')].some(Boolean)||input.takePad('confirm')||input.takePad('interact');
      if(this.dialogue.completing){
        const skip=cancel||yes||advance||clicks.left||clicks.right||touch.interact;
        if(this.dialogue.queue?.advance(skip?Infinity:dt))this.finishQuestDialogue(this.dialogue);
        return;
      }
      this.dialogue.queue?.advance(dt);
      if (cancel || clicks.right || (no&&this.dialogue.event?.pages[this.dialogue.index]?.choice)) this.closeDialogue();
      else if(yes)this.confirmDialogue();
      else if (clicks.left || touch.interact || advance) this.advanceDialogue();
      return;
    }
    if(!this.tutorial && !this.menuOpen){
      if(this.options.chapterMap){
        this.syncRegion();
        this.survivalTick(dt);
        this.poisonTick(dt);
      }
      this.fishingTick(dt);
    }
    if (this.tutorial && !this.menuOpen && this.updateTutorial(dt)) return;
    this.updateCutsceneFx(dt);
    this.updateNpcMotions(dt);

    if (this.chapterClear !== null) this.updateChapterClear(dt);

    if (hud.isCraftOpen && !this.shouldHandleHotkeys() && input.takeAny('Escape','cancel')) hud.toggleCraft(false);
    if (this.shouldHandleHotkeys() && this.chapterClear === null) {
      if (input.keyboard.takeEdge('KeyV')) this.options.onViewChange?.();
      if (input.keyboard.takeEdge('KeyT') || input.takePad('start')) this.openJourney();
      if (input.keyboard.takeEdge('KeyG')) {
        this.toggleEquipment();
        if (this.equipmentMenu.open) return;
      }
      if (input.takeAny('KeyX','weapon') && !this.menuOpen) {
        const gear=this.inventory.equipment;
        if (gear?.switchHand()) {
          this.changedGear();
          this.toast('手持　'+this.options.items.name(gear.tool,'zh'),'good');
        } else this.toast('请分别在装备栏配置武器和工具，再'+this.press('weapon')+'切换','info');
      }
      for (let index = 0; index < 9; index++) {
        if (input.keyboard.takeEdge(`Digit${index + 1}`)) {
          this.selectSlot(index);
        }
      }
      let wheel = input.pointer.consumeWheel();
      if (input.takePad('lb')) wheel -= 1;
      if (input.takePad('rb')) wheel += 1;
      if (wheel !== 0) {
        this.inventory.cycle(Math.sign(wheel));
        this.refreshHotbar();
      }
      // Riding owns Space/E: either dismounts without touching the world.
      if (this.ride !== null && (input.keyboard.takeEdge('Space') || input.takeAny('KeyE','interact'))) {
        this.dismountRide();
      } else if (input.takeAny('KeyE','interact')) this.interact();
      if (input.keyboard.takeEdge('KeyJ')) this.toggleQuestPanel();
      if (input.keyboard.takeEdge('KeyI') && !hud.isMenuOpen) this.toggleInventoryScreen();
      if (input.keyboard.takeEdge('KeyM') && !hud.isMenuOpen) this.toggleMapTimeScreen();
      if (input.takePad('view')) {
        // View/Back cycles the two console pages: 委托 first, then 地图.
        if (hud.isQuestOpen) { hud.toggleQuests(false); this.toggleMapTimeScreen(); }
        else this.toggleQuestPanel();
      }
      if (input.keyboard.takeEdge('KeyC')) {
        hud.toggleCraft();
        // Both presentations refresh recipes on open.
      }
      if (input.takeAny('Escape','cancel')) {
        if (this.dialogue !== null) this.closeDialogue();
        else if (this.options.screens?.isOpen === true) this.options.screens.closeAll();
        else {
          if (hud.isCraftOpen) hud.toggleCraft(false); // Esc on the canvas
          if (hud.isQuestOpen) hud.toggleQuests(false);
        }
      }
      if (input.keyboard.takeEdge('KeyR')) this.scanRoom(true);
      if (input.keyboard.takeEdge('KeyB')) this.saveNow('manual');
    }

    const cosPitch = Math.cos(player.pitch);
    this.direction.set(-Math.sin(player.yaw) * cosPitch, Math.sin(player.pitch), -Math.cos(player.yaw) * cosPitch);

    const eye = player.cameraPosition(this.buildEye, 1);
    // Mining and interactions always use actual terrain/part faces; building
    // may choose an empty near cavity, but must never rewrite this hit.
    this.hover = raycastScene(this.partAtCell,eye,this.direction,config.reach,
      (x,y,z) => isTargetable(this.options.blockTable,this.voxels.getBlock(x,y,z)),
      p=>this.doors.get(p.key)?.open===true);
    this.buildHover = this.placeableGhostState() === 'placeable'
      ? this.resolveBuildHover(eye) : null;
    const enemy=this.menuOpen?undefined:this.previewEnemy();
    this.paintHighlight(!!enemy);

    if (this.menuOpen) {
      this.cancelStrike();
      input.pointer.consumeClicks();
      input.consumeTouchActions(); // discard queued taps while a menu is open
    } else {
      const clicks = input.pointer.consumeClicks();
      const touch = input.consumeTouchActions();
      const padAttack = input.takePad('attack');
      const padPlace = input.takePad('place') ? 1 : 0;
      // Keep deliberate single-cell harvesting distinct from an attack.
      // 3-ball layout: the dig ball is merged into swing, so `touch.dig` always
      // arrives together with `touch.attack` on a normal swing. Only a lone dig
      // (the historical path) counts as precise mining.
      const precise=!!(clicks.precise||(touch.dig&&!touch.attack)||input.keyboard.takeEdge('KeyN'));
      if(precise||clicks.left||touch.attack||padAttack)this.attackOrDig(precise||!!(clicks.left&&this.tutorial));
      for (let i = 0; i < clicks.right + touch.place + padPlace; i++) this.placeOnce();
      if (this.ride !== null && touch.interact > 0) this.dismountRide();
      else for (let i = 0; i < touch.interact; i++) this.interact();
    }

    if (this.townCeremony) return;
    const phase = dayPhase(
      this.options.clock.dayFraction,
      this.options.daySegments.day,
      this.options.daySegments.evening,
      this.options.daySegments.night,
    );

    // Wave 6-E audio: BGM from the stage binding (day/night via the clock),
    // footsteps from the block under the feet.
    const audio = this.options.audio;
    if (audio !== null && audio !== undefined) {
      this.restoreStageBgm(phase);
      const sx=Math.floor(player.position.x), sy=Math.floor(player.position.y-0.00001), sz=Math.floor(player.position.z);
      const underId = this.options.store.getBlock(sx,sy,sz);
      const part = underId===255 || !underId ? this.options.store.parts.at(sx,sy,sz) : undefined;
      const stepMaterial = part ? this.options.bgParts.get(this.partAtCell.get([part.x,part.y,part.z].join(',')) ?? 0)?.footstep : undefined;
      const under = this.options.blockTable.get(underId);
      const material = stepMaterial ?? footstepForBlock(underId, under);
      const moving = player.mode === 'walk' && !player.ladderActive;
      const speed = this.actionSeconds > 0 ? 0 : player.groundSpeed;
      const stride = gait(speed,player.runThreshold);
      audio.updateWalking(dt, moving && player.grounded, speed, material, stride.step,
        moving ? player.velocity.y : null, stride.contact, this.menuOpen);
      this.actionSeconds = Math.max(0, this.actionSeconds - dt);
    }

    if (!this.menuOpen) {
      this.updateDoors(dt);
      this.updateSwitches(dt);
      this.updateCannon(dt);
      this.updateRide(dt);
      this.advanceDefence(dt);
      this.cast?.update(
        dt,
        { x: player.position.x, y: player.position.y, z: player.position.z },
        phase,
        (damage, monster) => this.onPlayerHit(damage, monster),
      );
    }

    this.roomClock += dt * 1000;
    if (this.roomDirty && this.roomClock >= ROOM_RESCAN_DELAY_MS) {
      this.roomClock = 0;
      this.roomDirty = false;
      this.scanRoom(false);
    }

    this.saveClock += dt;
    if (this.saveClock >= AUTO_SAVE_SECONDS) {
      this.saveClock = 0;
      this.saveNow('auto');
    }

    this.refreshPrompt();
    this.syncTouchCapsules();
    this.refreshTargetLine(enemy);
  }

  saveNow(reason: 'auto' | 'manual' | 'unload' | 'chapter-clear'): boolean {
    const { player, journal, save, worldId, hud, clock } = this.options;
    const payload = save.save(worldId, {
      tutorial: this.options.chapterMap || this.options.levelName === TUTORIAL_LEVEL ? this.tutorial : this.options.saved?.tutorial,
      edits: journal.serialize(),
      inventory: this.inventory.toJSON(),
      player: {
        x: player.position.x,
        y: player.position.y,
        z: player.position.z,
        yaw: player.yaw,
        pitch: player.pitch,
        mode: player.mode,
      },
      chapter: this.options.chapter,
      quests: this.options.quests.serialize(this.questPhases),
      crafted: [...this.crafted.entries()].map(([recipe, count]) => [recipe, count] as [number, number]),
      playerHp: this.playerHp,
      gameFlags: [...this.gameFlags].sort((a, b) => a - b),
      deadMonsters: this.cast?.deadMonsterKeys() ?? this.options.saved?.deadMonsters ?? [],
      parts: this.placedPartTuples,
      journey: {
        survival:this.survival.snapshot(),
        storage:Object.fromEntries([...this.storage].map(([k,bag])=>[k,this.stacks(bag)])),
        gates: [...this.gates], seenItems: [...this.seenItems], harvested: [...this.harvested],
        claimed: [...this.claimed], townScore: this.townScore,
        ...(this.options.chapterMap ? {field:{seed:this.options.chapterMap.seed,level:this.options.levelName,
          visited:[...this.visited],discovered:[...this.discovered],safeSite:this.safeSite?.id,target:this.waypoint?.id}} : {}),
        offLights: this.lightsReady ? this.stream?.offLights??this.bgRenderer?.offLights : this.options.saved?.journey?.offLights,
        ...(worldId.startsWith('island:') && (!this.options.saved || this.options.saved.journey?.islandStamps)
          ? {islandStamps:true} : {}),
      },
      time: { day: clock.day, fraction: clock.dayFraction },
    });
    const edits = journal.size;
    if (payload === null) {
      hud.setSaveStatus('保存失败，请检查浏览器存储空间');
      return false;
    }
    if (this.options.chapterMap || this.chapterDefinition && levelInChapter(this.chapterDefinition, this.options.levelName)) save.rememberArea(payload);
    hud.setSaveStatus(
      `save: ${reason} · ${edits} edit${edits === 1 ? '' : 's'} · ${Object.keys(payload.pages).length} pages · ` +
        `${questCount(this.questPhases)} quests · ch${this.options.chapter} · ${new Date(payload.savedAt).toLocaleTimeString()}`,
    );
    return true;
  }

  /** Persists the cross-chapter system layer (chapter clears/flags). */
  saveSystem(): boolean {
    const saved = this.options.save.saveSystem(this.system);
    if (saved === null) return false;
    this.system = saved;
    return true;
  }

  dispose(save = true): void {
    this.cancelStrike(true);
    this.flames.dispose();
    this.atlas.close();
    this.equipmentMenu.close();
    window.removeEventListener('keydown', this.manualSaveBound);
    this.travel.close();
    if (save) this.saveNow('unload');
    this.clearTutorialGuide();
    this.music.leave();
    this.preparedGate?.dispose();
    this.preparedGate = null;
    this.leaveStage();
    this.choicePrompt?.dispose();
    this.choicePrompt = null;
    this.fx?.dispose();
    this.fx = null;
    this.cinematic?.dispose();
    this.cinematic = null;
    this.creditsOverlay?.dispose();
    this.creditsOverlay = null;
    this.cast?.dispose();
    this.loadTomb=undefined;
    this.bgRenderer?.dispose();
    this.bgRenderer = null;
    this.ghost.dispose();
  }

  // -------------------------------------------------------------------------
  // Editing + combat
  // -------------------------------------------------------------------------

  private readonly pickups:{remaining:number;start:boolean}[]=[];

  private tickPickups(dt:number):void {
    for (let i=this.pickups.length-1;i>=0;i--) {
      const event=this.pickups[i];
      event.remaining-=dt*1000;
      if (event.remaining>1e-6) continue;
      this.pickups.splice(i,1);
      if (event.start) void this.pickupFeedback();
      else void this.options.audio?.playSe(pickupSounds.finish);
    }
  }

  private async pickupFeedback(impact?:Promise<number|null>,count=1):Promise<void> {
    const audio=this.options.audio;
    if (!audio) return;
    // Wait for the terminal impact to start, never for its whole duration.
    // Inventory mutation stays synchronous even on a cold audio cache.
    if (impact) await impact;
    // UIGetItem schedules each successive crafted product four ticks apart.
    for (let i=1;i<count;i++) this.pickups.push({remaining:i*4000/60,start:true});
    await audio.playSe(pickupSounds.start);
    this.pickups.push({remaining:pickupSounds.delayMs,start:false});
  }

  private cancelStrike(leaving=false):void {
    this.strikes.clear();
    this.contacts.clear();
    this.charge=0;
    this.holdingCharge=false;
    this.launchAt=-1;
    if(leaving){
      this.combatSounds.clear();
      this.shots.clear();
      this.flames.clear();
    }
    else this.combatSounds.cancelAttack();
  }

  private attackLevel():Direction {
    const {input,player}=this.options;
    if(player.mode==='fly')return 0;
    if(input.keyboard.isDown('KeyQ'))return -1;
    return !player.allowFlight&&input.keyboard.isDown('KeyF')?1:0;
  }

  /** The assist fan is much shorter than a sword. It only turns the hero,
   * never steers the camera, and never picks a cell below the feet. */
  private aimStrike(level:Direction,assist:boolean){
    const {player}=this.options,feet=player.position;
    let face={x:-Math.sin(player.yaw),z:-Math.cos(player.yaw)};
    const near=assist?this.cast?.assist(feet,face):undefined;
    if(near){
      const dx=near.x-feet.x,dz=near.z-feet.z,len=Math.hypot(dx,dz);
      face={x:dx/len,z:dz/len};
    }else if(assist&&!level){
      const {x,y,z}=frontCell(feet,face,0);
      if(!this.readSupport(x,y,z)&&this.readSupport(x,y+1,z))level=1;
    }
    return {face,level};
  }

  private previewEnemy(){
    if(!this.cast?.monsters.length)return;
    const {player,config}=this.options;
    const fx=actionFor(this.inventory.equippedToolId,player.grounded?'normal':'jump')?.effects.find(f=>f.kind==='actor');
    if(!fx)return;
    const {face,level}=this.aimStrike(this.attackLevel(),player.grounded);
    return this.cast.meleeTargets(player.position,attackVolume(fx,player.position,face,level),config.playerHeight)[0];
  }

  private attackOrDig(precise=false):boolean {
    const {player}=this.options;
    if(this.menuOpen || (precise&&!this.hover))return false;
    const mode=player.grounded||player.mode==='fly'||precise?'normal':'jump';
    const item=this.inventory.equippedToolId,set=meleeSet(item);
    const accepted=this.strikes.request(item,mode,this.attackLevel(),precise,precise?this.hover??undefined:undefined);
    if(accepted&&this.options.input.attackHeld&&mode==='normal'&&!precise&&set.charge&&!set.repeat){
      this.holdingCharge=true;
      this.charge=0;
    }
    if (accepted) this.options.input.rumble('light');
    return accepted;
  }

  private readonly startStrike=(s:Strike)=>{
    const aim=this.aimStrike(s.level,s.mode==='normal'&&!s.precise);
    s.level=aim.level;
    this.strikeFace=aim.face;
    this.contacts.clear();
    this.actionSeconds=s.action.lock;
    this.launchAt=s.action.fire;
    if(this.launchAt>=0)this.flames.prepare();
    this.options.onHeroAction?.('attack',s.action.timeline,Math.atan2(-aim.face.x,-aim.face.z));
    this.combatSounds.timeline(s.action.timeline);
  };

  private advanceStrikes(dt:number):void {
    if(this.menuOpen)return this.cancelStrike();
    if(this.strikes.current && this.strikes.current.item!==this.inventory.equippedToolId)this.cancelStrike();
    // Start the sound track before advancing the same dt for both clocks.
    this.strikes.tick(0,false,this.startStrike,this.contact);
    this.combatSounds.update(dt);
    this.advanceFire(dt);
    this.strikes.tick(dt,this.options.input.attackHeld,this.startStrike,this.contact,this.attackLevel());
    const strike=this.strikes.current;
    if(strike&&this.launchAt>=0&&strike.time+1e-6>=this.launchAt){
      this.launchAt=-1;
      const shot=new FireShot(this.options.player.position,this.strikeFace);
      this.shots.add({shot,hits:new Set(),sprite:this.flames.draw(shot)});
      this.combatSounds.fireball(444);
    }
  }

  private advanceFire(dt:number){
    if(!this.shots.size)return;
    const {store,blockTable}=this.options;
    const foes=(this.cast?.monsters??[]).filter(m=>m.alive&&m.scene.visible);
    for(const entry of this.shots){
      const {shot,hits}=entry,was=shot.exploded;
      shot.tick(dt,p=>!this.voxels.isLoaded(Math.floor(p.x),Math.floor(p.y),Math.floor(p.z))||
        shot.blocked(store,blockTable)||foes.some(m=>m.alive&&shot.touches(monsterBody(m))));
      if(shot.exploded){
        if(!was)this.combatSounds.fireball(445);
        if(!was||!shot.done)for(const m of foes){
          if(!m.alive||hits.has(m)||!shot.touches(monsterBody(m)))continue;
          hits.add(m);
          this.hitEnemy(m,373,FIREPROOF.has(m.monsterId)?0:fixedDamage(373),false,2,shot.point);
        }
        if(shot.time>=FIRE_CLIP_SECONDS){
          this.flames.remove(entry.sprite);
          this.shots.delete(entry);
          continue;
        }
      }
      entry.sprite=this.flames.draw(shot,entry.sprite);
    }
  }

  // -------------------------------------------------------------------------
  // Chapter 3 cannon + rail/cart (items 1369 / 1383-1385 / 1387-1388)
  // -------------------------------------------------------------------------

  /** Fires a real ballistic ball from a placed cannon; the ball is a shared
   * physics state machine (cannon.ts) and each frame is rendered as a sphere. */
  private fireCannon(part: Occupant): void {
    const yaw = (part.dir & 3) * Math.PI / 2;
    const centre = bgPartModelCentre({ x: part.x, y: part.y, z: part.z }, part.target.cell, part.dir);
    const origin = {
      x: centre.x - Math.sin(yaw) * 1.1,
      y: part.y + 1.4,
      z: centre.z - Math.cos(yaw) * 1.1,
    };
    const shot = new CannonShot(cannonBall(origin, yaw, Math.PI * 0.28, 22));
    this.cannonGeometry ??= new SphereGeometry(0.22, 8, 6);
    const mesh = new Mesh(this.cannonGeometry, new MeshBasicMaterial({ color: 0x202020 }));
    mesh.position.set(origin.x, origin.y, origin.z);
    this.options.scene.add(mesh);
    this.cannonBalls.add({ shot, mesh });
    this.heroAction('attack');
    void this.options.audio?.playSe('se_locate_fire');
  }

  private updateCannon(dt: number): void {
    this.updateBlasts(dt);
    if (!this.cannonBalls.size) return;
    const { store, blockTable } = this.options;
    const foes = (this.cast?.monsters ?? []).filter(m => m.alive && m.scene.visible);
    for (const entry of [...this.cannonBalls]) {
      entry.shot.tick(dt, (x, y, z) => {
        if (!this.voxels.isLoaded(x, y, z)) return false;
        return blockTable.get(store.getBlock(x, y, z))?.solid === true;
      });
      const point = entry.shot.point;
      if (!entry.shot.exploded && foes.some(m => this.cannonTouches(m, point))) entry.shot.exploded = true;
      if (!entry.shot.exploded) {
        entry.mesh.position.set(point.x, point.y, point.z);
        continue;
      }
      this.detonateCannon(entry);
    }
  }

  private cannonTouches(m: MonsterEntity, point: Vec3, radius = 0.35): boolean {
    const body = monsterBody(m);
    return Math.hypot(point.x - body.x, point.y - body.y, point.z - body.z) <= body.radius + radius;
  }

  private detonateCannon(entry: { shot: CannonShot; mesh: Mesh }): void {
    const { store, manager, journal, audio, blockTable, protectedRegion } = this.options;
    const point = entry.shot.point;
    // DamageAsset 5 explosion (cannon.ts): radius 2.5, damage roll 100..125.
    const { broken, damage } = cannonExplode(point, CANNON_BLAST_RADIUS, (x, y, z) => {
      if (!this.voxels.isLoaded(x, y, z)) return false;
      const def = blockTable.get(store.getBlock(x, y, z));
      return def !== undefined && def.solid && def.hp !== 255;
    });
    let destroyed = 0;
    for (const cell of broken) {
      if (!this.voxels.isLoaded(cell.x, cell.y, cell.z) ||
          isProtectedCell(protectedRegion, cell)) continue;
      if (!store.setBlock(cell.x, cell.y, cell.z, 0)) continue;
      journal.record(cell.x, cell.y, cell.z, 0);
      manager.invalidateBlock(cell.x, cell.y, cell.z);
      this.damage.delete([cell.x, cell.y, cell.z].join(','));
      destroyed++;
    }
    if (destroyed) this.roomDirty = true;
    for (const m of this.cast?.monsters ?? []) {
      if (!m.alive || !m.scene.visible) continue;
      if (!this.cannonTouches(m, point, CANNON_BLAST_RADIUS)) continue;
      this.hitEnemy(m, 5, damage, false, 2, point);
    }
    this.spawnBlast(point);
    void audio?.playSe('se_bomb_explosion');
    this.options.scene.remove(entry.mesh);
    this.cannonBalls.delete(entry);
    if (destroyed) this.saveNow('auto');
  }

  private spawnBlast(point: Vec3): void {
    this.blastGeometry ??= new SphereGeometry(1, 10, 8);
    const material = new MeshBasicMaterial({
      color: 0xffb347, transparent: true, opacity: 0.85, depthWrite: false,
    });
    const mesh = new Mesh(this.blastGeometry, material);
    mesh.position.set(point.x, point.y, point.z);
    mesh.scale.set(0.6, 0.6, 0.6);
    this.options.scene.add(mesh);
    this.blasts.push({ mesh, material, time: 0, total: 0.4 });
  }

  private updateBlasts(dt: number): void {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const blast = this.blasts[i];
      blast.time += dt;
      const t = Math.min(1, blast.time / blast.total);
      const size = 0.6 + t * CANNON_BLAST_RADIUS * 1.4;
      blast.mesh.scale.set(size, size, size);
      blast.material.opacity = 0.85 * (1 - t);
      if (t >= 1) {
        this.options.scene.remove(blast.mesh);
        blast.material.dispose();
        this.blasts.splice(i, 1);
      }
    }
  }

  /** Board a placed cart and ride the connected rail line to its far end. */
  private toggleRide(part: Occupant): void {
    if (this.ride !== null) return this.dismountRide();
    const rails: RailPoint[] = [];
    for (const entry of this.partAtCell.entries()) {
      const key = entry.target.key;
      if (key === 183 || key === 184 || key === 185) {
        rails.push({ x: entry.x, y: entry.y, z: entry.z });
      }
    }
    const plan = railRidePlan(rails, { x: part.x, y: part.y, z: part.z });
    if (plan === null) return this.toast('矿车周围没有两格以上的连通轨道', 'warn');
    const cart = new RailCart(plan.path, 5);
    cart.start();
    this.ride = { cart, atEnd: false };
    this.placeRider();
    this.toast('矿车启动　'+H('rideOff'), 'good');
  }

  private placeRider(): void {
    const ride = this.ride;
    if (ride === null) return;
    const path = ride.cart.path;
    const index = Math.min(ride.cart.index, path.length - 1);
    const a = path[Math.floor(index)];
    const b = path[Math.ceil(index)];
    const t = index - Math.floor(index);
    const { player } = this.options;
    player.position.x = a.x + (b.x - a.x) * t + 0.5;
    player.position.z = a.z + (b.z - a.z) * t + 0.5;
    player.position.y = a.y + (b.y - a.y) * t + 0.25;
    player.velocity.set(0, 0, 0);
  }

  private updateRide(dt: number): void {
    const ride = this.ride;
    if (ride === null) return;
    ride.cart.tick(dt);
    this.placeRider();
    if (ride.cart.complete && !ride.atEnd) {
      ride.atEnd = true;
      this.toast('矿车到站　'+H('rideOff'), 'info');
    }
  }

  private dismountRide(): void {
    if (this.ride === null) return;
    this.ride = null;
    this.toast('已下矿车', 'info');
  }

  private readonly contact=(s:Strike,fx:Contact)=>{
    if(this.menuOpen||s.item!==this.inventory.equippedToolId)return;
    const {player,config,blockTable}=this.options;
    if(fx.kind==='actor'){
      if(s.precise||!this.cast)return;
      // One contact per distinct actor, per effect, even on a 400ms spin.
      let contact=this.contacts.get(fx);
      if(!contact){
        contact={hits:new Set(),volume:attackVolume(fx,player.position,this.strikeFace,s.level)};
        this.contacts.set(fx,contact);
      }
      const {hits,volume}=contact;
      for(const m of this.cast.meleeTargets(player.position,volume,config.playerHeight)){
        if(hits.size>=8||this.menuOpen)break;
        if(hits.has(m))continue;
        hits.add(m);
        this.meleeHit(m,fx);
      }
      return;
    }
    if(s.precise){
      const t=s.target;
      if(!t||Math.hypot(t.x+.5-player.position.x,t.y+.5-player.position.y-config.eyeHeight,t.z+.5-player.position.z)>config.reach+1)return;
      this.breakOnce(t,fx);
      return;
    }
    // Slot 5 and the spade select one nearby grid position. Area effects
    // use the original occupied cells. Resolve before edits to avoid a
    // second hit on a branch or on a freshly revealed stump.
    const entries=new Map<string,SupportCell>();
    const single=fx.damage===387||(this.inventory.equipment?.active===5&&s.mode!=='charge');
    const feet=player.position;
    const cells=single?[frontCell(feet,this.strikeFace,s.level,!!this.readSupport(
      Math.floor(feet.x),Math.floor(feet.y+.5001)+s.level,Math.floor(feet.z)))]:
      cellsIn(attackVolume(fx,feet,this.strikeFace,s.level));
    for(const c of cells){
      const hit=this.readSupport(c.x,c.y,c.z);
      if(!hit||('id' in hit.target&&!isTargetable(blockTable,hit.target.id)))continue;
      entries.set([hit.x,hit.y,hit.z].join(','),hit);
    }
    const sounds=new Set<string>();
    for(const p of entries.values()){
      if(this.readSupport(p.x,p.y,p.z)?.target===p.target)this.breakOnce(p,fx,sounds);
    }
  };

  /** Read the logical owner, even for an air cell at the far end of a
   * branch. A real terrain block in an older save takes priority. */
  private readonly readSupport: SupportLookup = (x,y,z) => {
    const { store, blockTable } = this.options;
    const id = store.getBlock(x,y,z);
    if (id === 0 || id === 255 || blockTable.isFluid(id)) {
      return this.partAtCell.at(x,y,z) ?? null;
    }
    const target = blockTable.get(id);
    return target ? {x,y,z,dir:0,target} : null;
  };

  /** One logical edit for the world, collider, renderer, room and save.
   * A submerged anchor never consumes the water/swamp byte underneath. */
  private removeObject(hit: SupportCell, replacement?: number): void {
    const {x,y,z,dir,target} = hit;
    const {store,blockTable,journal,manager} = this.options;
    const key = [x,y,z].join(',');
    const raw = store.getBlock(x,y,z);
    const after = blockTable.isFluid(raw) ? raw : replacement ? 255 : 0;
    if ('key' in target) {
      const stored=this.storage.get(key);
      if(stored){
        this.inventory.addDrops(this.stacks(stored));
        this.storage.delete(key);
      }
      this.partAtCell.remove(key);
      this.doors.delete(key);
      this.locks.delete(key);
      this.switchLocks.delete(key);
      if (this.lastPlate===key) this.lastPlate='';
      store.parts.remove(x,y,z);
      const index = this.placedPartTuples.findIndex(([,a,b,c]) => a===x && b===y && c===z);
      if (index < 0) this.harvested.add(key);
      else this.placedPartTuples.splice(index,1);
      const door = this.rawDoors.findIndex(d => d.x===x && d.y===y && d.z===z);
      if (door >= 0) this.rawDoors.splice(door,1);
      this.bgRenderer?.removeAt(key);
    }
    this.damage.delete(key);
    if (raw !== after) store.setBlock(x,y,z,after);
    journal.record(x,y,z,after);
    manager.invalidateBlock(x,y,z);
    if (replacement) {
      this.placedPartTuples.push([replacement,x,y,z,dir]);
      this.registerPart(replacement,x,y,z,dir);
      void this.bgRenderer?.place(replacement,x,y,z,dir,true);
    }
    this.roomDirty = true;
  }

  /** Resolve the same anchor, tool, damage gate and drop branch for the HUD
   * and for the actual click. Multi-cell parts have a single damage pool. */
  private inspectMining(at:CameraPoint|null=this.hover,fx?:Contact) {
    if (!at) return null;
    const { rules, blockTable, items, protectedRegion } = this.options;
    const hit = this.readSupport(at.x,at.y,at.z);
    if (!hit || !this.voxels.isLoaded(hit.x, hit.y, hit.z)) return null;
    const key = [hit.x,hit.y,hit.z].join(',');
    const {target} = hit;
    const block = 'id' in target ? target : undefined;
    const part = 'key' in target ? target : undefined;
    const tool = miningTool(rules, items.get(this.inventory.equippedToolId)?.weapon);
    if(fx?.kind==='terrain'){
      tool.damageId=fx.damage;
      tool.power=Math.trunc(tool.power*fx.percent/100);
    }
    const step = planMiningHit(target, this.damage.get(key) ?? 0, rules, tool,
      isProtectedCell(protectedRegion, hit));
    const drops = !step.ok ? [] : part ? miningDrops(part, tool)
      : dropsForBlock(blockTable, block!.id, item => items.has(item), tool);
    const label = block?.itemId && items.has(block.itemId) ? items.name(block.itemId)
      : part ? items.partName(part.key) || part.name : target.name;
    return { hit, key, block, part, target, tool, step, drops, label };
  }

  private breakOnce(at:CameraPoint,fx:Contact,sounds?:Set<string>): void {
    const mining = this.inspectMining(at,fx);
    if (!mining) return this.toast('请靠近要采集的物品');
    const { items, audio, protectedRegion } = this.options;
    const { hit, key, step, label, tool } = mining;
    if(mining.part && [113,215,256,281].includes(mining.part.key) && this.chest(hit)?.pending)
      return this.toast('请先用 E 打开宝箱','warn');
    const cue=impactCue(hit.target,tool,step);
    const impact=cue && !sounds?.has(cue) ? audio?.playSe(cue,{volume:!step.ok ? .55 : step.broken ? .9 : .75}) : undefined;
    if(cue)sounds?.add(cue);
    if (!step.ok) {
      this.toast(label + '　' + step.reason, 'warn');
      return;
    }
    if (!step.broken) {
      this.damage.set(key, step.damageAfter);
      this.toast(label + '　剩余耐久 ' + ((step.hp ?? 0) - step.damageAfter) + ' / ' + step.hp);
      return;
    }
    const drops = [...mining.drops];
    const children = breakDependents(hit.target,hit,hit.dir,this.readSupport);
    this.removeObject(hit,step.replacementPart);
    for (const child of children) {
      if (!this.voxels.isLoaded(child.x,child.y,child.z) || isProtectedCell(protectedRegion,child)) continue;
      this.removeObject(child);
      const dependent=dependentBreakCue(child.target,tool);
      if (dependent) void audio?.playSe(dependent,{volume:.9});
      drops.push(...miningDrops(child.target,tool));
    }
    if (!drops.length) return this.toast('已拆除' + label + '，未获得物品');
    this.inventory.addDrops(drops);
    if(!sounds?.has('pickup'))void this.pickupFeedback(impact);
    sounds?.add('pickup');
    this.toast('采集了' + drops.map(d => items.name(d.item) + ' ×' + d.count).join('、'), 'good');
    this.afterInventoryChange();
  }

  private placementError(text:string,cue:string=placementErrorCue):void {
    void this.options.audio?.playSe(cue);
    this.toast(text,'warn');
  }

  private tillSoil():void{
    const {store,manager,journal,audio,protectedRegion,levelName}=this.options;
    const cell=this.hover;
    if(!cell||cell.ny!==1)return this.placementError('瞄准脚边的土壤表面再犁田');
    const {x,y,z}=cell;
    const atTown=levelName===this.chapterDefinition?.townLevel||
      (this.options.chapter===4&&this.activeSite?.id===601);
    const previousBlock=store.getBlock(x,y,z);
    if(!canTill(previousBlock,atTown))return this.placementError(atTown?'这块地不能犁田':'请在据点内犁田');
    if(!this.voxels.isLoaded(x,y,z)||isProtectedCell(protectedRegion,cell)||
       this.partAtCell.at(x,y+1,z)||store.getBlock(x,y+1,z)||!store.setBlock(x,y,z,5))
      return this.placementError('这里无法犁田');
    journal.record(x,y,z,5);
    manager.invalidateBlock(x,y,z);
    this.damage.delete([x,y,z].join(','));
    this.roomDirty=true;
    this.heroAction('place');
    void audio?.playSe('se_locate_grass');
    this.saveNow('auto');
  }

  private holyWaterSpread(): void {
    const { store, manager, journal, audio, player, protectedRegion, blockTable } = this.options;
    if (!this.inventory.remove(9, 1)) return this.placementError('圣水不足');
    const px = Math.floor(player.position.x), py = Math.floor(player.position.y), pz = Math.floor(player.position.z);
    // CollisionShapeAsset 245 (ActionEffect 74 聖水) params 8 / 360° / 3.55:
    // radius 3.55 is the authored cylinder radius; the exact shape-type
    // decoding is A−, so the vertical band stays at ±2.
    const radius = 3.55, vertical = 2;
    let changed = 0;
    for (let x = px - Math.ceil(radius); x <= px + Math.ceil(radius); x++)
      for (let z = pz - Math.ceil(radius); z <= pz + Math.ceil(radius); z++) {
        if ((x - px) ** 2 + (z - pz) ** 2 > radius * radius) continue;
        for (let y = py - vertical; y <= py + vertical; y++) {
          const id = store.getBlock(x, y, z);
          if (!id) continue;
          if (!this.voxels.isLoaded(x, y, z) || isProtectedCell(protectedRegion, { x, y, z })) continue;
          const def = blockTable.get(id);
          if (!def) continue;
          // HolyWaterEffect.ConvertObject 0x5C3FA0: index from ItemUse 9
          // _Params[0] (0), top column when the cell above is air/parts.
          const row: HolyWaterRow = { holyWaters: def.holyWater, holyWaterTops: def.holyWaterTop };
          const authored = holyWaterTarget(row, HOLY_WATER_CONVERT_INDEX,
            holyWaterTopExposed(store.getBlock(x, y + 1, z)));
          // A− adaptation retained from 5177168: authored rows have no index-0
          // target for swamp blocks 16/121, while chapter 2's poison swamp is
          // expected to be purified by せいすい. Keep the earlier 29 fallback
          // only for those two poison ids; everything else is GOP-authored.
          const next = authored ?? (isPoisonBlock(id) ? 29 : undefined);
          if (next === undefined || next === id) continue;
          if (!store.setBlock(x, y, z, next)) continue;
          journal.record(x, y, z, next);
          manager.invalidateBlock(x, y, z);
          this.damage.delete([x, y, z].join(','));
          changed++;
        }
      }
    this.roomDirty = true;
    this.heroAction('place');
    void audio?.playSe('se_locate_grass');
    this.saveNow('auto');
    this.toast(changed ? '圣水净化　' + changed + ' 格' : '附近没有可净化的灰土', changed ? 'good' : 'warn');
  }

  private placeOnce(): void {
    const selected=this.inventory.selectedSlot?.item;
    if(!this.tutorial && selected===29)return this.tillSoil();
    if(!this.tutorial && selected===37)return this.rainbowWarp();
    if(!this.tutorial && selected && MEALS.has(selected))return this.eat(selected);
    if(!this.tutorial && (selected===31||selected===32))return this.waterAction(selected);
    if (!this.tutorial && (selected===1 || selected===2 || selected===13)) return this.recoverHealth(selected);
    if (!this.tutorial && (selected===6 || selected===7)) return this.curePoison(selected);
    if (!this.tutorial && selected===9) return this.holyWaterSpread();
    // ItemUse 703 triggers the pedestal. Part 205 is a handheld model.
    if (this.inventory.selectedSlot?.item===BANNER_ITEM) return this.raiseBanner();
    const hit = this.buildHover ?? this.resolveBuildHover(this.options.player.cameraPosition(this.buildEye, 1));
    if (!hit) return this.placementError('请先对准附近的地面或墙壁');
    const slot = this.inventory.selectedSlot;
    if (!slot) return this.placementError('请先选择要放置的物品');
    const {items, bgParts, player} = this.options;
    const item = slot.item;
    const blockId = items.blockOf(item);
    const part = !blockId ? bgParts.get(items.get(item)?.bgPart ?? 0) : undefined;
    if (!part && !blockId) return this.placementError(items.name(item)+'无法放置',itemUseErrorCue);

    const dir = bgPartDirForYaw(player.yaw);
    const plan = this.planPlacement(hit,blockId,part,dir);
    if (!plan.ok) return this.placementError(plan.reason);
    const {anchor} = plan;
    if (part) {
      const renderer = this.bgRenderer;
      if (!renderer) return this.placementError('物件模型未就绪');
      const key = [anchor.x,anchor.y,anchor.z].join(',');
      if (this.pendingParts.has(key)) return;
      this.pendingParts.add(key);
      // No world, inventory or journal edits while loading. Recheck the
      // target, supports and player after the model is ready.
      void renderer.prepare(part.key).then(ready => {
        if (this.menuOpen || renderer !== this.bgRenderer || this.inventory.selectedSlot?.item !== item) return;
        if (!ready) return this.placementError('模型加载失败，已保留物品');
        const current = this.buildHover;
        if (bgPartDirForYaw(player.yaw) !== dir) return this.placementError('放置方向已改变，请重新瞄准');
        if (!current || current.x!==hit.x || current.y!==hit.y || current.z!==hit.z ||
            current.nx!==hit.nx || current.ny!==hit.ny || current.nz!==hit.nz) {
          return this.placementError('放置位置已改变，请重新瞄准');
        }
        const next = this.planPlacement(current,0,part,dir);
        if (!next.ok) return this.placementError(next.reason);
        if (next.anchor.x!==anchor.x || next.anchor.y!==anchor.y || next.anchor.z!==anchor.z) {
          return this.placementError('放置位置已改变，请重新瞄准');
        }
        this.commitPlacement(item,0,part,dir,next);
      }).finally(() => this.pendingParts.delete(key));
    } else this.commitPlacement(item,blockId,undefined,0,plan);
  }

  /** One read-only preflight feeds both the ghost and the committing action. */
  private planPlacement(hit: VoxelHit, blockId:number, part:BgPartDefinition | undefined, dir:number):
    {ok:true;anchor:BgPartCellCoord;clear:Set<Occupant>;snow:BgPartCellCoord[]} |
    {ok:false;anchor:BgPartCellCoord;reason:string} {
    const {store, blockTable, config, player, protectedRegion} = this.options;
    const soft = part && partShape(part.key)?.key === 0;
    const touched = this.partAtCell.at(hit.x,hit.y,hit.z);
    // A synthetic cavity's preceding cell is not an actual hit surface.
    const replaceHere = hit===this.hover && !soft &&
      (touched ? canOverwrite(touched) : store.getBlock(hit.x,hit.y,hit.z) === 18);
    const face = replaceHere ? {...hit,nx:0,ny:0,nz:0} : hit;
    const anchor = {x:face.x+face.nx,y:face.y+face.ny,z:face.z+face.nz};
    const fail = (reason:string) => ({ok:false as const,anchor,reason});
    if (hit.distance > BUILD_REACH) return fail('请先对准附近的地面或墙壁');
    if (part && !this.bgRenderer) return fail('物件模型未就绪');
    if (!freeCraftAllows(this.options.chapter, this.activeSite?.bounds, [anchor])) return fail('建筑区域外');
    const {x,y,z} = anchor;
    const cells = part ? bgPartFootprint(anchor,part.cell,dir).cells : [anchor];
    const clear = new Set<Occupant>();
    const snow: BgPartCellCoord[] = [];
    // World.CanMountBlockParts (0x7AEE10) applies to the entire rotated
    // range. No collisions on a new part also means no overwrite privilege.
    for (const c of cells) {
      if (!this.voxels.isLoaded(c.x,c.y,c.z)) return fail('放置范围超出已加载区域');
      if (isProtectedCell(protectedRegion,c)) return fail('保护区域，无法放置');
      const id = store.getBlock(c.x,c.y,c.z);
      const occupants = this.partAtCell.allAt(c.x,c.y,c.z);
      for (const p of occupants) {
        if (soft || !canOverwrite(p) || isProtectedCell(protectedRegion,p) || !this.voxels.isLoaded(p.x,p.y,p.z)) {
          return fail('这里已有其他物件');
        }
        clear.add(p);
      }
      if (id===18 && !soft && blockId!==18) snow.push(c);
      else if (id && !(id===255 && occupants.length)) return fail('这里没有足够的空间');
    }
    if (!freeCraftAllows(this.options.chapter, this.activeSite?.bounds, cells)) return fail('建筑区域外');
    const read:SupportLookup = (a,b,c) => {
      const owner = this.partAtCell.at(a,b,c);
      return owner && clear.has(owner) ? null : this.readSupport(a,b,c);
    };
    if (part) {
      const reason = supportError(part,anchor,dir,read);
      if (reason) return fail(reason);
      const body = createPartCollider(part.key,x,y,z,dir,true);
      if (body && intersectsPartBody(body,player.position,config.playerWidth/2,config.playerHeight)) {
        return fail('请先离开放置位置');
      }
    } else {
      const check = planPlace(blockTable,face,blockId,read);
      if (!check.ok) return fail(check.reason);
      if (intersectsPlayer(player,config,x,y,z)) return fail('请先离开放置位置');
    }
    return {ok:true,anchor,clear,snow};
  }

  private commitPlacement(item:number, blockId:number, part:BgPartDefinition | undefined,
    dir:number, plan:{anchor:BgPartCellCoord;clear:Set<Occupant>;snow:BgPartCellCoord[]}): void {
    const {store, blockTable, items, manager, journal} = this.options;
    const {anchor,clear,snow} = plan;
    const {x,y,z} = anchor;
    if (!this.inventory.remove(item,1)) return this.placementError('物品数量不足');
    // All affected chunks are present and every condition has passed.
    for (const p of clear) this.removeObject(p);
    for (const c of snow) {
      store.setBlock(c.x,c.y,c.z,0);
      journal.record(c.x,c.y,c.z,0);
      this.damage.delete([c.x,c.y,c.z].join(','));
      manager.invalidateBlock(c.x,c.y,c.z);
    }
    const previousBlock=store.getBlock(x,y,z);
    const raw = part ? 255 : blockId;
    if (!store.setBlock(x,y,z,raw)) {
      this.inventory.add(item,1);
      return this.placementError('无法修改这格');
    }
    journal.record(x,y,z,raw);
    manager.invalidateBlock(x,y,z);
    if (part) {
      this.placedPartTuples.push([part.key,x,y,z,dir]);
      this.registerPart(part.key,x,y,z,dir);
      void this.bgRenderer?.place(part.key,x,y,z,dir,true);
    }
    this.heroAction('place');
    this.roomDirty = true;
    const correct = this.checkTownRepair(anchor);
    this.afterInventoryChange();
    if (part) this.refreshQuests();
    const cue=placementCue(part ?? blockTable.get(blockId),{previousBlock, resultBlock:raw,y,correct});
    if(cue) void this.options.audio?.playSe(cue,{volume:.9});
    this.options.input.rumble(correct ? 'medium' : 'light');
    this.toast('放置了'+items.name(item),'good');
  }

  private maxHealth():number {
    const base=this.stage && this.stage.hp>0 ? this.stage.hp : 50;
    const seeds=[...this.claimed].filter(key=>key.startsWith('life-seed:')).length;
    return Math.max(1,base+this.inventory.equipmentBonus.hp+seeds*RECOVERY[13][1]);
  }

  private recoverHealth(item:1|2|13):void {
    if (item!==13 && this.playerHp>=this.playerMaxHp) return this.toast('生命值已满');
    if (!this.inventory.remove(item,1)) return this.toast('没有可用的药品','warn');
    if (item===13) {
      const count=[...this.claimed].filter(key=>key.startsWith('life-seed:')).length;
      this.claimed.add('life-seed:'+(count+1));
    }
    this.afterInventoryChange();
    this.playerHp=item===13 ? this.playerMaxHp : Math.min(this.playerMaxHp,this.playerHp+RECOVERY[item][0]);
    this.options.hud.setPlayerHp(this.playerHp,this.playerMaxHp);
    void this.options.audio?.playSe(item===1?'se_hoimi1':'se_behoimi1');
    this.toast(this.options.items.name(item)+'　HP '+this.playerHp+'/'+this.playerMaxHp,'good');
    if (item===13) this.saveNow('auto');
  }

  private onPlayerHit(attack:number,monster:MonsterEntity):void {
    if (this.hurtTimer>0 || this.playerHp<=0) return;
    const defence=(this.stage?.defence ?? 2)+this.inventory.equipmentBonus.defence;
    const damage=normalDamage(attack,defence+this.survival.bonus('defence',defence));
    if (!damage) return;
    this.hurtTimer=PLAYER_IFRAMES;
    const strike=this.strikes.current;
    if(!strike||strike.time>=strike.action.armor){
      if(this.strikes.busy)this.cancelStrike();
      this.heroAction('hurt');
    }
    this.playerHp=Math.max(0,this.playerHp-damage);
    this.options.input.rumble('strong');
    const {hud,player,manager,chapterMap}=this.options;
    hud.setPlayerHp(this.playerHp,this.playerMaxHp);
    hud.toast((monster.definition.name.zh ?? monster.name)+' 击中你　−'+damage,'warn');
    if (this.playerHp>0) return;
    const failed=this.battling;
    const town=this.defence && defenceLevel(this.defence.wave,this.chapterDefinition?.townLevel ?? '',chapterMap ? this.stage : null);
    const site=town ? chapterMap?.site(town) : this.safeSite;
    const spawn=site?.level===TUTORIAL_LEVEL&&!this.tutorial?site.surface:site?.spawn ?? this.options.spawnPoint;
    this.clearBattle();
    this.cancelStrike(true);
    manager.warmup(spawn.x,spawn.z,100);
    player.teleport(spawn.x,spawn.y,spawn.z);
    this.playerHp=this.playerMaxHp;
    this.poison?.cure();
    this.poison=null;
    hud.setPlayerHp(this.playerHp,this.playerMaxHp);
    if (chapterMap) this.syncRegion(true);
    this.refreshQuests();
    this.saveNow('auto');
    this.toast(failed?'战斗失败　已恢复生命，'+this.press('journey')+'从头重试本场':'已回到安全地点，生命值已恢复','warn');
  }

  private resolveBuildHover(eye: Vector3): VoxelHit | null {
    const real = this.hover;
    const {config,items,bgParts,store} = this.options;
    const item = this.inventory.selectedSlot?.item;
    const part = item === undefined || items.blockOf(item) ? undefined : bgParts.get(items.get(item)?.bgPart ?? 0);
    if (real && real.distance <= BUILD_REACH && (!part || partShape(part.key)?.key !== 0)) {
      const owner = this.partAtCell.at(real.x,real.y,real.z);
      // A directly aimed replacement surface is more intentional than a
      // preceding recess candidate, including if the voxel is powder snow.
      if (owner ? canOverwrite(owner) : store.getBlock(real.x,real.y,real.z) === 18) return real;
    }
    const reach = Math.min(config.reach, BUILD_REACH, real?.distance ?? Infinity);
    const snapped = snapPlacement(eye, this.direction, reach, this.snapWorld());
    // A physical target (including thin BGPart colliders) occludes a cavity
    // behind it. Fallback uses that physical face, not the coarse scan face.
    if (snapped?.kind === 'hole' && (!real || snapped.distance < real.distance)) return snapped;
    return real && real.distance <= BUILD_REACH ? real : null;
  }

  private paintHighlight(enemy:boolean): void {
    if (!this.menuOpen && enemy && this.hover) {
      const {x,y,z} = this.hover;
      const block = this.options.store.getBlock(x,y,z);
      if (block !== 0 && block !== 255) this.ghost.show(x,y,z,'break');
      else this.ghost.hide();
      return;
    }
    const hit = this.buildHover;
    const item = this.inventory.selectedSlot?.item;
    if (this.menuOpen || !hit || item === undefined) {
      this.ghost.hide();
      return;
    }
    const {items,bgParts,player} = this.options;
    const blockId = items.blockOf(item);
    const part = !blockId ? bgParts.get(items.get(item)?.bgPart ?? 0) : undefined;
    const plan = this.planPlacement(hit,blockId,part,bgPartDirForYaw(player.yaw));
    const {x,y,z} = plan.anchor;
    this.ghost.show(x,y,z,plan.ok ? 'valid' : 'invalid');
  }

  /** Ghost classification of whatever sits in the selected hotbar slot. */
  private placeableGhostState(): 'placeable' | 'consumable' | 'tool' | 'empty' {
    const { items, bgParts } = this.options;
    const slot = this.inventory.selectedSlot;
    if (!slot) return 'empty';
    const item = slot.item;
    const blockId = items.blockOf(item);
    const part = !blockId ? bgParts.get(items.get(item)?.bgPart ?? 0) : undefined;
    const definition = items.get(item);
    const useId = definition?.use ?? 0;
    // Consumables act on the world (eat / heal / holy water / feather / bomb …)
    // and never show a placement ghost. Mealis, potions and the holy-water
    // spray are all driven by the `place()` item-use branch, so anything with a
    // non-zero ItemUse that is not a block/part counts as consumable here.
    const isConsumable = !blockId && !part && (useId !== 0 || MEALS.has(item)
      || item === 1 || item === 2 || item === 13 || item === 6 || item === 7 || item === 9);
    return ghostStateFor(blockId !== 0, part !== undefined, isConsumable, true);
  }

  /** Snap-world view used by both the ghost preview and the placement ray. */
  private snapWorld(): {
    isSolid: (x: number, y: number, z: number) => boolean;
    isOccupied: (x: number, y: number, z: number) => boolean;
    isPlayerCell: (x: number, y: number, z: number) => boolean;
  } {
    const { store } = this.options;
    return {
      isSolid: (x, y, z) => {
        const id = store.getBlock(x, y, z);
        return id !== 0 && id !== 255;
      },
      isOccupied: (x, y, z) => !!this.partAtCell.at(x, y, z),
      isPlayerCell: (x, y, z) => this.playerCell(x, y, z),
    };
  }

  /** True when the cell overlaps the player's body (never a placement target). */
  private playerCell(x: number, y: number, z: number): boolean {
    const p = this.options.player.position;
    const px = Math.floor(p.x);
    const py = Math.floor(p.y);
    const pz = Math.floor(p.z);
    return x === px && z === pz && (y === py || y === py + 1);
  }

  private refreshTargetLine(monster?:MonsterEntity): void {
    const { items, hud, player } = this.options;
    if (hud.isMenuOpen) return;
    if (this.battling) {
      const boss=this.boss;
      const target=this.cast?.monsters.find(m=>m.alive && m.event==='boss' && m.monsterId===boss?.head);
      const hp=target ? (target.definition.name.zh??target.name)+' '+target.hp+'/'+target.maxHp+'　' : '';
      const phase=boss ? boss.hint : this.defence!.status;
      const action=this.charge>0 ? '蓄力 '+Math.floor(100*this.charge/CHARGE_SECONDS)+'%' :
        this.gadgetCooldown>0 ? '冷却 '+this.gadgetCooldown.toFixed(1) : '按住 '+H('gadget');
      hud.setTarget(hp+phase+'\n'+action+'　'+H('heal')+' ×'+(this.inventory.count(1)+this.inventory.count(2))+'　'+H('retreat'));
      return;
    }
    if(this.charge>=RULE[117]/100){
      const ready=this.charge>=CHARGE_SECONDS;
      return hud.setTarget(ready&&this.holdingCharge?'蓄力完成　'+(HB('attack')?'松开'+HB('attack'):'松手')+'发动':'蓄力　'+Math.floor(100*this.charge/CHARGE_SECONDS)+'%');
    }
    if (monster?.alive) {
      hud.setTarget(`${monster.definition.name.zh ?? monster.name}　HP ${Math.max(0, monster.hp)}/${monster.maxHp}`);
      return;
    }
    if (this.hover === null) {
      hud.setTarget('');
      return;
    }
    if(this.needsBanner && this.bannerTarget())return hud.setTarget('据点台座　希望旗帜 ×1');
    const passage=this.tutorialPassage();
    if (passage && !passage.open && this.partAtCell.at(this.hover.x,this.hover.y,this.hover.z)===passage.owner)
      return hud.setTarget('牢门　向前走或'+this.press('interact')+'开门');
    const mining = this.inspectMining();
    if (!mining) return hud.setTarget('');
    const { label, step, target, drops, tool, hit } = mining;
    if (!step.ok) return hud.setTarget(label + '　' + step.reason);
    const upgrade = target.mining?.levelDrop;
    const empty = upgrade && tool.level < upgrade[0] ? '采集需等级 ' + upgrade[0] : '无掉落';
    const display = targetStock(label, drops, id => items.name(id), id => this.inventory.count(id),
      step.damageBefore, step.hp, empty,
      id => this.tutorial ? tutorialNeed(this.tutorial,id) : this.trackedNeeds.get(id));
    const level=this.attackLevel();
    const hint=this.tutorial||player.allowFlight||navigator.maxTouchPoints>0?''
      :level<0?'　'+HL('digDown'):level>0?'　'+HL('digUp'):this.hover.y<Math.floor(player.position.y)?'　'+H('digDown')+' · '+H('precise'):'　'+H('precise');
    hud.setTarget((player.allowFlight ? display.replaceAll('\n',' · ') : display)
      + (player.allowFlight ? ' @ ' + [hit.x,hit.y,hit.z].join(',') + '　工具等级 ' + tool.level : hint));
  }

  /** SwitchGimmick.PushSwitch/Update (0x6B1090, 0x6B1280). Pressing
   * triggers the effect once. Release never flips the lights a second time. */
  private pressSwitch(p:Occupant):void {
    if (!this.bgRenderer || this.switchLocks.has(p.key)) return;
    const id = p.target.key;
    this.switchLocks.set(p.key,id===171 ? 3.03 : 3.07);
    this.bgRenderer.toggleBySwitch(p,id);
    void this.options.audio?.playSe('se_switch');
  }

  private updateSwitches(dt:number):void {
    for (const [key,seconds] of this.switchLocks) {
      if (seconds<=dt) this.switchLocks.delete(key);
      else this.switchLocks.set(key,seconds-dt);
    }
    const {player} = this.options;
    const {x,y,z} = player.position;
    const p = player.grounded && player.mode==='walk'
      ? this.partAtCell.at(Math.floor(x),Math.floor(y-1e-5),Math.floor(z)) : undefined;
    const key = p?.target.key===171 ? p.key : '';
    if (key && key!==this.lastPlate && p) this.pressSwitch(p);
    this.lastPlate=key;
  }

  private get isFirstTown(): boolean {
    return this.options.chapter===1 && this.options.levelName===TOWN_ONE;
  }

  private get bannerRaised(): boolean {
    return bannerSet(this.claimed,this.questPhases);
  }

  private bannerTarget(): number {
    if (!this.isFirstTown) return 0;
    // A ray can already touch the near edge from below the ledge. Wait
    // until releasing W leaves the player in reach of the actual pedestal.
    const actor=this.options.player;
    if(!actor.grounded || !inRange(actor.position,this.pillarPosition(),TALK_RANGE)) return 0;
    const h=this.hover;
    if (h && h.distance<=TALK_RANGE && this.partAtCell.at(h.x,h.y,h.z)?.target.key===BANNER_BASE) {
      return BANNER_BASE;
    }
    // The ray starts inside the 3×4×3 trigger while standing on the plinth.
    const {x,y,z}=this.options.player.position;
    return this.partAtCell.at(Math.floor(x),Math.floor(y+.1),Math.floor(z))?.target.key===BANNER_BASE
      ? BANNER_BASE : 0;
  }

  private raiseBanner(): void {
    if (this.bannerRaised) return this.toast('据点已建立');
    const part=this.bannerTarget();
    if (!part) return this.placementError('请靠近据点中央的台座，瞄准后插旗');
    if (!plantBanner(this.options.levelName,part,this.inventory,this.claimed,this.questPhases)) {
      return this.placementError('需要希望旗帜，请先完成出洞教学',itemUseErrorCue);
    }
    this.claimed.add(TOWN_PENDING);
    this.heroAction('place');
    this.afterInventoryChange();
    this.saveNow('auto');
    this.startTownCeremony();
  }

  /** On Web, the two local dioramas are loaded separately. Keep the map
   * hand-off available after reload until the player has used the banner. */
  private get outsideRoute():boolean {
    return !this.options.chapterMap && this.options.levelName===TUTORIAL_LEVEL && !this.tutorial &&
      !!this.inventory.count(BANNER_ITEM) && !this.bannerRaised && !!this.options.onChapterAdvance;
  }

  private get needsBanner():boolean {
    return this.isFirstTown && !this.bannerRaised && this.inventory.count(BANNER_ITEM)>0;
  }

  private get townReady():boolean {
    return !this.isFirstTown || (this.bannerRaised && !this.claimed.has(TOWN_PENDING));
  }

  private startTownCeremony():void {
    const {hud,input,items,audio,player}=this.options;
    const bgMarkers=this.localMarkers;
    const anchor=bgMarkers.find(m=>m.kind==='bgpart' && m.id===BANNER_BASE);
    if(!anchor || this.townCeremony) return;
    const centre=this.pillarPosition();
    hud.setPrompt(this.promptText='');
    this.ghost.hide();
    hud.setTarget('');
    this.fx?.hideLightPillar();
    this.showCinematicBars(true);
    this.cinematic?.setSkip(()=>{input.pointer.resumeAfterDialogue();this.skipScene();});
    const zh=items.locale==='zh';
    this.townCeremony=new TownCeremony({
      onCamera:()=>{
        const start=this.options.cameraEye?.() ?? this.playerEyePose();
        const look={x:player.position.x,y:player.position.y+this.options.config.eyeHeight,z:player.position.z};
        this.townCamera={start,look,anchor,seconds:0,last:start};
      },
      onEffect:id=>{
        if(id===53)this.fx?.lightPillar(centre.x,centre.y,centre.z);
        this.fx?.vfx(id,centre.x,centre.y,centre.z);
      },
      onSe:(_,cue)=>{void audio?.playSe(cue);},
      onFade:(out,ms,color)=>this.startFade(out,ms,color),
      onFounded:()=>{
        this.fx?.hideLightPillar();
        this.fx?.clearTownEffects();
        this.claimed.delete(TOWN_PENDING);
        this.claimed.add(TOWN_FOUNDED);
        this.bgRenderer?.setFlagRaised(true);
        this.restoreStageBgm();
        this.saveNow('auto');
      },
      onLine:(line,index,total)=>this.showSceneLine(line,index,total),
      onCameraEnd:()=>{this.townCamera=null;},
      onDone:()=>{
        this.townCeremony=null;
        this.cinematic?.setSkip(null);
        this.showCinematicBars(false);
        hud.hideDialogue();
        this.claimed.delete(TOWN_FOUNDED);
        this.saveNow('auto');
        void this.finishTownCeremony();
      },
    },zh);
    this.townCeremony.start(this.claimed.has(TOWN_FOUNDED)?'founded':'pending');
  }

  private sampleTownView(ahead:number) {
    const c=this.townCamera;
    if(!c) return null;
    const {store,blockTable,config}=this.options;
    return sampleTownCamera(c.start,c.look,c.anchor,c.seconds+ahead,config.camera.fov,{
      lastEye:c.last,
      blocked:(eye,_end,radius)=>{
        for(let x=Math.floor(eye.x-radius);x<=Math.floor(eye.x+radius);++x)
          for(let z=Math.floor(eye.z-radius);z<=Math.floor(eye.z+radius);++z)
            for(let y=Math.floor(eye.y-radius);y<=Math.floor(eye.y+radius);++y)
              if(store.isSolidAt(x,y,z,blockTable))return true;
        return false;
      },
    });
  }

  private async finishTownCeremony(): Promise<void> {
    const cast=this.cast;
    const base=this.localMarkers.find(m=>m.kind==='bgpart' && m.id===BANNER_BASE);
    if (!this.isFirstTown || !this.bannerRaised || !cast || !base) return;
    const zh=this.options.items.locale==='zh';
    const npc=await cast.showPippa(base,zh,this.options.player.position)
      .catch(error=>{console.warn('[town] Pippa unavailable',error);return null;});
    if (this.cast!==cast) return;
    if (!npc) {
      this.claimed.delete(PIPPA_ARRIVAL);
      this.refreshQuests();
      this.toast('匹玲暂时无法显示，可'+this.press('quests')+'查看委托','warn');
      return;
    }
    this.chapterOwnerPlaced=true;
    if (this.claimed.has(PIPPA_ARRIVAL) && !this.dialogue) {
      this.dialogue={npc,lines:pippaLines(zh),index:0,action:null};
      this.refreshDialogueView();
    }
    this.refreshQuests();
  }

  /** An aimed object takes priority over a nearby NPC. Tutorial prompts
   * retain control until the scripted interaction has completed. */
  private aimedInteraction() {
    if(this.fishing)return {prompt:this.fishing.wait>0?'鱼线已抛出　等待咬钩 · '+this.press('interact')+'收竿':'咬钩了！　'+this.press('interact')+'拉起鱼竿',use:()=>this.reel()};
    if (this.outsideRoute) return {
      prompt:this.press('interact')+'　带着希望旗帜前往麦尔基德据点',
      use:()=>{if(this.saveNow('manual'))this.options.onChapterAdvance?.(1,TOWN_ONE);},
    };
    if (this.needsBanner && this.bannerTarget()) {
      return {prompt:this.press('interact')+'　插下希望旗帜', use:()=>this.raiseBanner()};
    }
    const h = this.hover;
    if (!h || h.distance>TALK_RANGE) return null;
    const p = this.partAtCell.at(h.x,h.y,h.z);
    if (!p) return null;
    const {roomParts,recipes,items} = this.options;
    const kind = roomParts.get(p.target.key)?.kind;
    const id=p.target.key;
    // Chapter 3 gimmicks (items 1369 cannon, 1387/1388 carts).
    if(id===169)return {prompt:this.press('interact')+'　点火开炮',use:()=>this.fireCannon(p)};
    if(id===187||id===188)return {prompt:this.ride?this.press('interact')+'　下车':this.press('interact')+'　乘坐矿车',use:()=>this.toggleRide(p)};
    if([113,215,256,281].includes(id)){
      const chest=this.chest(p);
      if(chest)return {prompt:chest.rewards.length?this.press('interact')+'　打开宝箱':chest.pending?'宝箱尚未解锁':'宝箱已开启',use:()=>this.openChest(p)};
    }
    if([179,180,181,210].includes(id))return {prompt:this.press('interact')+'　存取物品',use:()=>this.openStorage(id===210?p.key:'town')};
    if([97,98,99,232].includes(id))return {prompt:this.press('interact')+'　休息到天亮',use:()=>this.sleepAtBed()};
    const dest=this.gateDestination(id);
    if(dest)return {prompt:this.press('interact')+'　穿过旅行之门　'+this.placeName(dest),use:()=>void this.goToSite(dest,true)};
    if (kind===2) {
      const ids = roomParts.get(p.target.key)?.stationIds;
      const station = ids ? recipes.station(ids[this.craftStage()-1]) :
        recipes.stations.find(r => items.get(r.item)?.bgPart===p.target.key);
      if (station) return {prompt:this.press('interact')+'　制作 · '+items.name(station.item), use:() => this.options.hud.toggleCraft(true,station.id)};
    }
    const lock=this.lockFor(p);
    if (lock) {
      const item=doorKey(lock.target.key)!;
      return {prompt:this.press('interact')+'　开锁 · '+items.name(item,'zh')+' ×1', use:()=>this.unlock(lock)};
    }
    const door=this.doors.get(p.key);
    if (door && !door.open) return {prompt:this.press('interact')+'　开门', use:()=>this.moveDoor(p,true)};
    if (kind===18 && p.target.key===172) return {prompt:this.press('interact')+'　开关', use:() => this.pressSwitch(p)};
    if (kind===22) return {prompt:this.press('interact')+'　旅行', use:() => this.openJourney()};
    return null;
  }

  private refreshPrompt(): void {
    if (this.dialogue !== null) return;
    if (this.tutorial) return;
    const object = this.aimedInteraction();
    if (object) {
      if (object.prompt !== this.promptText) this.options.hud.setPrompt(this.promptText=object.prompt);
      return;
    }
    const npc = this.cast?.nearestNpc(
      { x: this.options.player.position.x, y: this.options.player.position.y, z: this.options.player.position.z },
      TALK_RANGE,
    );
    if (npc === undefined || npc === null) {
      if (this.isFirstTown && !this.bannerRaised && !this.inventory.count(BANNER_ITEM)) {
        const hint='请'+this.press('journey')+'返回出发地，完成出洞教学后领取希望旗帜';
        if(hint!==this.promptText)this.options.hud.setPrompt(this.promptText=hint);
        return;
      }
      if (this.needsBanner) {
        const {player,hud}=this.options;
        const hint='跟随光柱到台座插下希望旗帜　'+directionHint(player.position,player.yaw,this.pillarPosition());
        if (hint!==this.promptText) hud.setPrompt(this.promptText=hint);
        return;
      }
      const tool=this.inventory.selectedSlot?.item;
      if((tool===31||tool===32)&&this.waterNearby()){
        const hint=tool===31?this.press('interact')+'　用木桶取水':this.press('interact')+'　抛出鱼竿';
        if(this.promptText!==hint)this.options.hud.setPrompt(this.promptText=hint);
        return;
      }
      const {chapterMap,player}=this.options;
      const point=this.waypoint??(chapterMap && this.options.chapter===1 && !this.bannerRaised && this.inventory.count(BANNER_ITEM)
        ?chapterMap.site(TOWN_ONE):undefined);
      if(point && this.activeSite!==point){
        const hint=this.placeName(point)+'　'+directionHint(player.position,player.yaw,point.surface)+'　'+H('map');
        if(this.promptText!==hint)this.options.hud.setPrompt(this.promptText=hint);
        return;
      }
      if (this.promptText !== '') {
        this.promptText = '';
        this.options.hud.setPrompt('');
      }
      return;
    }
    const hint = this.questHintFor(npc);
    const text = /汎用座標/.test(npc.name) ? this.press('interact')+'　调查' : hint + this.press('interact')+'　交谈 · ' + npc.name;
    if (text !== this.promptText) {
      this.promptText = text;
      this.options.hud.setPrompt(text);
    }
  }

  private questHintFor(npc: NpcEntity): string {
    if(this.questRescueAt(npc))return '可以营救　';
    if (npc.townNpcKey === null) return '';
    for (const quest of this.options.quests.forOwnerInChapter(npc.townNpcKey, this.options.chapter)) {
      const phase = this.options.quests.phaseOf(quest, this.questPhases, this.questContext());
      if (phase === 'available') return '有新委托　';
      if (phase === 'ready') return '可交付委托　';
    }
    return '';
  }

  // -------------------------------------------------------------------------
  // Dialogue + quests
  // -------------------------------------------------------------------------

  private interact(): void {
    if (this.dialogue !== null) {
      this.advanceDialogue();
      return;
    }
    if (this.options.hud.isCraftOpen || this.options.hud.isQuestOpen) return;
    if (this.tutorial) {
      this.tutorialAction();
      return;
    }
    const object = this.aimedInteraction();
    if (object) return object.use();
    const tool=this.inventory.selectedSlot?.item;
    if((tool===31||tool===32)&&this.waterNearby())return this.waterAction(tool);
    const npc = this.cast?.nearestNpc(
      { x: this.options.player.position.x, y: this.options.player.position.y, z: this.options.player.position.z },
      TALK_RANGE,
    );
    if (npc === undefined || npc === null) {
      this.toast('请靠近要交谈的人', 'warn');
      return;
    }
    this.startDialogue(npc);
  }

  /** Stage 3F: incremented on every world direct-tap (QA assertion hook). */
  tapWorldCalls = 0;

  /** Stage 3F world direct-tap: a light tap casts a ray and runs the aimed use(). */
  tapWorld(x: number, y: number): void {
    if (this.menuOpen) return;
    this.tapWorldCalls++;
    const { player, config } = this.options;
    const saved = this.hover;
    const eye = player.cameraPosition(new Vector3(), 1);
    this.hover = raycastScene(this.partAtCell, eye,
      tapRayDirection(player.yaw, player.pitch, x, y, innerWidth, innerHeight, config.camera.fov),
      config.reach,
      (x1, y1, z1) => isTargetable(this.options.blockTable, this.voxels.getBlock(x1, y1, z1)),
      (pp) => this.doors.get(pp.key)?.open === true);
    const object = this.aimedInteraction();
    if (object) object.use();
    else {
      const npc = this.cast?.nearestNpc(
        { x: player.position.x, y: player.position.y, z: player.position.z },
        TALK_RANGE,
      );
      if (npc) this.startDialogue(npc);
    }
    this.hover = saved;
  }

  /** Stage 3F trigger capsules: 1-2 contextual capsules fed from aimedInteraction. */
  private syncTouchCapsules(): void {
    const capsules = this.options.touchCapsules;
    if (!capsules) return;
    if (this.menuOpen) { capsules.update([]); return; }
    const items: TouchCapsuleItem[] = [];
    const object = this.aimedInteraction();
    if (object) {
      items.push({ id: 'aim', text: object.prompt.replace(/^[^　]*　/, ''), run: () => object.use() });
    }
    const npc = this.cast?.nearestNpc(
      { x: this.options.player.position.x, y: this.options.player.position.y, z: this.options.player.position.z },
      TALK_RANGE,
    );
    if (npc && items.length < 2) {
      items.push({ id: 'talk:' + npc.name, text: '与' + npc.name + '交谈', icon: '💬', run: () => this.startDialogue(npc) });
    }
    capsules.update(items);
  }

  /**
   * Wave 9 dialogue resolution:
   *  1. a quest owner actor offers its chapter's ready/available/active quest
   *     (the begin/complete scene text is the line, as before);
   *  2. otherwise the actor_dialogue table supplies its lines (talk rows for
   *     the 16 authored owners, deterministic balloons for markers/dummies);
   *  3. actors.json talk sequences and finally the table's generic greeting
   *     guarantee that "no dialogue rows resolved" can never be printed.
   *
   * Tutorial affordance (documented): when the level places **no** owner of
   * this chapter (the tutorial level only has position markers), the nearest
   * marker acts as a quest board and offers the chapter's first available
   * quest. Levels with a placed owner keep the strict owner-only offer.
   */
  private startDialogue(npc: NpcEntity): void {
    const { quests, dialogue } = this.options;
    const rescue=this.questRescueAt(npc);
    if(rescue)return this.doQuestVisit(rescue.q,rescue.task);
    let lines: string[] = [];

    const ownerKey = npc.townNpcKey;
    if (ownerKey !== null) {
      const owned = quests.forOwnerInChapter(ownerKey, this.options.chapter);
      const ctx = this.questContext();
      const ready = owned.find((quest) => quests.phaseOf(quest, this.questPhases, ctx) === 'ready');
      const available = owned.find((quest) => quests.phaseOf(quest, this.questPhases, ctx) === 'available');
      const active = owned.find((quest) => quests.phaseOf(quest, this.questPhases, ctx) === 'active');
      if(ready)return this.startQuestDialogue(ready,'complete',npc);
      if(available)return this.startQuestDialogue(available,'begin',npc);
      if(active)return this.startQuestDialogue(active,'progress',npc);
    }

    const dialogueLines = dialogue?.lines(npc.actorId, 'en') ?? [];
    if (lines.length === 0) lines = dialogueLines;
    if (lines.length === 0) {
      for (const line of npc.idleLines) {
        const text = dialogueText(line, 'en');
        if (text !== null) lines.push(text);
      }
    }

    // Quest board stand-in for owner-less tutorial/dummy levels (see the
    // method doc above): only when no chapter owner is placed in the level.
    // It can both start and receive the turn-in so the tutorial chain is
    // playable end-to-end without inventing an NPC position.
    if (ownerKey === null && !this.chapterOwnerPlaced) {
      const ctx = this.questContext();
      const ready = this.chapterQuests().find((quest) =>
        quests.phaseOf(quest, this.questPhases, ctx) === 'ready');
      const offer = ready ?? this.chapterQuests().find((quest) =>
        quests.phaseOf(quest, this.questPhases, ctx) === 'available');
      if(offer)return this.startQuestDialogue(offer,ready?'complete':'begin',npc);
    }

    if (lines.length === 0 && !this.nonOwnerLogged.has(npc.actorId)) {
      this.nonOwnerLogged.add(npc.actorId);
      console.info(`[dialogue] actor ${npc.actorId} (${npc.label}) has no quest and no table lines; generic greeting used`);
    }
    if (lines.length === 0) {
      lines = [dialogue?.line(npc.actorId, 'en')
        ?? dialogueText(dialogue?.genericGreeting ?? null, 'en')
        ?? '你好！'];
    }

    this.dialogue = { npc, lines, index: 0, action:null };
    this.refreshDialogueView();
  }

  private startQuestDialogue(quest:QuestDefinition,phase:QuestChapterPhase,target?:NpcEntity):void {
    const {quests,hud}=this.options;
    if(this.dialogue||this.scenePlayer||this.townCeremony||this.chapterClear)return;
    if(quest.id===77)return this.startZombieEvent();
    const expected=phase==='begin'?'available':phase==='complete'?'ready':'active';
    if(quests.phaseOf(quest,this.questPhases,this.questContext())!==expected)return this.refreshQuests();
    if(hud.isQuestOpen)hud.toggleQuests(false);
    const npc=target??{name:quest.ownerName?.en??quest.ownerName?.ja??quests.name(quest),
      actorId:quest.owner,townNpcKey:quest.owner};
    const event=quest.events?.[phase];
    const lines=event?.pages.map(p=>p.text)??this.sceneLines(quest,phase)??this.fallbackLines(quest);
    const action=phase==='begin'?{label:'接取委托',run:()=>this.acceptQuest(quest)}
      :phase==='complete'?{label:'交付并领取报酬',run:()=>this.turnInQuest(quest)}:null;
    this.dialogue={npc,target,event,quest,lines,action,index:0};
    this.refreshDialogueView();
  }

  private sceneLines(quest: QuestDefinition, phase: 'begin' | 'progress' | 'complete'): string[] | null {
    const pages = quest.scenePages?.[phase]?.map(line => dialogueText(line, 'en')).filter((line): line is string => !!line);
    if (pages?.length) return pages;
    const scene = quest.scenes[phase];
    const text = dialogueText(scene, 'en');
    if (text !== null) return [text];
    const balloon = dialogueText(quest.balloon, 'en');
    if (balloon !== null) return [balloon];
    return null;
  }

  private fallbackLines(quest: QuestDefinition): string[] {
    return [this.options.quests.name(quest)];
  }

  private refreshDialogueView(): void {
    if (this.dialogue === null) return;
    const dialogue = this.dialogue;
    const index=dialogue.index;
    // Retained buttons and double clicks must never act on a later page.
    const current=()=>this.dialogue===dialogue&&dialogue.index===index;
    const page=dialogue.event?.pages[index];
    const choice=page?.choice;
    const owner=dialogue.quest?.owner??dialogue.npc.townNpcKey??dialogue.npc.actorId;
    const isLast = dialogue.index >= dialogue.lines.length - 1;
    dialogue.queue=page?new QuestSchedule(page.before,op=>this.questCue(dialogue,op)):undefined;
    dialogue.queue?.advance(0);
    const view: DialogueView = {
      speaker: dialogue.npc.name,
      sound:page?sceneSoundForLine(page.id,false,this.options.chapter,owner,cinematicChinese?'zh':'en')
        :dialogueSoundForActor(owner),
      delay:page?questDelay(page.before):0,
      onReveal:()=>{
        if(!current()||!page)return;
        dialogue.queue?.finish();
        if(page.gesture&&dialogue.target&&!page.off)this.startNpcGesture(dialogue.target,page.gesture);
      },
      onSound:cue=>this.options.audio?.playMessage(cue),
      text: dialogue.lines[dialogue.index] ?? '',
      index: dialogue.index + 1,
      total: dialogue.lines.length,
      actionLabel:choice?(choice.kind==='yesNo'?'是 Y':'交出'+this.options.items.name(choice.item)+' ×'+choice.count+'  Y')
        :isLast&&dialogue.action!==null?dialogue.action.label:null,
      actionEnabled: true,
      decline:choice?{label:choice.kind==='trade'?'取消 N':'否 N',run:()=>{if(current())this.closeDialogue();}}:undefined,
      onNext: () => {if(current())this.advanceDialogue();},
      onClose: () => {if(current())this.closeDialogue();},
      onAction: () => {if(current())this.confirmDialogue();},
    };
    this.options.hud.showDialogue(view);
  }

  private questCue(d:DialogueState,op:QuestOp):void {
    if(this.dialogue!==d)return;
    switch(op.cmd){
      case 3:
        // Only the current speaker, never a similarly numbered NPC in
        // the active map when a request is opened remotely from J.
        if(d.target){
          const clip=this.cutsceneTable?.timelineFile(op.a);
          if(clip&&d.target.animation.clips.has(clip))d.target.animation.play('idle',clip);
          else if(op.a===1)this.stopMotions(d.target);
          else this.startNpcGesture(d.target,op.a);
        }
        break;
      case 5:
        if(this.options.audio)this.playCutsceneMe(op.a,null);
        break;
      case 23:{
        // TextAssetCH. These are the only three SYSTEMLOG rows in the
        // 402 quest programs. Do not replay them as spoken pages.
        const text=op.a===3443?'开始感到时间流逝……':op.a===3444?'开始感到肚子饿了……'
          :op.a===3518?'创造师学会了回旋斩！':'';
        if(text)this.options.hud.toast(text,'info');
        break;
      }
      case 29:
        if(d.target){
          this.cameraAt(true,op.a,op.b);
          d.camera=this.cameraOverride;
        }
        break;
      case 30:
        if(d.camera)this.endCameraOverride();
        d.camera=false;
        break;
      case 34:
        // Precedes the question in #112. This is a direct scene effect,
        // separate from quest acceptance, trade and inventory rewards.
        this.survival.fullness=SURVIVAL[19];
        this.fullnessLabel='';
        break;
    }
  }

  private endQuestDialogue(d:DialogueState):void {
    if(!d.event?.after.length)return this.finishQuestDialogue(d);
    d.completing=true;
    d.queue=new QuestSchedule(d.event.after,op=>this.questCue(d,op));
    if(d.queue.advance(0))return this.finishQuestDialogue(d);
    // The final action has already been confirmed. Waits can now be
    // fast-forwarded without exposing that button a second time.
    this.options.hud.hideDialogue();
  }

  private finishQuestDialogue(d:DialogueState):void {
    if(this.dialogue!==d)return;
    if(d.action)d.action.run();
    else this.closeDialogue();
  }

  private confirmDialogue():void {
    const d=this.dialogue;
    if(!d||d.completing||this.options.hud.finishDialogue())return;
    const choice=d.event?.pages[d.index]?.choice;
    if(choice?.kind==='trade'&&this.inventory.count(choice.item)<choice.count){
      this.toast('交付物品不足','warn');
      this.closeDialogue();
      this.refreshQuests();
      return;
    }
    const last=d.index===d.lines.length-1;
    if(!choice&&!(last&&d.action))return;
    void this.options.audio?.playSe('se_kettei',{volume:.55});
    if(!last){
      d.index++;
      this.refreshDialogueView();
    }else this.endQuestDialogue(d);
  }

  private advanceDialogue(): void {
    if (this.dialogue === null||this.dialogue.completing) return;
    if (this.options.hud.finishDialogue()) return;
    if(this.dialogue.event?.pages[this.dialogue.index]?.choice)return;
    // Only the labelled action can accept or turn in a quest.
    if (this.dialogue.action && this.dialogue.index===this.dialogue.lines.length-1) return;
    void this.options.audio?.playSe('se_kettei',{volume:.55});
    if (this.dialogue.index < this.dialogue.lines.length - 1) {
      this.dialogue.index++;
      this.refreshDialogueView();
      return;
    }
    this.endQuestDialogue(this.dialogue);
  }

  private closeDialogue(): void {
    if(this.dialogue?.camera)this.endCameraOverride();
    if(this.dialogue?.target){
      this.stopMotions(this.dialogue.target);
      this.dialogue.target.animation.play('idle');
    }
    if (this.dialogue?.npc.townNpcKey===PIPPA_OWNER && this.claimed.delete(PIPPA_ARRIVAL)) {
      this.refreshQuests();
      this.saveNow('auto');
    }
    this.dialogue = null;
    this.options.hud.hideDialogue();
    this.promptText = '';
    this.options.hud.setPrompt('');
  }

  private acceptQuest(quest: QuestDefinition): void {
    const ok = this.options.quests.accept(quest, this.questPhases, this.questContext());
    if (!ok) {
      this.toast('这项委托目前无法接受', 'warn');
      if(this.dialogue?.quest===quest)this.closeDialogue();
      this.refreshQuests();
      return;
    }
    this.inventory.addDrops(this.options.quests.grants(quest.id, 'begin'));
    this.options.hud.toast('接受委托　' + this.options.quests.name(quest), 'good');
    this.closeDialogue();
    this.afterInventoryChange();
    this.saveNow('auto');
  }

  private turnInQuest(quest: QuestDefinition): void {
    const { quests, items, hud } = this.options;
    const result = quests.turnIn(quest, this.questPhases, this.questContext());
    if (!result) {
      this.toast('还没有满足交付条件', 'warn');
      if(this.dialogue?.quest===quest)this.closeDialogue();
      this.refreshQuests();
      return;
    }
    const drops = [...quests.grants(quest.id, 'turnIn')];
    if (result.reward) drops.push({ ...result.reward, source:'reward' });
    this.inventory.addDrops(drops);
    const trade = quest.type === 4 ? ['交出' + items.name(quest.completeArgs[0]) + ' ×' + (quest.completeArgs[1] || 1)] : [];
    hud.toast(['完成委托　' + quests.name(quest), ...trade, ...drops.map(d => '获得' + items.name(d.item) + ' ×' + d.count)].join(' · '), 'good');
    this.closeDialogue();
    this.afterInventoryChange();
    this.saveNow('auto');
    this.checkChapterEnd();
  }

  private questContext(): QuestContext {
    return {
      inventoryCount: (itemId) => this.inventory.count(itemId),
      deliver: (id, n) => this.inventory.remove(id, n),
      craftedCount: (recipeId) => this.crafted.get(recipeId) ?? 0,
      roomEnclosed: this.roomEnclosed || this.claimed.has('room:1'),
      roomMatchId: this.roomMatchId,
      lenientRoom: false,
      hasRoom: id => this.claimed.has('room:' + id),
      hasBlueprint:id=>this.claimed.has('plan:'+id),
      rescued:id=>this.claimed.has('rescued:'+id),
      inTreatment:id=>this.claimed.has('bed:'+id),
      curedCount:curedCount(this.questPhases,this.claimed),
      waveCleared: id => this.claimed.has('wave:' + id),
      bannerRaised: this.options.chapterMap || this.chapterDefinition && levelInChapter(this.chapterDefinition,this.options.levelName)
        ? this.bannerRaised && !this.claimed.has(PIPPA_ARRIVAL) : undefined,
      townLevel: townLevelForScore(this.options.chapter, this.townScore),
      manualStartAllowed: id => manualQuestReady(id, this.questPhases),
      hasTravelDoor: id => this.gates.has(id),
      achievedDiorama: id => this.claimed.has('diorama:' + id),
      defeatedCount: id => id===88 ? zombiesDefeated(this.claimed) : Number(this.claimed.has('defeated:' + id)),
      everHadItem: (itemId) => this.seenItems.has(itemId) || this.inventory.count(itemId) > 0,
      travelDoorOpen: this.gates.size > 0,
    };
  }

  private refreshQuests(): void {
    this.options.quests.evaluateAll(this.questPhases, this.questContext(), this.options.chapter);
    this.refreshQuestLine();
    if (this.options.hud.isQuestOpen) this.refreshQuestPanel();
  }

  /** Tracking and area-specific actions are available from the quest panel. */
  private loadGuide(): void {
    if (this.requestedGuide || !this.options.registry.entries.some(e=>e.id === 'guide')) return;
    this.requestedGuide = true;
    void this.options.registry.table<{quests:Record<string,string[]>}>('guide').then(data => {
      this.guide = data.quests;
      if (this.options.hud.isQuestOpen) this.refreshQuestPanel();
    }).catch(() => { this.requestedGuide = false; });
  }

  /** Quests of the current chapter only (`_Stage` filter, spec §1.4). */
  private chapterQuests(): readonly QuestDefinition[] {
    return this.options.quests.forChapter(this.options.chapter);
  }

  private refreshQuestLine(): void {
    this.trackedNeeds.clear();
    if (this.tutorial) return;
    const ctx = this.questContext();
    const active = this.chapterQuests().find((quest) => {
      const phase = this.options.quests.phaseOf(quest, this.questPhases, ctx);
      return phase === 'ready' || phase === 'active';
    });
    if (active === undefined) {
      this.options.hud.setQuestLine('');
      return;
    }
    const phase = this.options.quests.phaseOf(active, this.questPhases, this.questContext());
    const condition = this.options.quests.condition(active, this.questContext(), this.questPhases);
    if (condition.kind === 'gather' && condition.itemId && !condition.acquiredBefore) {
      this.trackedNeeds.set(condition.itemId,condition.need ?? 1);
    }
    if (condition.kind === 'craft' && condition.recipeId && !condition.satisfied) {
      const batches = (condition.need ?? 1) - (condition.have ?? 0);
      for (const m of this.options.recipes.get(condition.recipeId)?.materials ?? []) {
        this.trackedNeeds.set(m.item,(this.trackedNeeds.get(m.item) ?? 0) + batches * m.count);
      }
    }
    const owner = active.ownerName?.en ?? active.ownerName?.ja ?? `NPC ${active.owner}`;
    this.options.hud.setQuestLine(
      phase === 'ready'
        ? `可交付 · ${this.options.quests.name(active)}　${owner}`
        : `${this.options.quests.name(active)} · ${this.conditionText(condition,active.id)}`,
    );
  }

  /** Human-readable condition using item/recipe/room tables instead of raw ids. */
  private conditionText(condition: QuestCondition, questId?: number): string {
    if (condition.kind === 'gather' && condition.itemIds !== undefined) {
      const names = condition.itemIds.map((item) => this.options.items.name(item)).join(' + ');
      return `${names} (${condition.have ?? 0}/${condition.need ?? condition.itemIds.length})`;
    }
    if (condition.kind === 'gather' && condition.itemId !== undefined) {
      if (condition.acquiredBefore) return this.options.items.name(condition.itemId) + '　已获得过，当前持有 0';
      const action = condition.trade ? '需交出' : '需要';
      return this.options.items.name(condition.itemId) + '　持有 ' + (condition.have ?? 0) + ' / ' + action + ' ' + (condition.need ?? 1);
    }
    if (condition.kind === 'craft' && condition.recipeId !== undefined) {
      const recipe = this.options.recipes.get(condition.recipeId);
      const name = recipe === undefined ? `recipe ${condition.recipeId}` : this.options.items.name(recipe.item);
      const output = recipe && recipe.count > 1 ? '，每次产出 ' + recipe.count + ' 个' : '';
      return '制作 ' + name + '　已制 ' + (condition.have ?? 0) + ' / 需 ' + (condition.need ?? 1) + ' 次' + output;
    }
    if (condition.kind === 'room' && condition.roomId !== undefined) {
      const room = this.options.rooms.get(condition.roomId);
      const name = room === undefined
        ? `room ${condition.roomId}`
        : room.kind.en ?? room.kind.ja ?? room.name.en ?? `room ${room.id}`;
      return '建造 ' + name + (room ? '　' + room.objects.map(o => (o.name ?? '#' + o.id) + '×' + o.count).join('、') : '');
    }
    if (condition.kind === 'zombie') return '调查病房 '+condition.have+'/3　'+this.press('journey')+'继续';
    if (condition.kind === 'boss') return '挑战首领';
    if (condition.kind === 'wave') return '保卫据点';
    if (condition.kind === 'room') return '建造有门与照明的房间';
    if (condition.kind === 'talk') return '对话交付';
    if (condition.kind === 'diorama' && questId === 1) {
      if (!this.isFirstTown && !condition.satisfied) return this.press('journey')+'返回据点修补破屋';
      const count = condition.satisfied ? REPAIR_TOTAL : this.townRepair().count;
      return `补齐破屋墙上的缺口 ${count}/${REPAIR_TOTAL}`;
    }
    if (condition.kind === 'diorama') return '完成当地事件';
    if (condition.kind === 'town') return '据点等级 ' + condition.have + ' / ' + condition.need;
    return condition.label.replace('complete quests','完成委托').replace('quests complete','前置委托已完成');
  }

  private visitLocation(task:FieldTask):string|undefined {
    return task.kind==='find'?this.stage?.dioramas.find(d=>d.id===task.target.site)?.level??undefined
      :this.chapterDefinition?.townLevel??undefined;
  }

  private visitCheck(task:FieldTask):string {
    const {levelName,chapterMap,player}=this.options;
    const level=this.visitLocation(task);
    if(!level||levelName!==level)return task.kind==='find'?this.press('journey')+'前往 #'+task.target.site:this.press('journey')+'返回据点';
    if(task.kind==='find'){
      const markers=chapterMap?.site(level)?.markers??this.localMarkers;
      const m=markers.find(m=>m.kind==='npc'&&m.id===task.target.actor);
      if(!m)return '未找到救援目标，请重新进入地点';
      const target={x:m.x+.5,y:m.y,z:m.z+.5};
      if(!inRange(player.position,target,TALK_RANGE))return '靠近'+task.target.name+'　'+directionHint(player.position,player.yaw,target);
    }
    if(task.kind==='admit'&&!this.claimed.has('plan:22')&&this.questPhases.get(45)!=='completed')return '先在据点建好病房';
    const item=taskItem(task,id=>this.inventory.count(id));
    if(item&&!this.inventory.count(item))return '还缺'+this.options.items.name(item)+' ×1';
    return '';
  }

  private questRescueAt(npc:NpcEntity){
    for(const q of this.chapterQuests()){
      if(this.questPhases.get(q.id)!=='active'||(!q.rescue&&!q.patients))continue;
      for(const task of fieldTasks(q,this.claimed)){
        if(task.kind==='find'&&task.target.actor===npc.actorId&&!this.visitCheck(task))return {q,task};
      }
    }
  }

  private doQuestVisit(q:QuestDefinition,task:FieldTask):void {
    const ok=applyFieldTask(q,taskKey(task),this.claimed,this.questPhases,t=>!this.visitCheck(t),this.inventory);
    if(!ok){this.toast(this.visitCheck(task)||'请重新确认委托进度','warn');return;}
    const name=task.target.name;
    this.toast(task.kind==='find'?'找到'+name+'，返回据点后再'+this.press('quests')+'安置'
      :task.kind==='escort'?name+'已回到据点':task.kind==='admit'?name+'已入住病房'
      :this.claimed.has('cured:'+task.target.npc)?name+'已经康复':'已为'+name+'治疗一次','good');
    this.afterInventoryChange();
    this.refreshQuests();
    this.saveNow('auto');
    if(this.travel.open)this.openJourney();
  }

  private visitAction(q:QuestDefinition,task:FieldTask):JourneyAction {
    const name=task.target.name;
    const item=taskItem(task,id=>this.inventory.count(id));
    const label=task.kind==='find'?'营救'+name:task.kind==='escort'?'带'+name+'回镇':task.kind==='admit'
      ?'让'+name+'入住病房':'给'+name+this.options.items.name(item!)+' ×1';
    const note=this.visitCheck(task);
    return {key:taskKey(task),label,note,run:note?undefined:()=>this.doQuestVisit(q,task)};
  }

  private addQuestVisits(q:QuestDefinition,here:string,targets:Set<string>,local:JourneyAction[]):void {
    for(const task of fieldTasks(q,this.claimed)){
      const level=this.visitLocation(task);
      if(level)targets.add(level);
      if(level===here)local.push(this.visitAction(q,task));
    }
    if(q.id===118&&!this.seenItems.has(67))targets.add('stage04_03_refugees02_2');
  }

  private questTasks(q:QuestDefinition):JourneyAction[]{
    const tasks=fieldTasks(q,this.claimed).map(t=>this.visitAction(q,t));
    if(q.blueprint)tasks.push({label:'查看设计图',note:'手动还原或备好材料后在据点按图施工',run:()=>this.openBlueprint(q)});
    if(q.id===118&&!this.seenItems.has(67))tasks.push({label:this.press('journey')+'前往 #630 调查太阳石'});
    return tasks;
  }

  private blueprintWorld():BlueprintWorld {
    const {items,blockTable,bgParts,protectedRegion,player,config,store}=this.options;
    return {items,blocks:blockTable,parts:bgParts,read:this.readSupport,count:id=>this.inventory.count(id),
      blueprintExists:id=>this.claimed.has('plan:'+id),
      // Stage 5 (free craft) rejects plans outside the active authored site
      // (BuildingAreaManager 0x556A30 gate; rectangle list is a B adaptation).
      allowCell:(x,y,z)=>freeCraftAllows(this.options.chapter,this.activeSite?.bounds,[{x,y,z}]),
      blocked:p=>{
        const {x,y,z}=p;
        if(!this.voxels.isLoaded(x,y,z))return '超出已加载区域';
        if(isProtectedCell(protectedRegion,p))return '保护区域';
        if(store.getBlock(x,y,z)||this.partAtCell.at(x,y,z))return '地面有障碍物';
        if(intersectsPlayer(player,config,x,y,z))return '请离开施工范围';
        if(this.cast?.npcs.some(n=>n.bodySource!=='coordinate-marker'&&
          Math.floor(n.x)===x&&Math.floor(n.z)===z&&y+1>n.y&&y<n.y+1.5))return '请避开居民';
      }};
  }

  private checkBlueprint(q:QuestDefinition):boolean {
    if(!q.blueprint||this.options.levelName!==this.chapterDefinition?.townLevel||
      this.questPhases.get(q.id)!=='active')return false;
    const p=this.options.player.position;
    const anchors=[...this.partAtCell.entries()].filter(a=>Math.hypot(a.x-p.x,a.z-p.z)<=30);
    if(!findBlueprint(q.blueprint,anchors,this.blueprintWorld()))return false;
    this.claimed.add('plan:'+q.blueprint.id);
    return true;
  }

  private openBlueprint(q:QuestDefinition):void {
    const plan=q.blueprint;
    if(!plan||this.questPhases.get(q.id)!=='active')return;
    const {player,items,store,journal,manager,hud}=this.options;
    const preview=()=>{
      const view=previewBlueprint(plan,player.position,player.yaw,this.blueprintWorld());
      if(this.options.levelName!==this.chapterDefinition?.townLevel)view.reason=this.press('journey')+'返回据点后再施工';
      return view;
    };
    const view=preview();
    const renderer=this.bgRenderer;
    showBlueprint(view,items.name(plan.item),id=>this.inventory.count(id),id=>items.name(id),async active=>{
      const parts=new Set(view.objects.flatMap(o=>'key' in o.target&&!o.existing?[o.target.key]:[]));
      if(!renderer||!(await Promise.all([...parts].map(k=>renderer.prepare(k)))).every(Boolean))
        return '模型未就绪，材料已保留，请重试';
      if(!active()||!hud.isQuestOpen||this.bgRenderer!==renderer||this.questPhases.get(q.id)!=='active')
        return '已取消施工';
      const current=preview();
      if(current.reason)return current.reason;
      if(current.dir!==view.dir||JSON.stringify([current.origin,current.cost])!==JSON.stringify([view.origin,view.cost]))
        return '地点或材料已改变，请重新确认设计图';
      if(!commitBlueprint(current,(p,id)=>store.setBlock(p.x,p.y,p.z,id),cost=>this.inventory.removeAll(cost)))
        return '施工区域已改变，材料已保留';
      for(const o of current.objects){
        if(o.existing)continue;
        const {x,y,z,dir,target}=o;
        journal.record(x,y,z,'id' in target?target.id:255);
        manager.invalidateBlock(x,y,z);
        if('key' in target){
          this.placedPartTuples.push([target.key,x,y,z,dir]);
          this.registerPart(target.key,x,y,z,dir);
          void renderer.place(target.key,x,y,z,dir,true);
        }
      }
      this.checkBlueprint(q);
      this.roomDirty=true;
      this.scanRoom(false);
      this.afterInventoryChange();
      this.refreshQuests();
      this.saveNow('auto');
      this.toast('完成'+items.name(plan.item),'good');
      return null;
    });
  }

  private refreshQuestPanel(): void {
    const entries: QuestEntryView[] = [];
    const ctx = this.questContext();
    for (const quest of this.chapterQuests()) {
      const phase = this.options.quests.phaseOf(quest, this.questPhases, ctx);
      const stage=phase==='available'?'begin':phase==='ready'?'complete':phase==='active'?'progress':null;
      const pages=stage?quest.events?.[stage]?.pages:undefined;
      const choice=pages?.some(page=>page.choice!==undefined);
      const talk=stage?()=>this.startQuestDialogue(quest,stage):undefined;
      const condition = this.options.quests.condition(quest, ctx, this.questPhases);
      const area = this.stage?.dioramas.find(d => d.id === quest.completeArgs[0]);
      const boss = questBoss(quest.id);
      const hint = phase === 'locked' ? this.options.quests.gates(quest,this.questPhases,ctx).blockers.map(b =>
        b.replace(/needs item (\d+) ever acquired \(IsItemGet\)/,(_,n) => '曾获得' + this.options.items.name(Number(n)))
          .replace('needs quest ','先完成 #').replace('needs town level ','据点等级达到 ')
          .replace('manual start (event-driven; no auto-activation)','等待剧情触发')
          .replace(/place the (\w+) teleportal/,(_,c) => '放置' + ({blue:'蓝',red:'红',green:'绿',yellow:'黄'}[c as string] ?? c) + '色旅行门')
      ).join(' · ')
        : quest.id===77 ? '在据点使用床或'+this.press('journey')+'调查病房的异变'
        : quest.startWave ? (quest.startWave===26 && this.options.chapterMap
          ? this.press('journey')+'前往 #601 初始据点，选择保卫据点' : this.press('journey')+'前往据点，选择保卫据点')
        : boss ? this.press('journey')+'前往 ' + boss.level + ' 挑战首领'
        : quest.id === 1 ? '用土块补好据点破屋墙上的五个缺口，低处先放'
        : quest.type === 9 ? this.press('journey')+'前往 ' + (area?.level ?? quest.completeArgs[0]) + '，在当地调查'
        : dialogueText(quest.balloon,'en') ?? '';
      const reward = quest.rewardItem > 0
        ? `${this.options.items.name(quest.rewardItem)} ×${quest.rewardCount}`
        : 'none';
      entries.push({
        id: quest.id,
        title: this.options.quests.name(quest),
        owner: quest.ownerName?.en ?? quest.ownerName?.ja ?? `NPC ${quest.owner}`,
        type: quest.type,
        phase,
        hint,
        guide: quest.id === 1 ? this.guide?.[quest.id]?.map(line =>
          line.replace(/补齐门两侧和屋子四周的两层墙，按 ?R ?检查。/, '补齐破屋墙上的五个缺口。从低处开始，每补对一格会有提示音。')
        ) : this.guide?.[quest.id],
        talk:pages&&!choice?talk:undefined,
        tasks:phase==='active'?this.questTasks(quest):undefined,
        actionLabel:quest.id===77&&stage ? '调查病房' : choice?(phase==='ready'?'确认交付':'交谈'):undefined,
        action:quest.id===77&&stage?talk:choice?talk:phase === 'available' ? () => this.acceptQuest(quest)
          : phase === 'ready' ? () => this.turnInQuest(quest) : undefined,
        condition: phase === 'completed' ? '' : this.conditionText(condition,quest.id),
        reward,
      });
    }
    this.options.hud.setQuestEntries(entries);
  }

  private toggleQuestPanel(): void {
    this.options.hud.toggleQuests();
    this.loadGuide();
    if (this.options.hud.isQuestOpen) {
      for(const q of this.chapterQuests())if(this.checkBlueprint(q))this.saveNow('auto');
      this.refreshQuests();
    }
  }

  /** HUD button entry point (J key is handled in update). */
  toggleQuestsPanel(): void {
    this.toggleQuestPanel();
  }

  /**
   * QA-only helper (`?qa=1` exposes PlaySession on window.dqbPlay): builds the
   * 44-block starter shell around the player with the same edit path as manual
   * placement (consumes the shell item, journals the edit, invalidates the
   * mesh). Used by the browser QA script to reach the room quest condition.
   */
  qaBuildRoom(): number {
    const { store, manager, journal, player, rooms, hud } = this.options;
    const shellItem = rooms.starterKit.shellItem;
    const blockId = rooms.starterKit.shellBlockId;
    if (shellItem <= 0 || blockId <= 0) return 0;
    let placed = 0;
    const px = Math.floor(player.position.x);
    const pz = Math.floor(player.position.z);
    const wallY = Math.floor(player.position.y);
    const ceilY = wallY + 1;
    for (let y = wallY; y <= ceilY; y++) {
      for (let x = px - 1; x <= px + 2; x++) {
        for (let z = pz - 1; z <= pz + 2; z++) {
          const interior = x >= px && x <= px + 1 && z >= pz && z <= pz + 1;
          if (y === wallY && interior) continue;
          if (!this.voxels.isLoaded(x, y, z)) continue;
          if (store.getBlock(x, y, z) !== 0 || this.partAtCell.at(x,y,z)) continue;
          if (this.inventory.count(shellItem) <= 0) continue;
          this.inventory.remove(shellItem, 1);
          if (!store.setBlock(x, y, z, blockId)) continue;
          journal.record(x, y, z, blockId);
          manager.invalidateBlock(x, y, z);
          placed++;
        }
      }
    }
    // QA approximation for the real room pass: a synthetic width-1 door on the
    // west wall + block 249 (lamp stand-in) inside the 2x2 interior.
    this.qaDoors.push({ x: px - 1, y: wallY, z: pz, dir: 1, width: 1, partId: 0 });
    const lampX = px;
    const lampZ = pz;
    if (this.voxels.isLoaded(lampX, wallY, lampZ) && store.getBlock(lampX, wallY, lampZ) === 0 && !this.partAtCell.at(lampX,wallY,lampZ)) {
      store.setBlock(lampX, wallY, lampZ, rooms.lampBlockId);
      journal.record(lampX, wallY, lampZ, rooms.lampBlockId);
      manager.invalidateBlock(lampX, wallY, lampZ);
    }
    this.afterInventoryChange();
    this.roomDirty = true;
    // Visual stand-ins from the curated BGParts art (door 69, lamp 78) — the
    // synthetic door/lamp still drive detection while real doors anchor is unverified.
    if (this.bgRenderer !== null) {
      void this.bgRenderer.place(69, px - 1, wallY, pz, 1);
      void this.bgRenderer.place(78, px, Math.max(0, wallY + 1), pz, 0);
    }
    hud.toast(`QA: placed ${placed} shell blocks + door/lamp stand-ins`, 'good');
    return placed;
  }

  /** QA-only: grants one real door item and one real light item. */
  qaGiveFurniture(): number {
    let granted = 0;
    for (const partKey of [69, 78]) {
      if (this.qaGiveItem(this.options.items.all().find((candidate) => candidate.bgPart === partKey)?.id ?? 0, 1)) granted++;
    }
    return granted;
  }

  /** QA-only: grants an item by id (e.g. 1269 = 木のとびら, 1278 = 松明 item). */
  qaGiveItem(itemId: number, count = 1): boolean {
    if (itemId <= 0 || !this.options.items.has(itemId)) return false;
    this.inventory.add(itemId, count);
    this.afterInventoryChange();
    this.options.hud.toast(`QA: granted ${this.options.items.name(itemId)} ×${count}`, 'good');
    return true;
  }

  /**
   * QA/debug-only: places a BGParts model by id at a cell without an item, using
   * exactly the same path as player placement (255 anchor cell, save list,
   * room-light/door registration). Returns false when the part is not exported.
   */
  async qaPlaceBgPart(key: number, x: number, y: number, z: number, dir = 0): Promise<boolean> {
    const part = this.options.bgParts.get(key);
    if (part === undefined || this.bgRenderer === null) return false;
    if (!this.voxels.isLoaded(x, y, z)) return false;
    const placed = await this.bgRenderer.place(key, x, y, z, dir);
    if (placed === null) return false;
    this.options.store.setBlock(x, y, z, 255);
    this.options.journal.record(x, y, z, 255);
    this.options.manager.invalidateBlock(x, y, z);
    this.placedPartTuples.push([key, x, y, z, dir & 3]);
    this.registerPart(key, x, y, z, dir);
    this.roomDirty = true;
    this.options.hud.toast(`QA: placed bgPart ${key} ${part.name} at ${x},${y},${z} dir ${dir & 3}`, 'good');
    return true;
  }

  /** BGParts render summary (null before spawnWorld / when art is unavailable). */
  get bgpSummary(): { records: number; instances: number; keys: number; missing: number; placed: number } | null {
    const summary = this.bgRenderer?.summary;
    if (summary === undefined) return null;
    return {
      records: summary.markerRecords,
      instances: summary.markerInstances,
      keys: summary.markerKeys,
      missing: summary.missing,
      placed: summary.placed,
    };
  }

  /** QA-only teleport (used by the browser script to inspect landmarks). */
  qaTeleport(x: number, y: number, z: number): void {
    this.options.player.teleport(x, y, z);
    this.options.player.mode = 'fly';
  }

  /** QA-only (`?qa=1`): can a player stand at this cell? Uses the same
   * block table and part colliders as movement, so the QA pathfinder cannot
   * disagree with the real collision pass (W29). */
  qaCellPassable(x: number, y: number, z: number): boolean {
    const {store,blockTable,config}=this.options;
    // 255 is the DQBW part mask, not a solid voxel. Passable doors and
    // furniture share it; the part collider pass below is authoritative.
    const solid = (id:number) => id !== 0 && id !== 255;
    if (solid(store.getBlock(x, y, z))) return false;
    if (!solid(store.getBlock(x, y - 1, z)) && store.getBlock(x, y - 1, z) !== 255) return false;
    if (solid(store.getBlock(x, y + 1, z))) return false;
    if (blockTable.isFluid(store.getBlock(x, y - 1, z))) return false;
    return !this.qaBodyBlocked(x + 0.5, y, z + 0.5, config.playerWidth / 2, config.playerHeight);
  }

  /** QA-only: swept edge check for the 4-neighbour BFS. A cell centre can be
   * clear while the player's cylinder still clips a wall or part collider on
   * the way in; sample the cylinder along the segment before accepting it. */
  qaEdgePassable(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    if (!this.qaCellPassable(x1, y1, z1)) return false;
    const {config}=this.options;
    const dx = x1 - x0, dz = z1 - z0;
    const steps = Math.max(2, Math.ceil(Math.hypot(dx, dz) * 6));
    // A 1-block auto-climb happens at the higher feet height. Sweeping at the
    // old y0 would hit the target step block below the player's new feet and
    // reject every upward step. Check take-off headroom, then sweep the target
    // half at max(y0,y1).
    const sweepY = Math.max(y0, y1);
    if (this.qaBodyBlocked(x0 + 0.5, sweepY, z0 + 0.5,
      config.playerWidth / 2, config.playerHeight)) return false;
    for (let i = 1; i <= steps; i++) {
      const t = 0.5 + 0.5 * i / steps;
      if (this.qaBodyBlocked(x0 + 0.5 + dx * t, sweepY, z0 + 0.5 + dz * t,
        config.playerWidth / 2, config.playerHeight)) return false;
    }
    return true;
  }

  private qaBodyBlocked(x: number, y: number, z: number, radius: number, height: number): boolean {
    const {store,blockTable}=this.options;
    const y0 = Math.floor(y + 1e-4), y1 = Math.floor(y + height - 1e-4);
    const r = Math.max(0, radius - 1e-5);
    const offsets: readonly [number, number][] = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r],
      [r * .7, r * .7], [-r * .7, r * .7], [r * .7, -r * .7], [-r * .7, -r * .7]];
    for (let sy = y0; sy <= y1; sy++) for (const [ox, oz] of offsets) {
      const id = store.getBlock(Math.floor(x + ox), sy, Math.floor(z + oz));
      // 255 is the part mask, not a solid block; its collider is checked below.
      if (id !== 255 && blockTable.isSolid(id)) return true;
    }
    const feet = { x, y, z };
    for (const entry of this.partAtCell.entries()) {
      const part = createPartCollider(entry.target.key, entry.x, entry.y, entry.z, entry.dir);
      if (part && intersectsPartBody(part, feet, radius, height)) return true;
    }
    return false;
  }

  /** QA-only failure report: the five values needed to separate a wall,
   * floor/headroom, part-collider or route-edge failure. */
  qaCellInfo(x: number, y: number, z: number): {
    cell: [number, number, number]; block: number; below: number; head: number;
    fluidBelow: boolean; bodyBlocked: boolean;
    parts: { key: number; x: number; y: number; z: number; dir: number }[];
    player: { x: number; y: number; z: number };
  } {
    const {store,blockTable,config}=this.options;
    const parts: { key: number; x: number; y: number; z: number; dir: number }[] = [];
    for (const entry of this.partAtCell.entries()) {
      const part = createPartCollider(entry.target.key, entry.x, entry.y, entry.z, entry.dir);
      if (part && intersectsPartBody(part, { x: x + .5, y, z: z + .5 },
        config.playerWidth / 2 + .75, config.playerHeight)) {
        parts.push({ key: entry.target.key, x: entry.x, y: entry.y, z: entry.z, dir: entry.dir });
      }
    }
    return {
      cell: [x, y, z],
      block: store.getBlock(x, y, z),
      below: store.getBlock(x, y - 1, z),
      head: store.getBlock(x, y + 1, z),
      fluidBelow: blockTable.isFluid(store.getBlock(x, y - 1, z)),
      bodyBlocked: this.qaBodyBlocked(x + .5, y, z + .5, config.playerWidth / 2, config.playerHeight),
      parts,
      player: { x: this.options.player.position.x, y: this.options.player.position.y,
        z: this.options.player.position.z },
    };
  }

  // -------------------------------------------------------------------------
  // Wave 9 QA helpers (exposed on window.dqbPlay with ?qa=1)
  // -------------------------------------------------------------------------

  /**
   * QA-only (`?qa=1`): jumps the game clock to `fraction` of the current day and
   * immediately re-requests BGM at the new phase, so the day↔night role switch
   * can be observed without waiting a full day. Returns the new clock state.
   */
  qaSetTime(fraction: number): {
    day: number; dayFraction: number; phase: string;
    bgmRole: string | null; bgmCue: string | null; bgmSilent: boolean;
  } {
    const clock = this.options.clock;
    const safe = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    clock.restore(clock.day, safe);
    const phase = dayPhase(
      clock.dayFraction,
      this.options.daySegments.day,
      this.options.daySegments.evening,
      this.options.daySegments.night,
    );
    if (!this.scenePlayer) this.restoreStageBgm(phase);
    const status = this.options.audio?.status;
    return {
      day: clock.day,
      dayFraction: clock.dayFraction,
      phase,
      bgmRole: status?.bgmBindingRole ?? null,
      bgmCue: status?.bgmCue ?? null,
      bgmSilent: status?.bgmSilent ?? false,
    };
  }

  /** Spawned NPCs with the body model/source precedence picked (QA receipts). */
  qaSpawnedNpcs(): {
    actorId: number; name: string; label: string; townNpcKey: number | null;
    bodyModelId: string; bodySource: string; x: number; z: number;
  }[] {
    return (this.cast?.npcs ?? []).map((npc) => ({
      actorId: npc.actorId,
      name: npc.name,
      label: npc.label,
      townNpcKey: npc.townNpcKey,
      bodyModelId: npc.bodyModelId,
      bodySource: npc.bodySource,
      x: npc.x,
      z: npc.z,
    }));
  }

  /** Live monster rows for the combat QA level (`?world=real&level=pub03_1`). */
  qaMonsters(): { key: string; monsterId: number; name: string; hp: number; maxHp: number; alive: boolean; x: number; z: number }[] {
    return (this.cast?.monsters ?? []).map((monster) => ({
      key: monster.key,
      monsterId: monster.monsterId,
      name: monster.name,
      hp: monster.hp,
      maxHp: monster.maxHp,
      alive: monster.alive,
      x: monster.x,
      z: monster.z,
    }));
  }

  /** QA-only: returns input acceptance. The regular simulation resolves it. */
  qaAttack():boolean {return this.attackOrDig(!!this.tutorial);}

  qaNearestNpc(range = TALK_RANGE): { actorId: number; name: string; label: string; townNpcKey: number | null } | null {
    const npc = this.cast?.nearestNpc(
      { x: this.options.player.position.x, y: this.options.player.position.y, z: this.options.player.position.z },
      range,
    );
    if (npc === undefined || npc === null) return null;
    return { actorId: npc.actorId, name: npc.name, label: npc.label, townNpcKey: npc.townNpcKey };
  }

  /** Opens the dialogue with the nearest NPC and reports its state. */
  qaInteractNearest(range = TALK_RANGE): {
    speaker: string; lines: string[]; action: string | null; kind: string | null;
  } | null {
    const npc = this.cast?.nearestNpc(
      { x: this.options.player.position.x, y: this.options.player.position.y, z: this.options.player.position.z },
      range,
    );
    if (npc === undefined || npc === null) return null;
    this.startDialogue(npc);
    return this.qaDialogueState();
  }

  qaDialogueState(): { speaker: string; lines: string[]; action: string | null; kind: string | null } | null {
    const dialogue = this.dialogue;
    if (dialogue === null) return null;
    return {
      speaker: dialogue.npc.name,
      lines: [...dialogue.lines],
      action: dialogue.action?.label ?? null,
      kind: this.options.dialogue?.kind(dialogue.npc.actorId) ?? null,
    };
  }

  /** Simulates the dialogue action button (ACCEPT / TURN IN) by choice. */
  qaRunDialogueAction(choice: 'accept' | 'turn-in' | 'any' = 'any'): boolean {
    if(this.dialogue?.completing)return false;
    if(this.dialogue?.event?.pages.slice(this.dialogue.index).some(p=>p.choice))return false;
    const action = this.dialogue?.action ?? null;
    if (action === null) return false;
    if (choice !== 'any') {
      const expected = choice === 'accept' ? '接取委托' : '交付并领取报酬';
      if (action.label !== expected) return false;
    }
    action.run();
    return true;
  }

  /** First quest the dialogue/quest panel would offer in this chapter. */
  qaFirstAvailableQuest(): { id: number; name: string; type: number; condition: string; owner: number } | null {
    const ctx = this.questContext();
    for (const quest of this.chapterQuests()) {
      if (this.options.quests.phaseOf(quest, this.questPhases, ctx) !== 'available') continue;
      return {
        id: quest.id,
        name: this.options.quests.name(quest),
        type: quest.type,
        condition: this.options.quests.condition(quest, ctx).kind + ': ' +
          this.conditionText(this.options.quests.condition(quest, ctx),quest.id),
        owner: quest.owner,
      };
    }
    return null;
  }

  /**
   * QA-only: accepts the first available chapter quest through the same path
   * as the dialogue button (used by the chain smoke test). Returns its id.
   */
  qaAcceptFirstQuest(): number {
    const first = this.qaFirstAvailableQuest();
    if (first === null) return 0;
    const quest = this.options.quests.get(first.id);
    if (quest === undefined) return 0;
    this.acceptQuest(quest);
    return quest.id;
  }

  /** QA-only: true when the level placed an owner of the current chapter. */
  get qaChapterOwnerPlaced(): boolean {
    return this.chapterOwnerPlaced;
  }

  // -------------------------------------------------------------------------
  // Chapter progression (wave 7)
  // -------------------------------------------------------------------------

  /** HUD label: `chapter 1 · メルキド編 · 44 quests · cleared`. */
  private chapterLabelText(): string {
    // The island/fixture worlds have no level and no chapter attribution.
    if (!this.options.chapterMap && this.options.levelName === null) return '';
    const def = this.chapterDefinition;
    if (def === null) return '';
    const name = def.name.zh ?? def.name.en ?? def.name.ja ?? '';
    const cleared = this.system.chaptersCleared.includes(def.id) ? '　已通关' : '';
    return (def.id === 5 ? '自由建造' : '第' + '一二三四'[def.id-1] + '章　' + name) + cleared;
  }

  /**
   * Starts the stage-clear machine when the chapter's final (terminal) quest
   * is completed. The manifest follows each post-boss sequence.
   */
  private checkChapterEnd(): void {
    const def = this.chapterDefinition;
    if (def === null || def.endQuest === null) return;
    if (this.chapterClear !== null) return;
    if (this.system.chaptersCleared.includes(def.id)) return;
    if (this.questPhases.get(def.endQuest) !== 'completed') return;
    this.options.hud.toggleQuests(false);
    this.options.hud.toggleCraft(false);
    this.travel.close();
    this.chapterCleared = true;
    this.chapterClear = new ChapterClearMachine(CHAPTER_CLEAR_PHASES);
    const first = this.chapterClear.start();
    this.handleChapterPhase(first);
  }

  private updateChapterClear(dt: number): void {
    const machine = this.chapterClear;
    if (machine === null) return;
    const entered = machine.tick(dt);
    if (entered !== null) this.handleChapterPhase(entered);
    // Animate the fade while the phase is running.
    const step = machine.step;
    if (step !== null && step.phase === 'fade') {
      this.options.hud.setChapterCurtain(0.2 + 0.75 * machine.progress, '');
    }
    if (machine.done) this.chapterClear = null;
  }

  // -------------------------------------------------------------------------
  // W15 chapter scenes (StageStartEvent / StageClearEvent / StageResult)
  // -------------------------------------------------------------------------

  /** The final gate is the unlocked one-cell door next to general position 7.
   * Geometry and normal door logic still decide whether it can swing open. */
  private tutorialPassage(){
    if (this.tutorial!==14168) return;
    const exit=markerPoint(this.localMarkers,7);
    const p=this.options.player.position;
    if (!exit || !inRange(p,exit,3.5)) return;
    for (const d of this.doors.values()) {
      if (d.owner.target.key===71 && inRange(d.center,exit,1.5) && !this.lockFor(d.owner)) return d;
    }
  }

  private reachSurface():void {
    this.cancelStrike(true);
    const {player}=this.options;
    const bgMarkers=this.localMarkers;
    const point=tutorialLanding(bgMarkers);
    if (!point) return;
    if (player.position.x!==point.x || player.position.y!==point.y || player.position.z!==point.z) player.teleport(point.x,point.y,point.z);
    player.yaw=point.yaw;
    player.pitch=-.28;
    this.hover=null;
    this.buildHover=null;
  }

  private clearTutorialGuide(): void {
    this.tutorialGuide?.dispose();
    this.tutorialGuide = null;
  }

  /** The next event belongs to DioramaTutorialModule, not the quest board.
   * Movement, obtaining ingredients, crafting, using and equipping interrupt
   * the VM. Never replay a completed gate or award the banner on flashback skip. */
  private updateTutorial(dt: number): boolean {
    const { player, input, hud, chapterScenes } = this.options;
    const bgMarkers=this.localMarkers;
    const p = player.position;
    if (input.keyboard.takeEdge('KeyK')) {
      // Desktop accessibility shortcut. Keep the post-cave chapter story.
      this.tutorial = 14201;
      this.playerHp = this.playerMaxHp;
      hud.setPlayerHp(this.playerHp, this.playerMaxHp);
      this.music.leave();
      this.restoreStageBgm();
    }
    // Older v4 saves can be between the escape speech and the first pan.
    if (this.tutorial===14201) this.reachSurface();
    if (this.tutorial === 14051) {
      this.tutorialWalked += Math.hypot(p.x - player.previousPosition.x, p.z - player.previousPosition.z);
    }
    this.tutorial = reachableTutorial(this.tutorial, this.inventory);
    const drop = this.tutorial === 14072 ? 406 : this.tutorial === 14117 ? 438 : 0;
    const exit = markerPoint(bgMarkers, 7);
    const atExit = inRange(p, exit, 1.2);
    const craft = this.tutorial === 14082 || this.tutorial === 14125;
    let target = drop ? markerPoint(bgMarkers, 4) : craft ? markerPoint(bgMarkers, 10) : null;
    if (this.tutorial === 14168) {
      // Mark the next missing step, then the exit. The initial cavern and
      // the first landing overlap in height, so elevation alone is ambiguous.
      const missing = (id: number) => {
        const step = markerPoint(bgMarkers, id);
        if (!step) return null;
        return this.options.store.isSolidAt(Math.floor(step.x), step.y, Math.floor(step.z), this.options.blockTable)
          ? null : step;
      };
      const localY=p.y-(this.options.chapterMap?.site(TUTORIAL_LEVEL)?.origin.y??0);
      target = (localY < 9 ? missing(5) : null) ?? (localY < 14 ? missing(6) : null) ?? exit;
    }
    if (drop && inRange(p, target, 1.65)) {
      const need = (drop === 406 ? 3 : 1) - this.inventory.count(drop);
      if (need > 0) {
        this.inventory.add(drop, need);
        this.afterInventoryChange();
      }
    }
    if (tutorialReady(this.tutorial, this.tutorialWalked, this.inventory, atExit)) {
      this.clearTutorialGuide();
      hud.setQuestLine('');
      if (this.tutorial === 14201 && chapterScenes?.start(1)) {
        this.startChapterIntro();
        return true;
      }
      const script = chapterScenes?.tutorial(this.tutorial);
      if (script && this.beginScene(script, 'start', '')) return true;
      // A stale optional scene pack must not capture gameplay controls.
      this.tutorial = 0;
      this.music.leave();
      this.restoreStageBgm();
      this.refreshQuests();
      return false;
    }
    if (target) {
      this.tutorialGuide ??= new TutorialGuide(this.options.scene, this.options.icons);
      this.tutorialGuide.update(dt, target, drop);
    }
    const door=this.tutorialPassage();
    const hint = this.tutorial===14168
      ? exitInstruction(target!==exit,door?(door.open?'open':'closed'):null)
      : craft && !this.hasStation(1345) && this.inventory.count(1345)
      ? '请选中刚拆下的树墩工作台，'+this.press('place')+'放回地面'
      : tutorialHint(this.tutorial, this.tutorialWalked, this.inventory);
    const prompt = hint + (target ? '　' + directionHint(p, player.yaw, target) : '');
    if (prompt !== this.promptText) {
      this.promptText = prompt;
      hud.setPrompt(prompt);
      hud.setQuestLine(touchUi() ? '洞穴教学　点击跳过' : '洞穴教学　'+H('skip'));
    }
    return false;
  }

  private tutorialAction(): void {
    const {player,hud}=this.options;
    const bgMarkers=this.localMarkers;
    const bag = this.inventory;
    switch (this.tutorial) {
      case 14168: {
        const gate=this.tutorialPassage();
        if (gate) {
          if (!gate.open) this.moveDoor(gate.owner,true);
        } else hud.toast(this.promptText,'info');
        return;
      }
      case 14082:
      case 14125:
        if (!inRange(player.position, markerPoint(bgMarkers, 10), 3.25)) {
          hud.toast('靠近标记处的树墩工作台。', 'info');
          return;
        }
        this.craft(this.tutorial === 14082 ? 6 : 25);
        return;
      case 14095:
        if (bag.remove(1, 1)) {
          // ItemUseAsset 1, Action 61, _Params[0] = 15.
          this.playerHp = Math.min(this.playerMaxHp, this.playerHp + 15);
          hud.setPlayerHp(this.playerHp, this.playerMaxHp);
          this.afterInventoryChange();
        }
        return;
      case 14143:
        this.selectTutorialItem(310);
        if (bag.equipment?.equip(310)) this.changedGear();
        return;
      default:
        hud.toast(tutorialHint(this.tutorial, this.tutorialWalked, bag), 'info');
    }
  }

  private selectTutorialItem(item: number): void {
    const bag = this.inventory;
    const slot = bag.slots.findIndex(s => s?.item === item);
    if (slot >= 0) bag.select(slot);
    else bag.equipFromBag(bag.overflow.findIndex(s => s.item === item));
    this.refreshHotbar();
  }

  private finishTutorialScene(): void {
    const completed = this.tutorial;
    this.tutorial = nextTutorialEntry(completed);
    if (completed === 14011) this.restoreStageBgm();
    if (completed === 14165) this.selectTutorialItem(1001);
    if (completed === 14168) {
      this.reachSurface();
      // HP_HEAL 14170 and ModuleFinalize 0x513910.
      this.playerHp = this.playerMaxHp;
      this.options.hud.setPlayerHp(this.playerHp, this.playerMaxHp);
      this.music.leave();
      this.restoreStageBgm();
    }
    if (completed === 14201) {
      // EventScene1 row 14225 GET_ITEM [1403, 1].
      if (!this.inventory.count(BANNER_ITEM) && !this.bannerRaised) this.inventory.add(BANNER_ITEM, 1);
      this.afterInventoryChange();
      if (!this.bannerRaised) {
        this.waypoint=this.options.chapterMap?.site(TOWN_ONE);
        this.options.hud.toast(this.waypoint?'获得希望旗帜　跟随方向指引前往据点，'+H('map')+'查看地图':'获得希望旗帜　'+this.press('interact')+'前往据点', 'good');
      }
    }
    this.saveNow('auto');
  }

  /**
   * Play the exported opening after the first spawn on the campaign's start
   * level. Free Craft has its own introduction but no chapter-clear script.
   */
  startChapterIntro(): void {
    if (this.scenePlayer !== null) return;
    if (this.options.levelName === null) return;
    const table = this.options.chapterScenes ?? null;
    if (table === null) return;
    const chapter = this.options.chapter;
    if (chapter < 1 || chapter > 5) return;
    if (chapter === 1 && this.options.levelName === TUTORIAL_LEVEL && !this.tutorial) {
      const opening = table.tutorial(14011);
      if (opening) {
        this.tutorial = opening.id;
        // TutorialAsset._HP, DioramaTutorialModule.Start RVA 0x5177F0.
        this.playerHp = Math.min(15, this.playerMaxHp);
        this.options.hud.setPlayerHp(this.playerHp, this.playerMaxHp);
        if (this.beginScene(opening, 'start', '')) return;
        this.tutorial = 0;
      }
    }
    const script = table.start(chapter);
    if (script === null) return;
    const name = this.chapterDefinition?.name;
    const zh = cinematicChinese;
    const title = (zh && name?.zh) || name?.en || name?.ja || script.title;
    const heading = zh ? `第 ${chapter} 章` : `CHAPTER ${chapter}`;
    this.beginScene(script, 'start', chapter === 5 ? (zh ? '自由建造' : title) : `${heading} · ${title}`);
  }

  private readonly fade=new SceneFade();
  private fadeCaption='';
  private startFade(out:boolean,ms:number,color:SceneFadeColor='black',caption=''):void {
    this.fade.start(out,ms,color);
    this.fadeCaption=caption;
    this.options.hud.setChapterCurtain(this.fade.opacity,caption,color);
  }

  renderFade(aheadSeconds:number):void {
    if(this.fade.active) this.options.hud.setChapterCurtain(this.fade.sample(aheadSeconds),this.fadeCaption,this.fade.color);
  }

  private beginScene(script: SceneScript, kind: SceneKind, caption: string): boolean {
    if (script.steps.length === 0) return false;
    // A scene owns the dialogue box; close any quest dialogue first.
    if (this.dialogue !== null) this.closeDialogue();
    this.sceneKind = kind;
    this.sceneCaption = caption;
    if (kind === 'start' && script.id === 14168) this.music.exit();
    this.options.audio?.updateWalking(0, false, 0, 1, undefined, null, undefined, true);
    this.actionSeconds = 0;
    this.mountStage(script);
    if (kind === 'farewell') this.sceneNpc = this.cutStage?.actor(this.cutStage.guestId) ?? null;
    if ((kind === 'cutscene' || kind === 'ending') && this.environmentSnapshot === null) {
      this.snapshotEnvironment();
    }
    this.scenePlayer = new ScenePlayer(script, {
      onLine: (line, index, total) => this.showSceneLine(line, index, total),
      onFade: (out,ms,color) => {
        if (out) this.options.hud.hideDialogue();
        this.startFade(out,ms,color,out && kind==='start'?caption:'');
      },
      isFadeReady: () => !this.cutStage || this.cutStage.ready,
      onCameraShot: shot => this.startCameraShots([shot]),
      onStageReveal: () => {
        this.beginCameraOverride();
        this.cameraRig.playStageReveal();
      },
      onSe: (_id, cueName) => {
        if (cueName === 'se_evbg_cave') this.music.ambience();
        else void this.options.audio?.playSe(cueName, { volume: 0.9 });
      },
      onMe: (id, cueName) => this.playCutsceneMe(id, cueName),
      onAction: (actionId) => this.startNpcGesture(this.sceneTargetNpc(), actionId),
      onCameraAt: (to, dioramaId, npcIndex) => this.cameraAt(to, dioramaId, npcIndex),
      onCameraControl: (base) => this.startCameraOps(base),
      isCameraBusy: () => this.cameraRig.busy,
      onTimeline: (actorId, clipId, clipName, self) =>
        this.withActors(() => this.playTimeline(actorId, clipId, clipName, self)),
      onTurn: (actorId, right, degrees, self) =>
        this.withActors(() => this.turnActor(actorId, right, degrees, self)),
      onShowHide: (actorId, show, self) => this.withActors(() => this.showHideActor(actorId, show, self)),
      onAttachBg: (bgPartId) => this.attachBackground(bgPartId),
      onDetachBg: () => this.detachBackground(),
      onLightPillar: () => this.startLightPillar(),
      onShake: (seconds) => this.startScreenShake(seconds),
      onWhirlpool: (open) => this.setWhirlpool(open),
      onBgm: (id, stop, cut) => this.cutsceneBgm(id, stop, cut),
      onCutscene: (id) => this.requestCutscene(id),
      onEnding: (fin) => { this.creditsPending = fin; },
      onPlayerCopy: (create, id) => this.withActors(() => this.setPlayerCopy(create, id)),
      onVisnet: (on) => this.setVisnet(on),
      onWeather: (id) => this.applyWeather(id),
      onTimezone: (id) => this.applyTimezone(id),
      onDone: (scene, skipped) => this.onSceneDone(scene, skipped),
    });
    const hud = this.options.hud;
    this.ghost.hide();
    this.promptText = '';
    hud.setPrompt('');
    hud.setTarget('');
    // Several dream scripts speak over black before the first fade-in.
    const first=script.steps.find(s=>s.kind==='fade');
    const covered=(first?.kind==='fade' && !first.out) || (script.id===14011 && kind==='start');
    this.startFade(covered,0,first?.kind==='fade'?first.color:'black',covered?caption:'');
    this.showCinematicBars(kind === 'cutscene' || kind === 'ending');
    this.cinematic?.setSkip(() => { this.options.input.pointer.resumeAfterDialogue(); this.skipScene(); });
    const current = this.scenePlayer;
    if (kind === 'farewell' && this.startFarewellWalk()) return true;
    current.start();
    return true;
  }

  private showSceneLine(line: SceneLine, index: number, total: number): void {
    this.warmTomb();
    // Some narrations are intentionally spoken over a solid black frame.
    // Japanese rows carry the speaker inline (`NAME「…`); only the EN display
    // text needs the name plate, otherwise it would duplicate.
    const speaker = line.textEn !== null ? (line.speaker?.en ?? line.speaker?.ja ?? '') : '';
    this.options.hud.showDialogue({
      speaker: speaker === '＊' ? '' : speaker,
      text: desktopTutorialText(line.id, line.text),
      sound:sceneSoundForLine(line.id,this.sceneKind==='cutscene'||this.sceneKind==='ending',
        this.options.chapter,this.sceneNpc?.townNpcKey ?? this.sceneNpc?.actorId ?? null,cinematicChinese?'zh':'en'),
      onSound:cue=>this.options.audio?.playMessage(cue),
      index: index + 1,
      total,
      actionLabel: null,
      actionEnabled: false,
      onNext: () => this.advanceScene(),
      onClose: () => this.skipScene(),
      onAction: () => {},
    });
  }

  private updateScene(dt: number): void {
    const player = this.scenePlayer ?? this.townCeremony;
    if (player === null) return;
    if(this.townCamera) {
      this.townCamera.seconds+=dt;
      this.townCamera.last=this.sampleTownView(0) ?? this.townCamera.last;
    }
    (this.cutStage?.cast ?? this.cast)?.updateAnimations(dt);
    this.updateCameraOverride(dt);
    this.updateCutsceneFx(dt);
    this.updateNpcMotions(dt);
    const { input } = this.options;
    if (this.shouldHandleHotkeys()) {
      if (input.keyboard.takeEdge('Escape')) {
        this.skipScene();
        return;
      }
      let advance = false;
      for (const code of ['Space', 'KeyE', 'Enter']) {
        if (input.keyboard.takeEdge(code)) advance = true;
      }
      if (advance && this.advanceScene()) return;
    }
    const clicks = input.pointer.consumeClicks();
    const touch = input.consumeTouchActions();
    if (clicks.right > 0) {
      this.options.input.pointer.resumeAfterDialogue();
      this.skipScene();
      return;
    }
    if (clicks.left + touch.interact + touch.attack + touch.dig + touch.place > 0) this.advanceScene();
    if (this.scenePlayer === player || this.townCeremony === player) player.tick(dt);
  }

  private advanceScene(): boolean {
    if(this.townCeremony) {
      if(!this.townCeremony.currentLine) return false;
      if(this.options.hud.finishDialogue()) return true;
      this.options.hud.hideDialogue();
      return this.townCeremony.advance();
    }
    const player = this.scenePlayer;
    if (player === null) return false;
    if (this.options.hud.finishDialogue()) return true;
    if (player.currentStep?.kind==='line') {
      if (this.tutorial===14011) this.options.input.pointer.resumeAfterDialogue();
      void this.options.audio?.playSe('se_kettei',{volume:.55});
      this.options.hud.hideDialogue();
    }
    return player.advance();
  }

  private skipScene(): boolean {
    if(this.townCeremony) return this.townCeremony.skip();
    const player = this.scenePlayer;
    if (player === null) return false;
    if (this.farewellWalk) this.finishFarewellWalk();
    // All chapter scripts are skippable; if one is not, a key advance is safest.
    return player.skip() || player.advance();
  }

  private onSceneDone(script: SceneScript, skipped: boolean): void {
    // Esc may skip the entire speech before its first line. Keep the
    // curtain and input ownership until the hidden level is ready.
    this.warmTomb();
    if (this.warmingTomb) {
      const player=this.scenePlayer;
      this.options.hud.hideDialogue();
      this.startFade(true,0);
      void this.warmingTomb.then(()=>{
        if (this.bgRenderer && player===this.scenePlayer) this.onSceneDone(script,skipped);
      });
      return;
    }
    this.lastSceneId = script.id;
    this.lastSceneChoice = script.choice ?? null;
    const kind = this.sceneKind;
    const caption = this.sceneCaption;
    this.scenePlayer = null;
    this.sceneKind = null;
    this.sceneCaption = '';
    this.options.hud.hideDialogue();
    this.clearSceneInput();
    this.stopMotions();
    this.cinematic?.setSkip(null);
    this.detachBackground();
    this.setWhirlpool(false);
    this.setPlayerCopy(false);
    this.cinematic?.setVignette(false);

    // W17 nested CALL_CUTSCENE: a suspended caller resumes with its next row.
    const parent = this.sceneStack.pop();
    if (parent !== undefined) {
      this.leaveStage();
      this.restoreEnvironment();
      this.showCinematicBars(parent.kind === 'cutscene' || parent.kind === 'ending');
      this.cinematic?.setSkip(() => { this.options.input.pointer.resumeAfterDialogue(); this.skipScene(); });
      this.sceneKind = parent.kind;
      this.sceneCaption = parent.caption;
      this.sceneNpc = parent.sceneNpc;
      this.scenePlayer = parent.player;
      // The nested scene returns its last fade colour to the caller.
      const toWake=parent.kind==='start' && parent.player.script.id===14011;
      if (toWake) this.startFade(true,0);
      parent.player.resume(skipped && toWake ? {toNextLine:true,fadeMs:300} : undefined);
      return;
    }

    if (kind === 'start') {
      this.restoreEnvironment();
      this.leaveStage();
      this.showCinematicBars(false);
      const black=this.fade.opacity>.999;
      this.startFade(false,black ? (skipped?300:1000) : 0);
      if (this.tutorial && script.id === this.tutorial) this.finishTutorialScene();
      return;
    }
    if (kind === 'cutscene' || kind === 'ending') {
      // ch4 ending: 2220 -> 2900 -> [yes/no prompt] -> 2930 -> credits.
      if (this.endingActive) {
        if (!skipped && script.choice !== undefined) {
          this.showChoice(script.choice);
          return;
        }
        if (this.startNextEndingBlock()) return;
        this.showCredits();
        return;
      }
      this.restoreEnvironment();
      this.leaveStage();
      this.showCinematicBars(false);
      this.startFade(false,0);
      this.chapterClear?.release();
      return;
    }
    if (kind === 'farewell') {
      this.sceneNpc = null;
      this.leaveStage();
      const p = this.options.player.position;
      this.fx?.vfx(150, p.x, p.y, p.z);
      this.startFade(false,0);
      this.chapterClear?.release();
      return;
    }
    this.leaveStage();
    this.startFade(true,0,'black',caption);
    this.chapterClear?.release();
  }

  // -------------------------------------------------------------------------
  // W16 cinematic helpers (camera, timelines, set pieces, ending, credits)
  // -------------------------------------------------------------------------

  private sceneTargetNpc(): NpcEntity | null {
    if (this.cutStage !== null) return this.cutStage.actor(this.cutStage.guestId ?? this.cutStage.copyId);
    return this.sceneNpc ?? this.nearestNpc();
  }

  private nearestNpc(): NpcEntity | null {
    const npcs = this.cast?.npcs.filter((npc) => npc.bodySource !== 'coordinate-marker') ?? [];
    if (npcs.length === 0) return null;
    let best = npcs[0];
    let bestDistance = Infinity;
    const p = this.options.player.position;
    for (const npc of npcs) {
      const distance = (npc.x - p.x) ** 2 + (npc.z - p.z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = npc;
      }
    }
    return best;
  }

  /** StageClearEvent.Update (0x45D300) looks up a friend by TownNpc key.
   * Prepare the isolated travel-gate set during the announcement. A missing
   * or slow asset leaves the dialogue and chapter gate fully operational. */
  private prepareFarewell(chapter: number): void {
    const owner = [0, 10003, 10014, 10027][chapter];
    const gateId = [0, 9, 264, 463][chapter];
    const guest = this.options.bodies?.owner(owner)?.actor;
    const level = this.stage?.dioramas.find((d) => d.id === gateId)?.level;
    const materials = this.options.cinematicMaterials;
    if (!level || !guest || !materials || !this.options.chapterScenes?.farewell(chapter)) return;
    this.preparedGate?.dispose();
    const gate = new CutsceneStage({ id: gateId, level, actors: [] }, this.options, materials, undefined, guest);
    this.preparedGate = gate;
    void gate.load().catch((error) => {
      gate.dispose();
      console.warn('[scenes] no travel-gate set, continuing dialogue', error);
    });
  }

  private resolveActor(actorId: number | null): NpcEntity | null {
    if (actorId === null || actorId <= 0) return null;
    if (this.cutStage !== null) return this.cutStage.actor(actorId);
    return this.cast?.npcs.find((npc) => npc.actorId === actorId) ?? null;
  }

  /** DioramaActor id -> world position (CutSceneCameraAsset SET_POS/SET_LOOKAT). */
  private actorLookup(): ActorLookup {
    return (actorId: number) => {
      if (this.cutStage !== null) return cameraCell(this.cutStage.descriptor, actorId);
      const npc = this.resolveActor(actorId);
      return npc === null ? null : { x: npc.x, y: npc.y + 0.9, z: npc.z };
    };
  }

  private playerEyePose(): CameraPose {
    const player = this.options.player;
    return {
      x: player.position.x,
      y: player.position.y + this.options.config.eyeHeight,
      z: player.position.z,
      yaw: player.yaw,
      pitch: player.pitch,
    };
  }

  /** The host uses these for rendering only. Collision, streaming and saves
   * retain the original avatar pose even on unload during a camera cut. */
  get cinematicPose(): CameraPose | null { return this.cinematicPoseAt(0); }

  cinematicPoseAt(aheadSeconds:number):(CameraPose & {fov?:number})|null {
    if (this.townCamera) return this.sampleTownView(aheadSeconds);
    if (this.cutStage !== null && !this.cutStage.ready) return null;
    return this.cameraOverride && this.cameraRig.active ? this.cameraRig.sample(aheadSeconds) : null;
  }

  get cinematicScene(): Scene | null {
    return this.cutStage?.ready && this.cameraRig.active ? this.cutStage.scene : null;
  }

  private mountStage(script: SceneScript): void {
    this.leaveStage();
    if (script.kind === 'farewell') {
      const gate = this.preparedGate;
      this.preparedGate = null;
      if (gate?.ready && gate.route && gate.actor(gate.guestId)) this.cutStage = gate;
      else gate?.dispose();
      return;
    }
    // The cave floor lies 17 blocks below the surface. A pan around the
    // spawn would look through the sliced wall of the standalone level.
    const did = this.tutorial === 14201 && script.id === 14201
      ? this.chapterDefinition?.townDiorama : script.dioramaId;
    if (!did || !this.options.cinematicMaterials) return;
    const descriptor = this.cutsceneTable?.cameraDiorama(did);
    if (!descriptor) return;
    const copy = script.steps.find((step) => step.kind === 'playerCopy' && step.create);
    const stage = new CutsceneStage(descriptor, this.options, this.options.cinematicMaterials,
      copy?.kind === 'playerCopy' ? copy.actorId : undefined, undefined, this.inventory.equipment?.look);
    if(this.tutorial===14201)stage.setFlagRaised(false);
    this.cutStage = stage;
    // The VM and skip button never wait for network or model decoding.
    void stage.load().catch((error) => {
      stage.dispose();
      if (this.cutStage===stage)this.cutStage=null;
      console.warn('[scenes] set unavailable, continuing dialogue', descriptor.level, error);
    });
  }

  private withActors(task: () => void): void {
    if (this.cutStage) this.cutStage.whenReady(task);
    else task();
  }

  private leaveStage(): void {
    this.cutStage?.dispose();
    this.cutStage = null;
    this.endCameraOverride();
  }

  private clearSceneInput(): void {
    const { input } = this.options;
    input.keyboard.endFrame();
    input.pointer.consumeClicks();
    input.pointer.consumeWheel();
    input.consumeTouchActions();
    input.consumeJump();
    input.consumeModeToggle();
  }

  private beginCameraOverride(): void {
    if (this.cameraOverride) return;
    this.cameraOverride = true;
    this.cameraRig.beginFrom(this.playerEyePose());
  }

  private updateCameraOverride(dt: number): void {
    if (this.cameraOverride) this.cameraRig.update(dt);
  }

  private endCameraOverride(): void {
    this.cameraOverride = false;
    this.cameraRig.reset();
  }

  /** StageStartEventAsset angles + distance. A standalone diorama is much
   * smaller than the stage. Limit the survey to a fraction of its footprint. */
  private startCameraShots(shots: readonly CameraShot[]): void {
    if (this.tutorial === 14201) {
      const stage = this.cutStage;
      stage?.whenReady(() => {
        if (this.cutStage !== stage) return;
        const pedestal = stage.flagPedestal;
        if (!pedestal) return;
        this.beginCameraOverride();
        this.cameraRig.setAnchor(pedestal);
        // Local staging keeps the village in frame. The native pans cross
        // the full island, which isn't loaded in this standalone chapter.
        this.cameraRig.playShots(shots.map(shot => ({
          ...shot, distance: 23,
        })));
      });
      return;
    }
    this.beginCameraOverride();
    const spawn = this.options.spawnPoint;
    const markers = this.localMarkers;
    let minX = spawn.x, maxX = spawn.x, minZ = spawn.z, maxZ = spawn.z;
    for (const marker of markers) {
      minX = Math.min(minX, marker.x + 0.5);
      maxX = Math.max(maxX, marker.x + 0.5);
      minZ = Math.min(minZ, marker.z + 0.5);
      maxZ = Math.max(maxZ, marker.z + 0.5);
    }
    this.cameraRig.setAnchor({ x: (minX + maxX) / 2, y: spawn.y + 1.2, z: (minZ + maxZ) / 2 });
    this.cameraRig.playShots(shots);
  }

  /** CUT_START_CAMERA_CONTROL (58): run a CutSceneCameraAsset block. */
  private startCameraOps(base: number): void {
    const ops = this.cutsceneTable?.cameraBlock(base);
    if (!ops?.length) return;
    // Never select a same-numbered gameplay NPC for an unavailable set.
    if (this.scenePlayer?.script.dioramaId && !this.cutStage) return;
    this.beginCameraOverride();
    const spawn = this.options.spawnPoint;
    this.cameraRig.setAnchor({ x: spawn.x, y: spawn.y + 1.2, z: spawn.z });
    const flag = this.localMarkers.find((marker) => marker.kind === 'bgpart' && marker.id >= 189 && marker.id <= 192);
    this.cameraRig.playOps(ops, this.actorLookup(), {
      player: this.playerEyePose(),
      flag: flag ? { ...this.pillarPosition(), y: flag.y + 1.5 } : undefined,
    });
  }

  /** CameraCommand 0x4300D0 compares npcId with Arg1 in the chosen diorama. */
  private cameraAt(to: boolean, dioramaId: number, npcId: number): void {
    if (this.sceneKind === 'start' && this.options.chapter === 5) {
      // Free Craft's three CAMERA_AT_TO commands target other sections of
      // the island. Sample their own terrain, marker and parts together.
      this.leaveStage();
      if (!to) return;
      const level = this.stage?.dioramas.find((d) => d.id === dioramaId)?.level;
      const materials = this.options.cinematicMaterials;
      if (!level || !materials) return;
      const stage = new CutsceneStage({ id: dioramaId, level, actors: [] }, this.options, materials);
      this.cutStage = stage;
      void stage.load().then(() => {
        if (stage !== this.cutStage) return;
        const view = stage.markerView(npcId);
        if (!view) return;
        this.beginCameraOverride();
        this.cameraRig.holdAt(view);
      }).catch((error) => {
        if (stage !== this.cutStage) return;
        this.leaveStage();
        console.warn('[scenes] missing Free Craft landmark, continuing dialogue', level, error);
      });
      return;
    }
    if (!to) {
      this.endCameraOverride();
      return;
    }
    const d = this.cutsceneTable?.cameraDiorama(dioramaId);
    if (!d || d.level !== this.options.levelName) return;
    let at = cameraCell(d,npcId);
    const site=this.options.chapterMap?.site(d.level??'');
    if(site && at)at=site.toWorld(at.x,at.y,at.z);
    if (!at) return;
    this.beginCameraOverride();
    this.cameraRig.rotateAt(at);
  }

  private startScreenShake(seconds: number): void {
    if (!this.cameraOverride) {
      this.beginCameraOverride();
      this.cameraRig.holdAt(this.playerEyePose());
    }
    this.cameraRig.addShake(seconds, 1);
  }

  private updateCutsceneFx(dt: number): void {
    this.cutStage?.updateEffects(dt);
    if (this.fx === null) return;
    const player = this.options.player;
    this.fx.update(dt, { x: player.position.x, y: player.position.y, z: player.position.z, yaw: player.yaw });
  }

  private startLightPillar(): void {
    if (this.tutorial === 14201 && this.cutStage) {
      const town = this.cutStage;
      town.whenReady(() => town.showBeacon());
      return;
    }
    const anchor = this.pillarPosition();
    this.fx?.lightPillar(anchor.x, anchor.y, anchor.z);
  }

  /** `LightPillarCommand$$OnExecute` -> `TownManager.GetTownFlagPosition`. */
  private pillarPosition(): { x: number; y: number; z: number } {
    const flag = this.localMarkers.find((marker) => marker.kind === 'bgpart' && marker.id >= 189 && marker.id <= 192);
    const cell=flag && this.options.bgParts.get(flag.id)?.cell;
    if (flag && cell) return bgPartModelCentre(flag,cell,flag.dir);
    const door = this.nearestDoor(this.options.player.position.x, this.options.player.position.z);
    if (door !== null) return { x: door.x + 0.5, y: door.y, z: door.z + 0.5 };
    const spawn = this.options.spawnPoint;
    return { x: spawn.x, y: spawn.y, z: spawn.z };
  }

  private attachBackground(bgPartId: number): void {
    const part = this.options.bgParts.get(bgPartId);
    if (bgPartId===205) {
      const token=++this.bgAttachToken;
      if (this.options.registry.entries.some(entry=>entry.id==='bgp:205')) {
        void this.attachBgModel(205,part?.name ?? '希望旗帜',token);
      } else this.fx?.attachFlag();
      return;
    }
    if (part !== undefined && part.glb.length > 0) {
      const token = ++this.bgAttachToken;
      void this.attachBgModel(bgPartId, part.name, token);
      return;
    }
    this.bgAttachToken++;
    this.fx?.attachPlaceholder(bgPartId, part?.name ?? 'unknown bgPart');
    this.options.hud.toast(
      `ATTACH_BG ${bgPartId}: no manifest model → labelled placeholder (approximated)`,
      'info',
    );
    console.info(`[scenes] ATTACH_BG ${bgPartId}: no curated/manifest model, labelled placeholder attached`);
  }

  /** Loads the real BGParts model (`bgp:<id>` manifest entry) and attaches it. */
  private async attachBgModel(id: number, name: string, token: number): Promise<void> {
    try {
      const model = await this.options.registry.model(`bgp:${id}`);
      if (token !== this.bgAttachToken) return; // detached/replaced while loading
      // Rigid BGParts: clone the cached scene so the registry asset stays intact.
      this.fx?.attachObject(model.scene.clone(true), id, name);
    } catch (error) {
      if (token !== this.bgAttachToken) return;
      if(id===205) {this.fx?.attachFlag();return;}
      this.fx?.attachPlaceholder(id, `${name} (load failed)`);
      this.options.hud.toast(`ATTACH_BG ${id}: model load failed → labelled placeholder`, 'info');
      console.warn(`[scenes] ATTACH_BG ${id}: background model load failed`, error);
    }
  }

  private setWhirlpool(open: boolean): void {
    const p = this.options.player.position;
    this.fx?.whirlpool(open, p.x, p.y, p.z);
  }

  private detachBackground(): void {
    this.bgAttachToken++;
    this.fx?.detachBackground();
  }

  private setPlayerCopy(create: boolean, actorId?: number): void {
    if (this.cutStage) {
      const copy = this.cutStage.actor(this.cutStage.copyId);
      if (!copy) return;
      if (create) {
        copy.scene.visible = true;
      } else if (actorId !== undefined) {
        const target = cameraCell(this.cutStage.descriptor, actorId);
        if (target) {
          copy.scene.rotation.y = Math.atan2(copy.x - target.x, copy.z - target.z);
          this.startNpcMotion(copy, 'walk', 2, target.x, target.z, copy.scene.rotation.y);
        }
      } else copy.scene.visible = false;
      return;
    }
    const p = this.options.player.position;
    this.fx?.setPlayerCopy(create, p.x, p.y, p.z);
  }

  private showCinematicBars(on: boolean): void {
    if (this.cinematic === null && (on || this.scenePlayer !== null)) {
      this.cinematic = new CinematicOverlay();
      this.cinematic.show();
    }
    this.cinematic?.setLetterbox(on);
  }

  private setVisnet(on: boolean): void {
    if (this.cinematic === null) {
      this.cinematic = new CinematicOverlay();
      this.cinematic.show();
    }
    this.cinematic.setVignette(on);
  }

  /**
   * BGM by id (`CUT_PLAY_BGM` 60 / `CUT_STOP_BGM` 61 / FIELD 50/51).
   * `cutscene_scenes.json#bgmFiles` resolves the id to a cue name; the cue_map
   * BGMAsset row supplies the file. The cue is started on the real BGM bus via
   * `SoundSystem.requestBgmCue` and stopped with `stopBgm`. A cue whose stream is
   * not shipped is reported in `missingStreams` instead of silently no-oping.
   */
  private cutsceneBgm(id: number, stop: boolean, cut: boolean): void {
    const audio = this.options.audio ?? null;
    const tableCue = this.cutsceneTable?.bgmCueName(id) ?? null;
    const cue = audio?.cueMap?.bgm(id) ?? (tableCue === null ? undefined : audio?.cueMap?.entry(tableCue));
    const cueName = cue?.cueName ?? tableCue;
    this.sceneChangedMusic = true;
    if (stop || id === 26) {
      this.cutsceneBgmId = id;
      this.cutsceneBgmCue = cueName;
      this.cutsceneBgmPlaying = false;
      audio?.stopBgm(600);
      console.info(`[scenes] ${cut ? 'CUT_' : ''}STOP_BGM ${id}${cueName === null ? '' : ` (${cueName})`}`);
      return;
    }
    if (audio === null || cue === undefined || cueName === null) {
      this.cutsceneBgmId = id;
      this.cutsceneBgmCue = cueName;
      this.cutsceneBgmPlaying = false;
      this.reportMissingStream(`bgm:${id}${cueName === null ? '' : `/${cueName}`}`);
      this.options.hud.toast(`cutscene BGM ${id}: cue is not in cue_map (missingStreams)`, 'info');
      return;
    }
    const file = cue.file;
    const stream = file === null ? undefined : this.findAudioStream(audio, file, cueName);
    if (stream === undefined) {
      this.cutsceneBgmId = id;
      this.cutsceneBgmCue = cueName;
      this.cutsceneBgmPlaying = false;
      this.reportMissingStream(file ?? cueName);
      this.registerAudioMissing(file);
      this.options.hud.toast(`cutscene BGM ${id} (${cueName}): stream not shipped`, 'info');
      return;
    }
    audio.requestBgmCue(id);
    this.cutsceneBgmId = id;
    this.cutsceneBgmCue = cueName;
    this.cutsceneBgmPlaying = true;
    console.info(`[scenes] ${cut ? 'CUT_' : ''}PLAY_BGM ${id} (${cueName}) → ${stream.source}`);
  }

  /** True when an ME cue id resolves and its stream exists. */
  private playCutsceneMe(id: number, cueName: string | null): void {
    const audio = this.options.audio ?? null;
    const entry = audio?.cueMap?.me(id);
    this.lastMeId = id;
    this.lastMeCue = entry?.cueName ?? cueName;
    if (audio === null || entry === undefined) {
      this.reportMissingStream(`me:${id}${cueName === null ? '' : `/${cueName}`}`);
      return;
    }
    const file = entry.file;
    if (file === null || this.findAudioStream(audio, file, entry.cueName ?? '') === undefined) {
      this.reportMissingStream(file ?? entry.cueName ?? `me_${id}`);
      this.registerAudioMissing(file);
      return;
    }
    void audio.playMe(id);
  }

  private findAudioStream(
    audio: SoundSystem,
    file: string,
    cueName: string | null,
  ): { source: string } | undefined {
    const index = audio.index;
    if (index === null) return undefined;
    const direct = index.streams.get(file);
    if (direct !== undefined) return direct;
    if (cueName === null) return undefined;
    for (const stream of index.streams.values()) {
      if (stream.cueName === cueName) return stream;
    }
    return undefined;
  }

  /** Mirrors a missing file into SoundSystem.status.missingStreams (no API). */
  private registerAudioMissing(file: string | null): void {
    if (file === null) return;
    const audio = this.options.audio as unknown as { missingStreams?: Set<string> } | null;
    audio?.missingStreams?.add(file);
  }

  private reportMissingStream(stream: string): void {
    if (this.missingCutsceneStreams.has(stream)) return;
    this.missingCutsceneStreams.add(stream);
    console.warn(`[scenes] missing stream: ${stream}`);
  }

  private stopCutsceneBgm(): void {
    if (!this.cutsceneBgmPlaying) return;
    this.options.audio?.stopBgm(600);
    this.cutsceneBgmPlaying = false;
  }

  /** Restores the stage BGM after a cutscene stops/ replaces it. */
  private restoreStageBgm(current?: DayPhase): void {
    const phase = current ?? dayPhase(
      this.options.clock.dayFraction,
      this.options.daySegments.day,
      this.options.daySegments.evening,
      this.options.daySegments.night,
    );
    const chapter = this.options.chapter;
    const maxTown = nextTownScore(chapter, townLevelForScore(chapter, this.townScore)) === null;
    this.music.world(this.tutorial, phase, maxTown, this.boss?.bgm ?? this.defence?.wave.bgm, this.townReady);
  }

  /**
   * CALL_CUTSCENE (41): run a nested CutScene block and resume the caller's
   * remaining rows afterwards. The caller is pushed on a return stack and
   * held at its current step; a missing block reports and continues the caller.
   */
  private requestCutscene(id: number): void {
    const table = this.cutsceneTable;
    const script = table?.script(id) ?? null;
    if (script === null) {
      this.reportMissingStream(`cutscene:${id}`);
      this.options.hud.toast(`CALL_CUTSCENE ${id}: block is not in the table`, 'info');
      return;
    }
    if (this.sceneStack.length >= 8) {
      this.options.hud.toast(`CALL_CUTSCENE ${id}: nesting depth limit reached`, 'info');
      return;
    }
    const parent = this.scenePlayer;
    if (parent !== null) {
      this.sceneStack.push({
        player: parent,
        kind: this.sceneKind ?? 'cutscene',
        caption: this.sceneCaption,
        sceneNpc: this.sceneNpc,
      });
      parent.hold();
    }
    if (!this.beginScene(script, 'cutscene', `CUTSCENE ${id}`)) {
      const frame = this.sceneStack.pop();
      if (frame !== undefined) {
        this.scenePlayer = frame.player;
        this.sceneKind = frame.kind;
        this.sceneCaption = frame.caption;
        this.sceneNpc = frame.sceneNpc;
        frame.player.resume();
      }
      return;
    }
    // A fully-instant nested block may finish synchronously inside the caller;
    // only hold the chapter machine when the nested scene is still up.
    if (this.scenePlayer !== null && this.scenePlayer !== parent) this.chapterClear?.hold();
  }

  /** ch4 2900 post-line yes/no prompt (table has no branch rows). */
  private showChoice(choice: SceneChoice): void {
    console.info(`[scenes] choice prompt after ${this.lastSceneId}: ${choice.promptEn}`);
    this.pendingChoice = choice;
    this.choicePrompt = new ChoicePrompt((id) => this.resolveChoice(id));
    const localize = cinematicChinese && choice.approximated;
    const prompt = localize ? '要接受龙王的邀请吗？' : choice.promptEn || choice.promptJa;
    this.choicePrompt.show(prompt, choice.options.map((option) => ({
      id: option.id,
      label: localize ? (option.id === 'accept' ? '接受' : '拒绝') : option.labelEn || option.labelJa,
    })));
  }

  private updateChoice(_dt: number): void {
    const { input } = this.options;
    if (this.shouldHandleHotkeys()) {
      if (input.keyboard.takeEdge('Escape')) {
        this.resolveChoice('accept');
        return;
      }
      for (const code of ['Space', 'KeyE', 'Enter', 'Digit1']) {
        if (input.keyboard.takeEdge(code)) {
          this.resolveChoice('accept');
          return;
        }
      }
      if (input.keyboard.takeEdge('Digit2')) {
        this.resolveChoice('decline');
        return;
      }
    }
    // The DOM buttons own the clicks; discard canvas clicks so the game does
    // not resume behind the prompt.
    input.pointer.consumeClicks();
    input.consumeTouchActions();
  }

  private resolveChoice(id: string): void {
    const choice = this.pendingChoice;
    if (!choice) return;
    this.clearSceneInput();
    this.choicePrompt?.dispose();
    this.choicePrompt = null;
    this.pendingChoice = null;
    if (choice !== null && id === 'decline') {
      const option = choice.options.find((candidate) => candidate.id === 'decline');
      if (option !== undefined && option.nextBlock === null && choice.approximated) {
        this.options.hud.toast(
          cinematicChinese ? '拒绝分支尚未还原，将继续播放现有结局。' : 'The refusal branch is unavailable. Continuing to the ending.',
          'info',
        );
      }
    }
    if (this.startNextEndingBlock()) return;
    this.showCredits();
  }

  // -------------------------------------------------------------------------
  // W17 CutScene weather / timezone (CUT_SET_WEATHER 69 / CUT_SET_TIMEZONE 70)
  // -------------------------------------------------------------------------

  private snapshotEnvironment(): void {
    if (this.environmentSnapshot !== null) return;
    const scene = this.options.scene;
    const fog = scene.fog;
    const clock = this.options.clock;
    this.environmentSnapshot = {
      day: clock.day,
      fraction: clock.dayFraction,
      background: this.colorHex(scene.background),
      fogColor: fog === null ? null : this.colorHex(fog.color),
      fogNear: fog?.near ?? 45,
      fogFar: fog?.far ?? 170,
    };
  }

  /**
   * `CutWeatherCommand$$OnExecute` (RVA 0x434AA0, command 69) -> 
   * `SimulatorManager.ChangeWeatherAndTimeZoneInstant(Arg0)`. The port has no
   * sky-dome/WeatherEffect simulator, so the exported WeatherAsset preset is
   * applied as a recognisable fog/background substitute (+ rain/snow particles
   * for WeatherEffect 1/2 ids). Documented approximation.
   */
  private applyWeather(id: number): void {
    const preset = weatherPreset(id);
    if (preset === null) {
      this.reportMissingStream(`weather:${id}`);
      this.options.hud.toast(`CUT_SET_WEATHER ${id}: no exported weather preset`, 'info');
      return;
    }
    this.snapshotEnvironment();
    this.weatherId = id;
    const scene = this.options.scene;
    const snapshot = this.environmentSnapshot;
    const color = preset.fogColor === null ? snapshot?.background ?? null : preset.fogColor;
    if (color !== null) this.setColorHex(scene.background, color);
    if (scene.fog !== null) {
      if (color !== null) this.setColorHex(scene.fog.color, color);
      scene.fog.near = preset.fogNear;
      scene.fog.far = preset.fogFar;
    }
    const effect = preset.effect === 'rain' ? 'rain' : preset.effect === 'snow' ? 'snow' : null;
    this.fx?.setPrecipitation(effect);
    console.info(
      `[scenes] CUT_SET_WEATHER ${id} (${preset.name}, SkyDoom ${preset.skyDoom}) → ` +
      `${effect ?? preset.effect} fog ${preset.fogNear}/${preset.fogFar} (approximated)`,
    );
  }

  /**
   * `CUT_SET_TIMEZONE` (70) -> `TimeCourseSimulator.ToDaytime/Evening/Night`
   * (0/1/2) = day fractions 0 / 0.6 / 0.7 (GameConfig 26-28: 360/60/180 s of
   * a 600 s day). Values >= 3 are rejected by the original.
   */
  private applyTimezone(id: number): void {
    const fraction = timezoneFraction(id);
    if (fraction === null) {
      this.reportMissingStream(`timezone:${id}`);
      this.options.hud.toast(`CUT_SET_TIMEZONE ${id}: only 0/1/2 are valid`, 'info');
      return;
    }
    this.snapshotEnvironment();
    this.timezoneId = id;
    this.options.clock.restore(this.options.clock.day, fraction);
    console.info(
      `[scenes] CUT_SET_TIMEZONE ${id} (${timezoneLabel(id) ?? '?'}) → dayFraction ${fraction}`,
    );
  }

  /** Restores the level sky/fog/time (cutscene end) and the stage BGM. */
  private restoreEnvironment(): void {
    this.stopCutsceneBgm();
    const snapshot = this.environmentSnapshot;
    if (snapshot !== null) {
      this.options.clock.restore(snapshot.day, snapshot.fraction);
      const scene = this.options.scene;
      if (snapshot.background !== null) this.setColorHex(scene.background, snapshot.background);
      if (scene.fog !== null) {
        if (snapshot.fogColor !== null) this.setColorHex(scene.fog.color, snapshot.fogColor);
        scene.fog.near = snapshot.fogNear;
        scene.fog.far = snapshot.fogFar;
      }
      this.fx?.setPrecipitation(null);
      this.environmentSnapshot = null;
    }
    const changedAudio = this.sceneChangedMusic;
    this.sceneChangedMusic = false;
    this.weatherId = null;
    this.timezoneId = null;
    if (changedAudio) this.restoreStageBgm();
  }

  private colorHex(value: unknown): number | null {
    const color = value as { getHex?: () => number } | null;
    return typeof color?.getHex === 'function' ? color.getHex() : null;
  }

  private setColorHex(value: unknown, hex: number): void {
    const color = value as { setHex?: (value: number) => void } | null;
    color?.setHex?.(hex);
  }

  /**
   * TIMELINE / TIMELINE_SELF (3/15) and CUT_TIMELINE (65/66). The resolved
   * `TimelineListAsset._File` is classified into a shipped motion family
   * (`cbbm_id0` idle loops already; walk/run drive real locomotion) and a
   * procedural stand-in for named event clips the GLBs do not export. All
   * motions are non-blocking: text/WAIT steps keep advancing.
   */
  private playTimeline(actorId: number | null, clipId: number, clipName: string | null, self: boolean): void {
    const clip = clipName ?? this.cutsceneTable?.timelineFile(clipId) ?? null;
    const motion = timelineMotion(clip);
    this.lastTimelineClip = clip;
    this.lastTimelineMotion = motion;
    const npc = this.commandActor(actorId, self);
    if (npc === null) {
      // TIMELINE_SELF for the player: the ATTACH_BG flag / gesture is the
      // visible result, and no cutscene actor exists for this id.
      if (motion === 'flag') this.attachBackground(205);
      return;
    }
    if (clip === 'bos_ryuou_throne_talk' && npc.animation.clips.has('cbbm_th_id0')) {
      // Keep the seated loop while the specific talk timeline is unavailable.
      this.stopMotions(npc);
      npc.animation.play('idle','cbbm_th_id0');
      return;
    }
    switch (motion) {
      case 'idle':
        this.stopMotions(npc);
        npc.animation.play('idle', clip);
        return;
      case 'walk':
        this.startNpcWalk(npc, 'walk', 2.5, 2.2, clip);
        return;
      case 'run':
        this.startNpcWalk(npc, 'run', 4.0, 1.6, clip);
        return;
      case 'death':
        this.startNpcMotion(npc, 'death', 1.4, npc.x, npc.z, npc.scene.rotation.y);
        return;
      case 'hurt':
        this.startNpcMotion(npc, 'hurt', 1.0, npc.x, npc.z, npc.scene.rotation.y);
        return;
      case 'pop':
        this.startNpcMotion(npc, 'pop', 0.9, npc.x, npc.z, npc.scene.rotation.y);
        return;
      case 'attack':
        this.startNpcMotion(npc, 'attack', 1.2, npc.x, npc.z, npc.scene.rotation.y);
        return;
      default:
        this.startNpcGesture(npc, 0);
    }
  }

  private commandActor(actorId: number | null, self: boolean): NpcEntity | null {
    if (self) return this.cutStage?.actor(this.cutStage.copyId) ?? null;
    if (this.scenePlayer?.script.dioramaId && !this.cutStage) return null;
    return actorId === null ? this.sceneTargetNpc() : this.resolveActor(actorId);
  }

  private turnActor(actorId: number | null, right: boolean, degrees: number, self: boolean): void {
    const npc = this.commandActor(actorId, self);
    if (npc === null) return;
    const delta = (right ? -1 : 1) * (degrees === 0 ? 90 : degrees) * (Math.PI / 180);
    npc.scene.rotation.y += delta;
  }

  private showHideActor(actorId: number | null, show: boolean, self: boolean): void {
    const npc = this.commandActor(actorId, self);
    if (npc !== null) npc.scene.visible = show;
  }

  private startNpcGesture(npc: NpcEntity | null, _actionId: number): void {
    if (npc === null) return;
    this.startNpcMotion(npc, 'gesture', 2.0, npc.x, npc.z, npc.scene.rotation.y);
  }

  private startNpcWalk(
    npc: NpcEntity, kind: 'walk' | 'run', meters: number, seconds: number, clip: string | null,
  ): void {
    const yaw = npc.scene.rotation.y;
    const toX = npc.x - Math.sin(yaw) * meters;
    const toZ = npc.z - Math.cos(yaw) * meters;
    this.startNpcMotion(npc, kind, seconds, toX, toZ, yaw, clip);
  }

  private startNpcMotion(
    npc: NpcEntity, kind: 'walk' | 'run' | 'turn' | 'gesture' | 'hurt' | 'death' | 'pop' | 'attack',
    seconds: number, toX: number, toZ: number, toYaw: number,
    clip?: string | null,
  ): void {
    this.stopMotions(npc);
    if (kind === 'walk' || kind === 'run') npc.animation.play(kind, clip);
    this.npcMotions.push({
      npc, kind, elapsed: 0, seconds: Math.max(0.2, seconds),
      fromX: npc.x, fromZ: npc.z, toX, toZ,
      fromYaw: npc.scene.rotation.y, toYaw, scale: npc.scene.scale.x,
    });
  }

  private stopMotions(target?: NpcEntity): void {
    for (let i = this.npcMotions.length - 1; i >= 0; i--) {
      const { npc, scale } = this.npcMotions[i];
      if (target && target !== npc) continue;
      npc.scene.position.set(npc.x, npc.y, npc.z);
      npc.scene.rotation.z = 0;
      npc.scene.scale.set(scale, scale, scale);
      npc.animation.play('idle');
      this.npcMotions.splice(i, 1);
    }
  }

  private updateNpcMotions(dt: number): void {
    for (let i = this.npcMotions.length - 1; i >= 0; i--) {
      const motion = this.npcMotions[i];
      motion.elapsed += dt;
      const t = Math.min(1, motion.elapsed / motion.seconds);
      const eased = t * t * (3 - 2 * t);
      const npc = motion.npc;
      if (motion.kind === 'walk' || motion.kind === 'run' || motion.kind === 'turn') {
        npc.x = motion.fromX + (motion.toX - motion.fromX) * eased;
        npc.z = motion.fromZ + (motion.toZ - motion.fromZ) * eased;
        npc.scene.position.x = npc.x;
        npc.scene.position.z = npc.z;
        npc.scene.rotation.y = motion.fromYaw + (motion.toYaw - motion.fromYaw) * eased;
      } else if (motion.kind === 'gesture' || motion.kind === 'hurt') {
        npc.scene.position.x = npc.x + Math.sin(t * Math.PI * 6) * 0.08;
        npc.scene.position.z = npc.z;
        npc.scene.position.y = npc.y + Math.sin(t * Math.PI * 4) * 0.06;
        npc.scene.rotation.z = Math.sin(t * Math.PI * 6) * 0.12;
      } else if (motion.kind === 'attack') {
        const yaw = npc.scene.rotation.y;
        const push = Math.sin(t * Math.PI) * 0.6;
        npc.scene.position.x = npc.x - Math.sin(yaw) * push;
        npc.scene.position.z = npc.z - Math.cos(yaw) * push;
        npc.scene.position.y = npc.y + Math.sin(t * Math.PI) * 0.12;
      } else if (motion.kind === 'death') {
        npc.scene.position.y = npc.y - eased * 0.45;
        npc.scene.rotation.z = eased * 0.5;
      } else if (motion.kind === 'pop') {
        const scale = motion.scale * (0.2 + 0.8 * eased);
        npc.scene.scale.set(scale, scale, scale);
      }
      if (t >= 1) this.stopMotions(npc);
    }
  }

  // -------------------------------------------------------------------------
  // W16 farewell walk + ch4 ending + credits
  // -------------------------------------------------------------------------

  private nearestDoor(x: number, z: number): DoorSeed | null {
    const doors = [...this.rawDoors, ...this.qaDoors];
    let best: DoorSeed | null = null;
    let bestDistance = Infinity;
    for (const door of doors) {
      const distance = (door.x - x) ** 2 + (door.z - z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = door;
      }
    }
    return best;
  }

  /** Phase 5 precedes EventScene playback (phase 7). The local framing
   * looks from the approach toward the steps and the gate. */
  private startFarewellWalk(): boolean {
    const npc = this.sceneNpc;
    const route = this.cutStage?.route;
    if (!npc || !route) return false;
    const { start, end, dx, dz, seconds } = route;
    npc.animation.play('walk');
    this.beginCameraOverride();
    const x = dx * 5.5 + dz * 2;
    const z = dz * 5.5 - dx * 2;
    this.cameraRig.holdAt({
      x: end.x + x, y: end.y + 2.3, z: end.z + z,
      yaw: Math.atan2(x, z), pitch: -0.27,
    });
    this.options.hud.setChapterCurtain(0, '');
    this.farewellWalk = {
      npc, fromX: start.x, fromY: start.y, fromZ: start.z,
      toX: end.x, toZ: end.z, elapsed: 0, seconds,
    };
    this.updateFarewellWalk(0);
    return true;
  }

  private updateFarewellWalk(dt: number): void {
    const walk = this.farewellWalk;
    if (walk === null) return;
    walk.elapsed += dt;
    const t = Math.min(1, walk.elapsed / walk.seconds);
    const dx = walk.toX - walk.fromX;
    const dz = walk.toZ - walk.fromZ;
    const x = walk.fromX + dx * t;
    const z = walk.fromZ + dz * t;
    walk.npc.x = x;
    walk.npc.z = z;
    walk.npc.scene.position.set(x, walk.fromY + (walk.npc.y - walk.fromY) * t, z);
    walk.npc.scene.rotation.y = Math.atan2(-dx, -dz);
    if (t >= 1) this.finishFarewellWalk();
  }

  private finishFarewellWalk(): void {
    const walk = this.farewellWalk;
    if (walk === null) return;
    walk.npc.x = walk.toX;
    walk.npc.z = walk.toZ;
    walk.npc.scene.position.set(walk.toX, walk.npc.y, walk.toZ);
    walk.npc.scene.rotation.y = Math.atan2(walk.toX - walk.fromX, walk.toZ - walk.fromZ);
    walk.npc.animation.play('idle');
    this.farewellWalk = null;
    this.clearSceneInput();
    this.scenePlayer?.start();
  }

  /**
   * ch4 real ending hook (StageClearEvent farewell branch on stage 4 selects
   * the absent 12450 row; the story outcome is CutSceneAsset 2220 -> 2900 ->
   * 2930, called by EventScene4 rows 1980/2060/2508, then credits).
   */
  private startEnding(): boolean {
    const table = this.cutsceneTable;
    if (table === null) return false;
    const scripts = table.endingScripts(4).filter((script) => script.steps.length > 0);
    if (scripts.length === 0) return false;
    this.sceneStack.length = 0;
    this.choicePrompt?.dispose();
    this.choicePrompt = null;
    this.pendingChoice = null;
    this.endingActive = true;
    this.endingQueue = scripts;
    this.endingIndex = 0;
    return this.startNextEndingBlock();
  }

  private startNextEndingBlock(): boolean {
    if (this.endingIndex >= this.endingQueue.length) return false;
    const script = this.endingQueue[this.endingIndex];
    this.endingIndex++;
    this.chapterClear?.hold();
    this.beginScene(script, 'cutscene', `ENDING ${this.endingIndex}/${this.endingQueue.length}`);
    return true;
  }

  private showCredits(): void {
    this.leaveStage();
    this.stopCutsceneBgm();
    const rows = this.cutsceneTable?.credits() ?? [];
    if (rows.length === 0) {
      this.finishEnding();
      return;
    }
    this.creditsOverlay = new CreditsOverlay(rows, () => this.finishEnding());
    this.creditsOverlay.show();
    this.options.hud.setChapterCurtain(1, '');
    this.showCinematicBars(true);
  }

  private updateCredits(dt: number): void {
    const overlay = this.creditsOverlay;
    if (overlay === null) return;
    const { input } = this.options;
    if (this.shouldHandleHotkeys() && input.keyboard.takeEdge('Escape')) {
      overlay.skip();
      return;
    }
    const clicks = input.pointer.consumeClicks();
    const touch = input.consumeTouchActions();
    if (clicks.left + clicks.right + touch.interact + touch.attack + touch.dig + touch.place > 0) {
      overlay.skip();
      return;
    }
    overlay.update(dt);
  }

  private finishEnding(): void {
    this.clearSceneInput();
    this.creditsOverlay?.dispose();
    this.creditsOverlay = null;
    this.restoreEnvironment();
    this.leaveStage();
    this.cinematic?.setVignette(false);
    this.showCinematicBars(false);
    this.endingActive = false;
    this.endingQueue = [];
    this.endingIndex = 0;
    this.creditsPending = false;
    this.chapterClear?.release();
  }

  private logSceneFallbackOnce(): void {
    if (this.sceneFallbackLogged) return;
    this.sceneFallbackLogged = true;
    console.info('[scenes] missing chapter scene. Progress and recipe unlocks remain enabled.');
  }

  /** W15 QA readout: current scene script/line (null when no scene runs). */
  get qaSceneState(): {
    kind: string | null;
    running: boolean;
    line: number;
    total: number;
    text: string | null;
    skippable: boolean;
    durationHintSec: number | null;
  } | null {
    const player = this.scenePlayer;
    if (player === null) return null;
    return {
      kind: this.sceneKind,
      running: player.running,
      line: player.lineNumber,
      total: player.lineCount,
      text: player.currentLine?.text ?? null,
      skippable: player.script.skippable,
      durationHintSec: player.script.durationHintSec,
    };
  }

  /** QA-only: advance one text line through the same path as Space/E. */
  qaAdvanceScene(): boolean {
    return this.advanceScene();
  }

  /** QA-only: number of free-craft recipes in the system save (result unlock). */
  get qaFreeCraftRecipes(): number {
    return this.system.freeCraftRecipes.length;
  }

  /** QA-only: skip the running scene (same path as Esc/canvas click). */
  qaSkipScene(): boolean {
    return this.skipScene();
  }

  /** W16 QA readout: CutScene table, camera rig, ending and credits state. */
  get qaCutsceneState(): {
    table: boolean;
    sceneId: number | null;
    sceneDepth: number;
    endingActive: boolean;
    endingIndex: number;
    creditsPending: boolean;
    creditsShown: boolean;
    creditsProgress: number;
    creditsDurationSec: number;
    cameraActive: boolean;
    cameraBusy: boolean;
    cameraOverride: boolean;
    stageDiorama: number | null;
    stageLevel: string | null;
    stageReady: boolean;
    stageActors: readonly number[];
    farewellClip: string | null;
    sceneNpc: number | null;
    farewellWalk: boolean;
    flagAttached: boolean;
    lightPillar: boolean;
    choicePending: boolean;
    choiceApproximated: boolean;
    bgmId: number | null;
    bgmCue: string | null;
    bgmPlaying: boolean;
    meId: number | null;
    meCue: string | null;
    lastSceneId: number | null;
    lastSceneChoiceApproximated: boolean | null;
    lastSceneChoiceOptions: readonly string[];
    weatherId: number | null;
    weatherEffect: 'clear' | 'overcast' | 'dark' | 'rain' | 'snow' | null;
    timezoneId: number | null;
    dayFraction: number;
    bgAttachment: {
      id: number;
      kind: 'flag' | 'model' | 'placeholder';
      label: string;
      approximated: boolean;
    } | null;
    lastTimelineClip: string | null;
    lastTimelineMotion: string | null;
    missingStreams: readonly string[];
  } {
    const bgAttachment = this.fx?.flagAttached === true
      ? { id: 205, kind: 'flag' as const, label: '旗手持ち用', approximated: true }
      : this.fx?.attachmentInfo ?? null;
    const preset = this.weatherId === null ? null : weatherPreset(this.weatherId);
    return {
      table: this.cutsceneTable !== null,
      sceneId: this.scenePlayer?.script.id ?? null,
      sceneDepth: this.sceneStack.length,
      endingActive: this.endingActive,
      endingIndex: this.endingIndex,
      creditsPending: this.creditsPending,
      creditsShown: this.creditsOverlay !== null,
      creditsProgress: this.creditsOverlay?.model.progress ?? 0,
      creditsDurationSec: this.creditsOverlay?.model.durationSec ?? 0,
      cameraActive: this.cameraRig.active,
      cameraBusy: this.cameraRig.busy,
      cameraOverride: this.cameraOverride,
      stageDiorama: this.cutStage?.descriptor.id ?? null,
      stageLevel: this.cutStage?.descriptor.level ?? null,
      stageReady: this.cutStage?.ready === true,
      stageActors: this.cutStage?.cast.npcs.filter((npc) => npc.scene.visible).map((npc) => npc.actorId) ?? [],
      farewellClip: this.farewellWalk?.npc.animation.activeClip ?? null,
      sceneNpc: this.sceneNpc?.actorId ?? null,
      farewellWalk: this.farewellWalk !== null,
      flagAttached: this.fx?.flagAttached ?? false,
      lightPillar: this.fx?.pillarActive ?? false,
      choicePending: this.choicePrompt !== null,
      choiceApproximated: this.pendingChoice?.approximated ?? false,
      bgmId: this.cutsceneBgmId,
      bgmCue: this.cutsceneBgmCue,
      bgmPlaying: this.cutsceneBgmPlaying,
      meId: this.lastMeId,
      meCue: this.lastMeCue,
      lastSceneId: this.lastSceneId,
      lastSceneChoiceApproximated: this.lastSceneChoice === null ? null : this.lastSceneChoice.approximated,
      lastSceneChoiceOptions: this.lastSceneChoice?.options.map((option) => option.id) ?? [],
      weatherId: this.weatherId,
      weatherEffect: preset === null ? null : preset.effect,
      timezoneId: this.timezoneId,
      dayFraction: this.options.clock.dayFraction,
      bgAttachment,
      lastTimelineClip: this.lastTimelineClip,
      lastTimelineMotion: this.lastTimelineMotion,
      missingStreams: [...this.missingCutsceneStreams],
    };
  }

  /** QA-only: answer the ch4 2900 prompt (accept or decline). */
  qaChoose(accept: boolean): boolean {
    if (this.choicePrompt === null) return false;
    this.choicePrompt.pick(accept ? 'accept' : 'decline');
    return true;
  }

  /** QA-only: start a CutScene block directly (no-op when the table is absent). */
  qaStartCutscene(id: number): boolean {
    const table = this.cutsceneTable;
    if (table === null) return false;
    const script = table.script(id);
    if (script === null) return false;
    this.sceneStack.length = 0;
    this.choicePrompt?.dispose();
    this.choicePrompt = null;
    this.pendingChoice = null;
    this.beginScene(script, 'cutscene', `CUTSCENE ${id}`);
    this.chapterClear?.hold();
    return true;
  }

  /** QA-only: start the ch4 ending sequence directly. */
  qaStartEnding(chapter = 4): boolean {
    this.endingActive = false;
    this.sceneStack.length = 0;
    this.choicePrompt?.dispose();
    this.choicePrompt = null;
    this.pendingChoice = null;
    if (chapter !== 4) return false;
    return this.startEnding();
  }

  /** QA-only: CutScene entry ids shipped by the table. */
  get qaCutsceneEntries(): readonly number[] {
    return this.cutsceneTable?.entryPoints() ?? [];
  }

  /** QA-only: exported/synthetic choice for a block (branch data receipt). */
  qaChoiceFor(entry: number): SceneChoice | null {
    return this.cutsceneTable?.choice(entry) ?? null;
  }

  /** QA-only: skip credits (same path as Esc/click). */
  qaSkipCredits(): boolean {
    if (this.creditsOverlay === null) return false;
    this.creditsOverlay.skip();
    return true;
  }

  private handleChapterPhase(phase: ChapterClearPhase): void {
    const def = this.chapterDefinition;
    const hud = this.options.hud;
    const chapter = def?.id ?? this.options.chapter;
    const clear = cinematicChinese ? `第 ${chapter} 章 通关` : `CHAPTER ${chapter} CLEAR`;
    const complete = cinematicChinese ? `第 ${chapter} 章 结算` : `CHAPTER ${chapter} COMPLETE`;
    switch (phase) {
      case 'announce':
        this.prepareFarewell(chapter);
        hud.setChapterLabel(this.chapterLabelText());
        hud.toast(clear, 'good');
        hud.setChapterCurtain(0.12, clear);
        break;
      case 'farewell': {
        // W16: ch4's 12450 row is absent; the real outcome is the CutScene
        // ending block (2220 -> 2900 -> 2930) followed by credits.
        if (chapter === 4 && this.startEnding()) break;
        // Chapters 1–3 approach the gate before the spoken farewell.
        const table = this.options.chapterScenes ?? null;
        if (table === null) {
          this.logSceneFallbackOnce();
          hud.toast(cinematicChinese ? '告别剧情暂不可用，继续结算。' : 'Farewell unavailable. Continuing to results.', 'info');
          break;
        }
        const script = table.farewell(chapter);
        if (script === null) break; // absent row is the correct ch4 behaviour.
        this.chapterClear?.hold();
        if (!this.beginScene(script, 'farewell', clear)) this.chapterClear?.release();
        break;
      }
      case 'fade':
        hud.setChapterCurtain(0.2, clear);
        break;
      case 'flag':
        this.persistChapterClear();
        break;
      case 'result': {
        // The previous phase persists recipe unlocks even without a results table.
        const table = this.options.chapterScenes ?? null;
        const unlocked = this.options.recipes.freeCraftFor(chapter);
        if (unlocked.length > 0) {
          hud.toast(
            cinematicChinese ? `解锁 ${unlocked.length} 个自由建造配方` : `${unlocked.length} Free Craft recipes unlocked`,
            'good',
          );
        }
        const script = table?.result(chapter) ?? null;
        if (script === null) {
          this.logSceneFallbackOnce();
          hud.setChapterCurtain(1, complete);
          break;
        }
        this.chapterClear?.hold();
        if (!this.beginScene(script, 'result', complete)) this.chapterClear?.release();
        break;
      }
      case 'next': {
        const next = def?.nextChapter ?? null;
        hud.setChapterCurtain(0, '');
        hud.setChapterLabel(this.chapterLabelText());
        if (next === null) {
          hud.toast(cinematicChinese ? '故事通关' : 'Story complete', 'good');
          break;
        }
        const startLevel = this.options.chapters?.get(next)?.startLevel ?? '';
        hud.toast(
          cinematicChinese
            ? (startLevel ? (next === 5 ? '进入自由建造' : `进入第 ${next} 章`) : '下一章暂不可用')
            : (startLevel ? (next === 5 ? 'Entering Free Craft' : `Entering chapter ${next}`) : 'Next chapter unavailable'),
          'good',
        );
        if (startLevel.length > 0) this.options.onChapterAdvance?.(next, startLevel);
        break;
      }
      case 'done':
        this.chapterClear = null;
        break;
    }
  }

  /** The persistent step: system flag + system save + world save. */
  private persistChapterClear(): void {
    const def = this.chapterDefinition;
    const chapter = def?.id ?? this.options.chapter;
    if (chapter <= 0) return;
    this.system = applyChapterClear(this.system, chapter);
    this.system = applyFreeCraftUnlock(this.system, this.options.recipes.freeCraftFor(chapter));
    const systemSaved = this.saveSystem();
    const worldSaved = this.saveNow('chapter-clear');
    this.options.hud.setChapterLabel(this.chapterLabelText());
    if (!systemSaved || !worldSaved) {
      this.options.hud.toast(cinematicChinese ? '通关记录未完整保存，请检查存储空间' : 'Chapter clear was not fully saved. Check storage.', 'warn');
      return;
    }
    this.options.hud.toast(
      cinematicChinese ? `已保存第 ${chapter} 章通关记录` : `Chapter ${chapter} clear saved`,
      'good',
    );
  }

  /** QA/readout state of the chapter flow. */
  get chapterState(): {
    chapter: number;
    name: string | null;
    phase: ChapterClearPhase | null;
    running: boolean;
    done: boolean;
    endQuest: number | null;
    nextChapter: number | null;
    cleared: boolean;
    systemCleared: readonly number[];
    systemFlags: readonly number[];
    /** Wave 9 matrix receipt fields. */
    questCount: number;
    startLevel: string | null;
    ownerPlaced: boolean;
  } {
    return {
      chapter: this.options.chapter,
      name: this.chapterDefinition?.name.ja ?? null,
      phase: this.chapterClear === null ? null : this.chapterClear.phase,
      running: this.chapterClear?.running ?? false,
      done: this.chapterClear?.done ?? false,
      endQuest: this.chapterDefinition?.endQuest ?? null,
      nextChapter: this.chapterDefinition?.nextChapter ?? null,
      cleared: this.chapterCleared,
      systemCleared: this.system.chaptersCleared,
      systemFlags: this.system.systemFlags,
      questCount: this.chapterDefinition?.questIds.length ?? this.chapterQuests().length,
      startLevel: this.chapterDefinition?.startLevel ?? this.options.levelName,
      ownerPlaced: this.chapterOwnerPlaced,
    };
  }

  /**
   * QA-only: force-completes a quest of the current chapter (bypasses its
   * condition, not the chapter gate) and runs the same completion path as a
   * real turn-in. Returns false for unknown quest ids.
   */
  qaCompleteQuest(questId: number): boolean {
    const quest = this.options.quests.get(questId);
    if (quest === undefined) return false;
    this.questPhases.set(questId, 'completed');
    this.options.hud.toast(`QA: quest ${questId} forced completed`, 'good');
    this.refreshQuests();
    this.checkChapterEnd();
    return true;
  }

  /**
   * QA-only: completes the chapter's derived end quest so the stage-clear
   * machine (announce → farewell stub → fade → flag → result stub → next) can
   * be observed without playing the full chain. Returns the end quest id or 0.
   */
  qaCompleteChapter(): number {
    const endQuest = this.chapterDefinition?.endQuest ?? null;
    if (endQuest === null) return 0;
    return this.qaCompleteQuest(endQuest) ? endQuest : 0;
  }

  /** QA-only: dumps the current chapter quest phases (id -> phase). */
  qaChapterQuests(): { id: number; name: string; phase: QuestPhase }[] {
    return this.chapterQuests().map((quest) => ({
      id: quest.id,
      name: this.options.quests.name(quest),
      phase: this.options.quests.phaseOf(quest, this.questPhases, this.questContext()),
    }));
  }

  // -------------------------------------------------------------------------
  // Hotbar / crafting / rooms
  // -------------------------------------------------------------------------

  private changedGear():void {
    this.cancelStrike();
    void this.options.audio?.playSe('se_kettei',{volume:.6});
    this.afterInventoryChange();
    this.saveNow('auto');
  }

  toggleEquipment():void {
    const {hud,items,icons,screens,onEquipment}=this.options;
    const gear=this.inventory.equipment;
    if (!gear || this.inFilm || this.dialogue || this.travel.open) return;
    const close=()=>{
      this.equipmentMenu.close();
      onEquipment?.(gear.look);
      this.options.input.pointer.consumeClicks();
      this.options.input.pointer.consumeWheel();
    };
    if (this.equipmentMenu.open) return close();
    screens?.closeAll();
    if (hud.isCraftOpen) hud.toggleCraft(false);
    if (hud.isQuestOpen) hud.toggleQuests(false);
    const selected=this.inventory.selectedSlot?.item ?? 0;
    const slot = gear.gear(selected)?.slot ?? (gear.tool ? gear.active : 2);
    this.equipmentMenu.show({bag:this.inventory,gear,items,icons,close,changed:()=>this.changedGear()},slot);
    onEquipment?.({...gear.look,preview:true});
  }

  selectSlot(index: number): void {
    if (index !== this.inventory.selected) void this.options.audio?.playSe('se_inventory');
    this.inventory.select(index);
    this.refreshHotbar();
    if (this.options.screens?.which === 'inventory') this.refreshInventoryScreenData();
  }

  toggleStationless(enabled: boolean): void {
    this.stationless = this.options.player.allowFlight && enabled;
    this.refreshCraftEntries();
  }

  refreshHotbar(): void {
    const { items, icons, hud } = this.options;
    hud.setHotbar({
      slots: this.inventory.slots,
      overflow: this.inventory.overflow.length,
      selected: this.inventory.selected,
      itemName: (itemId) => items.name(itemId),
      iconUrl: (itemId) => icons.url(itemId),
    });
    // Stage 3F/G: the dynamic 放置/使用 button follows the hotbar selection.
    // Both inventory contents and the selected slot funnel through here, so the
    // touch button can never go stale. Facts come straight from ItemDefinition
    // (ItemUseAsset._Block/_BGParts/_Action + ItemAsset._Kind/_Category).
    const held = this.inventory.selectedSlot?.item;
    const def = held ? items.get(held) : undefined;
    this.options.input.touch.setHeldItem(def ? {
      id: def.id, block: def.block, bgPart: def.bgPart,
      action: def.use, kind: def.kind, category: def.category,
    } : null);
  }

  // -------------------------------------------------------------------------
  // Wave 9: portable inventory (I) / map-time (M) screens
  // -------------------------------------------------------------------------

  /** Pure-shaped data for the vendored inventory screen (9-slot grid). */
  inventoryScreenData(): InventoryScreenData {
    // W10b: PLACE needs a live voxel target; the inventory overlay keeps the
    // camera raycast running, so `hover` is current even while the menu is open.
    return inventoryScreenData(
      this.inventory,
      this.options.items,
      this.options.icons,
      undefined,
      { canPlace: (this.buildHover ?? this.hover) !== null },
    );
  }

  /** Equipment is available even with an empty hotbar selection. */
  inventoryItemAction(action: 'use' | 'place' | 'close' | 'equipment'): void {
    if (action === 'close') {
      this.options.screens?.closeAll();
      return;
    }
    if (action === 'place') {
      this.options.screens?.closeAll();
      this.placeOnce();
      return;
    }
    const slot = this.inventory.selectedSlot;
    const item = slot === null ? undefined : this.options.items.get(slot.item);
    if (action==='equipment' || item?.equipment) {
      this.toggleEquipment();
      return;
    }
    if(slot && !this.tutorial && (MEALS.has(slot.item)||[1,2,13,29,31,32,37].includes(slot.item))){
      this.options.screens?.closeAll();
      this.placeOnce();
      return;
    }
    this.toast(item?'此物品无法直接使用':'请先选择物品','warn');
  }

  /** I: 9-slot grid + item detail line; releases the pointer lock while open. */
  toggleInventoryScreen(): void {
    const screens = this.options.screens;
    if (screens === null || screens === undefined) {
      this.toast('背包暂不可用', 'warn');
      return;
    }
    if (screens.which === 'inventory') {
      screens.closeAll();
      return;
    }
    screens.openInventory(this.inventoryScreenData());
  }

  private refreshInventoryScreenData(): void {
    this.options.screens?.updateInventory(this.inventoryScreenData());
  }

  /** Region label = chapter label (chapter N · name), else the level name. */
  private regionLabel(): string | null {
    const def = this.chapterDefinition;
    if (def !== null) {
      const name = def.name.zh ?? def.name.en ?? def.name.ja ?? '';
      return `第 ${def.id} 章${name.length > 0 ? ` · ${name}` : ''}`;
    }
    return this.options.levelName;
  }

  /** Active/ready quests of the current chapter (map beacon list). */
  private activeQuestRows(): { id: number; name: string }[] {
    const ctx = this.questContext();
    const rows: { id: number; name: string }[] = [];
    for (const quest of this.chapterQuests()) {
      const phase = this.options.quests.phaseOf(quest, this.questPhases, ctx);
      if (phase === 'active' || phase === 'ready') {
        rows.push({ id: quest.id, name: this.options.quests.name(quest) });
      }
    }
    return rows;
  }

  mapTimeScreenData(): MapTimeView {
    return {...mapTimeScreenData(this.options.clock, this.regionLabel(), this.activeQuestRows()),yaw:this.options.player.yaw};
  }

  /** M: day/time + region + active quests on the authored compass. */
  toggleMapTimeScreen(): void {
    const {chapterMap:map,player}=this.options;
    if(map){
      this.options.screens?.closeAll();
      const {x,z}=player.position;
      const info=this.mapTimeScreenData(),goals=new Map<number,ChapterSite[]>();
      for(const q of this.chapterQuests())if(info.quests.some(r=>r.id===q.id))goals.set(q.id,this.goalSites(q));
      this.atlas.show({map,player:player.position,info,goals,
        visited:this.discovered,target:this.waypoint,town:map.site(this.chapterDefinition?.townLevel??''),
        current:map.at(x,z),label:s=>this.placeName(s),canTravel:s=>this.canTravel(s),
        select:(site,go)=>{
          if(go && site)void this.goToSite(site);
          else {this.waypoint=site;this.saveNow('auto');}
        }});
      return;
    }
    const screens = this.options.screens;
    if (screens === null || screens === undefined) {
      this.toast('暂时无法打开地图与时钟', 'warn');
      return;
    }
    if (screens.which === 'map-time') {
      screens.closeAll();
      return;
    }
    screens.openMapTime(this.mapTimeScreenData());
  }

  /** Esc-close hook for the HUD buttons / QA helpers. */
  closeScreens(): void {
    this.atlas.close();
    this.options.screens?.closeAll();
  }

  openCraftList(id=0): void {
    this.selectedStation = id;
    this.refreshCraftEntries();
  }

  refreshCraftEntries(): void {
    const { recipes, hud } = this.options;
    const entries: CraftEntry[] = [];
    for (const recipe of recipes.openAtStage(this.craftStage(),new Set(this.system.freeCraftRecipes))) {
      if (this.selectedStation && !recipe.stations.includes(this.selectedStation)) continue;
      entries.push(this.craftEntry(recipe));
    }
    hud.setCraftEntries(entries);
  }

  /** 1-based recipe stage column (chapter); debug/unattributed rows use 1. */
  private craftStage(): number {
    const chapter = this.options.chapter;
    return chapter >= 1 && chapter <= 5 ? chapter : 1;
  }

  private hasStation(item: number): boolean {
    const id = this.options.items.get(item)?.bgPart;
    if (!id) return false;
    const {player,config}=this.options;
    // Native uses the station collider (CraftStationGimmick.OnCollision).
    // The Web pack has no collision-shape export, so use the part footprint
    // plus the player cylinder instead of the old 32-cell radius.
    for (const entry of this.partAtCell.entries()) {
      if (entry.target.key !== id) continue;
      if (stationInReach({...entry, target: entry.target}, player.position, config.playerWidth, config.playerHeight)) return true;
    }
    return false;
  }

  private craftOptions(): CraftOptions {
    return {
      stage: this.craftStage(),
      requireStation: !this.stationless,
      freeCraftRecipes: new Set(this.system.freeCraftRecipes),
      stationAvailable: station => (!this.selectedStation || this.selectedStation===station.id) && this.hasStation(station.item),
      reserveFor: item => item === 530 && this.options.chapter === 4 && this.questPhases.get(129) !== 'completed'
        ? 129 : item === 511 && this.options.chapter === 2 && this.questPhases.get(62) !== 'completed' ? 62 : undefined,
    };
  }

  private craftEntry(recipe: RecipeDefinition): CraftEntry {
    const { recipes, items, icons } = this.options;
    const check = recipes.check(recipe, this.inventory, this.craftOptions());
    const materials = check.quantities.map(({item,need,have,reservedFor}) => ({
      name: items.name(item), need, have, reservedFor,
    }));
    const statusText = craftStatus(check, id => items.name(id));
    return {
      recipeId: recipe.id,
      productName: items.name(recipe.item),
      productCount: recipe.count,
      productStock: this.inventory.count(recipe.item),
      // 分类名走 TextAssetCH 官方简中映射（A 原数据）；zh 兜底 ja，再兜底占位。
      category: recipes.categoryName(recipe.category, items.locale) ?? `category ${recipe.category}`,
      status: check.status,
      statusText,
      canCraft: check.status === 'ok',
      materials,
      stations: recipes.stationNamesOf(recipe,items.locale),
      iconUrl: icons.url(recipe.item),
      materialIcons: check.quantities.map((material) => icons.url(material.item)),
    };
  }

  /** 单批制作；count>1 = v2.1 步进器批量制作（逐批扣料、聚合提示，
   *  尾批缺料即停保留已成批）。count 缺省 1 = 旧行为逐字不变。 */
  craft(recipeId: number, count = 1): void {
    const { recipes, items, hud } = this.options;
    const recipe = recipes.get(recipeId);
    if (recipe === undefined) {
      hud.toast('没有找到这个配方', 'warn');
      return;
    }
    const batches = Math.max(1, Math.min(9, Math.floor(count) || 1));
    let crafted = 0;
    let produced = 0;
    let overflow = 0;
    let confirmation: Promise<number | null> | undefined;
    for (let i = 0; i < batches; i++) {
      const result = recipes.craft(recipe, this.inventory, this.craftOptions());
      if (!result.ok) {
        if (crafted === 0) {
          hud.toast(items.name(recipe.item) + '　' + craftStatus(result.check, id => items.name(id)), 'warn');
          return;
        }
        break;
      }
      crafted++;
      this.crafted.set(recipe.id, (this.crafted.get(recipe.id) ?? 0) + 1);
      if (i === 0) confirmation = this.options.audio?.playSe('se_kettei_craft');
      if (result.produced) {
        produced += result.produced.count;
        overflow += result.produced.overflow;
      }
    }
    if (produced > 0) void this.pickupFeedback(confirmation, produced);
    const overflowNote = overflow > 0 ? '（放入行囊）' : '';
    hud.toast(crafted === 1
      ? `制作了${items.name(recipe.item)} ×${recipe.count}${overflowNote}`
      : `制作了${items.name(recipe.item)} ×${recipe.count * crafted}（${crafted} 批）${overflowNote}`, 'good');
    this.afterInventoryChange();
    this.refreshQuests();
  }

  private townRepair(placed?: BgPartCellCoord) {
    const {store}=this.options;
    const bgMarkers=this.localMarkers;
    return repairProgress(bgMarkers,(x,y,z)=>store.getBlock(x,y,z),placed);
  }

  /** Latch the actual five installations even before accepting the request.
   * Recheck on room scans for restored worlds. The sound is placement only. */
  private checkTownRepair(placed?: BgPartCellCoord): boolean {
    if (!this.isFirstTown || this.claimed.has(REPAIR_CLAIM)) return false;
    const {count,correct}=this.townRepair(placed);
    if (count === REPAIR_TOTAL) this.claimed.add(REPAIR_CLAIM);
    return correct;
  }

  private scanRoom(announce: boolean): void {
    const { player, hud } = this.options;
    const origin = {
      x: Math.floor(player.position.x),
      y: Math.floor(player.position.y),
      z: Math.floor(player.position.z),
    };
    const scan = this.doorScan(origin);
    const { results, unresolved, resolution } = scan;

    const best = results.find((result) => result.ok && result.match !== null)
      ?? results.find((result) => result.ok)
      ?? null;
    // Most informative failure: the result that got furthest through the state
    // machine (frame 0 ... light 6), so a door that passes the frame but hits
    // the area cap is reported instead of an arbitrary earlier failure.
    const worst = results.reduce<DoorRoomResult | null>(
      (acc, result) => (result.ok ? acc : acc === null || result.progress > acc.progress ? result : acc),
      null,
    );
    if (this.options.levelName === this.chapterDefinition?.townLevel) {
      this.checkTownRepair();
      const counted: RoomFootprint[] = [];
      let total = 0;
      for (const result of results) {
        const fp = result.footprint;
        if (!result.ok || !fp || counted.some(c => Math.abs(c.doorY-fp.doorY) <= 2 && [...fp.cells].some(cell => c.cells.has(cell)))) continue;
        counted.push(fp);
        total += result.score ?? 0;
      }
      this.townScore = Math.max(this.townScore,total);
    }
    for (const result of results) {
      if (!result.ok) continue;
      for (const candidate of result.candidates) if (candidate.satisfied) this.claimed.add('room:' + candidate.room.id);
    }
    this.roomEnclosed = best !== null;
    this.roomMatchId = best?.match?.room.id ?? null;
    const doorSummary = `${resolution.length} door record(s), ${resolution.filter((entry) => entry.resolved !== null).length} resolved`
      + (unresolved > 0 ? `, ${unresolved} unresolved` : '');

    if (results.length === 0) {
      const reason = unresolved > 0
        ? `${unresolved} door record(s) in the window but no anchor/rotation passed the frame predicate`
        : 'no door bgPart in the scan window (the real algorithm is door-seeded)';
      hud.setRoom(`room: — (${reason})`);
      if (announce) hud.toast(reason, 'warn');
      this.refreshQuests();
      return;
    }

    const key = best === null
      ? `${worst?.reason ?? 'no room'}:${worst?.progress ?? 0}`
      : `${best.size?.x}x${best.size?.z}:${best.match?.room.id ?? 'none'}:${best.side}`;
    if (announce || key !== this.lastRoomKey) {
      this.lastRoomKey = key;
      if (best !== null && best.match !== null) {
        hud.toast(`room recognised: ${roomLabel(best.match)} (door side ${best.side})`, 'good');
      } else if (best !== null) {
        const closest = best.candidates[0];
        const missing = closest === undefined
          ? ''
          : ` · closest ${closest.room.kind.en ?? closest.room.name.ja}: missing ` +
            closest.missing.map((entry) => `${entry.name ?? entry.objectId} ×${entry.required}`).join(', ');
        hud.toast(`enclosed ${best.size?.x}x${best.size?.z} (${best.area} cells), no match${missing}`, 'warn');
      } else if (announce) {
        hud.toast(`not a room: ${worst?.reason ?? 'no room'} (${doorSummary})`, 'warn');
      }
    }

    if (best === null) {
      const failure = worst?.reason ?? 'no room';
      hud.setRoom(`room: — (${failure}) · ${doorSummary}`);
    } else {
      const name = best.match !== null
        ? roomLabel(best.match)
        : `enclosed ${best.size?.x}x${best.size?.z}, no match`;
      const objects = best.objects.length > 0
        ? best.objects.map((entry) => `${entry.objectId}×${entry.count}`).join(' ')
        : 'no room objects';
      const missing = best.match === null && best.candidates[0] !== undefined
        ? ` · missing ${best.candidates[0].missing
            .map((entry) => `${entry.name ?? entry.objectId} ${entry.have}/${entry.required}`)
            .join(', ')}`
        : '';
      hud.setRoom(
        `room: ${name} · ${best.area} cells (${best.size?.x}×${best.size?.z}) · door side ${best.side} · ${objects}${missing} · ${doorSummary}`,
      );
    }
    this.refreshQuests();
  }

  /**
   * Collects door seeds (raw header records through `resolveDoorSeed`) and runs
   * the state machine for every door × side in the scan window. Shared by the
   * HUD scan and the QA report.
   */
  private doorScan(origin: { x: number; y: number; z: number }): {
    results: DoorRoomResult[];
    unresolved: number;
    resolution: {
      raw: DoorSeed;
      resolved: { x: number; y: number; z: number; dir: number; shiftX: number; shiftZ: number; dy: number; distance: number } | null;
    }[];
  } {
    const { blockTable, rooms, roomParts } = this.options;
    const windowXZ = rooms.limits.maxWidth + 5;
    const allDoors: DoorSeed[] = [...this.qaDoors];
    const resolution: {
      raw: DoorSeed;
      resolved: { x: number; y: number; z: number; dir: number; shiftX: number; shiftZ: number; dy: number; distance: number } | null;
    }[] = [];
    let unresolved = 0;
    for (const raw of this.rawDoors) {
      if (Math.abs(raw.x - origin.x) > windowXZ + 2 || Math.abs(raw.z - origin.z) > windowXZ + 2) continue;
      if (Math.abs(raw.y - origin.y) > 10) continue;
      const resolved = resolveDoorSeed(this.voxels, raw);
      resolution.push({
        raw,
        resolved: resolved === null
          ? null
          : {
            x: resolved.seed.x,
            y: resolved.seed.y,
            z: resolved.seed.z,
            dir: resolved.seed.dir,
            shiftX: resolved.seed.x - raw.x,
            shiftZ: resolved.seed.z - raw.z,
            dy: resolved.dy,
            distance: resolved.distance,
          },
      });
      if (resolved === null) {
        unresolved++;
        continue;
      }
      allDoors.push(resolved.seed);
    }
    const results: DoorRoomResult[] = [];
    for (const door of allDoors) {
      if (Math.abs(door.x - origin.x) > windowXZ || Math.abs(door.z - origin.z) > windowXZ) continue;
      if (Math.abs(door.y - origin.y) > 10) continue;
      for (const side of [-1, 1] as const) {
        results.push(detectDoorRoom(
          this.voxels,
          blockTable,
          door,
          {
            rooms,
            parts: roomParts,
            existing: [],
            doors: allDoors,
            lampBlockId: rooms.lampBlockId,
            lightApproximation: true,
            partAt: (x, y, z) => this.partAtCell.get(`${x},${y},${z}`),
          },
          side,
        ));
      }
    }
    return { results, unresolved, resolution };
  }

  /**
   * QA-only (`?qa=1`): per-door anchor resolution and best check stage. Lets the
   * browser QA read the same numbers as `scripts/inspect-wave6-resolve.mjs`.
   */
  qaDoorReport(): {
    doorsInWindow: number;
    unresolved: number;
    resolution: unknown[];
    results: {
      x: number; y: number; z: number; dir: number; width: number;
      side: -1 | 1; progress: number; ok: boolean; reason: string;
      size: { x: number; z: number } | null; area: number;
    }[];
  } {
    const origin = {
      x: Math.floor(this.options.player.position.x),
      y: Math.floor(this.options.player.position.y),
      z: Math.floor(this.options.player.position.z),
    };
    const scan = this.doorScan(origin);
    return {
      doorsInWindow: scan.resolution.length,
      unresolved: scan.unresolved,
      resolution: scan.resolution,
      results: scan.results.map((result) => ({
        x: result.door.x, y: result.door.y, z: result.door.z,
        dir: result.door.dir, width: result.door.width, side: result.side,
        progress: result.progress, ok: result.ok, reason: result.reason,
        size: result.size, area: result.area,
      })),
    };
  }

  private afterInventoryChange(): void {
    const max = this.maxHealth();
    if (max !== this.playerMaxHp) {
      this.playerMaxHp = max;
      this.playerHp = Math.min(this.playerHp, max);
      this.options.hud.setPlayerHp(this.playerHp, max);
    }
    const gear=this.inventory.equipment;
    if (gear) this.options.onEquipment?.({...gear.look,preview:this.equipmentMenu.open});
    for (const slot of [...this.inventory.slots, ...this.inventory.overflow]) {
      if (slot !== null) this.seenItems.add(slot.item);
    }
    this.refreshHotbar();
    if (this.options.hud.isCraftOpen) this.refreshCraftEntries();
    if (this.options.screens?.which === 'inventory') this.refreshInventoryScreenData();
    this.refreshQuests();
  }

  private shouldHandleHotkeys(): boolean {
    const active = document.activeElement;
    if (active === null) return true;
    const tag = active.tagName;
    return tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA';
  }

  private toast(text: string, kind: 'info' | 'warn' | 'good' = 'info'): void {
    this.options.hud.toast(text, kind);
  }

  /**
   * v1.5 verb for prompts: "按 T" on keyboard/gamepad, "点旅行" on touch.
   * Never hand-writes a key name, so touch text stays free of keyboard letters.
   */
  private press(action: ActionId): string {
    return pressHint(action);
  }

  /** Movement/verb help for the journey panel, one line per live input state. */
  private controlHelp(): string {
    const mode = inputMode();
    // v2.3 叠词修复：H()=hint() 已含动作标签（触屏「交谈」/键盘「交谈 E」），
    // 旧模板在其后再拼裸动词产出「交谈交谈，装备装备」等叠词；只保留组合
    // 成语式后缀（挖掘平挥 / 攻击平挥），标签短语后仅接标点。
    if (mode === 'touch') {
      return '左下摇杆移动，右下按钮' + H('jump') + '，' + H('interact') + '，' +
        H('equip') + '，' + H('weapon') + '。' + H('dig') + '平挥，长按下打，' + H('place') + '。';
    }
    if (mode === 'gamepad') {
      return '左摇杆移动，右摇杆视角，' + H('jump') + '，' + H('interact') + '，' +
        H('attack') + '平挥，' + H('place') + '，' + H('cancel') + '。';
    }
    return 'WASD 移动，按住 Z 慢走，Shift 冲刺，' + H('jump') + '，' + H('interact') +
      '，' + H('equip') + '，' + H('weapon') + '可换武器和工具。左键平挥，按住 Q 下打、F 上打，中键精确采集，右键放置。习得回旋斩后，持剑按住左键蓄满再松开。';
  }

  /**
   * Gamepad navigation over open DOM modals. D-Pad moves focus, A activates,
   * B closes; the dialog-based menus (travel/equipment) listen for Escape, so
   * B dispatches the same key path they already use.
   */
  private updatePadMenus(): void {
    const input = this.options.input;
    const direction = input.takePadDirection();
    if (direction !== null) focusStep(direction);
    if (input.takePad('confirm')) activateFocused();
    if (input.takePad('cancel')) {
      if (this.options.screens?.isOpen === true) this.options.screens.closeAll();
      else if (this.equipmentMenu.open) this.equipmentMenu.close();
      else if (this.travel.open) this.travel.close();
      else if (this.atlas.open) this.atlas.close();
      // HUD panels are not early-returned, so close them here too before the
      // world branch sees a still-open menu.
      else if (this.options.hud.isCraftOpen) this.options.hud.toggleCraft(false);
      else if (this.options.hud.isQuestOpen) this.options.hud.toggleQuests(false);
    }
  }
}

function intersectsPlayer(
  player: Player,
  config: EngineConfig,
  x: number,
  y: number,
  z: number,
): boolean {
  const half = config.playerWidth / 2;
  const minX = player.position.x - half;
  const maxX = player.position.x + half;
  const minZ = player.position.z - half;
  const maxZ = player.position.z + half;
  const minY = player.position.y;
  const maxY = player.position.y + config.playerHeight;
  const eps = 0.0001;
  return (
    x + 1 > minX + eps && x < maxX - eps &&
    z + 1 > minZ + eps && z < maxZ - eps &&
    y + 1 > minY + eps && y < maxY - eps
  );
}

function questCount(phases: Map<number, QuestPhase>): number {
  let count = 0;
  for (const phase of phases.values()) if (phase === 'completed') count++;
  return count;
}
