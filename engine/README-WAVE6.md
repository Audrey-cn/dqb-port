# dqb-engine — Wave 6-A: real BGParts furniture/doors/lamps, item icons, door anchors

Wave 6-A closes the loop between the art dump and the playable loop:

- the curated **BGParts GLB set** (furniture, doors, lights) and the **item icon
  PNG set** are synced from `pipeline/out/art/` with index files, manifest
  entries and hard size caps;
- **hotbar, craft-list and material icons** come from `item.icon` (no shared
  placeholder);
- **furniture/doors/lamps render in real levels**: the 8-byte `m_bgParts`
  records are drawn as instanced GLB models and the old “255 → rock 8” block
  fallback is gone (a flat orange box + `console.warn` is the documented
  fallback for a part without exported geometry);
- **placement works for both paths**: a real item with `ItemUseAsset._BGParts`
  (right-click) and the documented debug helper `qaPlaceBgPart(key,x,y,z,dir)`;
- the **door anchor/rotation mapping** used by `StartCheckRoom` is derived from
  the exported bytes and covered by synthetic + real-data tests.

## Quick start

```sh
cd engine
node scripts/sync-real-assets.mjs   # bgp (≤25 MiB) + icons + per-part manifest entries
npm run check                       # strict TS
npm run test                        # test count in §E
npm run build                       # tsc + vite build (raw + gzip sizes in §E)
npm run dev                         # http://localhost:5173
```

## URLs and QA handles

| URL | What you get |
|---|---|
| `/?world=real&level=freecraft_02_house&qa=1` | real level; 417 bgPart models (29 instanced keys); door scan + QA helpers |
| `/?world=island&stage=1..5` | real biome island (unchanged) |
| `&fresh=1` | clears the world save |

`?qa=1` exposes (on `window`):

| handle | purpose |
|---|---|
| `dqbPlay.qaPlaceBgPart(key, x, y, z, dir)` | place a BGParts model by id (255 anchor + save list + light/door registration) |
| `dqbPlay.qaGiveItem(itemId, count)` | grant an item (`1269` 木のとびら, `1278` 松明, `1279` 壁松明, `1282` ランプ) |
| `dqbPlay.qaGiveFurniture()` | grants the real door + torch items |
| `dqbPlay.qaDoorReport()` | per-door raw record, resolved anchor/shift, best check stage and reason |
| `dqbPlay.qaBuildRoom()`, `qaTeleport(x,y,z)` | starter shell room / teleport |
| `dqbPlay.bgpSummary` | `{records, instances, keys, missing, placed}` |
| `dqbWorld`, `dqbStore`, `dqbManager` | world source, chunk store, chunk manager (for QA only) |

Keyboard: `R` room scan · `C` craft · `J` quests · `E` talk · RMB place ·
`1-9` hotbar · `Ctrl+S` save · `Esc` release mouse.

## A. Asset sync (`real/bgp` + `real/icons`)

`scripts/sync-real-assets.mjs` copies a **curated** subset of
`pipeline/out/art/bgp/` (378 parts) and the whole icon set:

| selection rule | source |
|---|---|
| 13 door-labelled parts | `index.json` names matching `/扉\|ゲート\|ドア\|門/` (BGParts `_Kind` is not exported) |
| 15 lights | `isLight = true` (`_PointLightRadius > 0` / `_IsLightSwitch`) |
| room-requirement furniture | `roomObject` ∈ the ids used by `room.jsonl` |
| station parts | `ItemUseAsset._BGParts` of every `CraftStationAsset._ItemId` |
| level parts | every `m_bgParts.bgPartsId` of the 7 synced levels |

Result: **131 / 378 parts** (all 49 distinct part ids used by the synced levels
resolve, so no level record falls back in practice). Outputs:

- `real/bgp/<key>.glb` + `real/bgp/index.json` (metres/bytes from `index.json`);
- `real/icons/<icon>.png` + `real/icons/index.json` (item → icon → png);
- manifest entries `bgp:<key>` (kind `model`, per part) and `icons_index`
  (kind `table`);
- the manifest merge preserves foreign entries (`ui_*` from the UI workstream)
  so either sync script can run independently;
- the script prints the size table and **throws** if `bgp` > 25 MiB or the whole
  `real/` payload > 60 MiB.

Measured (2026-12-12):

```
5398828   real/bgp/**   (5.15 MiB, cap 25 MiB)    131 GLB
6320568   real/icons/** (6.03 MiB)                 850 PNG / 1065 item rows
31439184  TOTAL (29.98 MiB, cap 60 MiB)            before the ui_* entries
```

## B. Item icons in the HUD

`src/game/icons.ts` (`IconTable`) maps item id → `real/icons/<icon>.png`. The
runtime passes `icons.url(itemId)` into:

- `Hud.setHotbar` (`slot-icon`, 30px, `image-rendering: pixelated`);
- `CraftEntry.iconUrl` (product icon) and `CraftEntry.materialIcons` (one per
  material chip);
- pre-existing quest/reward text uses the item name only.

Icons are lazy `<img>`s that hide on `error`; a missing item returns `null`
instead of a shared placeholder. Tests: `tests/icons.test.ts` asserts two real
items (`1001` 土, `1269` 木のとびら) resolve to two **different, existing** PNGs,
plus parser robustness.

## C. Furniture, doors and lamps

### C1. Rendering real level parts

`src/game/bgparts.ts`:

1. `BgPartTable` parses `real/bgp/index.json` (`cell`, `roomObject`, `isLight`,
   `lightRadius`);
