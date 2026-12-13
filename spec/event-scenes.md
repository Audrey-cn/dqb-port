# spec/event-scenes — chapter start / chapter clear scene data (W14-SPEC)

Status: 2026-12-12. Read-only analysis; **no engine edits** in this wave.
Machine-readable output: `pipeline/out/spec/scenes/chapter-scenes.json`
(built by `.venv/bin/python -I pipeline/spec/build_chapter_scenes.py`;
deterministic, tables untouched; re-run prints a one-line-per-chapter
inventory). Decompiled receipts:
`pipeline/out/spec/scenes/rva_*.c`. Conventions per `spec/terrain.md`:
receipts inline, inferences **[unverified]**, the port plays **real content
only** — anything without playback data is listed as a gap, never invented.

Scope: the four chapter starts (StageStartEvent intro) and the four chapter
clear blocks (endQuest complete scene + StageClearEvent farewell), plus the
StageResult text/recipe rows that the port currently stubs
(`engine/ACCEPTANCE.md §3` item 2).

## 1. The data model (decompiled)

### 1.1 A scene is a *contiguous run of single-command rows*

`BOX.SceneCommandBase$$GetEventSceneInfo` (RVA **0x457FE0**) is the only reader:

```
out.Text    <- row._Text        (row+0x58)   // string
out.Command <- row._Command     (row+0x54)   // u16  (EventSceneCommandId)
out.Arg0    <- row._Args[0]     (_Args +0x60, u16 read of Item0)
out.Arg1    <- row._Args[1]     (_Args +0x60, u16 read of Item1)
```
and it dispatches on `GameManager+0x12` (stage id) →
`EventScene{1..5}Asset`, or `CutSceneAsset` when the `CutscenePlayer`
(`EventScenePlayer+0x18`) has its `+0x1C` flag set. Lookup is
`assetDic[key == _SelfId]`, falling back to
the row-0 default. The asset row layout is `EventScene1Struct`
(dump.cs:159936): `_SelfId +0x50`, `_Command +0x54`, `_Text +0x58`,
`_Args u32[2] +0x60`.

`BOX.EventScenePlayer$$UpdateScene` (RVA **0x446A50**) is the VM loop:

1. `Select(Command)` (RVA 0x442270 returns `m_commands[Command]`);
2. `OnExecute(sceneId, targetNpc)` for the first command, then per-frame
   `OnUpdate(elapsedTime, ...)` until it returns *done*;
3. on done: `sceneId = sceneId + 1`, read the next row, and **pre-execute**
   it; if the next row's `Command == 0` (or the row is absent → zeroed info)
   the scene ends (`OnEndEventScene`, return 1). Return 2 = cancel;
4. `StartEventScene(id, npc)` (RVA **0x446880**) records `m_currentSceneId =
   m_entrySceneId = id` and executes row `id`.

Consequence: **scene ids are per-stage namespaced and blocks are contiguous
id runs**; ch2's intro is id 22 in `EventScene2Asset`, ch3's is id 22 in
`EventScene3Asset` — same number, different rows. The JSON walks each block
`entry … entry+n` until a missing / `Command == 0` row and records `terminator`.

### 1.2 What a row can carry (verified command semantics)

| cmd | name | args (verified semantics) | RVA |
|---|---|---|---|
| 1 | WAIT | `Arg0/100` seconds; `OnUpdate` counts down | 0x459E60 / 0x459EA0 |
| 2 | TALK | prints `_Text`; null target ⇒ narration (no name plate) | 0x459190 |
| 6 | TALK_ACTION | TALK + NPC action `Arg1` (`FUN_180006a10(0x61, npc, Arg1, 2)`) | 0x459190 |
| 19 | TALK_YESNO | TALK, then opens `UIAgentYesNo` | 0x459190 / 0x459580 |
| 3 / 15 | TIMELINE / _SELF | `Arg0` = `TimelineListAsset` id → character clip | 0x4597D0 |
| 4 / 5 | SE / ME | `PlaySE(Arg0)` / `PlayME(Arg0)`, id = `SEAsset`/`MEAsset` row | 0x458E10 |
| 8 / 10 | FADEIN / FADEIN_WHITE | `Arg0/100` s, default **1.0 s** (`0x5880` / white) | 0x458750 / 0x458A90 |
| 9 | FADEOUT | `Arg0/100` s, default **1.0 s** | 0x458750 / 0x458A90 |
| 11 | FADEOUT_WHITE | `Arg0/100` s, default **3.0 s**, white | 0x458750 |
| 29 / 30 | CAMERA_AT_TO / _FROM | args = [dioramaId, npcIndex] → `EventCamera.StartRotateAt/EndRotateAt` | 0x4300D0 |
| 50 / 51, 60 / 61 | PLAY/STOP_FIELD_BGM, CUT_PLAY/STOP_BGM | BGM id | — |

