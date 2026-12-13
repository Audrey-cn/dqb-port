# dqb-engine — Wave 9: actor dialogue, owner bodies, inventory/map screens, playable ch1 chain

Wave 9 wires the two side systems that were finished but unconsumed — the
W9-DIALOGUE runtime tables (`actor_dialogue.json`, `town_npc_bodies.json`) and
the portable ui-lab screens (inventory + map/time) — into the engine, and turns
the chapter-1 tutorial from "NPC with no dialogue rows" into a playable
talk → accept → satisfy → turn-in → reward loop.

```
cd engine
node scripts/sync-real-assets.mjs        # +dialogue/bodies tables, +pub03_1, +icon closure
node scripts/sync-ui-assets.mjs          # +inventory/map_time layout trees + sprites
node scripts/verify-wave8-assets.mjs     # asset integrity: QA PASSED (46 MiB cap)
node scripts/verify-wave9-matrix.mjs     # four-chapter matrix: MATRIX PASSED
npm run check                            # tsc --noEmit clean
npm run test                             # 32 files / 243 tests
npm run build                            # 1 152.52 kB raw, 318.49 kB gzip
npm run preview                          # http://localhost:4173
```

## 1. URLs, controls, QA handles

All wave-7/8 URLs still work (`?chapter=1..5`, `?world=real&level=…`,
`?world=island&stage=1..5`, `?demo=character`, `?ui=plain`, `&fresh=1`, `&qa=1`).

New input:

| key | action |
|---|---|
| `I` | inventory screen (9-slot grid + data-derived detail line); releases pointer lock |
| `M` | map/time screen (authored compass, day/time, chapter label, active quests) |

`Esc` closes the open screen (and does not re-lock the pointer). Both screens
are independent of the HUD presentation, so `?ui=plain` keeps them.

New QA levels/helpers (`&qa=1`):

- `?world=real&level=pub03_1` — the combat QA level (18 knights; 17 spawn with
  the shipped `monster_m012_e001` body, one `m012_e003` knight is skipped and
  logged because that GLB is not in the 46 MiB payload).
- `window.dqbPlay.qaSpawnedNpcs()` → `{actorId, name, label, townNpcKey,
  bodyModelId, bodySource}` per spawned NPC (body precedence receipt).
- `qaDialogueState()`, `qaInteractNearest(range)`, `qaRunDialogueAction()`,
  `qaFirstAvailableQuest()`, `qaAcceptFirstQuest()`.
- `qaMonsters()`, `qaAttack()` (the exact LMB attack path).
- `qaChapterOwnerPlaced`, `qaChapterQuests()` (unchanged), `chapterState` now
  also reports `questCount`, `startLevel`, `ownerPlaced`.
- `window.dqbScreens` (`isOpen`/`which`), `window.dqbDialogue`,
  `window.dqbBodies`.

## 2. Actor dialogue (the live blocker)

`?chapter=1` tutorial level, NPC 汎用座標7 (DioramaActor 8), `E` used to print
`(no dialogue rows resolved for 汎用座標7; DioramaActor 8)`. Root cause
(spec/dialogue.md §1): the header `npcId` indexes **DioramaActorAsset**, and the
tutorial's 9 NPCs are position markers/dummies with no `TownNpcAsset` row.

Wired now (`src/game/dialogue.ts`):

1. `interact()` first checks quest ownership (owner actor → ready / available /
   active quest, unchanged ACCEPT/TURN-IN buttons).
2. Otherwise it shows the actor's `actor_dialogue` lines: 16 owners use their
   TownNpcTalk sequences, 139 markers/dummies use the deterministic balloon row
   (`keys[actorId % 1247]`), stripped by `cleanDialogueText`.
3. Fallbacks: actors.json `idleLines` → the table's `genericGreeting`
   (「こんにちは！」/ "Hello!"). The string "no dialogue rows resolved" can no
   longer be produced; a genuinely empty id logs once (`[dialogue] actor N …`)
   and shows the greeting.

Verification (preview): actor 8 → `kind "baloon"`, line "Make something with
chimaera feathers!" (JA 「キメラのはねで道具を作れ！」 in the table); actor 28
(Pippa) → `kind "townnpctalk"`, owner key 10005, 13 ch1 quest ids.