2. each part's GLB is decoded once and all primitives are **merged into one
   geometry** (the dump has 3 primitives per part, zero materials, zero node
   transforms);
3. level records are drawn as **one `InstancedMesh` per part key**
   (`freecraft_02_house`: 417 records → 29 instanced meshes; measured
   `draws 58-62` instead of ~1250 per-part clones);
4. `MeshBasicMaterial` with a neutral warm grey is used because the export has
   **no textures/materials** — this is a debug colour, not fidelity;
5. parts without exported geometry get a 0.24 m orange box, a single
   `console.warn`, and appear in `bgpSummary.missing`.

`buildRealPalette` no longer paints 255 as rock: `opaque:false,
transparent:false` means the mesher skips those cells, so the model replaces the
cube. The cell still counts as `255` for collision (solid, indestructible per
BlockParam) and for the room predicate (255 stays transparent/open).

### C2. Placement path (item `_BGParts`)

Right-click with an item whose `ItemUseAsset._BGParts` is set:

1. footprint = `bgPartFootprint(anchor, cell, dir)`, where `cell` = BGPartsCell
   `SizeX/Y/Z` and `dir` comes from the player yaw (`0..3`, 90° steps);
2. every footprint cell must be loaded, air/fluid and free of the player;
3. the item is consumed, then **one** 255 anchor cell is written (the export
   marks exactly one 255 per record even for 2×2 doors), journalled and meshed;
4. the model is placed centred on the footprint with
   `rotation.y = dir·90°`;
5. the part is registered as a room object/light/door seed and recorded in
   `SaveData.parts` (`[key,x,y,z,dir]`), so it re-renders after reload.

Debug path: `qaPlaceBgPart(key,x,y,z,dir)` does the same without an item (it
skips the footprint fit check because it is a debug helper; it still writes the
anchor cell and persists the part).

### C3. Room objects and lights

`detectDoorRoom` now counts **part** room objects: a 255 cell whose `partAt`
annotation resolves to a part with `BGPartsAsset._RoomObject > 0` contributes to
the requirement counts (in addition to blocks), so furniture can satisfy a room
row. Lights still require `_PointLightRadius > 0` at `doorY ± 1` (block 249
remains the marked QA stand-in).

## D. Real door anchors — conclusion and evidence

### D1. The record is the anchor

Every exported `m_bgParts` 8-byte record lands **exactly on the cell whose
exported block id is 255**:

| level | records | 255 cells | record on 255 |
|---|---|---|---|
| freecraft_02_house | 417 | 417 | 417 |
| stage01_03_quest01 | 244 | 244 | 244 |
| stage04_04_dragonlordcastle | 296 | 296 | 296 |
| pub03_1 | 36 | 36 | 36 |
| stage02_01_craftstation01 | 1 | 1 | 1 |

So `record.pos` **is** the part anchor (not a capsule/centre), and there is no
Y offset: the second-floor 木の扉 at `y=6` sits in the `y=6/7` wall band exactly
like the ground-floor doors at `y=1`.

### D2. Mapping (matches `spec/gameplay.md §4.1`)

| quantity | value |
|---|---|
| anchor | record `pos` = min corner of the footprint |
| width | `BGPartsCell.SizeX`, along `dir` |
| depth | `BGPartsCell.SizeZ`, along `perp` |
| height | `BGPartsCell.SizeY`, upward from `pos.y` |
| rotation index | the record `dir` byte, `rot = dir & 3` |
| dir table | 0 `(1,0)`, 1 `(0,-1)`, 2 `(-1,0)`, 3 `(0,1)` (spec table, verbatim) |
| perp | 0 `(0,1)`, 1 `(1,0)`, 2 `(0,-1)`, 3 `(-1,0)` |
| model transform | centre = anchor cell centre + `dir·(w/2−0.5) + perp·(d/2−0.5)`; `rotation.y = dir·90°` |

The rotation formula is verified against the spec dir/perp table **and** the GLB
geometry: door 69 spans local x −1.02..0.99 (centred, 2 cells wide); camp 81
spans −1.42..1.45 for 3 cells. `rotation.y = dir·90°` maps local +X onto `dir`
and local +Z onto `perp` (unit test `bgpart-geometry.test.ts`).

### D3. Why `freecraft_02_house`'s five 木の扉 still do not form rooms

Real-data test (`tests/room-door.test.ts`, reading the synced level):

| door | raw record | spec-anchor frame | outcome |
|---|---|---|---|
| A | `(19,1,10) dir 3` | **fails**: pillar `(19,12)` has air at y=2 (partition is one block high) | nearest frame-compatible anchor `(20,1,8) rot 0` |
| B | `(19,6,10) dir 3` | **passes** both 2-high pillars, 2-cell gap | flood: 199-cell cap |
| C | `(19,1,19) dir 3` | **passes** | flood: 199-cell cap |
| D | `(11,1,20) dir 1` | **fails**: pillar `(11,18)` air at y=2 | nearest frame-compatible anchor `(10,1,22) rot 2` |
| E | `(13,1,22) dir 0` | **passes** | flood: 199-cell cap |

The three unshifted doors prove the mapping. The compound is a player-built
house whose walls are 3–4 block stacks with a few 1-high partitions and a
door/window-sized hole; the 2D 8-neighbour flood at the door band therefore
fills the whole open compound and stops at the real **199-cell queue cap** (or
the 100-cell area limit). The engine reports that honestly:

```
room: — (interior exceeds the 199-cell queue cap) · 5 door record(s), 5 resolved
not a room: interior exceeds the 199-cell queue cap (5 door record(s), 5 resolved)
```