So an EventScene row does **not** carry camera positions, actor transforms,
meshes or video: camera work is *diorama-actor look-at* (needs placed 3D
actors), timelines are *character animation clips*, and the only picture
motion is the fixed global fade. That splits the data into:

- **playable now**: text (`_Text`), timed waits, fades, SE/ME by id, and (as a
  visual nothing) BGM commands — the port has the HUD dialogue box, the
  curtain fade, and `SoundSystem.playSe(cueName)` via
  `SEAsset._FileName → cue_map`;
- **needs 3D actors/camera**: `ATTACH_BG` (12), `DETACH_BG` (13),
  `TOWN_LIGHT_PILLAR` (31), `TIMELINE*` (3/15), `CAMERA_AT_TO/FROM` (29/30),
  `SCREEN_SHAKE` (26), `CALL_CUTSCENE` (41), every `CUT_*` (55–79) and
  `BOSS_CUT_*` (85–93).

### 1.3 Where each chapter's scene ids come from (receipts)

`BOX.StageStartEvent$$Update` (RVA **0x463710**) is a sequence machine
(`SEQ_INITIALIZE … SEQ_PANDOWN_END`). It fades out, shows the **stage title**
card (`UIManager.StartStageTitle(stageId-1)`), starts a
`StageStartEventCamera` pan (`CUTSCENE_LOOP_NUM = 2`, `CUTSCENE_SHOW_TIME =
3` s per cut), and at `SEQ_MOVE_CAMERA_FOR_PANDOWN` calls
`StartEventScene(msg0)`:

| stage | msg0 | msg1 (SEQ_SHOW_MESSAGE_1) |
|---|---|---|
| 1 | 14201 (`0x3779`) | 14221 (`0x378D`) |
| 2 | 22 (`0x16`) | 35 (`0x23`) |
| 3 | 22 (`0x16`) | 34 (`0x22`) |
| 4 | 3540 (`0xDD4`) area 0 / 3580 (`0xDFC`) area 1 | 3560 (`0xDE8`) |
| 5 | 50 (`0x32`) | — (0 ⇒ nothing) |

`BOX.StageClearEvent$$Update` (RVA **0x45D300**) picks the farewell scene by
`GameManager+0x12`: ch1 **0x30A2 = 12450**, ch2 **0x746 = 1862**, ch3
**0x97 = 151**, ch4 **0x30A2 = 12450** (same branch as ch1) and the farewell
NPC `FindFriendNpc` ids `0x2713 = 10003` (ch1/ch4), `0x271E = 10014` (ch2),
`0x272B = 10027` (ch3). The endQuest complete scenes come from
`quests_all.json .sceneIds.complete` of `chapters.json .endQuest`
(204/59/177/125 — verified).

After the farewell the same machine does the visuals the port already
approximates: `VFX 0x96 = 150` + `PlaySE 0x11F = 287` (`se_ev_warp`) at the
player, hide player, `FadeOut(0x5880, 1.0 s)`, screen effect 2, 3 s wait.

### 1.4 Result rows are text-complete (closes a W7 open point)

