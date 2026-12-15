import './styles.css';
// W15 Stage 3A: original console 9-slice skin (sprites + dq- tokens). Bundled
// rather than injected via installConsoleTheme() so there is no runtime href
// deployment edge case; the sprite url()s are public-dir absolute paths.
import './ui/console-skin.css';
import { changingMap, prepareArrival, revealMap, leaveMap } from './ui/map-transition';
import { MAP_FADE_MS } from './game/scene-fade';
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  LinearFilter, LinearMipmapLinearFilter,
  PerspectiveCamera,
  Scene,
  Vector3,
} from 'three/webgpu';
import type { Object3D } from 'three/webgpu';
import { AssetRegistry } from './assets/registry';
import { SoundSystem, bgmBindingRowForWorld, worldUsesTownBgm } from './audio';
import { parseConfig } from './core/config';
import { withChinese } from './game/chinese';
import { GameClock } from './core/clock';
import { InputManager } from './core/input';
import { FixedStepLoop, RafIntervals } from './core/loop';
import { runCharacterDemo } from './game/character-demo';
import { readBreakRules, readDaySegments } from './game/gameplay-config';
import { parseActorTable, type ActorTable } from './game/actors';
import { parseDialogueTable, type DialogueTable } from './game/dialogue';
import { parseNpcBodyTable, type NpcBodyTable } from './game/npc-bodies';
import { providerWithEdits } from './game/edit-provider';
import { parseItemTable, type ItemTable } from './game/items';
import { parseMonsterTable, type MonsterTable } from './game/monsters';
import { PlaySession } from './game/play';
import { parseQuestBook, type QuestBook } from './game/quests';
import { parseChapterTable, parseContentIndex, chapterForLevel, ChapterTable, type ContentIndex } from './game/chapters';
import { parseRecipeBook, type RecipeBook } from './game/recipes';
import { parseChapterScenes, type SceneTable } from './game/scene';
import { parseRoomTable, type RoomTable } from './game/rooms';
import { parseRoomParts, type RoomPartTable } from './game/room-parts';
import { parseBgPartTable, type BgPartTable } from './game/bgparts';
import { parseIconTable, type IconTable } from './game/icons';
import { parseStageTable, type StageTable } from './game/stages';
import { stageIdForLevel } from './game/stages';
import { adventures, qaSaveOptions } from './game/adventures';
import { EditJournal } from './game/save';
import {chooseSeed,migrateAreas} from './game/chapter-field';
import { areaKey, enterArea, fieldKey, islandKey, levelInChapter } from './game/journey';
import { landscapeOnly } from './ui/landscape';
import { inputMode, onInputModeChange } from './core/input/mode';
import { touchUi } from './ui/touch-mode';
import { showTitle } from './ui/title';
import { ChaseCamera } from './player/chase-camera';
import { Player } from './player/player';
import { createHorizon } from './render/horizon';
import { renderField } from './render/field-visibility';
import { createBlockMaterials } from './render/block-material';
// W15 Stage 4A: 3-tier graphics quality (low/medium/high) + day-night drive.
import {
  applyRendererQuality, getGraphicsQuality, getRenderTelemetry,
  setGraphicsQuality, updateRenderFrame,
} from './render/quality';
import { StatsOverlay } from './render/overlay';
import { createRenderer, describeBackend } from './render/renderer';
import { createQualityV2Fx, createV2Fx, v2fxConfig, setV2FxPreference, setV2FxDofPreference } from './render/v2fx';
import { createHud } from './ui/index';
import { TouchEditor } from './ui/touch-editor';
import { TouchCapsules } from './ui/touch-capsules';
import { WorldTap } from './core/input/world-tap';
import { createUiScreens, type UiScreens } from './ui/screens';
import { maybeShowOpeningVideo, type OpeningVideoHandle } from './ui/opening-video';
import { parseBlockTable } from './world/blocks';
import { ChunkManager } from './world/chunk-manager';
import { ChunkStore } from './world/chunk-store';
import { createMarkerGroup } from './world/markers';
import { buildRealPalette } from './world/real-palette';
import { createWorldSource, parseWorldKind } from './world/sources';

const SKY_COLOR = 0x9ec9e8;
const CONTROLS =
  'Click to lock mouse · WASD move · Space up / Q down (fly) · Shift boost · Space jump · ' +
  'F fly/walk · LMB attack · Q down · MMB/N harvest · RMB place · wheel / 1-9 hotbar · E talk · J quests · I inventory · M map/time · C craft · R room scan · Ctrl+S save · ' +
  'Esc release · ?webgl=1 forces WebGL2 · QA reset requires QA mode';
const HINT = `${CONTROLS} · URLs: (default fixture) · ?world=island&stage=1..5&scale=1|16 · ?chapter=1..5&world=real (chapter start level + quest set) · ?world=real&level=<name> · ?demo=character`;
const MARKER_LEGEND = 'markers: yellow NPC · red monster · cyan bgPart';

