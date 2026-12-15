# dqb-engine — Wave 3: playable core loop on real tables

Wave 3 turns the rendering demo into a playable sandbox: dig and place blocks
with the authoritative `BlockParamAsset` numbers, a real-item hotbar/inventory,
crafting from the real `CraftRecipeAsset`/`CraftStationAsset` data, a documented
stand-in room detector driven by `RoomAsset` + `GameConfigAsset` limits, and a
versioned localStorage save. Every gameplay number comes from the exported GOP
tables (or is explicitly marked as an engine convention/approximation below).

No NPC AI, combat or quests: that is Wave 4.

## Quick start

```sh
cd engine
node scripts/sync-real-assets.mjs   # regenerates public/assets/real (incl. the 4 gameplay tables)
npm run check                       # tsc --noEmit, strict
npm run test                        # vitest run — 63 tests (21 wave-1/2 + 42 wave-3)
npm run build                       # tsc + vite build
npm run dev                         # http://localhost:5173
```

Playable worlds are the **real** worlds (and the biomap island), because they
load the real block/item/recipe tables:

| URL | What you get |
|---|---|
| `/?world=real&level=stage01_01_refugees01` | 5×3×5 micro level: one grass platform, one rock pillar — ideal for edit tests |
| `/?world=real&level=freecraft_02_house` | 33×13×31 furnished house interior: many block types, walls, wood |
| `/?world=island` | biomap-derived island (approximate shape), edit/craft/save enabled |
| `/?world=real&level=stage04_04_dragonlordcastle` | 64×30×64 castle |
| `&fresh=1` | clears the save for the current world before booting |
| `&webgl=1` | forces WebGL2 (the loop works identically) |

The default fixture gallery stays the Wave-1 demo (no real gameplay tables,
no HUD).

## Controls

| Input | Action |
|---|---|
| Click canvas | capture mouse (pointer lock; fallback drag-look) |
| Mouse move | look |
| `W A S D` | move; `Q`/`E` fly up/down; `Shift` sprint; `Space` jump; `F` fly/walk |
| **Left click** | dig / hit the targeted block (one click = one fist hit) |
| **Right click** | place the selected hotbar block on the targeted face |
| **Mouse wheel / `1`–`9`** | select hotbar slot |
| **`C`** | toggle craft panel (releases pointer lock so the mouse can click it) |
| **`R`** | scan the air volume around the player for a room |
| **`Ctrl/Cmd+S`** or HUD `SAVE` | manual save |
| `Esc` | release pointer lock (needed before clicking HUD buttons) |
| HUD buttons | `CRAFT (C)`, `SAVE` (click after releasing pointer lock) |
| Touch | stick + drag-look + jump/mode buttons (no dig/place touch buttons yet) |

Dig/place reach is `config.reach` = 4.5 blocks (fixture value carried; the GOP
row 660 "build-mode max-zoom ray length" raw 50 has unresolved units — see
`config.realGop.reach`).

## Data synced for this wave

`scripts/sync-real-assets.mjs` now reads the joined tables **and** the
authoritative raw GOP rows:

| Runtime file | Source | Rows / notes |
|---|---|---|
| `real/tables/items.json` | `joined/item.jsonl` + `gop/ItemUseAsset.json` | 1073 items: id, name {ja,zh,en}, category, kind, sort, `block` (placement target), `bgPart` |
| `real/tables/recipes.json` | `joined/craft_recipe.jsonl` + `joined/craft_station.jsonl` + `gop/CraftCategoryAsset.json` | 736 recipes with `item/count/category/sort/stages[4]/materials[≤6]/stations[]`; 91 open at stage 1; 717 station-linked; 0 unresolved material ids; 13 category labels |
| `real/tables/stations.json` | `joined/craft_station.jsonl` | 50 stations: item, recipe, `_Recipes`/`_RecipeExs`; **0 map to a placeable block** (stations are BGParts) |
| `real/tables/rooms.json` | `joined/room.jsonl` + `gop/RoomObjectAsset.json` + `gop/GameConfigAsset.json` | 84 rooms with type/score/kind/objects[] (requirement id, count, name, `blocks[]`, `bgParts[]`), real limits (width 1..32, area 4..100), derived starter kit |
| `real/tables/blocks.json` (extended) | `joined/block.jsonl` + `gop/BlockParamAsset.json` + `gop/ItemUseAsset.json` | 255 blocks now carry `hp`, `putEnableTop/Side`, `itemId`, `useBlock`, `roomObject`, `drops[{item,count}]`, `fluid` |

Payload under `real/`: **7 413 988 bytes = 7.07 MiB** (limit ~30 MB).
New table sizes: `items.json` 165 147, `recipes.json` 118 430, `rooms.json`
42 168, `stations.json` 12 564, `blocks.json` 307 679 bytes.