### 2.1 Tutorial quest board (documented affordance)

The tutorial level places **no quest owner** (spec/dialogue.md §4: owners spawn
through story events; the chain's first owner, Pippa, is placed in
`stage01_01_refugees01`). To make the tutorial end-to-end playable *without
inventing an NPC position*, the nearest non-owner marker acts as a **quest
board** when (and only when) the level places no owner of the current chapter:

```
[quest board (start|turn-in) — Pippa is not placed in this level] <quest begin text>
ACTION: ACCEPT QUEST | TURN IN & TAKE REWARD
```

Levels with a placed owner (e.g. `stage01_01_refugees01`) keep the strict
owner-only behaviour; a non-owner marker there just says its balloon line and
logs once. This is the one deliberate deviation from "not owner-matched → keep
current behaviour" (see §10.2).

## 3. Owner body precedence

`src/game/npc-bodies.ts` parses `town_npc_bodies.json` (25 owners, 4 model
stand-ins). `Cast.spawnNpc` now resolves the model with this order:

1. `owners[actorId].bodyPath` → manifest model id (`gra/chara/human/c004/e303/e303`
   → `character:npc_c004_e303`), used when that id is shipped;
2. the owner's / `modelStandIns` stand-in (`c003/e998 → c003/e008`);
3. actors.json `glb` (legacy body map);
4. the documented `character:npc_c003_e008` fallback.

Every spawn records `bodyModelId` + `bodySource` (`owner-body`,
`model-standin`, `actors-table`, `fallback-c003-e008`), exposed by
`qaSpawnedNpcs()`. Receipts on the real payload:

| URL | actor(s) | body |
|---|---|---|
| `?world=real&level=stage01_01_refugees01` | ピリン 28 | `character:npc_c004_e008` · **owner-body** |
| `?chapter=1` tutorial | 9 markers/dummies | `character:npc_c003_e008` · actors-table / fallback |
| `?chapter=2/3/4` start levels | 汎用座標0 (actor 1) | fallback c003/e008 (no owner placed) |

Chapter 2–4 owner bodies are exported and catalog-resolved (25/25) but are **not
in the 46 MiB payload**: their 12 unique GLBs are ~1.8 MB each untrimmed and the
payload headroom is 0.38 MiB. They spawn as soon as the pack ships them; the
precedence code already picks them first (unit-tested with a synthetic
catalog). ch4's 姫 (`c004/e303`) and ラスタン (`c003/e005`) therefore still
render the documented fallback today — see §8 and §10.1.

## 4. Portable UI screens (vendored)

Per `contract/ui/ENGINE-INTEGRATION.md`:

```
engine/src/ui/uilab/ugui.js                     (verbatim copy, 570 lines)
engine/src/ui/uilab/screens/inventory.js        (verbatim copy, 313 lines)
engine/src/ui/uilab/screens/map-time.js         (verbatim copy, 150 lines)
engine/src/ui/uilab/screens/inventory.d.ts      (hand-written types, no rewrite)
engine/src/ui/uilab/screens/map-time.d.ts       (hand-written types, no rewrite)
engine/src/ui/uilab/data.ts                     (pure engine→view adapters)
engine/src/ui/screens.ts                        (modal overlay, scaling, pointer lock)
```

`scripts/sync-ui-assets.mjs` now includes `inventory` and `map_time` in its
sprite closure (142 PNGs, 1.51 MiB) and merges the 49 sprites the pack did not
list as individual manifest entries (the old aggregated `ui_sprites` entry
double-counted them and was pruned out of dist).

Data mapping (pure, unit-tested in `tests/ui-screens-data.test.ts`):

- `I` → `inventoryScreenData(Inventory, ItemTable, IconTable)`:
  `SlotView[]` for all 9 hotbar cells (empty cells labelled `(n) empty`),
  detail = selected item name/count/icon + `itemDescription` (the item tables
  have **no description field**, so the line is data-derived:
  `category 10 · kind 7 · places block 2 · item #1001`) + overflow note.
- `M` → `mapTimeScreenData(clock, regionLabel, activeQuestRows)`:
  `day` 1-based (clock.day+1), `HH:MM` from `dayFraction`, region = chapter
  label (`chapter 1 · Cantlin`), quests = active/ready chapter quests.