For the two doors whose recorded anchor genuinely fails the frame predicate,
`resolveDoorSeed` searches the ±2-cell neighbourhood, both Y offsets and all four
rotations, scores candidates (exact dir, no Y shift, smallest XZ shift) and
adopts the nearest **frame-compatible** opening. It is documented as an
approximation: the adopted anchor is a *different* wall opening in the same
house, so a room found through it would not be the door's own room.

### D4. Synthetic replica

`tests/room-door.test.ts` builds the exported geometry of door E (wall line at
`z=22`, 2-cell gap at x=13/14, 2-high pillars at x=12/15) plus a closed 2×2
interior and a light. The scan passes the frame, passage, flood, size, perimeter
and light stages and matches room 1 (空き部屋). A second case removes the y+1
block of one pillar and asserts the failure is reported at the **frame** stage
with `progress 0`. This is what makes the mapping “verified” rather than
“assumed”.

### D5. Remaining unverified

- The real `BGParts` instance bytes (`+0x15 & 3`) are not exported; the engine
  uses the record `dir` byte (3/5 doors agree, and the test above proves it for
  those).
- No exported freecraft interior is small enough to be a room, so the full
  success path is proven only on the synthetic replica and the QA shell.
- The door Y is assumed to be the bottom cell of a `SizeY=2` part; both floor
  doors at `y=1` and the `y=6` door are consistent with that.

## E. Gates and receipts

```
$ cd engine && npm run check     # tsc --noEmit, clean
$ npm run test                   # 22 files / 150 tests passed
$ npm run build                  # tsc + vite build
  dist/index.html                 0.75 kB  (gzip 0.40 kB)
  dist/assets/mesher.worker-*.js  3.80 kB
  dist/assets/index-*.css        14.36 kB  (gzip 3.39 kB)
  dist/assets/index-*.js      1 069.15 kB  (gzip 294.08 kB)

$ node scripts/sync-real-assets.mjs
  81767  manifest.json
5503564  real/bgp/**   (5.25 MiB, cap 25 MiB)    131 parts
6320568  real/icons/** (6.03 MiB)                 850 PNG / 1065 item rows
1518276  preserved foreign entries (2: ui_layout, ui_sprites)
33062890 TOTAL (31.53 MiB, cap 60 MiB)
```

The build/test numbers are for the whole `engine/` tree at the time of writing
(the UI workstream's layout-HUD code is included; the css/js growth over wave 5
comes from it). Wave 6-A alone added the bgp/icons tables, the BGParts renderer,
the door report and the tests listed in §Architecture.

Browser evidence (WebGPU, 1280×800):

- overlay: `real level freecraft_02_house — … · 417/417 bgPart models (29 instanced keys)`,
  `draws 40-62 tris ~64-72k` (view-dependent; instancing instead of ~1250 per-part draws);
- `bgpSummary = {records:417, instances:417, keys:29, missing:0, placed:2}`;
- `6 loaded / 6 meshed` after the streaming fix;
- `R`: `room: — (interior exceeds the 199-cell queue cap) · 5 door record(s), 5 resolved`;
  `qaDoorReport()` shows B/C/E at distance 0, A/D shifted;
- hotbar 4 real PNGs (`/assets/real/icons/1.png`, `918.png`, `463.png`, `282.png`);
  craft panel 91 rows with 8 distinct `img.craft-icon` PNGs and per-material icons;
- place 69 + 79 via `qaPlaceBgPart` → `save: manual · 2 edits` →
  reload **without** `&fresh=1` → `save: restored (2 edits …)`, `placed: 2`.


## 6-step manual QA

1. **Level furniture** — `/?world=real&level=freecraft_02_house&qa=1`.
   The overlay world line must read
   `417/417 bgPart models (29 instanced keys)`; the house shows real timber/stone
   walls, doors, windows, carpets and chairs (models, not rock cubes).
   `window.dqbPlay.bgpSummary` = `{records:417, instances:417, keys:29, missing:0}`.
2. **Chunk streaming** — same page, wait until the overlay reads
   `6 loaded / 6 meshed` (the level has 3×1×2 chunks; with the earlier bug only
   3 loaded). The fix drops provider-null chunks from the queue without eating
   the 2-chunk/frame budget and refills when the queue drains.
3. **Doors** — press `R`. Expect
   `room: — (interior exceeds the 199-cell queue cap) · 5 door record(s), 5 resolved`,
   never `door frame pillars are not walls` for all five.
   `window.dqbPlay.qaDoorReport()` lists per-door raw/resolved anchors: B/C/E
   resolve at distance 0 (`dir 3/3/0`), A/D shift to the nearest frame-compatible
   opening.
4. **Icons** — hotbar shows real PNGs (土/温水結晶/水/イトスギの棒); press `C` and
   check product and material icons (`img.craft-icon` with distinct
   `real/icons/*.png` sources, `naturalWidth > 0`).
5. **Furniture placement** — `window.dqbPlay.qaGiveFurniture()` grants the door
   and torch items; select one, aim at an empty cell, RMB: the model appears
   rotated by yaw, the cell becomes an invisible obstacle (255), and
   `bgpSummary.placed` increments. `qaPlaceBgPart(69,12,5,12,0)` +
   `qaPlaceBgPart(79,14,6,12,1)` + `saveNow('manual')` writes
   `parts:[[69,12,5,12,0],[79,14,6,12,1]]`.