async function boot(): Promise<void> {
  // A thrown frame ends the rAF loop silently; surface it instead of freezing
  // the render behind stale DOM.
  installRuntimeErrorReporter();
  prepareArrival();

  // v1.5: synchronous and non-blocking; never awaits orientation.
  const landscape = landscapeOnly();
  document.body.dataset.inputMode = inputMode();
  onInputModeChange((mode) => { document.body.dataset.inputMode = mode; });
  const overlay = new StatsOverlay();
  overlay.setHint(HINT);

  const canvas = document.getElementById('viewport');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Missing #viewport canvas');
  const touchContainer = document.getElementById('touch-ui');
  if (!(touchContainer instanceof HTMLElement)) throw new Error('Missing #touch-ui container');

  const params = new URLSearchParams(window.location.search);
  const qaMode = params.get('qa') === '1';
  const { reset: qaReset, seed: qaSeed } = qaSaveOptions(params);
  const slots = adventures(browserStorage(),params);
  const saveStore = slots.store;
  if (!params.has('world') && !params.has('chapter') && !params.has('level') && !params.has('demo')) {
    const sound = SoundSystem.create({assetBase:'/assets/'});
    await showTitle(slots,sound);
    revealMap();
    return;
  }
  document.body.classList.toggle('diagnostics', params.get('debug') === '1' || (qaMode && !touchUi()));
  // Wave 7: ?chapter=N selects the chapter's start level + quest set. It
  // implies ?world=real when no world is given; an explicit &level= wins.
  const chapterNumber = Number(params.get('chapter'));
  const chapterParam = Number.isInteger(chapterNumber) && chapterNumber >= 1 && chapterNumber <= 5
    ? chapterNumber : null;
  const forceWebGL = params.get('webgl') === '1';
  const audioPromise = params.get('world') === 'fixture' || params.has('demo')
    ? Promise.resolve(null) : SoundSystem.create({ assetBase: '/assets/' });
  const runtime = await createRenderer(canvas, forceWebGL);
  // v2.0 Stage 1：仅 high 档 + v2fx 开关（?v2fx / dqb.graphics.v2fx.v1）构建
  // 画质链（选择性 Bloom + 移轴）；low/medium 恒为 null（零开销，直出）。
  // Resolve boot overrides at the supported tier, even when starting on low.
  const v2fx = createQualityV2Fx(opts => createV2Fx(runtime.renderer, opts), v2fxConfig('high'));
  v2fx.sync(getGraphicsQuality());
  const rafIntervals = new RafIntervals();

  const registry = new AssetRegistry('/assets/');
  const unsubscribeProgress = registry.onProgress((p) => {
    overlay.setLoading(p.fraction, `${p.loadedCount}/${p.totalCount} assets`);
  });

  const realManifest = import.meta.env.PROD ? 'real/manifest.json.gz' : 'real/manifest.json';
  if (params.get('demo') === 'character') {
    await registry.loadManifest(realManifest);
    await runCharacterDemo({ overlay, registry, runtime });
    return;
  }

  const kind = parseWorldKind(params.get('world') ?? (chapterParam !== null || params.has('level') ? 'real' : null));
  const levelParam = params.get('level');
  let level: string | null = levelParam;
  const realData = kind !== 'fixture';
  await registry.loadManifest(realData ? realManifest : 'manifest.json');

  const [configRaw, blocksRaw, atlasTexture] = await Promise.all([
    registry.table('config'),
    registry.table('blocks'),
    registry.texture(realData ? 'block_atlas' : 'atlas'),
  ]);

  const config = parseConfig(configRaw);
  if (realData) {
    // block-material clamps both levels of the trilinear sample within a tile.
    atlasTexture.magFilter = LinearFilter;
    atlasTexture.minFilter = LinearMipmapLinearFilter;
    atlasTexture.generateMipmaps = true;
  }
  const blockTable = parseBlockTable(blocksRaw);

  // Wave-3/4/5 gameplay tables exist only in the real manifest (fixture gallery
  // stays the wave-1 demo). The island also uses the real tables/blocks.
  let items: ItemTable | null = null;
  let recipes: RecipeBook | null = null;
  let rooms: RoomTable | null = null;
  let roomParts: RoomPartTable | null = null;
  let bgParts: BgPartTable | null = null;
  let icons: IconTable | null = null;
  let actors: ActorTable | null = null;
  let monsters: MonsterTable | null = null;
  let quests: QuestBook | null = null;
  let stages: StageTable | null = null;
  let chapters: ChapterTable | null = null;
  let contentIndex: ContentIndex | null = null;
  let dialogue: DialogueTable | null = null;
  let bodies: NpcBodyTable | null = null;
  let chapterScenes: SceneTable | null = null;
  if (realData) {
    // W15: chapter scenes are only needed by real story levels; the island has
    // no chapter start/clear and skipping the 222 kB table keeps its boot lean.
    const chapterScenesPromise = kind === 'real'
      ? optionalTable(registry, 'chapter_scenes')
      : Promise.resolve(null);
    const [
      itemsRaw, recipesRaw, stationsRaw, roomsRaw, roomPartsRaw, bgpRaw, iconsRaw,
      actorsRaw, monstersRaw, questsRaw, stagesRaw,
      chaptersRaw, contentRaw,
      dialogueRaw, bodiesRaw, chapterScenesRaw,
    ] = await Promise.all([
      registry.table('items'),
      registry.table('recipes'),
      registry.table('stations'),
      registry.table('rooms'),
      registry.table('room_parts'),
      registry.table('bgp_index'),
      registry.table('icons_index'),
      registry.table('actors'),
      registry.table('monsters'),
      // Only fetch legacy tables on an actual fallback.
      optionalTable(registry, 'quests_all').then(v => v ?? registry.table('quests')),
      optionalTable(registry, 'stages_all').then(v => v ?? registry.table('stages')),
      optionalTable(registry, 'chapters'),
      optionalTable(registry, 'content_index'),
      // W9-DIALOGUE: usable lines for every placed actor + owner body catalog.
      // Optional so a pre-W9 manifest still boots (generic greeting fallback).
      optionalTable(registry, 'actor_dialogue'),
      optionalTable(registry, 'town_npc_bodies'),
      // W15 chapter scenes are optional: a pre-W15 manifest keeps the stubs.
      chapterScenesPromise,
    ]);
    items = parseItemTable(itemsRaw, params.get('lang') === 'zh' ? 'zh' : 'en');
    recipes = parseRecipeBook(recipesRaw, withChinese(stationsRaw), items);
    rooms = parseRoomTable(withChinese(roomsRaw));
    roomParts = parseRoomParts(roomPartsRaw);
    bgParts = parseBgPartTable(bgpRaw);
    icons = parseIconTable(iconsRaw);
    actors = parseActorTable(withChinese(actorsRaw));
    monsters = parseMonsterTable(withChinese(monstersRaw));
    // Wave 7 prefers the full runtime exports; legacy tables stay as fallback.
    quests = parseQuestBook(withChinese(questsRaw));
    stages = parseStageTable(stagesRaw);
    chapters = chaptersRaw !== null ? parseChapterTable(chaptersRaw) : null;
    contentIndex = contentRaw !== null ? parseContentIndex(contentRaw) : null;
    dialogue = dialogueRaw !== null ? parseDialogueTable(withChinese(dialogueRaw)) : null;
    bodies = bodiesRaw !== null ? parseNpcBodyTable(bodiesRaw) : null;
    if (chapterScenesRaw !== null) {
      try {
        chapterScenes = parseChapterScenes(withChinese(chapterScenesRaw));
      } catch (error) {
        // A malformed optional table must not stop boot; keep the W10c stubs.
        console.warn('[scenes] chapter_scenes table ignored:', error);
        chapterScenes = null;
      }
    }
  }

  // Resolve chapter + level: explicit &level= wins, else the chapter table's
  // start level, else (legacy) the name rule for unattributed levels.
  let chapter = chapterParam;
  if (realData) {
    if (level === null && chapter !== null) {
      level = chapters?.get(chapter)?.startLevel ?? null;
    }
    if (chapter === null) {
      chapter = chapterForLevel(contentIndex, chapters ?? emptyChapterTable(), level)
        ?? stageIdForLevel(level);
    }
  }

  const stageParam = Number(params.get('stage') ?? '1');
  const islandStage = Number.isInteger(stageParam) && stageParam >= 1 && stageParam <= 5 ? stageParam : 1;
  if (kind === 'island') chapter = islandStage;
  // W17: ?scale=16 renders the native 16-block biomap cell (default 1 = one
  // cell per block). Divisors of 16 are accepted; anything else falls back to 1.
  const scaleParam = Number(params.get('scale') ?? '1');
  const islandScale = [1, 2, 4, 8, 16].includes(scaleParam) ? scaleParam : 1;
  // Choose the terrain revision before stamping. Replay a saved island over
  // its original terrain, including when the old slot has no journal entries.
  const islandSave = kind === 'island' && !qaReset
    ? saveStore.load(islandKey(islandStage, islandScale)) : null;
  const definition = kind === 'real' && chapter ? chapters?.get(chapter) : null;
  const campaign = definition && levelInChapter(definition, level) ? definition : null;
  const field=campaign && params.get('standalone')!=='1' && (!qaMode || params.get('field')==='1') ? campaign:null;
  const fieldSave=field && !qaReset?saveStore.load(fieldKey(field.id)):null;
  const stageId=field?.stageId??islandStage;
  const source = await createWorldSource({
    kind, level, registry, config, blockTable, rawStamps: qaMode, stage: stageId, scale: islandScale, bgParts,
    chapterSeed:field?chooseSeed(fieldSave,qaSeed):undefined,
    islandStamps: islandSave === null || islandSave.journey?.islandStamps === true,
    islandDioramas: stages?.get(stageId)?.dioramas,
  });

  const worldId = source.chapterMap && field ? fieldKey(field.id) : kind === 'island' ? islandKey(islandStage, islandScale)
    : campaign ? areaKey(campaign, level!) : kind === 'real' ? `real:${level ?? 'none'}` : kind;
  if (qaReset) {
    saveStore.clear(worldId);
    // ?fresh=1 also resets the cross-chapter system layer so chapter QA runs
    // are deterministic (chapter clears, tips, flags).
    saveStore.clearSystem();
    const clean = new URL(location.href);
    clean.searchParams.delete('fresh');
    history.replaceState(null,'',clean);
  }
  const journal = new EditJournal();
  const latest = campaign && !qaReset ? saveStore.lastArea(campaign.id) : null;
  const local = source.chapterMap && field
    ? fieldSave ?? (qaReset?null:migrateAreas(field,source.chapterMap,saveStore))
    : kind === 'island' ? islandSave : saveStore.load(worldId);
  // Detached event rooms share chapter progress but retain their own coordinates.
  const transferable=latest && (field || !latest.journey?.field) ? latest:null;
  const saved = campaign ? enterArea(worldId,campaign.id,local,transferable,source.spawn) : local;
  if(source.chapterMap && saved){
    const p=saved.player;
    level=source.chapterMap.at(p.x,p.z)?.level??null;
  }
  if (saved !== null) journal.load(saved.edits);
  const systemRead = saveStore.readSystem();
  const system = systemRead.state === 'ok' ? systemRead.data : null;
  const worldRead = saveStore.readWorld(worldId);
  const saveBootWarning = [worldRead.state, systemRead.state].includes('corrupt')
    ? '存档已损坏；已保留原始数据，暂停自动覆盖。'
    : [worldRead.state, systemRead.state].includes('read-error')
      ? '无法读取存档；为保护原档，本次不会覆盖受影响的进度。'
      : null;
  const provider = realData ? providerWithEdits(source.provider, journal, config.chunkSize) : source.provider;

  let marker: Object3D | null = null;
  if (kind === 'fixture') {
    try {
      marker = (await registry.model('marker')).scene;
      marker.scale.set(2, 2, 2);
      marker.position.set(8, 12, 8);
    } catch (error) {
      // A missing model must not stop the world from rendering.
      console.warn('Marker model unavailable:', error);
    }
  }
  unsubscribeProgress();

  const scene = new Scene();
  scene.background = new Color(SKY_COLOR);
  scene.fog = source.chapterMap ? new Fog(0xbadddf, 19, 42) : new Fog(SKY_COLOR, 45, 170);
  if (marker !== null) scene.add(marker);
  const horizon = realData ? createHorizon(scene,kind === 'real' && !source.chapterMap) : null;

  // Wave 4 replaces the coloured NPC/monster debug boxes with real characters
  // for real worlds; the fixture demo keeps the marker legend.
  if (!realData) {
    const spawnMarkers = createMarkerGroup(source.markers);
    if (spawnMarkers !== null) scene.add(spawnMarkers);
  }

  const ambient = new AmbientLight(0xfff9ef, 1.32);
  const sun = new DirectionalLight(0xfff3df, 1.85);
  sun.position.set(30, 50, 20);
  scene.add(ambient, sun);

  const camera = new PerspectiveCamera(
    config.camera.fov,
    window.innerWidth / window.innerHeight,
    config.camera.near,
    config.camera.far,
  );
  camera.rotation.order = 'YXZ';

  const store = new ChunkStore(config.chunkSize);
  const materials = createBlockMaterials(atlasTexture,realData ? config.atlas : undefined);
  // Stage 4A: fold the selected quality tier into renderer/materials/sea/horizon.
  applyRendererQuality({
    renderer: runtime.renderer,
    // three's Scene.add(...Object3D[]) is narrower than the structural SceneLike
    // the quality module declares (it only needs traverse/add/fog).
    scene: scene as unknown as Parameters<typeof applyRendererQuality>[0]['scene'],
    textures: [atlasTexture],
    blockMaterials: materials,
    horizon: horizon ?? undefined,
  });
  const atlasImage = atlasTexture.image as { width?: number; height?: number } | null;
  const atlasWidth = atlasImage?.width ?? config.atlas.columns * 16;
  const atlasHeight = atlasImage?.height ?? config.atlas.rows * 16;
  const workerCount = Math.max(1, Math.min(4, (navigator.hardwareConcurrency ?? 2) - 1));

  const manager = new ChunkManager({
    store,
    scene,
    provider,
    palette: kind === 'fixture' ? blockTable.toMesherPalette() : buildRealPalette(blockTable),
    atlasColumns: config.atlas.columns,
    atlasRows: config.atlas.rows,
    atlasInsetU: 0.5 / atlasWidth,
    atlasInsetV: 0.5 / atlasHeight,
    loadRadius: source.loadRadius,
    verticalChunks: source.verticalChunks,
    maxLoadedChunks: source.maxLoadedChunks,
    jobsPerFrame: config.meshJobsPerFrame,
    workerCount,
    materials,
    seaSurface: source.seaSurface ?? null,
  });

  const allowFlight=qaMode&&params.get('flight')!=='off';
  const player = new Player(config, store, blockTable, allowFlight);
  player.autoClimb=slots.autoClimb;
  const spawn = source.chapterMap?.site(level??'')?.spawn??source.spawn;
  player.mode = allowFlight ? spawn.mode : 'walk';
  player.yaw = spawn.yaw;
  player.pitch = spawn.pitch;
  player.teleport(spawn.x, spawn.y, spawn.z);
  // W10: exported levels clamp the player to their grid (no empty void when
  // flying out); island/fixture keep their unbounded stand-in behaviour.
  if (source.bounds !== undefined) player.setBounds(source.bounds);

  const heroModel = 'character:hero_' + slots.body;
  const chase = new ChaseCamera();
  chase.enabled = realData && params.get('view') !== 'first';
  const solid = (x:number,y:number,z:number) => store.collisionFacesAt(x,y,z,blockTable);
  const clock = new GameClock(config.dayLengthTicks);
  const input = new InputManager(touchContainer);
  // v1.5: custom touch layout editor (ball drag / scale / opacity / presets).
  const touchEditor = new TouchEditor(input.touch, touchContainer);
  // v1.5 Stage 3F: world direct-tap + contextual capsules (touch mode only).
  const touchCapsules = new TouchCapsules();
  touchCapsules.mount(touchContainer);
  const worldTap = new WorldTap();
  worldTap.attach(canvas);
  input.attach(canvas);

  // Wave 6-E: real audio. The system loads cue_map.json + real/audio/index.json,
  // probes the codec and queues BGM until the first user gesture. Wave 8 starts
  // it right after the manifest so its fetches overlap the table loads.
  const audio = await audioPromise;
  audio?.showResumePrompt();
  audio?.prepareMovement();

  let play: PlaySession | null = null;
  let bgpLine = '';
  if (
    realData && items !== null && recipes !== null && rooms !== null && roomParts !== null &&
    bgParts !== null && icons !== null &&
    actors !== null && monsters !== null && quests !== null && stages !== null
  ) {
    let sessionRef: PlaySession | null = null;
    // Wave 6-E: one SE for every HUD control (the pool/cue caps stop spam).
    const hudClick = (): void => { void audio?.playSe('se_kettei', { volume: 0.55 }); };
    // Wave 6-C: async factory picks the layout-driven HUD (real uGUI chrome)
    // or falls back to the plain DOM HUD when real/ui/ui.json is unavailable.
    const hud = await createHud({
      onJourney: () => { hudClick(); sessionRef?.openJourney(); },
      onOpenEquipment: () => { hudClick(); sessionRef?.toggleEquipment(); },
      onOpenCraft: id => { hudClick(); sessionRef?.openCraftList(id); },
      onCraft: (recipeId, count) => sessionRef?.craft(recipeId, count),
      onToggleStationless: (enabled) => {
        hudClick();
        sessionRef?.toggleStationless(enabled);
      },
      onSave: () => {
        hudClick();
        sessionRef?.saveNow('manual');
      },
      onSelectSlot: (index) => {
        hudClick();
        sessionRef?.selectSlot(index);
      },
      onToggleQuests: () => {
        hudClick();
        sessionRef?.toggleQuestsPanel();
      },
    });
    // Wave 9: inventory (I) + map/time (M) screens. Independent of the HUD
    // presentation, so `?ui=plain` keeps them (they need real/ui/ui.json only).
    if (saveBootWarning) hud.setSaveStatus(saveBootWarning);
    const screens: UiScreens = await createUiScreens('/assets/', hud, (action) => {
      sessionRef?.inventoryItemAction(action);
    }, index => sessionRef?.selectSlot(index));
    play = new PlaySession({
      scene,
      heroModel,
      onHeroAction: (name,timeline,yaw) => chase.act(name,timeline,yaw),
      protectedRegion: source.indestructible,
      onEquipment: value => chase.equip(value),
      cameraEye:()=>camera.position.clone(),
      onViewChange: () => { chase.enabled = !chase.enabled; },
      cinematicMaterials: materials,
      cinematicAtlas: { width: atlasWidth, height: atlasHeight },
      store,
      manager,
      player,
      input,
      hud,
      blockTable,
      items,
      recipes,
      rooms,
      roomParts,
      bgParts,
      icons,
      bgMarkers: source.markers,
      chapterMap: source.chapterMap,
      actors,
      monsters,
      quests,
      stages,
      dialogue,
      bodies,
      screens,
      touchEditorOpen: () => touchEditor.isOpen,
      touchCapsules,
      onCustomizeTouch: () => touchEditor.open(),
      chapters: kind === 'real' ? chapters : null,
      chapterScenes,
      chapter: chapter ?? 0,
      system,
      onClimbChange:enabled=>slots.setAutoClimb(enabled),
      onChapterAdvance: (next, startLevel) => {
        // The original reopens the next chapter as a new world (new save + new
        // seed, spec §1.2). The engine does the same by navigating to the next
        // chapter's start level; qa/ui params are preserved, fresh is dropped.
        const nextParams = new URLSearchParams(window.location.search);
        nextParams.set('world', 'real');
        nextParams.set('level', startLevel);
        nextParams.set('chapter', String(next));
        nextParams.delete('fresh');
        leaveMap(`${window.location.pathname}?${nextParams.toString()}`,()=>audio?.setVolume('master',0,MAP_FADE_MS));
      },
      registry,
      journal,
      save: saveStore,
      worldId,
      levelName: level,
      config,
      rules: readBreakRules(configRaw),
      daySegments: readDaySegments(configRaw),
      clock,
      spawnPoint: { x: spawn.x, y: spawn.y, z: spawn.z },
      saved,
      audio,
      audioBindingRow: source.chapterMap ? (chapter===5 ? 7 : chapter??1) : bgmBindingRowForWorld(kind, level),
      audioTown: worldUsesTownBgm(kind, level),
    });
    sessionRef = play;
    const tapToSession = (x: number, y: number): void => {
      if (inputMode() === 'touch') sessionRef?.tapWorld(x, y);
    };
    worldTap.on(tapToSession);
    input.touch.onWorldTap = tapToSession;
    const startIntro = !!campaign && level === campaign.startLevel && !saved;
    await play.spawnWorld(source.markers, (done, total) => {
      overlay.setLoading(0.99, `characters/parts ${done}/${total}`);
    }, startIntro);
    if (startIntro) play.startChapterIntro();
    const bgp = play.bgpSummary;
    if (bgp !== null && bgp.records > 0) {
      bgpLine = `${bgp.instances}/${bgp.records} bgPart models (${bgp.keys} part keys` +
        (bgp.missing > 0 ? `, ${bgp.missing} missing → fallback boxes` : '') + ')';
    }
    if (params.get('qa') === '1') {
      const qa = window as unknown as {
        dqbPlay?: PlaySession; dqbWorld?: unknown; dqbManager?: ChunkManager; dqbStore?: ChunkStore;
        dqbAudio?: SoundSystem | null; dqbPlayer?: Player; dqbScreens?: UiScreens;
        dqbDialogue?: DialogueTable | null; dqbBodies?: NpcBodyTable | null;
        dqbTouch?: InputManager['touch'];
        dqbTouchEditor?: TouchEditor;
        dqbTouchCapsules?: TouchCapsules;
        dqbWorldTap?: WorldTap;
        dqbRenderer?: unknown;
        dqbCamera?: unknown;
        dqbChase?: ChaseCamera;
        dqbLoop?: { start(): void; stop(): void };
      };
      qa.dqbPlay = play;
      qa.dqbWorld = source;
      qa.dqbManager = manager;
      qa.dqbStore = store;
      qa.dqbAudio = audio;
      qa.dqbPlayer = player;
      qa.dqbScreens = screens;
      qa.dqbDialogue = dialogue;
      qa.dqbBodies = bodies;
      qa.dqbTouch = input.touch;
      qa.dqbTouchEditor = touchEditor;
      qa.dqbTouchCapsules = touchCapsules;
      qa.dqbWorldTap = worldTap;
      qa.dqbRenderer = runtime.renderer;
      qa.dqbCamera = camera;
      qa.dqbChase = chase;
    }

    // W15 settings-panel bridge (always on, not QA-gated): the journey /
    // system-settings panel drives graphics quality, gamepad rumble, the
    // touch-layout editor and manual save through these hooks. The full QA
    // surface above still requires ?qa=1.
    {
      const bridge = window as unknown as {
        dqbPlay?: unknown;
        dqbGamepad?: unknown;
        dqbTouchEditor?: unknown;
        dqbGraphics?: unknown;
      };
      bridge.dqbGamepad = input.gamepad;
      bridge.dqbTouchEditor = touchEditor;
      // Stage 4A graphics-quality API (journey settings panel + QA).
      bridge.dqbGraphics = {
        get quality(): string { return getGraphicsQuality(); },
        setQuality: (tier: 'low' | 'medium' | 'high') => { setGraphicsQuality(tier); v2fx.sync(getGraphicsQuality()); },
        telemetry: () => ({
          ...getRenderTelemetry(),
          ...rafIntervals.snapshot(),
          // v2.0 Stage 2-B 实测口径：每帧 draw calls / 三角形（renderer.info；
          // render.calls 是自启动累计值，不可作每帧口径）。
          draws: runtime.renderer.info.render.drawCalls,
          tris: runtime.renderer.info.render.triangles,
        }),
        // v2.0 Stage 1 A/B：URL ?v2fx=0|1 为全量对照（编译期材质变体 + post 链）；
        // setV2Fx/setV2FxDof 为运行时 post-FX 开关（持久化，重载后影响材质变体）。
        get v2fx(): boolean { return v2fx.active; },
        get v2fxLive(): boolean { return v2fx.active; },
        setV2Fx: (on: boolean) => {
          setV2FxPreference(on);
          v2fx.setEnabled(on);
          v2fx.sync(getGraphicsQuality());
        },
        get v2fxDof(): boolean { return v2fx.dof; },
        setV2FxDof: (on: boolean) => { setV2FxDofPreference(on); v2fx.setDof(on); },
      };
      if (bridge.dqbPlay === undefined) {
        // Minimal always-on session surface for the settings panel. The full
        // PlaySession (qaGiveItem / qaTeleport / …) remains behind ?qa=1.
        bridge.dqbPlay = {
          saveNow: (reason: 'auto' | 'manual' | 'unload' | 'chapter-clear') => play?.saveNow(reason) ?? false,
          get menuOpen(): boolean { return play?.menuOpen ?? false; },
        };
      }
      window.addEventListener('dq:customize-touch', () => {
        touchEditor.open();
      });
      // Stage 3B/J: the JRPG menu drawer emits these for its bag and quality
      // quick-actions. Everything else rides the existing events.* surface.
      window.addEventListener('dq:open-inventory', () => {
        play?.toggleInventoryScreen?.();
      });
      window.addEventListener('dq:cycle-quality', () => {
        const api = bridge.dqbGraphics as { setQuality?: (t: string) => void; quality?: string } | undefined;
        if (!api?.setQuality) return;
        const order: Array<'low' | 'medium' | 'high'> = ['low', 'medium', 'high'];
        const current = (api.quality as 'low' | 'medium' | 'high') ?? 'medium';
        const next = order[(order.indexOf(current) + 1) % order.length];
        api.setQuality(next);
      });
    }
  }

  const audioLine = audio === null || !audio.isReady
    ? ''
    : `  · audio ${audio.status.codec}` + (audio.status.unlocked ? '' : ' (click to enable)');
  const worldLine =
    `${source.label} — ${source.detail}` +
    (chapter !== null ? ` · chapter ${chapter}` : '') +
    (source.approximate ? '  [APPROXIMATE]' : '  [real exported data]') +
    (bgpLine.length > 0 ? `  · ${bgpLine}` : '') +
    audioLine +
    (source.markers.length > 0 && bgpLine.length === 0 ? `  · ${MARKER_LEGEND}` : '');
  const hint = `${CONTROLS} · ${source.label}${source.approximate ? ' (approximate)' : ''}`;
  overlay.setHint(hint);

  const cameraPosition = new Vector3();
  let fps = 60;
  let frameMs = 16.7;
  let lastMode = player.mode;
  let needCameraResize = false;

  const onResize = (): void => {
    needCameraResize = true;
  };
  window.addEventListener('resize', onResize);

  const syncPointer = () => input.pointer.setMode(!play?.menuOpen ? 'world' :
    play.dialogueInput ? 'dialogue' : 'menu');
  syncPointer();
  const loop = new FixedStepLoop(
    {
      update: (dt) => {
        if (changingMap()) {input.pointer.setMode('menu');input.keyboard.endFrame();return;}
        syncPointer();
        input.update(dt, play?.menuOpen);
        if (play?.menuOpen !== true) player.update(input, dt, play?.moveBlocked);
        play?.update(dt);
        syncPointer();
        input.keyboard.endFrame();
        audio?.update();
        if(!play || play.timeRunning)clock.advance();
      },
      render: (alpha, frameDt, rawRafDtMs) => {
        rafIntervals.record(rawRafDtMs);
        const ahead=changingMap()?0:alpha/config.simulationHz;
        play?.renderFade(ahead);
        if (play?.menuOpen) {
          input.pointer.reset();
          input.gamepad.resetLook();
        } else player.applyLook(input, config.lookSensitivity, frameDt);
        if (player.mode !== lastMode) {
          lastMode = player.mode;
          input.touch.setModeLabel(player.mode);
        }

        if (needCameraResize) {
          needCameraResize = false;
          camera.aspect = window.innerWidth / window.innerHeight;
          camera.updateProjectionMatrix();
        }

        const pose = play?.cinematicPoseAt(ahead);
        const hideHero = play?.inFilm && !play.showBuilderInScene;
        const fov=pose?.fov ?? config.camera.fov;
        if (camera.fov!==fov) {camera.fov=fov;camera.updateProjectionMatrix();}
        if (hideHero) chase.hide();
        if (pose) {
          if (!hideHero && realData) {
            player.cameraPosition(cameraPosition,1);
            chase.update(cameraPosition,player,config.eyeHeight,solid,frameDt,true);
          }
          camera.position.set(pose.x, pose.y, pose.z);
          camera.rotation.set(pose.pitch, pose.yaw, 0);
        } else {
          player.cameraPosition(cameraPosition, play?.menuOpen ? 1 : alpha);
          if (!hideHero && realData) {
            if (chase.needsLoad) void chase.load(scene,registry,heroModel);
            chase.update(cameraPosition,player,config.eyeHeight,solid,frameDt,!!play?.menuOpen);
          }
          camera.position.copy(cameraPosition);
          camera.rotation.set(player.pitch, player.yaw, 0);
        }

        manager.update(player.position.x, player.position.z);

        if (marker !== null) marker.rotation.y += frameDt * 0.6;

        horizon?.update(camera.position,clock.dayFraction,!!play?.sceneWeather);
        const stage = play?.cinematicScene ?? scene;
        materials.updateLighting(stage,camera.position,frameDt);
        // Stage 4A: per-frame day-night + water/sea updatables (after lighting so
        // the eye published by updateLighting is same-frame).
        updateRenderFrame(frameDt, clock.dayFraction, !!play?.sceneWeather);
        const post = v2fx.sync(getGraphicsQuality());
        const renderStage = () => { if (post) post.render(stage, camera); else runtime.renderer.render(stage, camera); };
        if(source.chapterMap && stage===scene)renderField(scene,manager,renderStage);
        else renderStage();

        if (rawRafDtMs !== null && rawRafDtMs > 0) {
          frameMs = frameMs * 0.9 + rawRafDtMs * 0.1;
          fps = 1000 / frameMs;
        }

        if (qaMode && overlay.isDue()) {
          const info = runtime.renderer.info.render;
          const progressNow = registry.progress;
          overlay.update({
            backend: describeBackend(runtime),
            fps,
            frameMs,
            drawCalls: info.drawCalls,
            triangles: info.triangles,
            loadedChunks: manager.loadedChunks,
            meshedChunks: manager.meshedChunks,
            queuedJobs: manager.queuedJobs,
            activeJobs: manager.activeJobs,
            lastMeshMs: manager.lastMeshDurationMs,
            mode: player.mode,
            position: `x ${player.position.x.toFixed(1)} y ${player.position.y.toFixed(1)} z ${player.position.z.toFixed(1)}`,
            clock: clock.format(),
            assets: `assets ${progressNow.loadedCount}/${progressNow.totalCount}`,
            meshError: manager.lastMeshError,
            streaming: manager.streamLine,
            world: worldLine,
          });
        }
      },
    },
    { simulationHz: config.simulationHz },
  );

  // Warm up the spawn area synchronously (bounded chunk count) so collision
  // has ground under the feet on the very first tick; the remaining chunks
  // stream in with the per-frame budget.
  manager.warmup(player.position.x, player.position.z, source.chapterMap?48:9);
  input.touch.setModeLabel(player.mode);
  overlay.hideLoading();
  revealMap();
  const orient = () => {
    input.pointer.clear();
    input.keyboard.clear();
    input.touch.reset();
    // v1.5: orientation never gates the simulation. Portrait, split screen and
    // narrow columns keep running behind the dismissible guidance strip.
    loop.start();
  };
  landscape.orientation.addEventListener('change',orient);
  orient();
  if (params.get('qa') === '1') {
    (window as unknown as { dqbLoop?: { start(): void; stop(): void } }).dqbLoop = loop;
  }

  // W10 optional opening cutscene. Never awaited: a missing/slow/broken
  // stream only closes the overlay (the game is already running behind it).
  // `?video=<url>` forces playback for QA/dev; `?video=off` disables it.
  // Production sets VITE_OPENING_VIDEO_URL to a Range-capable progressive URL;
  // no movie bytes are bundled in real/.
  const videoParam = params.get('video');
  const openingSrc = videoParam === 'off' || videoParam === '0' || videoParam === 'none'
    ? null
    : videoParam !== null && videoParam.length > 0
      ? videoParam
      : (campaign && !saved && campaign.id === 1 ? import.meta.env.VITE_OPENING_VIDEO_URL ?? '' : '');
  if (realData && openingSrc !== null && openingSrc.length > 0) {
    const opening = maybeShowOpeningVideo({
      src: openingSrc,
      videoId: openingSrc,
      store: saveStore,
      force: videoParam !== null, // explicit URL = replay even if seen
    });
    if (opening !== null && params.get('qa') === '1') {
      (window as unknown as { dqbOpening?: OpeningVideoHandle }).dqbOpening = opening;
    }
  }

  let suspended = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !suspended) play?.saveNow('auto');
  });
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) { if (!suspended) play?.saveNow('unload'); suspended = true; loop.stop(); return; }
    landscape.orientation.removeEventListener('change',orient);
    // Some browsers deliver visibilitychange after a non-persisted
    // pagehide. Never serialize the already-disposed models a second time.
    const saveOnExit = !suspended;
    suspended = true;
    play?.dispose(saveOnExit);
    audio?.dispose();
    loop.dispose();
    input.detach();
    horizon?.dispose();
    manager.dispose();
    registry.dispose();
    v2fx.dispose();
    runtime.dispose();
  });
  // A BFCache restoration may follow edits in another area.
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Wave-7 table that may be absent in older manifests (legacy fallback path). */
async function optionalTable(registry: AssetRegistry, id: string): Promise<unknown | null> {
  try {
    return await registry.table(id);
  } catch {
    return null;
  }
}

function emptyChapterTable(): ChapterTable {
  return new ChapterTable([]);
}

/** Shows uncaught frame/async errors in the boot error panel (and console). */
function installRuntimeErrorReporter(): void {
  const report = (label: string, detail: string): void => {
    console.error(label, detail);
    const el = document.getElementById('error');
    if (el !== null) {
      el.hidden = false;
      el.textContent = `${label}\n\n${detail}`;
    }
  };
  window.addEventListener('error', (event) => {
    const where = event.filename.length > 0 ? ` (${event.filename}:${event.lineno})` : '';
    report('Runtime error', `${event.message}${where}`);
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error
      ? `${event.reason.name}: ${event.reason.message}\n${event.reason.stack ?? ''}`
      : String(event.reason);
    report('Unhandled rejection', reason);
  });
}

boot().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(error);
  const el = document.getElementById('error');
  if (el !== null) {
    el.hidden = false;
    el.textContent = `Boot failed\n\n${message}`;
  }
  const loading = document.getElementById('loading');
  if (loading !== null) loading.classList.add('hidden');
});