`StageResultStruct` (dump.cs:279511): `_Text` is a **TextAsset id**
(`_TextStruct`, +0x58) and `_Recipes` is `CraftRecipeAsset[]` (+0x60). Five
consecutive rows per chapter start at `StageAsset._StageResult`
(1/6/11/16 — ch1 rows 1–5, ch2 6–10, ch3 11–15, ch4 16–20); the first row's
`_jlabel` carries the chapter name. Text resolves via
`TextAsset`/`TextAssetEN` (`736…755`) — e.g. row 1
「知られざる島で　ほのおのつるぎが作れるようになった！」 /
"You can now build fire blades in Terra Incognita!". The recipe unlock rule is
decompiled: `ParameterStorage$$OnAcquireFreeCraftRecipeStageResult` (RVA
**0x62A8E0**) walks all `CraftRecipeAsset` rows and acquires every row whose
`byte@+0x5C == stageId` (JSON `_FreeCraft`, values 0…4: 335/72/70/50 rows for
stages 1–4). The 5 rows' `_Recipes` lists are a *display* subset (all have
`_FreeCraft == 0`) and their exact UI selection is **[unverified]** — the row
text and recipe lists are exported, the unlock rule is the decompiled one.

## 2. Per-chapter inventory (from `chapter-scenes.json`)

`lines` = text rows (`TALK`/`TALK_ACTION`/`TALK_YESNO`/`CUT_TALK`) with
non-empty JA text; all of them also resolve EN (identical counts).

| ch | start scene(s) (table rows) | start lines | endQuest complete | farewell | result rows | camera / timeline rows |
|---|---|---|---|---|---|---|
| 1 | 14201–14213 (13 cmds), 14221–14225 (5) | **10** | 15680–15682, **3 lines** | 12450–12467 (18 cmds), **13 lines** | 1–5 (Text 736–740) | 3 / 1 (662) |
| 2 | 22–30 (9), 35–38 (4) | **8** | 3535–3545, **10 lines** | 1862–1881 (20 cmds), **13 lines** | 6–10 (741–745) | 3 / 2 (662, 2) |
| 3 | 22–31 (10), 34 (1) | **5** | 3555–3562, **5 lines** | 151–167 (17 cmds), **13 lines** | 11–15 (746–750) | 3 / 1 (662) |
| 4 | 3540–3541 (2), 3560–3562 (3), 3580–3589 area1 (10) | **13** | 1810, **1 line** | **absent** (12450 not in `EventScene4Asset`; `GetEventSceneInfo` returns the zero row ⇒ scene ends instantly) | 16–20 (751–755) | 3 / 0 |
| 5/free | 50–74 (25 cmds) | **18** | — (no endQuest) | — | — | 3 / 0 |

Camera rows: `StageStartEventAsset` **3 per chapter** — ch1 1–3 («メルキド編
カット1–3»), ch2 4–6, ch3 7–9, ch4 10–12, free 13–15, each with
`CameraLookAtBlockPos`, `LookAtCameraAngle`, `CameraMove`, `_CameraLookAtDistance
= 30`, `_MonsterPop` (cosmetic pop budget). These are the only camera data the
chapter starts have: no block carries `CUT_START` (55) / `CUT_START_CAMERA_CONTROL`
(58), so no `CutSceneCameraAsset` row is referenced.