Browser receipts (preview 1280×720): inventory overlay `flex`, 9 cells, 4
filled (earth/hot water crystal/water/ragged rags — **the two formerly blank
icons now resolve to `real/icons/918.png` and `463.png`**); map overlay `flex`,
`day 1 · 01:07`, region `chapter 1 · Cantlin`, 1 quest beacon labelled
`ピリン：たいまつの作成`.

## 5. Chapter-1 chain smoke

Browser (preview, `?chapter=1&qa=1&fresh=1`, tutorial):

1. teleport/walk to 汎用座標7, `E` → dialogue lines + `ACCEPT QUEST`;
2. accept → q1 `active`;
3. build a 2×2 room (`R` scan / `qaBuildRoom()` for QA) → q1 `ready`;
   room status: `empty room (row 1, score 0) · 4 cells (2×2) · door side 1`;
4. `E` again → `TURN IN & TAKE REWARD` → q1 `completed`, reward
   **white petals ×3** (`item 406`) appears in the hotbar;
5. q2 `ピリン：たいまつの作成` is now `available`; crafting recipe 4 → ready → turn in.

Vitest (`tests/quest-chain.test.ts`) drives the same rule path on the real
`quests_all` table: q1 accept → room-satisfied → reward `{406,3}`; q2 accept
(after q1 completed) → crafted recipe 4 → reward `{438,1}`; fresh chapter 1 has
exactly one available root (q1), every chapter has ≥1 fresh root.

Opaque (talk-type) conditions remain completable by talking: `condition()` maps
unknown kinds to `talk` with `satisfied: true` and a decoded hint label, so the
ACCEPT/TURN-IN flow still works; this is recorded here because the tutorial
chain intentionally uses it for the diorama-achievement rows.

## 6. Four-chapter matrix

`node scripts/verify-wave9-matrix.mjs` reads the shipped tables + start-level
headers:

```
chapter  startLevel                 quests endQuest owners catalog/shipped placedInStart firstQuest
1        stage01_01_tutorial01      44     204     6      6/6 cat · 5/6 ship   0            1
2        stage02_01_startpoint      38     59      6      6/6 cat · 4/6 ship   0            46
3        stage03_01_startpoint      43     177     6      6/6 cat · 2/6 ship   0            80
4        stage04_01_startpoint      21     125     7      7/7 cat · 0/7 ship   0            119
```

Browser (`?chapter=N&qa=1&fresh=1`, preview) matches: labels
`chapter 1 · Cantlin · 44 quests`, `chapter 2 · Rimuldar · 38`,
`chapter 3 · Kol & Galenholm · 43`, `chapter 4 · Tantegel · 21`; end quests
204/59/177/125; first available roots 1/46/80/119; no error panel; spawned NPCs
9/1/1/1 (tutorial markers; ch2–4 start points only place 汎用座標0).
`?chapter=5` boots `freecraft_02_house` (0 quests, 14 NPCs).

The "at least one quest owner whose body resolves" criterion holds **in the
catalog** for all four chapters (6/6, 6/6, 6/6, 7/7) and **in the shipped
payload** for ch1–ch3 (5/6, 4/6, 2/6). ch4 is catalog-only (0/7 shipped) —
the payload cap blocker in §3/§10.1. No start level statically places an owner;
`stage01_01_refugees01` is the placed-owner QA level (Pippa, owner-body).

## 7. Receipts (2026-12-12)

### Sync

```
icon closure: 37 extra PNGs, 0.26 MiB (164 icons shipped in total)
manifest: 599 entries 46 871 718 B = 44.70 MiB
after sync-ui-assets: 647 entries 47 836 040 B = 45.62 MiB
levels: 85 (58 pack ch1 + 6 start/QA + 22 island stamps, deduped)
cast: 8 trimmed GLBs, 9.57 MiB
bgp: 54/378 parts, 1.33 MiB GLB + 13.76 MiB textures (113 PNG)
audio: 26 cues × opus+aac = 52 files, 12.16 MiB
ui: 5 screens (hud/dialog/craft/inventory/map_time), 142 sprites, ui.json 921 433 B
```

