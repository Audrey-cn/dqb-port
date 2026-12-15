# dqb-engine — Wave 7: all chapters, chapter progression, save v4 (chunk pages)

Wave 7 turns the single stage-1 demo into the four story chapters plus free
craft: the runtime chapter tables are synced and parsed, `?chapter=N` opens the
chapter's start level with its own quest set, completing the chapter's terminal
quest runs a documented stage-clear state machine, and the save container is
restructured to the spec's **per-32×32-chunk edit pages** (v4) with a v3
migration and a cross-chapter system layer.

```
cd engine
node scripts/sync-real-assets.mjs   # +4 runtime tables, +4 chapter start levels
npm run check                       # tsc --noEmit clean
npm run test                        # 28 files / 217 tests
npm run build                       # 1 116.88 kB raw, 308.53 kB gzip
npm run dev                         # http://localhost:5173
```

## 1. URLs, controls, QA handles

| URL | What you get |
|---|---|
| `/?chapter=1` … `/?chapter=4` | story chapter N: start level + `_Stage`-filtered quest set + chapter label |
| `/?chapter=5` | free craft (`stageId 5`; start level `freecraft_02_house` — override, see §2) |
| `/?chapter=N&level=<name>` | explicit level wins; chapter is inferred from the level table |
| `/?world=real&level=<name>` | unchanged wave-4/5 URLs; chapter inferred (content index → name rule) |
| `/?world=island&stage=1..5` | unchanged real-biome island |
| `/?demo=character`, `/?ui=plain` | unchanged |
| `&fresh=1` | clears this world's v4 save **and** the system layer (chapter QA is deterministic) |
| `&qa=1` | exposes `window.dqbPlay` and the chapter QA helpers (§5) |

Keyboard unchanged (`WASD`, LMB dig/attack, RMB place, `E` talk, `J` quests,
`C` craft, `R` room scan, `Ctrl+S` save, `F` walk/fly).

The HUD gains:

- **chapter label** (top-left): `chapter 2 · Rimuldar · 38 quests · cleared`;
- **chapter curtain** (full-screen fade + caption) driven by the state machine;
- all existing toasts/quest line/HP/save chip behave as before.

## 2. Chapter data (synced + derived)

New manifest tables under `real/tables/` (all sources are read-only
`pipeline/out/data/runtime/`):

| id | file | rows | use |
|---|---|---|---|
| `stages_all` | `stages_all.json` | 7 StageAsset rows | stats/start items, `_StartDiorama/_Town`, quest ids, level + diorama lists |
| `quests_all` | `quests_all.json` | 150 quests (stage 0:4, 1:44, 2:38, 3:43, 4:21) | chapter filter, gates, decoded condition hints |
| `content_index` | `content_index.json` | 490 levels + 126 unattributed + onboarding | level→chapter attribution, chapter-1 onboarding facts |
| `chapters` | `chapters.json` (derived at sync) | 5 chapter rows | start level, end quest, next chapter, carry-over stats/items |

The legacy `stages.json` (7 rows) and `quests.json` (44 stage-1 rows) are
**kept** and still parse with the same readers (one parser handles both shapes;
rows without `stage` default to chapter 1). `main.ts` prefers the `*_all`
tables and falls back to the legacy ones if the manifest predates wave 7.

### 2.1 Chapter = StageAsset id

`1..4` = story chapters, `5` = free craft (spec/stages.md §1.2). Chapter rows
carry the StageAsset `_HP/_Strength/_Defence` and `_Items/_ItemNums`, which
`NewGame` writes on entry — the engine grants **every** start item on a fresh
save (wave 4's weapon-only filter was a stand-in).

### 2.2 Start level rule (data-driven, documented inference)

1. if `_StartDiorama > 0` → that diorama's level (chapter 1 = 7 →
   `stage01_01_tutorial01`);
2. chapters 2–4 export `_StartDiorama = 0` → the exported
   `stage0N_01_startpoint` diorama (small 12–16 block entry levels);
3. chapter 5 → `freecraft_02_house` (documented override: no start diorama and
   that free-craft level is already synced).

### 2.3 End quest rule (data-driven)

