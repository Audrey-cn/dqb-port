# W16 — cutscene / camera / timeline pass

Status: 2026-12-12. Scope: `engine/src/game/scene.ts`, `engine/src/game/play.ts`,
`engine/src/game/cutscene.ts` (new), `engine/src/render/cutscene-camera.ts` (new),
`engine/src/render/cutscene-fx.ts` (new), `engine/src/ui/credits.ts` (new),
tests, and the new data export. `engine/src/world/**` was not touched.

The W15 chapter scenes were text-only. W16 makes the 3-D part of the chapter
flow executable instead of a no-op, with the exact data path and the
approximations called out item by item below.

## 1. Item status

| # | ACCEPTANCE §4 gap 2 item | Status | What actually runs |
|---|---|---|---|
| 1 | `CAMERA_AT_TO` / `CAMERA_AT_FROM` | **implemented (actor resolution approximated)** | EventScene rows 29/30 are mapped to `cameraAt` steps. TO rotates the eye to the target (0.7 s blend); FROM releases the override. The original resolves a `(dioramaId, npcIndex)` against the loaded diorama; the port uses the nth placed NPC (fallback nearest NPC) because the exported levels are standalone and the stage-wide diorama id is not mappable. |
| 1b | StageStartEvent camera cuts | **approximated (real angles/distance/path, approximate anchor)** | 3 `StageStartEventAsset` rows per chapter (exported `cameraShots`). `LookAtCameraAngle` → yaw/pitch, `_CameraLookAtDistance` → eye distance, `CameraMove` → path offset, `CUTSCENE_SHOW_TIME = 3 s`, 2 loops. Anchor = level spawn because `CameraLookAtBlockPos` is absolute stage-block space (e.g. ch1 1170,11,850) and the level is a standalone diorama. |
| 1c | CutSceneCameraAsset choreography | **implemented (subset 1–12)** | `CUT_START_CAMERA_CONTROL` (58) → `CinematicCamera.playOps` executes SET_POS, SET_LOOKAT, MOVE_POS_X/Y, ZOOM, DOLLY_X/Y/Z, PAN_X/Y/Z, SHAKE with `_WholeDuration` lerps. Boss initialisers 13–16 stay no-op (no boss camera rig). `CUT_WAIT_SYNC_CAMERA` (59) polls the rig (10 s safety). |
| 2 | Actor TIMELINE clips | **approximated (clip-name semantics, no extra clips)** | TIMELINE/TIMELINE_SELF (3/15) and CUT_TIMELINE (65/66) resolve `TimelineListAsset._File` (e.g. 662 `hum_event_flag_op`, 2 `hum_swd_sld_idle_woman`). The shipped GLBs only carry `cbbm_id0` / `cbbm_walk` / `cbbm_run`, so: walk/run names → 2.5 m, 2.2 s procedural walk; idle names → existing loop; other names → 2 s gesture. The resolved clip name is kept in the step and the QA readout. |
| 2b | NPC walk to the travel door | **implemented (straight-line, no navmesh)** | After the last farewell line, the farewell NPC walks 2 s to the nearest placed travel door (or 2.5 m forward when none), then the StageClear fade proceeds. Esc/click completes the walk immediately. |
| 3 | `ATTACH_BG` | **approximated for 205, no-op for other ids** | `ATTACH_BG 205` (`旗手持ち用`, the hope banner) is not in the curated `real/bgp/index.json` (56 parts), so a procedural pole + banner follows the player. `DETACH_BG` removes it. Any other id logs a documented no-op (no curated model). |
| 3b | `TOWN_LIGHT_PILLAR` | **approximated visual** | `LightPillarCommand$$OnExecute` uses `TownManager.GetTownFlagPosition`; the port anchors the two additive columns at the nearest `bgPartsId 205` marker, else the nearest travel door, else the spawn. Persistent after the intro. |
| 4 | Screen shake / basic VFX | **implemented (procedural stand-ins)** | `SCREEN_SHAKE` (26) → camera pose shake (decaying, deterministic); `CutSceneCameraAsset SHAKE` (12) same rig. VFX 150 (StageClear warp) / 2 → expanding additive box burst; whirlpool 27/28 → rotating additive disc; visnetting 74/75 → CSS vignette; letterbox bars during cutscenes. Real VFX prefabs are not in the Web pack. |
| 5 | `CALL_CUTSCENE` + CutScene VM | **implemented for the ch4 ending; nested call approximated** | New `CutSceneTable`/`dqb-cutscene-scenes/1` parses 18 `CutSceneAsset` blocks (603 commands) + 25 camera blocks + 15 stage camera rows + 714 timeline names + credits. `CALL_CUTSCENE` (41) starts a `ScenePlayer` on the requested block; inside an EventScene it replaces the current scene (no stack), which is the one documented behavioural approximation. The ch4 ending is wired directly (below). |
| 5b | ch4 ending 2220 / 2900 / 2930 + credits | **implemented** | Stage 4's farewell branch selects the absent 12450 row; the port instead plays `CutSceneAsset` 2220 → 2900 → 2930 (real JA/EN text, 7/8/12 lines), then the 337-line `EndCreditsStaffListAssetEN` scroll, then the normal result/next. See §6 for the browser receipt. |
| 6 | ch4 after credits | **implemented** | Credits end (scroll end or Esc/click) → result `_FreeCraft == 4` unlock (50 recipes) → `next` phase navigates to `freecraft_02_house` (chapter 5), as `chapters.json` defines. |