| category | entries | MiB |
|---|---:|---:|
| bgp-textures | 113 | 13.76 |
| audio | 52 | 12.16 |
| model (cast) | 8 | 9.57 |
| table (29 + ui_layout) | 30 | 3.94 |
| texture (atlas + 49 new ui sprites) | 50 | 2.05 |
| bgp-models | 54 | 1.33 |
| ui-sprites (pack) | 93 | 1.21 |
| icons (127 pack + 37 closure) | 164 | 1.13 |
| world | 85 | 0.46 |
| **manifest** | **647** | **45.62** |

Delta vs W8 (559 / 44.25 MiB): **+88 entries, +1.37 MiB** = dialogue/bodies
tables +0.19, pub03_1 +0.005, icon closure +0.26, inventory/map_time layout
trees +0.63, 49 new UI sprites +0.29, and the pack's `ui_manifest` entry
dropped (−0.02). `dist/assets/real` is **46.26 MiB logical / 733 files** (the
46.26 includes the 85 world header sidecars, which are not manifest entries).

### Gates

```
$ npm run check   # clean
$ npm run test    # 32 files / 243 tests passed (was 28 / 217; +4 files / +26)
$ npm run build
  dist/index.html                 0.75 kB  (gzip 0.40)
  dist/assets/mesher.worker-*.js  3.80 kB
  dist/assets/index-*.css        15.10 kB  (gzip 3.55)
  dist/assets/index-*.js      1 152.52 kB  (gzip 318.49)
$ node scripts/verify-wave8-assets.mjs   # QA PASSED (647 entries, 45.62 MiB)
$ node scripts/verify-wave9-matrix.mjs   # MATRIX PASSED
```

New tests: `tests/dialogue.test.ts` (6: coverage counts, actor-8 balloon,
totality, owner/quest ids, kinds, generic fallback), `tests/npc-bodies.test.ts`
(9: catalog parse/stand-ins, id mapping, owner → stand-in → actors → fallback
precedence, owner-key path, real Pippa body), `tests/ui-screens-data.test.ts`
(7: 9-cell mapping, detail/overflow/clamp, map/time day-clock), 
`tests/quest-chain.test.ts` (4: accept→satisfy→turn-in→reward, next quest,
single root, all 150 rows).

### Browser (preview 1280×720, WebGPU)

- `?chapter=1&qa=1&fresh=1`: label chapter 1 · Cantlin · 44 quests, HP 50/50,
  9 NPCs with body source receipts, no error; `qaFirstAvailableQuest()` = q1
  (room, owner 10005).
- Tutorial chain: talk → accept → `qaBuildRoom()` (28 shell blocks; 44-block
  room after R rescan) → q1 ready → turn in → white petals ×3, q2 available.
- `?world=real&level=stage01_01_refugees01`: Pippa `owner-body`
  (`character:npc_c004_e008`), townNpcKey 10005; E → quest begin text +
  ACCEPT QUEST.
- `I` and `M` overlays (screenshots taken): 9-cell inventory with real icons
  (earth, hot water crystal, water, ragged rags, white petals) + detail line;
  compass map with day 1 · 01:07, chapter region, active quest beacon.
- `?chapter=2/3/4` matrix in §6; `?chapter=5` freecraft; `?ui=plain&chapter=1`
  plain HUD + working I screen; `?world=fixture` boots with no error.
- `?world=real&level=pub03_1`: 17 knights (`Knight errant`, `m012_e001` real
  body; one `m012_e003` skipped), BGP 21/36 instances (4 keys, 15 fallback
  boxes — QA level, uncurated parts), LMB attack reduced HP (89/90), knight
  attacks drained the player (death/respawn toast), HP bar updates; one
  `qaAttack` swing path verified.
- Island `?world=island&stage=1&fresh=1`: idle 120 ms frame diff **0.10%**
  (`scripts/inspect-wave6e-framediff.mjs`), matching W8.
- First load (warm preview origin, new tab, poll overlay hidden): **583 ms**
  (W8 warm baseline 481 ms, wave-7 713 ms). Cold-disk/network `[unverified]`.

## 8. Still stand-in / stub / not shipped (honest)

- **Cutscenes**: chapter-clear farewell/result phases stay `stub:true` (wave 7);
  no EventScene playback, no pawn pathing, no opening/ending video (stream only).