Timelines: ch1 14211 `TIMELINE_SELF 662` = `hum_event_flag_op`
(「イベ：旗を掲げるOP」); ch2 28 (same 662) + 1868 `TIMELINE 2` =
`hum_swd_sld_idle_woman` (エル's idle); ch3 29 (662); ch4 none.

Audio: **no BGM/SE command inside any chapter-start/end block** (verified by
command histogram). The only cue is the fixed `se_ev_warp` (SE 287, 6.4 s) at
the StageClear fade; the chapter BGM plays through. SE/ME ids that *do* appear
elsewhere in the tables resolve through `SEAsset._FileName` and are present in
`pipeline/out/av/cue_map.json` (565 `SEAsset` rows) + `av/audio/se_*.opus`.

## 3. Playback contract

`chapter-scenes.json` schema `dqb-chapter-scenes/1`:

```jsonc
{ "schema", "generatedBy", "sources": { "tables": [...], "decompiled": [...] },
  "scenes": [ { "chapter", "stage", "name", "startLevel", "endQuest", "nextChapter",
    "startScene": { "entries": [ { "kind": "startMsg0|startMsg1|startMsg0_area0|startMsg0_area1",
                                   "entry": 14201, "table": "EventScene1Asset",
                                   "commandCount", "terminator",
                                   "linesResolvedJa", "linesResolvedEn",
                                   "commandSummary", "playability",
                                   "lines": [...], "commands": [...] } ],
                    "cameraRows": [...], "lines": [...] },
    "endScene": { "completeScene": <same shape>, "farewellScene": <same shape|null>,
                  "linesResolvedJa", "linesResolvedEn", "lines": [...] },
    "resultScene": { "base", "rows": [ { "row", "textId", "textJa", "textEn", "recipes" } ],
                     "recipeUnlockRule" },
    "audio": { "se", "me", "bgm", "bgmNote" }, "timelines": [...],
    "availability": {...}, "gaps": [ ... ] } ],
  "freeCraft": { ... } }
```

A `line` is `{ "id", "command", "commandName", "args", "label", "textJa",
"textEn", "speaker": { "key", "ja", "en" } }`.

**Cleaning.** `textJa`/`textEn` are already stripped with the exact rule set of
`engine/src/game/actors.ts:109 cleanDialogueText`
(`<br>`→`\n`, `<pname>`→`you`, drop every `<…>`, collapse `[ \t]+` and
`\n{2,}`, trim). Raw rows contain `<key>`, `<off>`, `<woman>`, `<br>`,
`<pname>` only (verified over all chapter blocks). Furigana ruby (`《…》`,
e.g. `姫《ひめ》`) is **not** a tag and survives cleaning — identical to the
existing quest-dialogue path; the port renders it literally today.

**Speaker resolution** (`speaker`), per line:

| language | where the name lives | rule |
|---|---|---|
| JA / CH / TW | inline prefix `NAME「…` | `NAME` (after stripping ruby `《…》`, `姫《ひめ》`→`姫`) must match `ActorNameAsset._JaText` (199 rows) → `speaker.key = _SelfId` |
| EN / DE / FR / IT / ES | `<speaker(NAME)>` tag | name used verbatim; `speaker.key` back-resolved through `ActorNameAssetEN._JaText → _Sgl` |
| KR | `NAME<br>…` prefix | **[unverified]** not auto-parsed; emit `key` from the JA row only |

Because `cleanDialogueText` drops `<speaker(…)>`, the EN display text has **no
inline name**: render the name plate from `speaker.en`. For JA the name is
inline and the plate should stay empty (otherwise it duplicates).

**Field provenance** (every JSON field):

| field | source |
|---|---|
| `entry`, `terminator`, `commandCount` | id walk per RVA 0x446A50; ids per RVA 0x463710 / 0x45D300 / `quests_all.json .sceneIds.complete` |
| `command`, `commandName`, `args` | `EventScene*.json` `_Command` / `_Args`; enum `dump.cs:229628` |
| `textJa` / `textEn` | `EventScene{N}Asset` `_Text` / `EventScene{N}AssetEN` `_Text` (10 more variant tables with the same ids: CH/TW/KR/DE/FR/IT/ES/PB/LE) |
| `speaker` | `ActorNameAsset` / `ActorNameAssetEN` (see table above) |
| `playability`, `commandSummary` | derived from `Command` (class map in the builder) |
| `startScene.cameraRows` | `StageStartEventAsset` rows `base..base+2` (`StageAsset._StageStartEvent` = 1/4/7/10/13) |
| `audio.se/me/bgm` | in-block `SE/ME/BGM` commands (none for chapter clear) + the fixed StageClear `SE 287` (`SEAsset._FileName = se_ev_warp`); ids → `cue_map` `SEAsset` rows |
| `timelines` | `TIMELINE*` arg0 → `TimelineListAsset._File` / `CommonTimelineAsset` |
| `resultScene.rows` | `StageResultAsset._Text` → `TextAsset(+EN)`; `_Recipes` verbatim |
| `gaps` | derived (visual commands, missing rows, cutscene blocks) |

**Playback flow (implementable with what exists)**

```
chapter start (after the level is ready)
  fadeout (curtain, 1 s) → stage title card → [camera cut: 2×3 s, NO-OP in port]
  → startMsg0 lines (TALK) → startMsg1 lines → fadein (1 s) → gameplay

chapter clear (StageClearEvent order, machine unchanged)
  announce → farewell:
      1. endQuest complete lines (already playable through the quest dialogue)
      2. farewell scene: line-by-line dialogue box, WAIT gaps, se_ev_warp at the end
      3. fadeout 1 s (curtain)                              [VFX 150 = no-op]
  → flag → result:
      result rows 1..5 text + recipe unlock → curtain "CHAPTER n COMPLETE"
  → next
```

Per-line advance: every text row waits for input — all **94** text rows in the
chapter blocks carry the authored `<key>` marker (100%); `WAIT` auto-advances
after `Arg0/100` s; `FADE*` auto-advances after its duration; SE rows fire and
continue. `TALK_ACTION`'s Arg1 action and `TALK`'s Arg0 `m_isClose` flag
(`TalkCommand.OnExecute`, `m_isClose = Arg0 == 0`) are **not** modelled: the
port treats every text row as "wait for key" **[unverified for the
auto-advance case]**.

**Suggested lean script shape** (what the engine consumes; the JSON above is
the provenance-rich source it is derived from):

```ts
interface SceneLine { text: string; speaker: string; ja: string; advance: 'key' | 'auto'; }
interface SceneScript {
  id: number; stage: number;
  lines: SceneLine[];
  waits: { afterLine: number; seconds: number }[];
  fadeInMs?: number; fadeOutMs?: number;
  seCues: { id: number; cueName: string; atLine: 'end' }[];
  skippable: true; durationHintSec: number;
}
```

`durationHintSec` = Σ text-line nominal reading time (a config knob, e.g.
2.6 s/line) + Σ waits; used only for the ChapterClearMachine fallback budget.

## 4. What we cannot play, and the documented fallback

| missing | why | fallback |
|---|---|---|
| camera cuts (3 `StageStartEventAsset` rows/chapter, `CAMERA_AT_TO/FROM`) | needs placed diorama actors + `EventCamera` | skip cuts; keep the title card + fades + full text |
| actor animation / timeline (`TIMELINE*`, 662, 2) | needs 3D pawns | no-op; keep the line |
| `ATTACH_BG`/`TOWN_LIGHT_PILLAR` (flag + light pillar) | 3D set pieces | no-op; the text still says 「希望のはた」 |
| NPC walk to the travel door (`UpdateNpcMove`, 2 s) | needs pawn pathing | fade immediately after the last farewell line |
| VFX 150, screen effect 2, visnetting | 3D post | 1 s curtain fade only (already implemented) |
| cutscene blocks (`CALL_CUTSCENE` → `CutSceneAsset`, ch4 2220/2900/2930) | no cutscene VM | ch4: greetings line then ending gap |

The fallback is **text-faithful**: every displayed line is the original
`_Text` (cleaned), in the original order, with original waits and the original
warp SE. Nothing is invented; a scene whose rows are missing (ch4 farewell)
*plays nothing* — the port must not synthesise a farewell.

## 5. Exact engine change (specification only)

1. **Sync** — `engine/scripts/sync-real-assets.mjs`: copy
   `pipeline/out/spec/scenes/chapter-scenes.json` →
   `engine/public/assets/real/tables/chapter_scenes.json` and register
   `['table:runtime:chapter_scenes', { id: 'chapter_scenes', path:
   'real/tables/chapter_scenes.json' }]`.
2. **New module** `engine/src/game/scene.ts` (pure, like
   `chapters.ts`): `parseChapterScenes(json)` + `SceneTable` with
   `start(chapter)`, `endOfChapter(chapter)`; a `ScenePlayer` class with
   `advance()` (key), `tick(dt)` (WAIT/fade), `skip()`, `done`, and an
   `onLine(ScriptLine)`, `onSe(id, cueName)`, `onFadeIn/Out(ms)` callback set.
   Unit tests: id walking, terminator, wait = arg/100, ch4 farewell = empty,
   speaker derivation.
3. **`engine/src/game/chapters.ts`** — `CHAPTER_CLEAR_PHASES`: `farewell`
   and `result` flip `stub: true → false`; add `gate: 'scene'` /
   `gate: 'result'` to `ChapterPhaseStep` so the machine can be *held* (do not
   tick while a scene/result overlay is active) and `duration` becomes the
   `durationHintSec` budget. No other phase changes.
4. **`engine/src/game/play.ts`** —
   - `PlaySessionOptions`: add `chapterScenes: SceneTable | null`;
   - `updateChapterClear(dt)`: `if (this.scene?.running) { this.scene.tick(dt);
     return; }` before `machine.tick(dt)`;
   - `handleChapterPhase('farewell')`: replace the stub toast with
     `this.startSceneScript(table.farewellScene)` — lines →
     `hud.showDialogue({ speaker: line.speaker.en..., text: line.text, ... })`,
     WAIT → player timer, end → `audio.playSe('se_ev_warp')` +
     `hud.setChapterCurtain(1, 'CHAPTER n CLEAR')`;
   - `handleChapterPhase('result')`: render the 5 `resultScene.rows`
     (`textJa/En`) as a dialogue sequence / curtain caption, and apply the
     unlock: `system.freeCraftRecipes ∪= {recipes.json rows with freeCraft ==
     chapter}` — the synced `engine/public/assets/real/tables/recipes.json`
     already carries `freeCraft` (335/72/70/50 rows for chapters 1–4, matching
     `CraftRecipeAsset._FreeCraft`), so no new table is needed; keep
     `setChapterCurtain(1, …)`.
   - chapter start: after the level is ready, `startSceneScript(startScene)`
     between `fadeout` and `fadein` (skip the camera cuts).
5. **HUD** — `engine/src/ui/hud.ts` needs no new method if the result uses the
   dialogue box; a dedicated `showResult(lines)` is optional and additive.

No data invention; `PASS` criteria for the wave: ch1–3 farewell plays all 13
lines, ch4 farewell plays nothing (no toast), result text shows the real
`TextAsset` copy, `se_ev_warp` fires once, and skipping ends the scene
immediately (original: `IsSkipEvent` short-circuits every wait, RVA 0x45D300).

## 6. Open points

- `TalkCommand.Arg0` (`m_isClose`) auto-advance semantic — **[unverified]**
  (OnUpdate resolves to a shared generic stub; OnUIEvent only reads the flag).
- Result screen layout: 5 rows per chapter, but which row corresponds to which
  area/notification is **[unverified]** (only the base row's label names the
  chapter).
- KR speaker prefix (`NAME<br>`) is parsed only through the JA row.
- The `_MonsterPop` ids (`StageStartEventMonsterPopAsset`) are camera-cut
  cosmetics, not needed for playback.
- ch4's real ending (CutScene 2220/2900/2930 + `ENDING`/`ENDING_FIN` + credits)
  is out of scope here and stays in `spec/cinematics.md` §(e).

## 7. Reproduce

```bash
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/spec/build_chapter_scenes.py   # rebuild the JSON
# decompiled receipts (one run at a time; project path must have no dot-dirs):
JAVA_HOME=$PWD/.tools/jdk/Contents/Home GHIDRA_HEADLESS_MAXMEM=16G \
  .tools/ghidra/support/analyzeHeadless pipeline/out/ghidra DQB -process \
  GameAssembly.dll -noanalysis -scriptPath pipeline/tools/ghidra \
  -postScript DecompileTo.java pipeline/out/spec/scenes 0x446A50 0x457FE0 0x463710 0x45D300
```

The other probes in `pipeline/spec/scenes_*.py` are the read-only checks used
while writing this spec (runs, language variants, speakers, recipes).