## 2. Data path

New export: `pipeline/scenes/export_cutscenes.py` (run with
`.venv/bin/python -I`). It reads only `pipeline/out/data/gop` and writes:

- `pipeline/out/spec/scenes/cutscene-scenes.json` (canonical)
- `engine/public/assets/real/tables/cutscene_scenes.json` (runtime copy, 338 KiB)

Schema `dqb-cutscene-scenes/1`:

```jsonc
{ "schema", "generatedBy", "sources", "commandNames", "cameraCommandNames",
  "scenes": [ { "entry", "label", "commands": [...], "lines": [...],
                "cameraControls": [...], "timelines": [...] } ],
  "cameraBlocks": [ { "base", "rows": [ ... ] } ],
  "stageStartCameras": [ { "stage", "rows": [ ... ] } ],
  "timelineList": [ { "id", "file", "label" } ],
  "seFiles"/"meFiles"/"bgmFiles": { "<id>": "<cue>" },
  "credits": { "end": [ { "text", "page", "time", "height", "fontSize", "centering" } ] },
  "endings": { "4": { "blocks": [2220, 2900, 2930], "credits": true } } }
```

- Scene blocks follow the runtime contiguous-id walk
  (`CutscenePlayer$$UpdateScene` RVA 0x434F70): `entry, entry+1, …` until a
  missing or `Command == 0` row. 2930 starts with a `WAIT` (not `CUT_START`)
  but is included because it is a real contiguous block.
- Text is cleaned with the exact `cleanDialogueText` rule set
  (`<br>`→`\n`, `<pname>`→`you`, drop tags, collapse spaces); English
  `<speaker(NAME)>` is captured into `speaker.en` before the tag is dropped.
- `ch4` blocks: 2220 (26 cmds / 7 lines / cameras 253+257), 2900 (20 cmds /
  8 lines / camera 260), 2930 (63 cmds / 12 lines / cameras 264+271 /
  `ENDING_FIN`).
- 2900 ends at the authored question row (no `CUT_END` row in the table);
  the original branches on the yes/no choice, the port plays the accept branch
  (2930) directly. Documented approximation.
- The table is loaded lazily by `PlaySession.spawnWorld` from
  `${registry.baseUrl}real/tables/cutscene_scenes.json` (one fetch, optional;
  a pre-W16 pack keeps the W15 text-only behaviour). It is not a manifest entry
  because the manifest/sync script was out of scope for this wave.

Decompiled receipts: `pipeline/out/spec/w16/` (CutCameraControlCommand
ExecCutSceneCameraCommand / OnExecute / OnUpdate, CutTimeline, CutShowHide,
CutTalk, EndCutsceneCommand, LightPillarCommand) plus the existing W15 files in
`pipeline/out/spec/scenes/`.

Reproduce:

```bash
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/scenes/export_cutscenes.py
```

## 3. Command coverage (counts)

- `EventSceneCommandId` enum: **101 ids** (`dump.cs:229628`, `NUM_ID = 101`).
  The export names **86** of them (`commandNames`, gaps are the unused ids).