- **BGP textures**: only 113 PNGs for the 54 curated parts; the remaining
  furniture textures (~68 MB) and 324 parts stream later. Placing an uncurated
  part renders the deterministic fallback box (e.g. pub03_1: 15 boxes).
- **BGM**: chapters 2–4 still boot silent (pack carries the ch1 binding row);
  chapter 1 BGM verified, `missingStreams` reported, never fatal.
- **Owner bodies**: ch1 5/6 shipped (ロロンド c003/e301 is unplaced and unshipped),
  ch2 4/6, ch3 2/6, ch4 **0/7** shipped. Catalog resolution is 25/25. The
  remaining 8 bodies (~14.4 MB untrimmed) do not fit the 46 MiB payload.
- **Missing ch1 header bodies**: actors that reference `c003/e001`,
  `c003/e006`, `c004/e002` now render the documented `c003/e008` fallback
  (W8 skipped them); a real ch1 body export would restore their distinct look.
- **Monster `m012_e003` (knight 815)** is skipped (GLB not shipped); 17 of 18
  pub03_1 knights spawn.
- **Item icons**: 164 shipped (pack 127 + closure 37). Items outside the
  starter/recipe/reward/liquid closure (later-chapter furniture icons) render
  blank until the full ~850-icon set streams.
- **Inventory screen interaction**: no scroll/drag/use popup (module limitation,
  ENGINE-INTEGRATION §6); the grid is static and re-rendered by `update()`.
  Map beacons are the adapted authored ring placement (positions not exported).
- **Talk-to-complete**: quest types with no engine system (rescue/counter/wave/
  town-level) still complete by talking; the label says so.

## 9. Six-step QA script