Solid/transparent is still **derived**, not exported: a block is a fluid iff
its Japanese name matches `水|水面|マグマ|溶岩|泉|毒沼|沼地` and does not contain
`凝固|沼の土|土|板|壁|岩`, or `_MaterialId == 4` (lava). Result: ids
**16, 24, 80, 120, 121** (poison swamp ×2, magma, water, dot water). This is
reported in `blocks.json.$note`.

## Block editing rules (all data-driven)

- **Targeting**: DDA raycast (`src/game/voxel-raycast.ts`) from the eye, max
  distance `config.reach`. Only solid blocks are targets; air, fluids and the
  bgPart cell marker **255** are not.
- **Digging**: `BlockParamAsset._HP` is authoritative. Damage per click is
  `GameConfigAsset` row 95 (素手のブロック攻撃力) = **2**. Soil HP 6 → 3 clicks;
  `おしゃれカベ` HP 18 → 9 clicks. **HP 255 = 破壊不可能** (param row 0 and 5
  rows) → refused. Fixture tables without an HP column break instantly (marked
  "instant" in the HUD). The original attack timing (row 626) has unresolved
  units, so no time model is invented: one click = one hit; no hold-to-repeat.
- **Drops**: `BlockParamAsset._DropItems/_DropCounts` pairs. If empty, the
  block's `_Item`; else the block id itself if it is a known item id. Drops go
  to the inventory (overflow-aware).
- **Placement**: selected item's `ItemUseAsset._Block` picks the block; item
  ids that map to a BGParts prop are rejected with a message. Target cell must
  be air or a replaceable fluid, inside a loaded chunk, and must not intersect
  the player AABB. `_PutEnableTop` gates faces with `ny = +1`;
  `_PutEnableSide` gates all other faces. Real coverage: 256/256 blocks resolve
  a param row, **only block 18 雪板 has both flags 0**; 140 blocks point at
  param row 0 (indestructible placeholder). Air (0) and 255 are never placeable.
- Edits are sparse-journaled, applied by a provider wrapper on every chunk load
  (so unload/reload and save restore work), and the affected chunk + its six
  neighbours are invalidated for remeshing.

## Hotbar + inventory

- 9 slots (brief-specified; `config.realGop.hotbar.slots` documents it as an
  engine UI convention — no GOP table defines a hotbar size).