6. **Persistence** — reload the same URL **without** `&fresh=1`; the HUD reads
   `save: restored (2 edits …)` and `bgpSummary.placed` is 2 again (models are
   re-rendered from `SaveData.parts`). Press `R` to see the placed door counted
   as a 6th door record.

## Approximation list (honest)

1. **No part textures/materials**: the bgp GLBs are geometry only. All parts use
   one flat warm-grey `MeshBasicMaterial`; colours are a debug choice.
2. **Missing parts**: a part with no exported GLB renders a 0.24 m orange box
   and one `console.warn`; all 49 part ids used by the synced levels are
   exported, so this is a robustness path, not something visible in the demo.
3. **Door anchor fallback**: `resolveDoorSeed` may adopt a different opening
   within ±2 cells / 4 rotations for a record whose own frame predicate fails
   (2 of 5 freecraft doors). It is a heuristic, reported as such by
   `qaDoorReport` (`distance`, `shiftX/Z`, `dy`).
4. **Door frames**: freecraft has 1-block-high partitions; the spec predicate
   requires both `doorY` and `doorY+1` blocks, so those doors legitimately fail.
5. **Furniture room counting**: only the anchor cell (the 255 cell) is
   annotated, so a multi-cell part counts once.
6. **Room limits**: the 199-cell queue cap / 100-cell area come from the spec's
   `SetRoomCell` limits; the freecraft compound exceeds them. BuildingArea
   conflicts, the 50-room cap and Review scoring remain out of scope (wave 5).
7. **Placement**: debug `qaPlaceBgPart` skips the footprint fit test; the item
   path checks it. Only one anchor cell is written per part (matching the
   export), so a multi-cell footprint blocks movement only at the anchor.
8. **Door `dir` semantics**: spec table verified on 3 doors; the instance
   rotation byte (`+0x15 & 3`) is not exported.

## Architecture added (this wave)

```
src/game/bgpart-geometry.ts  anchor/footprint/rotation mapping (pure, tested)
src/game/bgparts.ts          table + merged-geometry InstancedMesh renderer + fallback
src/game/icons.ts            item icon table (unchanged, now wired)
src/game/room-parts.ts       + roomObject()
src/game/room-detector.ts    + progress stage, part room-object counting
src/game/play.ts             bgp render/placement/save, icons, per-door report
src/world/real-palette.ts    255 hidden from the block mesher
src/world/load-batch.ts      takeServiceableBatch (provider-null skip)
src/world/chunk-manager.ts   unavailable-chunk set + queue refill
src/main.ts                  bgp/icons tables, overlay line, QA handles
src/ui/hud.ts                product/material icons, craft footer
scripts/sync-real-assets.mjs bgp/icons/per-part manifest entries, size caps
scripts/inspect-wave6-*.mjs  door/anchor/GLB/coverage forensics
tests/{bgpart-geometry,bgparts,icons,load-batch}.test.ts + room-door additions
```

## Known gaps / next steps

- Export part **textures/materials** (or at least per-part base colours) so the
  furniture is not a flat grey.
- Recover the BGParts instance rotation byte and the door `_Kind` to remove the
  label/fallback heuristics.
- Export the freecraft/BuildingArea data if a room-sized interior must be
  recognised in real levels; otherwise the honest 199-cell report stands.
- Aggregate pseudo-objects (551..600) and the Review scoring formula (wave 5
  gap) to match more than 空き部屋.

---

# Wave 6-C — layout-driven HUD (real uGUI chrome in the engine)

Adds a second HUD **presentation**: the original game's uGUI chrome (real
sprites + real RectTransform layout data) around the unchanged wave-3
**behaviour contract** (`Hud` in `src/ui/hud.ts`, driven by `PlaySession`).
If the layout payload cannot load, the engine falls back to the plain DOM HUD
(`?ui=plain` forces it) — one console warning, no crash.

Sources: `ui-lab/assets/ui.json` (trimmed `pipeline/out/ui/layouts/{hud,dialog,craft}`
trees) + `ui-lab/assets/sprites/*.png` (sprite sub-rects cropped from the
original UI textures), copied by `scripts/sync-ui-assets.mjs` into
`public/assets/real/ui/`.

## C-1. File map (wave 6-C)

| file | role |
|---|---|
| `scripts/sync-ui-assets.mjs` | copies `ui-lab/assets/{ui.json,sprites/*}` -> `public/assets/real/ui/`, merges `ui_layout` + `ui_sprites` into `real/manifest.json` (idempotent), prints the size table |
| `src/ui/layout.ts` | uGUI->CSS port of `ui-lab/src/ui.js`: pure geometry (anchors/pivot/sizeDelta -> CSS box, quaternion -> rotate/flip, CanvasScaler scale, 9-slice border math, alpha cascade, tree walking, parser) + a thin DOM renderer |
| `src/ui/layout-hud.ts` | `LayoutHud implements Hud`: real chrome around the wave-3 widgets |
| `src/ui/hud.ts` | `Hud` interface (the PlaySession contract) + `PlainHud` (wave-3 DOM HUD = fallback, behaviour unchanged) |
| `src/ui/index.ts` | `createHud(events)` factory: tries `real/ui/ui.json`, falls back to `PlainHud` |
| `src/styles.css` | base styles unchanged (fallback look preserved); wave-6-C block scoped under `body.layout-ui` + the `.uig-frame` 9-slice contract |
| `tests/ui-layout.test.ts` | pure-function tests (no DOM): rect math, quaternion flips, scaler, 9-slice borders, alpha, parser + a contract test against the synced `real/ui/ui.json` |

