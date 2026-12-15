# spec/cinematics — opening / chapter / ending flow (W7.5-CINEMA)

Status: 2026-12-12. Machine-readable: `pipeline/out/av/video/usage.json`
(built by `.venv/bin/python -I pipeline/av/build_cinema_usage.py`; deterministic).
Probes: pinned `imageio-ffmpeg` binary
(`.venv/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0`),
`pipeline/av/cinema_survey*.py`. Convention per `spec/terrain.md`: receipts
inline, inferences **[unverified]**; the port plays **real content only** —
scenes that exist in tables but lack playback data are listed as gaps, never
invented.

## (a) The two videos — one movie, two codecs

| | `av/video/680c9cb3.mp4` | `av/video/26194812.webm` |
|---|---|---|
| codec | H.264 High + AAC-LC 5.1 | VP9 Profile 0 + Opus 5.1 |
| resolution | 1920×1088 | 1920×1080 |
| duration | 139 860 ms | 139 870 ms |
| frames (demux / decode) | 4 195 / **4 195** | 4 194 / **4 194** |
| bytes | 84 977 347 (81.0 MB) | 43 373 008 (41.4 MB) |
| USM source container | `680c9cb3…bundle` | `26194812…bundle` |
| role | **canonical (Web)** | smaller alternative (VP9-capable only) |