1. **Chapter 1 + dialogue** — `/?chapter=1&qa=1&fresh=1`. Expect level
   `stage01_01_tutorial01`, `chapter 1 · Cantlin · 44 quests`. Walk to
   汎用座標7 and press `E`: a balloon line ("Make something with chimaera
   feathers!") and `ACCEPT QUEST` appear — no "no dialogue rows resolved".
   Devtools: `dqbPlay.qaSpawnedNpcs()` has 9 rows, all
   `bodyModelId "character:npc_c003_e008"`.
2. **Playable chain** — accept q1, place a 2×2 shell with `RMB` (or call
   `dqbPlay.qaBuildRoom()`), press `R` → room status reports an enclosed room;
   q1 becomes `ready` (quest line "return to Pippa"). `E` → `TURN IN & TAKE
   REWARD` → toast `quest complete … reward white petals ×3`; the hotbar shows
   ×3 and q2 `ピリン：たいまつの作成` is available. `qaChapterQuests()` shows
   q1 `completed`.
3. **Screens** — press `I`: 9-cell grid, detail window for the selected item,
   real icons (earth / hot water crystal / water / ragged rags), pointer
   released; `Esc` closes. Press `M`: compass, `day 1 · HH:MM`, region
   `chapter 1 · Cantlin`, active quest row. Repeat with `&ui=plain` (plain
   HUD, same screens).
4. **Four chapters** — `/?chapter=2&qa=1&fresh=1` … `/?chapter=4…`: labels
   `38/43/21 quests`, start levels `stage02/03/04_01_startpoint`, end quests
   59/177/125, first roots 46/80/119. `node scripts/verify-wave9-matrix.mjs`
   prints the owner body catalog/shipped matrix (6/6·5/6, 6/6·4/6, 6/6·2/6,
   7/7·0/7).
5. **Combat** — `/?world=real&level=pub03_1&qa=1&fresh=1`: 17 `Knight errant`
   spawn (one 815 skipped, logged). `dqbPlay.qaMonsters()` lists HP 90/90.
   Face a knight (`qaTeleport` next to it / walk) and click LMB: toast
   `Knight errant −N HP (89/90)`; knight attacks show on the HP bar
   (`HP xx / 35`, death → respawn toast). BGP summary `21/36` instances, 15
   fallback boxes (expected for this uncurated QA level).
6. **Regressions** — `/?world=real&level=stage01_01_refugees01&qa=1&fresh=1`:
   Pippa `owner-body`, `E` → quest begin + ACCEPT. `/?chapter=5&qa=1` →
   `freecraft_02_house`, 0 quests, 14 NPCs. `/?world=island&stage=1&fresh=1`:
   two screenshots 120 ms apart →
   `node scripts/inspect-wave6e-framediff.mjs a.png b.png` ≈0.10%. Optional:
   `node scripts/verify-wave8-assets.mjs` and `verify-wave9-matrix.mjs`.

## 10. Deviations (honest)

1. **Owner bodies for ch2–4 are not shipped** (ch4 0/7, ch2 4/6, ch3 2/6).
   Their GLBs total ~14.4 MB untrimmed; the mission's ≤46 MiB payload cap
   leaves 0.38 MiB. The precedence chain and tests are ready; the pack would
   need animation-trimmed exports (the W8 pack trimming step is Python-only
   and `pipeline/out` is read-only here). 姫/ラスタン therefore still spawn as
   `c003/e008` stand-ins if a level ever places them.
2. **Tutorial quest board**: when a level places no chapter owner, a marker
   offers the first available/ready quest (lines prefixed
   `[quest board — …]`, one console log on non-owner chatter). This is the
   only way the tutorial chain can start without inventing an NPC position
   (spec/dialogue.md §5.4 forbids that). Levels with a placed owner keep the
   strict owner-only offer, as the task asked.
3. **Quest text vs talk rows**: for an owner in an actionable phase (available/
   ready), the quest begin/complete scene text is shown (as before) instead of
   the owner's generic TownNpcTalk lines; talk rows are used when the actor has
   no actionable quest. This keeps the quest narrative readable.
4. **`actor_dialogue` lines are shown in the UI locale** (en preferred, ja
   fallback, same as talk rows), although the table also carries the JA source
   text; `DialogueTable.line(id, 'ja')` returns it.
5. **Detail line is data-derived** (no item description column exists):
   `category · kind · places block/bgPart · weapon stats · item #id`.
6. **Payload cap raised 45 → 46 MiB** in the sync + verify scripts, per the
   wave-9 mission; actual payload 45.62 MiB.
7. **50 sprites are manifest entries individually** (`ui:sprites:<file>`) and
   the old aggregated `ui_sprites` directory entry was removed — it double
   counted 1.5 MiB and, being a directory path, could be pruned from dist.
8. **The `?ui=layout` HUD is unchanged**; the new screens use their own overlay
   (`#uilab-screens`) so they do not disturb the craft/quest/dialogue layers.
9. **First-load 583 ms is a warm preview-origin measurement** (same method as
   W8's 481 ms); cold-cache numbers `[unverified]`.
10. **pub03_1 BGParts are not curated** (only 4 of its 6 keys are in the 54-part
    payload); the 15 missing instances render fallback boxes, which is the
    documented W8 behaviour for uncurated parts. The level is a combat fixture,
    not a visual target.

## 11. Architecture added

```
src/game/dialogue.ts        actor_dialogue parser: per-actor lines (talk/balloon),
                            owner key, owned quest ids, generic greeting
src/game/npc-bodies.ts      owner→body catalog + modelStandIns + engine id mapping,
                            pure resolveNpcModelChoice precedence
src/game/cast.ts            body precedence, actor-less spawn (dialogue label),
                            bodyModelId/bodySource receipts
src/game/play.ts            dialogue resolution + quest board, I/M screen toggles
                            (pointer-lock release, menuOpen), inventory/map data,
                            QA helpers (npcs/dialogue/quest/monsters/attack)
src/ui/uilab/*              vendored ui-lab modules + .d.ts + pure data adapters
src/ui/screens.ts           modal overlay, letterbox scale, open/update/close
src/main.ts                 actor_dialogue/town_npc_bodies tables, screens wiring,
                            window.dqbScreens/dqbDialogue/dqbBodies
scripts/sync-real-assets.mjs  +dialogue/bodies tables, +pub03_1, icon closure, 46 MiB gate
scripts/sync-ui-assets.mjs    inventory/map_time layouts + per-file sprite entries
scripts/verify-wave9-matrix.mjs  four-chapter matrix receipts
tests/{dialogue,npc-bodies,ui-screens-data,quest-chain}.test.ts
```