`src/main.ts` wiring edit (the only non-ui change): the HUD construction call is
now `const hud = await createHud({ ...same events... })` and the import is
`import { createHud } from './ui/index'`. `PlaySession` and the other engine
areas are untouched.

## C-2. Faithful vs adapted

**Faithful (real data/art):**

- Crosshair: rendered from the actual `hud.json` node
  `HUD/HUD_IdleCanvas/Aim` (sprite `BS_Aim`) at its computed uGUI position on a
  reference sheet scaled exactly like Unity's CanvasScaler (expand rule).
- Pointer-mode banner: real `BS_Build_NameWin` 9-slice pill + the authored ja
  notice text `ポインタモード：ＯＮ` from the `NoticeText` node (static; the
  in-game `HUDNotice` is a transient animator popup — timing is not exported).
- Buttons (quests/craft/save) and the dialogue buttons: `SP_Button70` 9-slice.
- Hotbar: `BS_Craft_Make_Window` 9-slice slot frames + `BS__Craft_Cursor`
  9-slice selection cursor; item icons still from `real/icons`, names/counts
  from `PlaySession` (`ite_*` atlas mapping unverified — see the ui-lab README).
- Craft + quest panels: `Craft_Frame_material` parchment, `BS_Craft_TitleWindow`
  headers, `BS_PB_itemBtn` row pills; every row/control keeps the existing
  PlaySession data and the wave-3 DOM hooks (`#craft-search`, `#craft-category`,
  `#craft-stationless`, `#craft-list`, `#craft-count`, `#quest-list`,
  `.hotbar-slot.selected`, `.toast`, `.target-line`, `.room-status`,
  `.save-status`, …).
- Dialogue: `Action_WinBase1` balloon 9-slice + `BS_Action_WinArrow` hanging
  arrow; speaker/text/meta/buttons are the existing dialogue data. Keyboard and
  pointer-lock behaviour is identical (`C`/dialogue/quests release pointer lock,
  `Esc` closes, `E` advances — all driven by `PlaySession`/`InputManager`).
- 9-slice uses the exported `sprite.border` (left,bottom,right,top -> CSS
  border-image sides), `CanvasGroup.alpha` cascades as opacity, rotations/flips
  come from the exported quaternions.

**Adapted (honest list):**

1. **Two-layer scaling.** Layout-derived graphics (crosshair) live on a
   reference sheet letterboxed at the hud reference resolution (1920x960);
   text-bearing furniture (banner, buttons, hotbar, panels, dialogue) is
   viewport-anchored with clamped sizes so it stays legible at 1280x720 **and**
   393x852 (uniform sheet scaling would shrink 24px text to ~5px on phones).
   Below 600px width the hotbar names collapse to one selected-item label.