**Same-movie verdict** (receipts): decode passes via the pinned ffmpeg both end
at `time=00:02:19.86` with `frame= 4194` / `4195` (1-frame remux boundary) and
identical decoded video payload (1 737 KiB); `video/_index.json` records the
same 30 fps / 4 194-4 195 frame counts from the USM demux; `contract/av/README.md`
calls them "alternate encodings of the same source (`movie.na.usm`)"; the binary
string table has exactly one `.usm` path —
`OpeningMovieSequence.MOVIE_FILE_PATH = "movie.na.usm"` (dump.cs:46397),
`MOVIE_FPS = 30` (PLAYBACK.md §6). Canonical = **MP4** per
`contract/av/PLAYBACK.md` §6 ("use this for the web port, Safari/iOS
compatible") and the Wave-6 video canonical; WebM stays as a 2×-smaller
progressive option (`<video>` `canPlayType` probe, then WebM where it plays).
Audio: both tracks are 5.1 — downmix to stereo on playback (PLAYBACK §6).

**Slot**: title/opening only. `LAYOUTID_OPENING_MOVIE = 504`,
`UIOpeningMovie` (`RESOURCE_NAME = "HUD_OpeningMovie"`),
`OpeningMovieWindowController` (tap-to-skip via `IPointerDownHandler`),
`MoviePlayer` + `CriManaMovieMaterial` state machine
WAIT_TITLE→LOADING→READY→PLAYING→END, skippable by any key at title. **There is
no ending/insert movie** — the ending is scripted cutscenes (§b).

## (b) Scene / timeline data model: have vs lack

**Have (data-complete, table-backed):**

| table | rows | what it carries |
|---|---|---|
| `EventScene{1..4,Free}Asset`(+`EN`) | 2 432 / 2 325 / 2 263 / 2 283 / 274 | scene scripts: `{_Command, _Args[2], _Text}` rows keyed by scene id; JA+EN text (402/402 checked rows bilingual) |
| `CutSceneAsset` | 544 | cutscene blocks (same command VM); 17 labelled `CUT_START` entry points (tutorial, 亜空間×12, 偽勇者討伐後, 竜王変身前撃破, 勧誘, エンディング後日談, ベビーパンサー) |
| `CutSceneCameraAsset` | 170 | camera choreography (`SET_POS/SET_LOOKAT/MOVE_POS_*/ZOOM/DOLLY_*/PAN_*/SHAKE`, `CutSceneCameraCommandId` dump.cs:205101); 40 rows carry `_WholeDuration` (Σ252 s, max 20 s) |
| `StageStartEventAsset` | 15 usable | chapter-intro camera cuts (3/chapter: `CameraLookAtBlockPos`, `CameraMove`, `LookAtCameraAngle`, `_CameraLookAtDistance`, `_MonsterPop`) |
| `CommonTimelineAsset` / `TimelineListAsset` | 13 / 715 | animation timeline ids ↔ timeline files (`hum_swd_sld_idle` …) — character motion, not movies |
| `StageResultAsset` | 21 | chapter result text + `_Recipes[8]` unlocks |

Command vocabulary (dump.cs:229628 `EventSceneCommandId`, 101 ids): `WAIT=1,
TALK=2, TIMELINE=3, SE=4, ME=5, TALK_ACTION=6, FADEIN/OUT=8/9, GET_ITEM=14,
TALK_YESNO=19, CAMERA_AT_TO/FROM=29/30, SAVE=32, QUEST_MARKER=37, ENDING=40,
CALL_CUTSCENE=41, CUT_START=55 … CUT_TALK=64, CUT_TIMELINE=65,
CUT_SET_TIMEZONE=70, ENDING_FIN=73, BOSS_CUT_*=87-93`. `CutCameraControlCommand`
(0x432AE0) executes `CutSceneCameraAsset` rows; `EventScenePlayer.StartEventScene`
plays an EventScene id against an NPC (seen in `StageClearEvent` seq 7,
0x45D300).

**Lack (playback-side):**
- a scene-script VM (any of the 101 commands) — engine has none;
  only `cleanDialogueText`-style balloon lines exist.
- camera choreography runtime (`CutCameraControlCommand` semantics), timeline
  animation binding, cutscene VFX/SE layer scheduling (W7 `farewell`/`result`
  stubs mark exactly these).
- `StageResultAsset` localized text export (W7 README: "result text not
  exported as text" — the row ids exist; the text lives in
  `TextAsset`/`EventScene` rows **[unverified which]**).
- subtitles: none in the USM (`@SBT` absent) — dialogue is all in-engine.

## (c) Implementable engine flow

```
boot ── title: fetch canonical MP4 (on demand) ── <video fullscreen autoplay muted playsinline>
        skip: any key / tap (OpenMovieWindowController semantics)  → title menu
?chapter=N ── chapter intro: ChapterCurtain + StageStartEvent cuts (3) + message
        (data-complete; implement as camera pan + caption; no video)
quest events ── EventScene rows: phase 1 = text-only VM subset
        (TALK/TALK_ACTION/WAIT rows → DOM balloon, engine already has the HUD;
         other commands no-op with a debug marker, never invented)
chapter end (endQuest complete scene) ── StageClearEvent machine (existing):
        announce → farewell [play farewell scene 12450/1862/151 + NPC walk]
        → fade → flag (verified system bit) → result [StageResultAsset text + recipes]
        → next (ch1→2→3→4→5)
ending (ch4 endQuest 125 竜王を倒す) ── CutSceneAsset blocks:
        竜王変身前撃破 (2220) → final battle cut → エンディング後日談 (2930)
        → EndCreditsEvent (in-engine)   [order unverified]
```

- **Autoplay policy**: `<video muted autoplay playsinline>` for the opening;
  5.1 audio plays after a user gesture (click to unmute — browsers block
  unmuted autoplay). Skip = the original's any-key/tap.
- **Quest events**: promote `scenes.begin/progress/complete` (already in
  `quests_all.json` with JA+EN) into the balloon/dialogue HUD path first —
  402/402 checked rows are text-complete. Camera/timeline commands stay no-ops.
- **Chapter end**: fill the two W7 stubs with the data already mapped here
  (farewell scene ids per chapter; result row ids 1/6/11/16).
- **Chapter 4**: farewell slot plays nothing (row empty) — the Dragonlord
  cutscene + `ENDING`/`ENDING_FIN` commands are the real ending; wire
  chapter-end of ch4 to the ending block instead of the farewell scene.

## (d) Video streaming / download policy

The two videos are **122.4 MB combined** and stay out of the first-play pack
(`spec/pack.md` stream-later pool). Policy:
1. First play: title fetches **only** `av/video/680c9cb3.mp4` (81.0 MB) —
   `preload="none"` until the title flow requests it; play after `canplay`.
2. Optional optimization: probe `video/webm; codecs="vp9,opus"` and prefer
   `26194812.webm` (41.4 MB) where supported — halves the download
   **[unverified user-coverage]**.
3. Chapter/cutscene slots fetch **zero** video bytes (table text only).
4. Cache the played file in the browser HTTP cache / Cache Storage so replays
   are free; range-request friendly static hosting (already plain fetches).

## (e) Data gaps per slot

| slot | data | playback | gap (blocks play?) |
|---|---|---|---|
| title/opening | complete (2 codecs) | video loader exists, no flow | **wire `<video>` + skip** (engine work, not data) |
| chapter intro | complete (15 StageStartEvent rows) | missing camera-cut player | implement camera pans; `_MonsterPop` tie-in **[unverified]** (cosmetic) |
| quest events | complete (369 distinct scene ids / 402 references, JA+EN) | missing scene VM | text-subset VM is enough for dialogue; camera/timeline commands unfilled (cosmetic) |
| chapter end ch1-3 | farewell 12450/1862/151 + endQuest complete scenes 15680/3535/3555 | W7 stubs | play farewell text + result row text (engine work) |
| chapter end ch4 | endQuest 125 scene 1810 ✓; farewell row **empty** | W7 stub | use ending block instead; nothing missing to play |
| ending | CutSceneAsset 2220/2930 + ENDING/ENDING_FIN + EndCreditsEvent | missing | full cutscene VM (largest gap); text lines playable via the quest-VM subset |
| result screen | StageResultAsset rows 1/6/11/16 (+`_Recipes`) | W7 stub | localized text export **[unverified source]** — block for faithful result copy only |

**Bottom line**: the only *video* in the game is the title opening (canonical
MP4, 81 MB, 2:19.86, skippable); everything else is in-engine scripted
cutscenes whose text/dialogue data is complete (JA+EN) while camera/timeline
execution is engine work — nothing needs inventing, and the one real data hole
(ch4 farewell row) is covered by the ending sequence.