- **No per-item stack cap exists in the data**: all 400 exported GOP tables
  were searched; `ItemAsset`, `ItemUseAsset` and every other table have no
  max-stack field (the brief's `_MaxStack` does not exist in this build).
  The runtime therefore models one slot per item kind with an uncapped count.
- Pickups: existing kind increments its slot; a new kind takes a free slot;
  when all 9 slots are full it is parked in the overflow bag (still counted,
  craftable and consumable — nothing is lost). The HUD shows `+N kinds in bag`.
- **Starter kit** is derived, not invented: the real room limits (min area = 4)
  give a 2×2×1 interior, whose full shell is floor 16 + wall ring 12 + ceiling
  16 = **44 earth blocks** (block 2 / item 1001). The two block-representable
  room requirements are also granted once: hot-spring block 61 ×12 (RoomAsset
  row 26 温泉部屋) and water block 80 ×10 (row 58 水の庭園); furniture is
  BGParts and cannot be placed in this wave.

## Crafting

- Panel lists **stage-1 recipes only** (`_StageLevels[0] == 0`; 91 of 736).
  Category filter uses the real `CraftCategoryAsset` labels; search filters the
  product name.
- Every row shows product ×count, category, status, station names, and
  `have/need` for each material. Locked rows say why: `locked at stage 1`
  (stage column value), `missing materials`, or `needs station: …`.
- Crafting consumes materials atomically and yields `_Item × _ItemCount`;
  the product may overflow into the bag.
- **Station requirement**: recipe→station links come from
  `CraftStationAsset._Recipes/_RecipeExs` (717 recipe ids, all resolve; 325
  recipes have several stations; 56 have none). Wave 3 cannot place BGParts
  stations, so the **default is strict** (station recipes are locked) and the
  panel has a clearly-labelled `ignore station requirement (approx.)` checkbox.
  This is the one deliberate playability concession in this wave.

## Room detection (documented stand-in)

`src/game/room-detector.ts`:

1. Flood-fill passable cells (air or fluid) 6-way from the player's feet cell.
2. Abort on an unloaded chunk (leak), on a horizontal extent/height > 32, or
   on > 3200 interior cells.
3. Enclosure on all six sides follows from the fill: every non-visited
   neighbour is a solid block in a loaded chunk.
4. Validate the real limits: width 1..32, footprint area 4..100
   (`GameConfigAsset` rows 166–169). Height is capped at 32 (approximation; the
   config has no room-height row).
5. Count room-object blocks inside the interior using `BlockAsset._RoomObject`,
   then match `RoomAsset._Objects/_Nums`; pick the highest-score fully satisfied
   room. Room row 1 (空き部屋, no requirements) is what a plain sealed box
   matches.

**Honest coverage:** furniture requirements in the original are BGParts, not
blocks. Of the 97 distinct requirement objects, **74 resolve to BGPartsAsset
`_RoomObject`, only 2 resolve to blocks** (water 80, hot spring 61), and 21 are
aggregate category pseudo-objects (`ランクD以上照明` etc.) with no single row.
Therefore wave 3 can only satisfy block-representable requirements; the
detector still reports the missing requirement names and the closest room
candidate. The real room algorithm is being read by the spec workstream; this
detector is a stand-in, not a reproduction of it.

## Save / load

`localStorage`, versioned, one key per world (`dqb.save.v1:<worldId>`).
World ids: `real:<level>`, `island`, `fixture`.

```json
{
  "version": 1,
  "world": "real:freecraft_02_house",
  "savedAt": 1765...,
  "edits": [[11, 8, 12, 0]],
  "inventory": {
    "slots": [{"item":1001,"count":43}, null, ... 9 entries],
    "overflow": [],
    "selected": 0
  },
  "player": {"x":8.5,"y":7.0,"z":9.5,"yaw":...,"pitch":...,"mode":"fly"}
}
```

- `edits` is the sparse set of final `(x,y,z,blockId)` deltas (id 0 = removed).
- Auto-save every 20 s (engine convention; no GOP row), on manual `Ctrl+S` /
  `SAVE`, and on `beforeunload`.
- `?fresh=1` clears that world's key before loading anything else.
- Invalid version/world/corrupt JSON → ignored (fresh start, no crash).
- The save is replayed through the chunk provider, so it survives chunk
  streaming and reloads.

**Pointer-lock note**: while the mouse is captured, all mouse events go to the
canvas, so HUD buttons cannot be clicked. Press `Esc` (or press `C`, which
releases the lock) before clicking `SAVE`/`CRAFT`.

## HUD

`src/ui/hud.ts` + styles in `src/styles.css`: crosshair, hover/target line
(block name, damage/HP, drops, held item), 9-slot hotbar (key, name, count,
selection), overflow chip, room status line, toast, save chip, CRAFT/SAVE
buttons, and the craft panel. This is deliberately plain DOM; the uGUI-faithful
HUD comes later from `pipeline/out/ui/`.

## Receipts (this run, 2026-12-12)

### Sync

```
items:        1073 rows (1073 ids)
recipes:      736 rows (91 open at stage 1, 717 station-linked, 0 unresolved material ids)
stations:     50 rows (0 map to a placeable block)
rooms:        84 rows; limits 1-32 width, 4-100 area
starter kit:  item 1001 (block 2) x44
fluid ids:    16, 24, 80, 120, 121 (derived names + MaterialId 4)
TOTAL:        7 413 988 bytes (7.07 MiB)
```

### Gates

- `npm run check` — clean (strict TS).
- `npm run test` — **11 files / 63 tests passed** (previous 21 still green;
  42 new: edit rules+raycast 13, inventory 7, recipes 9, room detector 7,
  save 6).
- `npm run build` — `index-*.js 989.50 kB (gzip 273.09 kB)`,
  `index-*.css 7.31 kB (gzip 2.08 kB)`, `mesher.worker 3.80 kB`.
- `npm run dev` — vite ready at `http://localhost:5173/`.

### Browser run (ZCode in-app browser, 1280×720)

- `?world=real&level=freecraft_02_house&fresh=1`: WebGPU 60 fps / 16.7 ms,
  6 chunks, real atlas; HUD hotbar showed earth ×44, hot water crystal ×12,
  water ×10; target line showed `おしゃれカベ @ 11,8,12 · HP 0/18 · drops
  timbered wall ×1`.
- 9 left clicks → HP 2/18 → … → `dug おしゃれカベ · timbered wall ×1`; slot 4
  became `timbered wall ×1`. Room line reported the enclosure failure (open
  house interior) honestly.
- `Esc` + `SAVE` → `save: manual · 1 edit · 09:40:25`; reload of the same URL
  (without `fresh=1`) → `save: restored (1 edits, …)`, the hole stayed dug and
  slot 4 kept the wall. `?fresh=1` reload cleared it (verified).
- `?world=real&level=stage01_01_refugees01`: dragged the view down onto
  `草原の土 @ 3,0,2 · HP 0/6`; right click (synthetic PointerEvent button 2,
  because the browser tool has no right-button API) → `placed 土`, hotbar
  earth ×44 → ×43, new block at `3,1,2` with the wireframe highlight.
- `C` opened the craft panel (91 rows, real categories) and released pointer
  lock; `2` selected the second slot. Search `pot` → 2 rows; checking
  `ignore station requirement (approx.)` changed the row from
  `needs station: mason's workstation` to `missing blue goo ×1`, CRAFT
  disabled for missing materials.
- `&webgl=1` on the micro level: `WebGL2 (forced ?webgl=1)`, 60 fps, HUD and
  restored save both present, no error box.

## 6-step manual QA (browser)

1. **Dig** — `/?world=real&level=freecraft_02_house&fresh=1`. Click to lock,
   look at a wall, left-click 9 times. Expect rising `HP x/18` then
   `dug … · timbered wall ×1`, a new hotbar slot, and the block disappearing.
2. **Place** — `/?world=real&level=stage01_01_refugees01`. Drag the mouse down
   until the target line says `草原の土 @ 3,0,2`, press `1`, right-click. Expect
   `placed 土`, hotbar `earth ×43`, and a new dirt block with the wireframe
   highlight moving onto it.
3. **Hotbar** — wheel or press `2`/`3`: the selected slot moves; counts stay
   per item kind. Dig a different block type → it takes a new slot; fill all 9
   slots and dig one more → a `+N kinds in bag` chip appears.
4. **Craft** — press `C`. The panel lists 91 stage-1 recipes with real
   categories. Search `pot`; it shows `missing blue goo ×1 · earth 43/3`.
   Tick `ignore station requirement (approx.)` → station-locked rows switch to
   materials-only status. (With a diggable material, e.g. recipe 19 wood from
   plumberry lumber, the CRAFT button enables and yields one product.)
5. **Room** — press `R` inside a sealed box. A plain 2×2×1 interior built from
   the 44-block starter shell (walls + floor + ceiling) reports
   `room recognised: Empty room (row 1, score 0)`. An open-air spot reports
   `not enclosed` / `leaks into an unloaded chunk`. A sealed box with 10 water
   blocks reports the closest water-garden room with what is still missing.
6. **Save** — press `Esc`, click `SAVE` (`save: manual · N edits`), reload the
   **same URL without** `fresh=1`: the edits, inventory and position are
   restored (`save: restored (N edits, …)`). Reload with `&fresh=1`: the world
   is back to the level data and the starter kit.

## What is real vs approximate (wave 3 delta)

**Real:** block HP / put-enable / drops / item links / room-object ids
(BlockParam + BlockAsset + ItemUse), all block/item/recipe/station/room rows and
categories, room size limits (GameConfig rows 166–169), fist attack power (row
95), water/game config values carried from wave 2, and every edit/craft/save
operation on those ids.

**Approximate / engine conventions:** fluid classification (names + material
id, not an exported flag); boot shell/starter counts derived from room limits +
requirement counts; one click = one hit (attack interval units unresolved);
height cap 32 for rooms; room detector itself (stand-in for the real algorithm,
furniture is BGParts and mostly uncountable); stationless-craft toggle
(stations not placeable); hotbar size 9; 20 s auto-save; placement restricted
to already-loaded chunks; no water/flow behavior after edits.

## Architecture added

```
src/game/items.ts            real item table + localization
src/game/recipes.ts          recipes + stations + stage/station/material resolver
src/game/rooms.ts            room definitions, limits, requirement matcher
src/game/inventory.ts       9-slot hotbar + overflow + save JSON
src/game/voxel-raycast.ts   DDA voxel raycast
src/game/edit-rules.ts      HP break model + put-enable placement + drops
src/game/room-detector.ts   flood-fill enclosure + size limits + matching
src/game/save.ts            versioned save + edit journal
src/game/edit-provider.ts   provider wrapper that replays edits per chunk
src/game/gameplay-config.ts fist damage / indestructible HP from config
src/game/play.ts            session wiring (editing, HUD, craft, save, rooms)
src/ui/hud.ts               DOM HUD + craft panel
scripts/inspect-gameplay-tables.mjs / inspect-wave3-tables.mjs /
scripts/inspect-block-params.mjs / inspect-room-furniture.mjs /
scripts/inspect-wave3-runtime.mjs / find-craftable.mjs   read-only receipts
tests/{edit-rules,inventory,recipes,room-detector,save}.test.ts
```

## Known gaps / next steps

- Place BGParts furniture/stations (needs the BGParts model export) → room
  requirements become satisfiable and strict station crafting becomes usable.
- Replace the stand-in room detector with the real algorithm once the spec
  workstream finishes; add doors/openings and wall/floor scoring
  (GameConfig rows 162–165 are already exported).
- Attack animation/timing and durability (config rows 94/95/109–113) once an
  equipment system exists.
- Hold-to-break and reach tuning after GameConfig row 626/660 units are resolved.
- Touch dig/place buttons; HUD visual pass from `pipeline/out/ui/`.
- Save compaction (per-chunk RLE) if edit counts grow large.