- The VM maps **42 command ids** to executable steps (text, wait, four fades,
  SE/ME, TIMELINE/TIMELINE_SELF, camera AT TO/FROM, ATTACH/DETACH_BG, light
  pillar, shake, whirlpool open/close, 4 BGM ids, CALL_CUTSCENE, ENDING/
  ENDING_FIN, show/hide (+self), weather, timezone, 4 turn ids, visnet on/off,
  player copy create/move, camera control, wait-sync-camera). Everything else
  stays a `noop` step so order remains visible in tests.
- Chapter start/clear/result blocks use **8 distinct command names**
  (`TALK`, `TALK_ACTION`, `WAIT`, `TIMELINE`, `TIMELINE_SELF`, `ATTACH_BG`,
  `TOWN_LIGHT_PILLAR`, `GET_ITEM`); all 8 now map to a step/effect.
- CutScene data: **18 blocks, 603 commands, 26 distinct command names**, 25
  camera blocks (170 camera rows), 5 stages × 3 stage-start camera rows,
  714 timeline id→file rows, 337 English credits rows.
- ch4 ending command names: 2220 `CUT_START, CUT_SET_WEATHER,
  CUT_SET_TIMEZONE, CUT_START_CAMERA_CONTROL, CUT_TIMELINE, FADEIN, TALK,
  WAIT, SE, FADEOUT, CUT_END`; 2900 adds `CUT_PLAY_BGM`; 2930 adds
  `CUT_CREATE_PLAYER_COPY, CUT_TURN_L/R, ENDING_FIN`.

## 4. Explicit no-ops / approximations (reason per row)

| Command | Treatment | Why |
|---|---|---|
| `CUT_SET_WEATHER` (69) | no-op | The port has no weather/sky system; the level lighting is static. |
| `CUT_SET_TIMEZONE` (70) | no-op | Cutscene time-zone override is not wired to `GameClock`; the stage BGM/clock keeps running. |
| BGM commands 50/51/60/61 | no-op | `SoundSystem` exposes stage BGM bindings and SE only; there is no BGM-cue-by-id API (W15 behaviour unchanged). The cue name is logged. |
| TIMELINE clips | approximated | Only `cbbm_id0/walk/run` are shipped in the GLBs; named event clips (`hum_event_flag_op`, `hum_swd_sld_idle_woman`) are not exported. See §1 item 2. |
| `ATTACH_BG` != 205 | no-op | Not in the curated 56-part BGP pack; no model to attach. |
| Boss camera initialisers 13–16 | no-op | No boss camera/transform data is loaded in the standalone level. |
| `CUT_CREATE_PLAYER_COPY` (57) / `CUT_MOVE_PLAYER_COPY` (72) | approximated | A translucent 0.7×1.75×0.45 box marks the copy; the original duplicates the player model. |
| `CUT_VISNETTING_ON/OFF` (74/75) | approximated | CSS vignette overlay, not the post-processing visnet. |
| VFX / whirlpool | approximated | Additive box/disc stand-ins; the real prefabs are not in the pack. |
| Nested `CALL_CUTSCENE` inside an EventScene | approximated | Starts the requested block as the active scene (no stack), so the caller's remaining rows are not resumed. No chapter block uses it. |
| ch4 2900 choice | approximated | Plays the accept branch (2930) directly because the table has no row 2920/branch rows; the original opens a yes/no choice. |
| Credits layout/pace | approximated | Real text/order from `EndCreditsStaffListAssetEN`; one deterministic CSS scroll (`46 px/s`, 3720 px, ~80.9 s) instead of TMP per-row fade/stop states. |

## 5. Skip semantics (must never block the game)

- **Text line**: Space/E/Enter or the dialogue NEXT button advances; Esc or a
  canvas click skips the whole scene.
- **WAIT / FADE**: auto-advance with `Arg0/100` s; skip jumps to the end.
- **Skip flush**: only `atLine:'end'` SE cues are flushed, so the farewell
  `se_ev_warp` still fires exactly once. CutScene blocks have no end cue, so
  skip is silent.
- **Farewell walk**: Esc/click completes the 2 s walk immediately and releases
  the chapter-clear hold gate.
- **Credits**: Esc/click jumps to the end and calls `finishEnding()`; the
  chapter machine then continues to flag → result → next.
- **Ending chain**: each block is a normal `ScenePlayer`; skipping block 1
  starts block 2 (onDone), skipping block 2 starts block 3, skipping block 3
  starts credits. Nothing waits on a camera (camera ops run concurrently;
  `CUT_WAIT_SYNC_CAMERA` has a 10 s safety cap).