`chapters.json.endQuest` is derived from `quests_all`: the **highest-id quest of
the chapter that no other quest depends on** (the terminal node of the
`_ConditionQuests` graph — the task-chain endpoint that starts
`StageClearEvent`, spec §1.3). Result: ch1 **204**, ch2 **59**, ch3 **177**,
ch4 **125** (`竜王を倒す`, the story's final fight). This is an engine-derived
heuristic; no asset field names "the last quest" (the spec's StageClear trigger
is a scene, not a quest row). Cross-check: ch2's 59 is the only ch2 terminal
with `_ConditionTravelDoor 2`, and ch4's 125 is the Dragonlord quest.

## 3. Chapter-clear state machine

`src/game/chapters.ts` mirrors the **order** of `StageClearEvent$$Update`
(0x45D300), with only phases the engine can actually play:

| phase | seconds | status | what happens |
|---|---|---|---|
| `announce` | 1.2 | played | toast `chapter N clear`, chapter label, curtain caption `CHAPTER N CLEAR` |
| `farewell` | 0.9 | **stub** | farewell NPC walk + EventScene dialogue (seq 2–8) is not playable; toast says so |
| `fade` | 0.8 | played | curtain opacity ramps 0.2→0.95 (VFX/SE layers omitted) |
| `flag` | 0.4 | played | **persistent step**: system save `chaptersCleared += N`, `m_systemFlag[0] |= 0x10` ("any chapter cleared", flag bit 5), world `saveNow('chapter-clear')` |
| `result` | 1.2 | **stub** | StageResultAsset result text/`_Recipes` unlock is not exported as text; toast names the row id |
| `next` | 0.6 | played | curtain clears; navigate to the next chapter's start level (`onChapterAdvance`); chapter 4 → 5 (free craft) |

The machine is timer-driven and pure (`ChapterClearMachine`, `tick(dt)` returns
the phase entered), so all transitions are unit-tested without a DOM. The
chapter row's `nextChapter` (1→2→3→4→5) supplies the target; navigation reloads
the page exactly like the original "new world + new save + new seed" (§1.2),
preserving `?qa=1` / `?ui=` and dropping `?fresh=1`.

**Stub honesty**: farewell scene playback, cutscene VFX/SE, the result screen's
localized text and `StageResultAsset._Recipes` unlock (spec §1.3 seq 2–8,
9–0xd, 0x10) are not implemented; the phases exist and are labelled `stub:true`
in `CHAPTER_CLEAR_PHASES`. Per-stage/per-difficulty `OnStageClear` flag ids are
`[unverified]` (PrivateImplementationDetails constants) and are **not invented**;
the engine only sets the verified "any chapter cleared" system bit plus its own
`chaptersCleared` list.

## 4. Quest gating across chapters (`src/game/quests.ts`)

- `forChapter(n)` = `_Stage === n` filter (spec §1.4); the session evaluates,
  lists and offers **only** its chapter's set.
- `gates()` implements all four `CanActivate` gates (§4.2): `_ConditionQuests`,
  `_ConditionItems` as **IsItemGet** ("ever acquired"), `_ConditionTownLv`
  (runtime town level; the engine's NewGame value is 1), `_ConditionTravelDoor`
  (needs the `param[7]` latch, set when a door/gate part is placed), and
  `_IsManualStart` (never auto-activates).
- `phaseOf` without a context keeps the legacy prerequisite-only behaviour (old
  tests/URLs); PlaySession always passes the full context.
- Opaque quest types use the `quests_all.condition` hint for gather/craft/room
  when possible; rescue/counter/wave/town-level still fall back to the
  documented talk-to-complete stand-in but with an honest label.
- Craft gating follows the chapter too: the craft list and `CRAFT` checks use
  the recipe's `_StageLevels` column for the current chapter (previously
  hard-coded to chapter 1); debug/unattributed rows use column 1.

## 5. Save v4 (`src/game/save.ts`) — chunk pages + system layer

Storage key `dqb.save.v4:<worldId>`; cross-chapter key `dqb.save.system.v4`.

```jsonc
{
  "version": 4,
  "world": "real:stage02_01_startpoint",
  "chapter": 2,
  "savedAt": 1765…,
  "chunkSize": 32,
  "pages": { "0,0": "<base64 page>" },   // one page per physical 32x32 XZ chunk
  // inventory/hotbar, player pose, quest phases, crafted counters, HP,
  // gameFlags[1..256], deadMonsters, placed parts, time{day,fraction}
  "inventory": { "slots": [...], "overflow": [...], "selected": 0 },
  "player": { "x": 7.5, "y": 1, "z": 10.5, "yaw": 0.2, "pitch": -0.1, "mode": "walk" },
  "quests": { "59": "completed" },
  "crafted": [[4, 2]],
  "playerHp": 41,
  "gameFlags": [1, 9],
  "deadMonsters": ["1,2,3:815"],
  "parts": [[69, 5, 2, 9, 0]],
  "time": { "day": 0, "fraction": 0.05 }
}
```

Page codec (pure, browser-safe): `u8 version=1`, varint cell count, then per
cell `u8 id`, **varint y delta** (sorted by (y,x,z)), `u8 xLocal`, `u8 zLocal`
(0..31); base64. ~4–5 bytes/cell + base64 overhead instead of ~16 JSON bytes;
a 32x32 chunk page is `<page>`-scoped so chunk unload/reload replays only that
page. `edits` is a derived in-memory view and is **not** written twice.

- `migrateV3ToV4` converts v1/v2/v3 flat `edits` into pages, preserving
  inventory/player/quests/crafted/HP/dead monsters/parts. `load()` runs it
  automatically and writes the v4 key (the old key stays as a backup until
  `?fresh=1`). Verified in the browser: a v3 save with HP 22 / quest 1
  completed / one edited cell restored as v4 with 1 chunk page.
- `SaveStore.loadSystem()/saveSystem()` merge the cross-chapter layer:
  `tipsHistory`, `chaptersCleared`, `systemFlags`, `yarikomi`,
  `freeCraftRecipes`, `roomRecipes`. `applyChapterClear` is the pure persistent
  step; `?fresh=1` also calls `clearSystem()`.

### 5.1 What of `ParameterStorage.SaveData` is still missing (explicit)

Implemented: chunk-scoped world edits (blocks + placed BGParts), inventory +
hotbar, player pose, quest phases, crafted counters, HP, game flags (256-bit),
dead monsters, chapter, in-game time, plus the system-layer fields above.

**Missing / marked**: fluid edit pages (`m_fluidBlockMemory`), physical/virtual
grid indices and world sizes, biome-map edits (`biomeMapInfoTable`), blueprints,
`diorama/contentsDelayEvent`, GimmickData groups (cabinet/leadBall/travelGate/
lifeGimmick/breath/signBoard), `QuestData.param[8]/sequence/markerIndex` (phases
only), town score/town level (fixed at NewGame's level 1), townNpc/townRoom/
privateRoom/statusAliment/growupInfo/floodDatas/yoshi, difficulty, elapsedDays,
satiety, playerState/deadCount/blockBreakCount/monsterKillCount/weather/
shoulderTownNpcId, item/recipe/craft **histories** (the IsItemGet gate uses a
session set + inventory, not persisted `itemGetHistory`), 5 manual slots + auto
per chapter (one key per world instead), ZIP+encryption, screenshots, DLC/
achievements/lang/keyConfig. See `save.ts` header and spec/stages.md §2.3/§2.5.

## 6. Receipts (2026-12-12)

### Sync (`node scripts/sync-real-assets.mjs`)

```
runtime chapter tables:  stages_all 199 489 + quests_all 361 278
                         + content_index 175 045 + chapters 28 019 = 763 831 B (0.73 MiB)
start levels:            tutorial01 40 363 + ch2 5 147 + ch3 4 866 + ch4 5 308 = 55 684 B
levels:                  11 (was 7)
bgp:                     146 parts / 289 textures (was 131 / 256; +15 / +33)
payload:                 110 566 825 B = 105.44 MiB (was 104 898 120 = 100.04)
delta:                   +5.41 MiB = tables 0.73 + levels 0.05 + bgp 4.61
caps:                    bgp 44.08/60 MiB, audio 34.20/40 MiB, payload 105.44/110 MiB
```
The bgp growth is the transitive texture/GLB set of the four new start levels
(they reference parts the previous 7-level subset did not). `real/` on disk is
117.74 MiB; 12.30 MiB are unreferenced leftovers that the task rules forbid
deleting (not in the manifest, not loaded).

### Gates

```
$ npm run check   # clean
$ npm run test    # 28 files / 217 tests passed (was 25 / 181; +3 files / +36)
$ npm run build
  dist/index.html                 0.75 kB  (gzip 0.40)
  dist/assets/mesher.worker-*.js  3.80 kB
  dist/assets/index-*.css        15.10 kB  (gzip 3.55)
  dist/assets/index-*.js      1 116.88 kB  (gzip 308.53)
```
New tests: `tests/chapters.test.ts` (12: machine order/progress, flag helpers,
real chapter rows/end quests, level attribution, onboarding, parser),
`tests/quests-chapter.test.ts` (10: chapter slices, prerequisite unlock, all
four gates, real 150-row grouping), `tests/save-v4.test.ts` (14: base64/page
delta codec, page grouping/migration, container fields, system layer).

### Browser (in-app browser, 1280×720, WebGPU)

- `?chapter=1&qa=1&fresh=1`: level `stage01_01_tutorial01`, label
  `chapter 1 · Cantlin · 44 quests`; `qaChapterQuests()` 44 rows, q1 `available`,
  q204 `locked`; `chapterState.endQuest 204`.
- `qaCompleteChapter()`: toast `chapter 1 clear — メルキド編`, curtain caption
  `CHAPTER 1 CLEAR`; after the phases the page **navigated** to
  `?chapter=2&...&level=stage02_01_startpoint`, label `chapter 2 · Rimuldar ·
  38 quests`, `systemCleared [1]`, `systemFlags [5]`.
- v4 save: two placed parts + `saveNow('manual')` → key has `version 4`,
  `chapter 2`, `pages ["0,0"]` (16 chars), `time`, `parts`, **no `edits`
  field**. Reload without fresh → `save: restored (2 edits · 1 chunk pages,
  chapter 2 …)`, both anchor cells are 255, `bgpSummary.placed 2`.
- ch2 `qaCompleteChapter()` → navigated to `?chapter=3&…stage03_01_startpoint`;
  ch3 label 43 quests (root 80 available), ch4 label 21 quests (root 119
  available, end 125 locked).
- Legacy `?world=real&level=stage01_01_refugees01&qa=1&fresh=1`: chapter 1,
  44 quests, Pippa prompt `! quest — E: talk to Pippa` (no regression).
- `?ui=plain` + `?chapter=1`: plain HUD, chapter label, no error box.
- v3 → v4 migration (new tab, pre-seeded `dqb.save.v3:real:stage01_01_refugees01`
  with HP 22, quest 1 completed, cell (0,1,0)=80): reload shows
  `save: restored (1 edits · 1 chunk pages …)` (time 08:00), block 80,
  “HP 22 / 50”, quest 1 `completed`; v4 key written, v3 kept.
- Island `?world=island&stage=1&fresh=1`: idle 100 ms frame diff **0.09%**
  (`scripts/inspect-wave6e-framediff.mjs`), matching the previous pass.

## 7. Six-step QA script

1. **Chapter 1 loads** — `/?chapter=1&qa=1&fresh=1`. Expect level
   `stage01_01_tutorial01`, top-left `chapter 1 · Cantlin · 44 quests`, HP 50/50.
   In devtools: `dqbPlay.chapterState.endQuest === 204`,
   `dqbPlay.qaChapterQuests().length === 44`, quest 1 `available`.
2. **Quest gating** — same page: `dqbPlay.qaChapterQuests().filter(q => q.phase
   === 'locked').length === 43` (only q1 is available). Press `J`: the quest
   panel lists the 44 chapter-1 rows (no chapter-2 quests).
3. **Chapter advance** — call `dqbPlay.qaCompleteChapter()` (QA shortcut for
   the terminal quest; no full chain is playable yet). Watch the toast
   `chapter 1 clear`, the `CHAPTER 1 CLEAR` curtain, then the navigation to
   `?chapter=2&…&level=stage02_01_startpoint`. On chapter 2 the label reads
   `chapter 2 · Rimuldar · 38 quests` and `dqbPlay.chapterState.systemCleared`
   contains `1`, `systemFlags` contains `5`.
4. **Per-chunk save round-trip** — on chapter 2:
   `dqbStore.getBlock(5,2,9)` is 0; `await dqbPlay.qaPlaceBgPart(69,5,2,9,0)`
   and `qaPlaceBgPart(78,5,2,10,1)`; `dqbPlay.saveNow('manual')`. The save chip
   reads `2 edits · 1 pages · ch2`; devtools
   `JSON.parse(localStorage['dqb.save.v4:real:stage02_01_startpoint'])` has
   `version:4`, one `0,0` page and no `edits` key.
5. **Reload restore** — reload the same chapter-2 URL without `fresh=1`. The
   save chip restores `2 edits · 1 chunk pages`, both cells are 255,
   `dqbPlay.bgpSummary.placed === 2`. (Repeat `qaCompleteChapter()` to see the
   next navigation; it lands on `stage03_01_startpoint`.)
6. **Chapters 3–4 + legacy URLs** — `/?chapter=3&qa=1` → 43 quests (root 80
   available); `/?chapter=4&qa=1` → 21 quests (root 119 available, end 125
   `竜王を倒す` locked). Then open
   `/?world=real&level=stage01_01_refugees01&qa=1&fresh=1`: label chapter 1,
   `! quest — E: talk to Pippa` still works. Optional: island
   `/?world=island&stage=1&fresh=1`, two screenshots 100 ms apart →
   `node scripts/inspect-wave6e-framediff.mjs a.png b.png` ≈0.09%.

## 8. Deviations / approximations (honest)

1. **Chapter end quest is derived** (highest-id terminal quest per chapter),
   not an exported field; see §2.3. It is stored in `chapters.json` so it is
   inspectable and data-derived, and the deterministic rule is documented.
2. **Start levels for chapters 2–4 are inferred** (`stage0N_01_startpoint`):
   their `_StartDiorama` is 0. Chapter 5's `freecraft_02_house` is an override.
3. **Farewell/cutscene/result phases are stubs** (labels + `stub:true`); no
   scene playback, no StageResult text or recipe unlock, no per-stage/
   difficulty flag ids (unverified). Only the verified system bit 0x10 is set.
4. **Chapter time is restored** (`GameClock.restore`) but weather, elapsed days
   and difficulty are not modeled.
5. **`?fresh=1` also clears the system layer** (chapter clears/tips) so QA is
   deterministic; the original's fresh behaviour is per-chapter save only.
   `SaveStore.clear(world)` itself still removes only that world (existing test).
6. **Item-get history** is a session set (seeded from inventory) + inventory,
   not persisted `itemGetHistory`; gates relying on it (mostly late stage-4
   rows) may differ after a reload.
7. **Town level is fixed at 1** (NewGame value); there is no town system, so
   `_ConditionTownLv` above 1 stays locked with an honest blocker.
8. **One save key per world** instead of the original 5 manual + 1 auto slots
   per chapter; the chapter lives in the payload and the system layer is a
   separate key.
9. **Chapter 4 has five ch4 roots**; roots 111/112 are `_IsManualStart`
   (locked), 113/114 additionally need `_ConditionItems` (IsItemGet) in a fresh
   chapter-4 world, so only 119 is available there — this is the real gate
   data, not a bug.
10. **World seed = boot time** (spec §1.2) is not reproduced: each chapter
    opens its fixed exported level rather than generating a new seed.
11. **bgp payload grew 4.61 MiB** because the four new start levels pull in
    extra furniture/light GLBs + textures (146 parts / 289 PNGs). Manifest
    payload is 105.44 MiB, still under the 110 MiB cap.
12. Legacy `quests.json`/`stages.json` remain in the manifest only for
    backwards compatibility; the runtime prefers `quests_all`/`stages_all`.

## 9. Architecture added (wave 7)

```
src/game/chapters.ts        ChapterTable/ContentIndex parsers, chapterForLevel,
                            ChapterClearMachine, flag helpers
src/game/save.ts            v4 container, 32x32 chunk page codec, v3 migration,
                            SystemSaveData layer
src/game/stages.ts          one parser for stages.json + stages_all.json
src/game/quests.ts          stage column, activation gates, chapter filters,
                            decoded condition hints
src/game/play.ts            chapter label/curtain, clear machine wiring,
                            per-chapter quest set, v4 save fields, QA helpers
src/main.ts                 ?chapter=N, table preference, system save,
                            next-chapter navigation
src/core/clock.ts           restore(day, fraction)
src/ui/{hud,layout-hud}.ts  setChapterLabel / setChapterCurtain
scripts/sync-real-assets.mjs 4 runtime tables, derived chapters.json, 4 start levels
scripts/inspect-wave7-*.mjs  runtime/chapter/level/attribution/size forensics
tests/{chapters,quests-chapter,save-v4}.test.ts
```