2. **9-slice caps.** Corner borders of small widgets are capped in px
   (`UguiRenderer.applyNineSlice({capX,capY})`) so natural corner sizes (e.g.
   `SP_Button70`'s 89px caps) cannot swallow a button's content box; the same
   source regions are drawn, proportionally smaller.
3. **Not reproduced** (out of scope): scroll views/inertia, animator transitions
   (Hamon pulses, hover/press), TMP rich text/SDF glyphs (system fonts, tags
   stripped), layout-group reflow, stencil masks, runtime icon swaps
   (`ItemIcon.*`), drag & drop. The craft list stays a plain scroll list, not
   the game's icon grid; the drop-monster popup, undo meter, joystick and
   action-button cluster are not shown (no engine behaviour maps to them).
4. **"menu" button / Vippo logo.** The engine HUD's button cluster is
   quests/craft/save (no separate menu button exists in the behaviour contract),
   so the real HUD's MENU button is not drawn. The Vippo logo is **not present**
   in any extracted layout (checked hud/dialog/craft + main_menu) — nothing to
   render.
5. **Craft row status colours** rely on opacity + the CRAFT button state instead
   of border-colour tints (border-image overrides `border-color`).

## C-3. URL params (wave 6-C)

| param | effect |
|---|---|
| `?ui=layout` | force the layout HUD (still falls back to plain on load failure) |
| `?ui=plain` | force the wave-3 plain DOM HUD (A/B screenshots) |

(Existing params `?world=`, `?level=`, `?stage=`, `?fresh=1`, `?qa=1`,
`?webgl=1`, `?demo=character` are unchanged.)

## C-4. 6-step QA script (wave 6-C)

1. `cd engine && npm run dev` -> open
   `http://127.0.0.1:5173/?world=real&level=stage01_01_refugees01&qa=1`.
   Expect the **layout HUD**: crosshair at screen centre, `ポインタモード：ＯＮ`
   pill at top centre, QUESTS/CRAFT/SAVE buttons top-right in game chrome,
   9 hotbar slots at bottom centre with real item icons/names/counts and the
   selection cursor on slot 1.
2. Press `1`..`3` (or click a slot): the selection cursor moves and the
   selected-item label updates; press `E` near the NPC: the **dialogue balloon**
   (`Action_WinBase1` frame + hanging arrow) opens with the NPC line, pointer
   lock releases, `E` advances, `Esc` closes.
3. Press `C`: the **craft panel** opens in the `Craft_Frame_material` parchment
   frame with the `BS_Craft_TitleWindow` header; type in `#craft-search`, change
   the category, tick "ignore station requirement" — filtering/counts behave
   exactly as wave 3; click `CRAFT` on a craftable row -> success toast; `Esc`.
4. Press `Q` (or QUESTS): the quest panel opens with the same parchment frame
   and the real stage-1 quest rows; `Esc` closes.
5. Click the canvas (pointer lock on), then press `C`: pointer lock releases
   (identical to wave 3). Repeat in a **393x852** mobile viewport (devtools
   device emulation): buttons/hotbar/panels stay on-screen and legible (slot
   names collapse to the single selected-item label).
6. Fallback A/B: `?ui=plain` renders the wave-3 plain DOM HUD instead; with
   `real/ui/ui.json` renamed away and `?ui=layout`, the console shows the single
   `[hud] real/ui/ui.json unavailable — using the plain DOM HUD` warning and the
   plain HUD renders without a crash.

## C-5. Gates and receipts (wave 6-C, 2026-12-12)

```
$ node scripts/sync-ui-assets.mjs
  1272250  sprites subtotal (1.21 MiB, 93 PNG)
   246026  ui/ui.json (compact)
  1518276  TOTAL (1.45 MiB, cap 8 MiB)
  screen hud: 107 sprite refs, ref 1920x960, scaler expand
  screen dialog: 16 sprite refs, ref 1920x1080, scaler worldspace
  screen craft: 115 sprite refs, ref 1920x1080, scaler match
  manifest: merged ids ui_layout + ui_sprites into real/manifest.json (194 entries)

$ npm run check     # tsc --noEmit, clean
$ npm run test      # 22 files / 150 tests passed (21 new: tests/ui-layout.test.ts)
$ npm run build
  dist/index.html                 0.75 kB  (gzip 0.40 kB)
  dist/assets/mesher.worker-*.js  3.80 kB
  dist/assets/index-*.css        14.49 kB  (gzip 3.44 kB)
  dist/assets/index-*.js      1 069.15 kB  (gzip 294.08 kB)
```

Re-run order: `sync-ui-assets.mjs` is idempotent and re-merges its two manifest
ids; both it and `sync-real-assets.mjs` preserve foreign entries, so either can
run in any order (re-run the other afterwards to refresh byte counts).

Browser-verified (in-app browser, 2026-12-12): layout HUD (real crosshair, ja
banner, SP_Button70 chrome, hotbar frames + selection cursor), craft panel
(parchment + winged title + 91 real recipe rows + filters), quest panel (ja
quest rows with statuses), dialogue balloon (Pippa line + NEXT / ACCEPT QUEST /
CLOSE in real chrome), `?ui=plain` A/B, 393x852 mobile (compact hotbar with the
selected-item label), and the load-failure fallback exercised via `createHud`
with a broken asset base URL (exactly one `[hud] real/ui/ui.json unavailable …`
warning, `PlainHud` constructed, no crash).

---

# Wave 6-E — textured BGParts + real audio (2026-12-12)

Closes the two integration gaps left by wave 6-A/6-C: the furniture/doors/lamps
are now **textured glTF scenes** and the game has a **real audio runtime**
(`cue_map.json` + the exported Opus/AAC set). The bug report from the visual
review (white masses, through-wall wireframe, camera jitter) is folded in:
frame receipts are below.

## E-1. Textured BGParts (geometry kept, materials now real)

`pipeline/out/art/bgp/` exports 378 textured GLBs (476 materials, 1332 material
slots) and 571 shared PNGs referenced by **relative** `images[].uri =
textures/<sha16>.png`. The engine consumes them directly:

- `scripts/sync-real-assets.mjs` computes the **transitive** texture set of the
  curated GLBs (by reading each GLB's JSON chunk), copies only those PNGs to
  `real/bgp/textures/`, and writes `real/bgp/textures/index.json`;
  `real/bgp/index.json` gains `textured`/`materials`/`primitives`/`textureBytes`
  per part (additive; all wave-6-A fields unchanged).
- `src/game/bgparts.ts` loads each part **once** with `GLTFLoader.parseAsync`
  and the GLB's own directory as the resource base
  (`bgPartResourceBase('/assets/', 'real/bgp/69.glb') = '/assets/real/bgp/'`),
  caches the scene per part key and deep-clones it per marker/placed instance
  (static clone, no SkeletonUtils). Primitives keep their per-material
  `baseColorTexture`/`normalTexture`/`alphaMode`/`doubleSided`.
- **Never a white mass**: a part with no exported GLB gets a deterministic
  per-key HSL box (`partFallbackColour(key)`, golden-angle hue) plus one
  warning. Textured/blend meshes get `renderOrder = 2`; the block mesher's
  transparent pass is `renderOrder = 1`.
- **Target outline fix**: the hover box is now `depthTest:true`.
  `polygonOffset:-2`, opacity 0.45, warm `0xffd75e` (was white,
  `depthTest:false`, 0.85 opacity → drew through walls).
- **Camera jitter fix** (`player.ts`): a single-frame pointer delta is clamped
  to 60 px and routed through a 14 ms exponential filter whose residual keeps
  smoothing after input stops. Sensitivity is still config row `lookSensitivity`
  (0.0022); the filter constants are an engine convention.

Measured with the app's own canvas screenshots
(`scripts/inspect-wave6e-framediff.mjs a.png b.png`):

| scene / test | result |
|---|---|
| freecraft, static wall, idle 100 ms | **0.11%** pixels ≥30 levels (HUD text only) |
| freecraft, animated NPC in view, idle 100 ms | 1.55% (NPC idle animation, not flicker) |
| island stage 1, idle 100 ms (water visible) | **0.09%** |
| 600 px pointer spike (one frame) | per-frame yaw **0.0917 → 0.0299 → 0.0089 … → 0.00002 rad**, total 0.134 rad; unsmoothed would be 1.32 rad |
| retaining wall / water shimmer | no per-frame shimmer beyond the idle numbers above |

## E-2. Audio system (`src/audio/`)

| file | role |
|---|---|
| `cues.ts` | parses `cue_map.json` (685 entries, 13 stage bindings, fade profiles) and `audio/index.json`; BGM role/fallback selection; world→StageBGMAsset row mapping; URL resolution |
| `codec.ts` | boot Opus probe → `selectCodec`: `ok→opus`, `fail→aac`, `unknown→opus` + per-decode AAC retry |
| `bgm.ts` | pure one-channel crossfade state machine (600 ms default, linear envelopes, re-target from current gain, 10 s `_FadeoutDuration` stop, loop regions) |
| `voices.ts` | SE pool policy: 32 desktop / 24 mobile, 4 per non-footstep cue, 2 per footstep cue, oldest-steal |
| `footsteps.ts` | 13 `FootstepsAsset` materials, ordered name lookup + `_MaterialId` fallback, 1.65 m step pacing + left/right variant parity, dig/break cue tables |
| `system.ts` | `SoundSystem`: fetch → `decodeAudioData` (same-origin, no SharedArrayBuffer), BGM, SE, ME ducking, unlock-on-first-gesture |

Behaviour implemented from `contract/av/PLAYBACK.md`:

1. **Codec probe** at boot on the 354 B `se_148` cue through the game's own
   suspended `AudioContext`; any later decode failure retries `.m4a` and
   switches the set.
2. **BGM** from `stageBgmBindings` using the existing clock: island → row 1
   (field), real levels → chapter N (town), freecraft → row 7, pub/boss → row 0.
   One channel; a new cue ramps old 1→0 and new 0→1 over 600 ms; loop
   `loopStartMs/loopEndMs`; `NO_BGM` (26) fades to silence with profile 2.
   If a requested role's stream was not shipped, the runtime falls back to the
   same chapter's other day role and finally to silence.
3. **SE voices** with the pool caps above; per-cue select variants rotate
   (`order0/order1`); footstep SEs pass the step parity.
4. **Footsteps** on walk: block under the feet → material row → `FootstepsSe`.
5. **ME**: the four triggerable jingles (1 level-up, 6 item-get, 11
   blueprint-complete, 12 purification) duck BGM and (except 1/11/12) SE, then
   restore. (The port ducks instead of pausing the BGM source, documented.)
6. **Unlock**: the first pointerdown/keydown resumes the AudioContext; BGM
   requested before that is queued and starts on that gesture. The overlay says
   `audio opus (click to enable)` until it happens.
7. **HUD click SE**: every `createHud` callback (`onCraft`, `onSave`,
   `onSelectSlot`, `onToggleQuests`, `onToggleStationless`) plays `se_kettei`.
8. Wiring in `play.ts`: BGM request each tick (deduped), footstep pacing from
   `player.grounded` + horizontal speed, `se_hit_*`/`se_break_*` on dig,
   `se_locate_block`/`se_locate_door` on place, `se_slash` on attack.

QA handle: `?qa=1` exposes `window.dqbAudio` (`.status` = codec/probe/unlocked/
BGM cue+role/voice count/step count/missing streams), `window.dqbPlayer`.

## E-3. Sync selection + sizes

Audio selection rule: **distinct BGM tracks of StageBGMAsset rows 1-4
(chapters 1-4), longest-first capped at 12** (bgm_13/bgm_20, 43-44 s, dropped;
runtime falls back to the chapter's other day role); the **4 triggerable ME
jingles**; **all 78 footstep material/role rows**; the **48 SE cues the loop
triggers** (UI/place/dig/break/door/craft/movement/combat) and the codec probe.
Both codecs are copied byte-for-byte.

| output | bytes | note |
|---|---|---|
| `real/bgp/*.glb` | 5,482,460 (5.23 MiB) | 131 curated parts (unchanged set) |
| `real/bgp/textures/**` | 35,841,056 (**34.18 MiB**) | **256 PNG** of 571 (transitive set) |
| `real/bgp/**` total | 41,385,601 (39.47 MiB) | cap 60 MiB |
| `real/icons/**` | 6,320,568 (6.03 MiB) | 850 PNG |
| `real/audio/**` | 35,856,502 (34.20 MiB) | **178 streams × opus+aac**, cap 40 MiB |
| shipped payload | **104,898,120 (100.04 MiB)** | written + manifest + preserved ui_* |
| `real/` on disk | 117,790,578 (112.33 MiB) | includes **12.30 MiB unreferenced leftovers** from earlier runs (see deviations) |

Caps enforced: bgp GLB 25 MiB, bgp total 60 MiB, audio 40 MiB, **payload 110 MiB**.
The disk figure can exceed the payload cap because the task forbids deletions:
earlier waves (and a first pass of this wave) left 6 old-named character GLBs
(9.57 MiB) plus the deselected audio streams (~2.7 MiB); they are not in the
manifest and are not loaded.

## E-4. Gates and receipts

```
$ cd engine && npm run check     # tsc --noEmit, clean
$ npm run test                   # 25 files / 181 tests passed (150 + 31 new)
$ npm run build                  # tsc + vite build
  dist/index.html                 0.75 kB  (gzip 0.40 kB)
  dist/assets/mesher.worker-*.js  3.80 kB
  dist/assets/index-*.css        14.49 kB  (gzip 3.44 kB)
  dist/assets/index-*.js      1 092.11 kB  (gzip 301.47 kB)

$ node scripts/sync-real-assets.mjs
  5482460  real/bgp/*.glb        (5.23 MiB, cap 25 MiB)
 35841056  real/bgp/textures/**  (34.18 MiB, 256 PNG)
 41385601  real/bgp/** total     (39.47 MiB, cap 60 MiB)
  6320568  real/icons/**         (6.03 MiB)
 35856502  real/audio/**         (34.20 MiB, 178 streams × 2 codecs, cap 40 MiB)
104898120  TOTAL (written + manifest + preserved, 100.04 MiB)
117790578  real/ ON DISK         (112.33 MiB; 12.30 MiB unreferenced leftovers)
```

New tests (31): `tests/audio-cues.test.ts` (12: codec rule, world→BGM row,
role fallbacks, real cue-map/index parsing, footstep table, dig/break cues),
`tests/audio-mix.test.ts` (12: crossfade/stop/re-target/settle, voice caps and
steal, step pacing), `tests/bgp-textures.test.ts` (7: resource-base/URI
resolution, deterministic fallback colour, transitive texture set, every GLB
image URI exists on disk).

Browser-verified (WebGPU, 1280×720, `?qa=1`):

- `?world=real&level=freecraft_02_house`: `417/417 bgPart models (29 part keys)`,
  **60 texture PNGs fetched**, `bgpSummary {records:417, instances:417, keys:29,
  missing:0}`; screenshot shows textured timber/brick walls, floral carpet and
  furniture (no white masses). Hover outline is occluded by walls.
- BGM: after the first canvas click `unlocked:true`, `codec:opus`,
  `probed:ok`, `bgmRole:_TownDaytimeBGM`, `bgmCue:BGM_DQ4_11_machi_yoru`.
- Walk (F then W): `stepsTriggered:1`, `se_227.opus` (grass footstep variant)
  fetched. Dig click: `se_316` (`se_hit_stone`). Right place: toast `placed 土`
  + `se_405` (`se_locate_block`). HUD SAVE: `se_345` (`se_kettei`).
  `playMe(1)`: `bgm_31` fetched, BGM remains current (duck/restore path).
- `?world=island&stage=1`: `bgmRole:_FieldDaytimeBGM`,
  `bgmCue:BGM_DQ1_05_kouyawoyuku`; idle frame diff 0.09% (water in view).

## E-5. Remaining approximations (honest)

1. **Billboards/cull-off**: `CullOffBill2` (44 material slots) and
   `CullOffBase` render as exported static geometry — no view-facing billboard
   and no automatic two-sided back faces. `EffectAddBlend` is approximated as
   BLEND; `_MainTex2`, mask/flow/VCTex maps, emission/outline are not expressed.
2. **Textures are a curated set**: 256 of 571 PNGs (the transitive set of the
   131 shipped parts). A part outside the curated set still has no model
   (hidden 255 cell / deterministic-colour fallback).
3. **Audio subset**: 12 of 13 chapter BGM tracks (bgm_13/bgm_20 dropped, with
   documented role fallback), 4 of 12 ME cues, 48 SE cues + all footsteps.
   Unshipped cues are skipped, not substituted.
4. **ME semantics**: BGM is ducked, not paused/resumed at its loop position
   (the original keeps a paused lower layer); SE ducking is a 0.5 s bus ramp.
5. **Footstep materials** are matched from the Japanese block name first and
   `_MaterialId` second; compound names can only hit one family (e.g.
   `ひびわれ土岩` → stone).
6. **Spatial audio** (`PlaySE(x,y,z)`/PannerNode), the PSG BGM switch and 5-layer
   BGM slots are not implemented (2-D stereo only, one BGM channel).
7. **Audio needs a user gesture** (browser autoplay policy). BGM/footstep/HUD
   sounds are silent until the first click/keypress; the overlay states this.
8. **Disk payload** exceeds the 110 MiB target only because 12.3 MiB of
   unreferenced leftovers cannot be deleted under the task rule; the shipped
   manifest payload is 100.04 MiB.

## E-6. Six-step browser QA (wave 6-E)

1. `cd engine && npm run dev` → open
   `http://127.0.0.1:5173/?world=real&level=freecraft_02_house&qa=1&fresh=1`.
   Overlay: `417/417 bgPart models (29 part keys)` and
   `audio opus (click to enable)`. Furniture/walls are **textured**, not white.
2. Click the canvas once. Overlay/QA: `dqbAudio.status.unlocked === true`,
   `codec "opus"`, `probed "ok"`, `bgmCue "BGM_DQ4_11_machi_yoru"`.
   (Clicking again also digs: `se_hit_*` plays; the hover outline no longer
   draws through walls.)
3. Press `F` (walk) then hold `W`: `dqbAudio.status.stepsTriggered` increases;
   the network panel shows `se_fs_*` variants (e.g. `se_227.opus`).
4. Aim at a block and LMB until it breaks (`se_hit_*` then `se_break_*`);
   aim at an empty face and RMB (`placed …` toast + `se_locate_block` /
   `se_locate_door`).
5. Press `Esc` (release pointer lock) and click SAVE/QUESTS/CRAFT: each plays
   `se_kettei`. `C` opens the craft panel; `R` still reports the room scan.
6. Open `/?world=island&stage=1&qa=1&fresh=1`: after the first click
   `bgmRole "_FieldDaytimeBGM"`, `bgmCue "BGM_DQ1_05_kouyawoyuku"`;
   two screenshots 100 ms apart differ ≈0.1% (no water shimmer).
   `node scripts/inspect-wave6e-framediff.mjs a.png b.png` prints the number.

