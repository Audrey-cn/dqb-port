# W13 + W15 — real chapter scenes and a stable transparent water pass

Scope: `engine/**` only. `pipeline/out/**` and the original build are read-only.
This wave finishes the two remaining acceptance items from W10c §3: the
chapter start/clear EventScenes (item 2) and the transparent-water frame
stability that W13 measured (item 1's rendering caveat).

## 1. Chapter scenes (W15)

Data already existed as `pipeline/out/spec/scenes/chapter-scenes.json`
(schema `dqb-chapter-scenes/1`, 4 chapters; `spec/event-scenes.md`).

### Sync

`scripts/sync-real-assets.mjs` now copies it verbatim and registers:

* `real/tables/chapter_scenes.json` — **221,989 B**
* manifest entry `id: chapter_scenes`, kind `table`, `meta.count: 4`,
  `meta.schema: dqb-chapter-scenes/1`

Manifest receipt: **638 entries / 70,804,949 B = 67.52 MiB** (W12: 637 /
67.31 MiB). Additive: no id or path was renamed or removed.

### Engine

* **`src/game/scene.ts` (new, pure)** — `SceneTable` parses the JSON and builds
  `SceneScript`s; `ScenePlayer` sequences them with no DOM/three dependency.
  * playable: TALK/TALK_ACTION/TALK_YESNO/CUT_TALK (one key-advanced line),
    WAIT (`Arg0/100` s), FADE* (`Arg0/100` s; white-out default 3 s), SE/ME by
    id. `se_ev_warp` (SE 287) is the fixed StageClear cue.
  * no-ops (documented, never invented): camera look-at, TIMELINE, ATTACH_BG,
    TOWN_LIGHT_PILLAR, VFX, screen shake, cutscene VM.
  * `start() / advance() / tick(dt) / skip()` + callbacks; `skip()` flushes the
    `atLine:'end'` cues once so `se_ev_warp` still fires.
  * ch4 farewell id 12450 is absent from EventScene4Asset → `farewell(4)` is
    **null** and the port plays nothing (no synthesised farewell).
* **`src/game/chapters.ts`** — `farewell`/`result` are no longer `stub:true`.
  Each has a **hold gate** (`gate:'scene'` / `gate:'result'`): `hold()` freezes
  the timer, `release()` resumes. `applyFreeCraftUnlock` unions the decompiled
  `_FreeCraft == stage` recipe ids into the system save.
  `RecipeBook.freeCraftFor(chapter)` resolves 335/72/70/50 ids for chapters 1–4.
* **`src/game/play.ts`**
  * `startChapterIntro()` plays the StageStartEvent msg0/msg1 text between the
    curtain fade-out/in (camera cuts skipped; only real chapter levels, not the
    island).
  * `farewell` plays the real 13-line sequence (ch1–3), 1 s curtain fade and
    `se_ev_warp`; `result` shows the 5 real `StageResultAsset` rows and applies
    the recipe unlock. Both hold the machine until `ScenePlayer` reports done.
  * Esc / canvas click skip (`skippable:true`); Space/E/Enter and the dialogue
    NEXT button advance. Pointer lock is released; gameplay is paused.
  * fallback: if `chapter_scenes` is missing, the old stub toasts remain and a
    one-time `console.info` is logged. ch1's existing endQuest turn-in flow is
    unchanged (the complete scene still plays through the quest dialogue).
* **`src/main.ts`** — loads the optional table only for `?chapter=` real levels
  (the island does not fetch it) and calls `startChapterIntro()` after
  `spawnWorld`.
* **`src/styles.css`** — dialogue box z-index raised above the chapter curtain
  so text is readable over the black start fade.

### Playback receipts (preview, `?chapter=1&qa=1&fresh=1`)

* start: `qaSceneState.kind='start'`, 10 lines, WAITs auto-advanced at the
  authored rows, curtain returns to 0 and the level is playable.
* skip: `qaSkipScene()` → `qaSceneState=null`, dialogue hidden.
* `qaCompleteChapter()` → announce → farewell (`kind:'farewell'`, 13 lines,
  Rollo speaker plate) → fade → flag (system save) → result.
* result: 5 real TextAsset rows (e.g. “You can now build fire blades in Terra
  Incognita!”), `qaFreeCraftRecipes === 335`, curtain “CHAPTER 1 COMPLETE”.
* next: navigation `?chapter=2&qa=1&world=real&level=stage02_01_startpoint`.

## 2. Transparent water pass (W15)

W13's water sheet flickered **0.33–1.74 %** between screenshots 100 ms apart
while the ground-only view stayed at 0.08 %.

Changes:

* **One merged transparent surface** (`src/world/chunk-manager.ts`): every loaded
  chunk's transparent faces are concatenated, in stable chunk-coordinate order,
  into a single geometry. Positions are translated to world space. This removes
  the per-frame per-chunk transparent object sort (and turns N water draw calls
  into one). Face order inside the mesh is fixed.
* `renderOrder = 1_000_000_000` (not `1`) for that surface, so the renderer's
  transparent ordering cannot flip it relative to opaque chunks on idle frames.
  `matrixAutoUpdate=false` after one matrix bake; the material keeps
  `depthWrite:false` and a fixed renderOrder.
* **No `polygonOffset`** on the transparent material (`src/render/block-material.ts`).
  W10b's negative depth bias made the WebGPU depth test alternate between two
  results; the mesher's `FLUID_TOP_LIFT` already removes the coplanar
  water/land case. `FLUID_TOP_LIFT` is raised 0.01 → **0.1** so the water/land
  depth comparison is not sitting at the depth-buffer quantum.
* `ChunkManager` no longer refreshes the desired set every frame when a level is
  smaller than `maxLoadedChunks`: `missingDesired` must be non-zero.

### Frame-diff receipts (1280×800, `?world=island&stage=1&qa=1&fresh=1`)

The IAB screenshot path races the GPU while the render loop is running: the
same static frame can be captured mid-update, which showed up as water-only
1.09–2.05 % pairs even though **draw calls (12), triangles (46,517) and the
camera/projection matrices were identical every frame**. The canonical check
therefore pauses the loop after a completed frame, then takes two screenshots
100 ms apart (the same `inspect-wave6e-framediff.mjs` method):

| view | before (W13 / pre-W15 active capture) | after (canonical 100 ms pairs) |
|---|---|---|
| water-heavy (11.5, 12, 25.5 → sea) | 0.33–1.74 % (W13); 1.09–2.05 % (pre-fix tree) | **0.00 % (0 / 1,024,000 px)** |
| ground (spawn, flat view) | 0.08 % (W13) | **0.00 % (0 / 1,024,000 px)** |

Mean delta after: 0.00 levels/channel on both. Four water frames and four ground
frames were byte-identical (`/tmp/w15-receipt-{water,ground}-*.png`).

## 3. Gates (this tree)

```
npm run check   # clean
npm run test    # 38 files / 312 tests (302 + 10 scene/hold/unlock tests)
npm run build   # index JS 1,192.19 kB / 330.82 kB gzip
                # CSS 17.42 kB / 3.93 kB gzip; mesher worker 3.84 kB
node scripts/verify-wave8-assets.mjs   # QA PASSED (638 / 67.52 MiB)
node scripts/verify-wave9-matrix.mjs   # W9 MATRIX PASSED
```

Boot (`?world=island&stage=1&qa=1&fresh=1`, warm preview origin, reload):
**208–272 ms** navigation start → loading hidden; **58 resources / 2.48 MiB
decoded / 2.47 MiB wire** (cache-warm transfer 0.02 MiB). Chapter 1 boot
(`?chapter=1…`) is 347 ms / 3.49 MiB wire / 14.04 MiB decoded because it loads
the full chapter pack and starts the intro scene.

## 4. QA

The 8-step browser runbook is `engine/QA-W15.md`.

## 5. Remaining gaps (honest)

* Unplayable scene commands stay documented no-ops: camera cuts/look-at,
  actor 3-D timelines, ATTACH_BG, TOWN_LIGHT_PILLAR, VFX/screen shake, and the
  cutscene VM (ch4's real ending is CutSceneAsset 2220/2900/2930 + credits).
* ch4 farewell plays nothing because the row is absent (correct); ch4's
  endQuest complete scene is one line and the story outcome is cutscene data.
* World-gen gaps remain as listed in `spec/worldgen.md` §7 (cave routes, biome
  border erosion, lake/coast/cliff overrides, ocean surface, exact Unity
  permutation, scale compression).
* Physical-device touch and cold disk/network boot remain `[unverified]`.
* The QA frame-diff must pause the render loop in this IAB; active captures can
  race the GPU and are not used as the stability receipt.