- **Camera override**: saved player position/yaw/pitch is restored when the
  scene ends; the player simulation is frozen by `menuOpen` while a scene,
  walk, or credits overlay is active.

## 6. Browser QA (measured on the dev server)

Server: the existing Vite dev at `http://localhost:5173/` (source, no build).

### ch4 real ending (2220 → 2900 → 2930 → credits → free craft)

1. Open `http://localhost:5173/?chapter=4&qa=1&fresh=1`.
2. Wait for boot, then `dqbPlay.qaSkipScene()` (finish the intro), wait ~0.7 s.
3. `dqbPlay.qaCompleteChapter()` → returns 125; the machine enters
   `farewell`, `endingActive: true`, `endingIndex: 1`, scene total 7.
4. After ~2 s the first line is
   `"Hm hm hm... 'Twould seem I underestimated thee..."` (speaker
   `Dragonlord`), `cameraActive: true`, camera position moved to
   `(6.79, 2.80, 11.93)`.
5. `qaSkipScene()` → block 2900 (`"Hear me, you..."`, total 8,
   `endingIndex: 2`); skip → block 2930 (`total 12`, `endingIndex: 3`);
   skip → `creditsShown: true`, `creditsProgress > 0`.
6. `qaSkipCredits()` → phase `result`, scene kind `result`, line 1
   `"You can now build the legendary items of Erdrick in Terra Incognita!"`,
   `qaFreeCraftRecipes = 50`, `systemCleared = [4]`, `systemFlags = [5]`,
   `cameraOverride: false`.
7. Skip result → the `next` phase navigates to
   `http://localhost:5173/?chapter=5&qa=1&world=real&level=freecraft_02_house`;
   `chapterState` becomes chapter 5 フリークラフトモード.

### ch1 intro set pieces + farewell walk

1. Open `http://localhost:5173/?chapter=1&qa=1&fresh=1`.
2. Immediately after boot: `qaSceneState = {kind:'start', line:1, total:10}`,
   `qaCutsceneState.cameraActive/Busy = true` (StageStartEvent cuts), table
   loaded (18 entries).
3. Advance through the first lines (WAITs need real time) → after 6 text rows:
   `flagAttached: true` (`ATTACH_BG 205`), `lightPillar: true`
   (`TOWN_LIGHT_PILLAR`), camera still overriding. Line 8 is
   `"Even as the darkness closed in around them, … flew this flag …"`.
4. `qaSkipScene()` (intro) → `qaCompleteChapter()` → farewell scene 13 lines.
5. `qaSkipScene()` → `qaCutsceneState.farewellWalk: true`; after ~2 s it is
   false, then the machine advances `farewell → fade → flag`
   (`systemCleared:[1]`, `systemFlags:[5]`).

Bugs found while writing this pass: `rotateAt` completed into `hold` without
copying the computed pitch/yaw (fixed in `CinematicCamera.update`), and the
`*_*/` doc comment closed itself (fixed).

## 7. Gates (this tree)

```
cd engine
npm run check     # tsc --noEmit, clean
npm run test      # 41 files / 348 tests (W15 was 38 / 312)
```

No `npm run build` was run (main session owns the build). No `git commit`.

## 8. Remaining gaps (honest)

1. Camera actor/block-position mapping: `CAMERA_AT_TO/FROM` uses the nth
   placed NPC, not the original diorama id; StageStartEvent uses the spawn as
   the look-at anchor. Both need the stage-wide diorama layout to be exact.
2. Timeline clips: only idle/walk/run motions ship; named event clips are
   approximated. A future `pipeline/art` export of `hum_event_flag_op` /
   `hum_swd_sld_idle_woman` would make them exact.
3. BGM by id and weather/time-zone cutscene changes stay no-ops (no APIs).
4. VFX/visnetting are procedural CSS/three stand-ins, not the original prefabs.
5. ch4's 2900 choice branch is not modelled (accept branch only); the rows for
   the other branch are not in the exported table.
6. `CALL_CUTSCENE` inside an EventScene has no return stack.
7. NPC walk uses a straight line (no navmesh/ground query beyond the feet Y
   marker); a door is chosen by nearest XZ distance.
8. `engine/src/main.ts:401-402` still carries the W15 comment "camera cuts are
   documented no-ops"; it was outside this wave's file scope. The actual
   behaviour is implemented in `scene.ts`/`play.ts` as described above.
