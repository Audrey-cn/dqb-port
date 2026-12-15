# dqb-engine — Wave 5: real room algorithm + faithful world generation

Wave 5 replaces the room stand-in with the decompiled algorithm
(`spec/gameplay.md §4`): door-seeded 2D footprints, the real transparent/wall
predicate, real size limits, door perimeter, overlap check and the **light
requirement**. It also makes the island generator data-driven from
`BiomeAsset`/`BiomeBlockAsset` (+ deterministic strata/cave passes and diorama
landmark stamping) and fixes the chunk-streaming hitch with a per-frame load
budget.

## Quick start

```sh
cd engine
node scripts/sync-real-assets.mjs   # adds biomes/biomemaps/room_parts/dioramas + 22 landmark levels
npm run check                       # strict TS
npm run test                        # 16 files / 101 tests (87 wave-4 + 14 wave-5)
npm run build                       # tsc + vite build
node scripts/bench-streaming.mjs    # streaming policy timing receipt
npm run dev                         # http://localhost:5173
```

## URLs

| URL | What you get |
|---|---|
| `/?world=island` or `/?world=island&stage=1..5` | real biome block sets on the recovered stage biomap; landmarks stamped |
| `/?world=real&level=freecraft_02_house` | real level: doors/lights come from its `m_bgParts` records (room scan exercises the real predicate) |
| `/?world=real&level=stage01_01_refugees01&qa=1` | QA handle: `window.dqbPlay` + `window.dqbWorld` |
| `&fresh=1` | clears the save |

`?qa=1` exposes two QA-only methods: `qaBuildRoom()` (builds the starter shell,
adds a synthetic width-1 door and a block-249 lamp) and `qaTeleport(x,y,z)`.
`window.dqbWorld.debugStamps` lists island landmark positions.

## A. Real room detection

`src/game/room-detector.ts` (`detectDoorRoom`, `detectDoorRoomsAround`) follows
spec §4:

1. **Seeds are doors**: a door is a BGParts record whose resource `_Kind` is 6
   or 10. This dump has **no `_Kind` column**, so the sync script infers doors
   from the real labels (木の扉/大扉/牢扉/旅の扉/フェンスゲート…, 13 parts) and
   stores them in `room_parts.json`.
2. Door rotation table `dir/perp` and width = `BGPartsCellAsset.SizeX`.
3. Phase 0: both frame pillars `door − dir` and `door + width·dir` must be
   wall-like columns at `y ∈ {doorY, doorY+1}`; the first transparent passage
   cell along the width becomes the seed.
4. Phase 1: **2D 8-neighbour flood** in the door Y band (`doorY`, `doorY+1`);
   wall-like column = both cells non-transparent. Transparent set exactly
   `{0, 18, 249–251, 254, 255}`; **252/253 count as walls**; 255 (bgPart / open
   furniture) is open. Bounds: seed Chebyshev ≤ min(50, maxWidth), bounding
   width/depth ≤ maxWidth, interior cells 4..100, queue cap 199.
5. Phase 2: door perimeter/channel check (channel cells must be interior,
   perimeter cells interior-or-wall), overlap with existing footprints within
   **Y ±2**.
6. Phase 3: **light required**. Interior cells at `y=doorY−1` and `doorY+1`
   with block id ≥ 249 whose BGParts resource is a light
   (`_PointLightRadius > 0` / `_IsLightSwitch`, 16 parts) count. With
   `lightApproximation` (default) a placed **block id 249** also counts, and is
   accepted anywhere inside the room so the mechanic is testable without
   placeable BGParts.
7. Matching uses `RoomAsset._Objects/_Nums` and skips rows whose `_Type` is 0
   (spec §4.3); the highest `_Score` satisfied room wins, room 1 (空き部屋)
   remains the empty-room default.
8. `PlaySession` collects doors from the level's `m_bgParts` markers, keeps
   detected footprints per session for overlap checks, and reports the best
   door side in the HUD (`4 cells (2×2) · door side 1`).

**Not reproduced (documented):** the `BuildingArea` type-1 conflict test (the
runtime has no BuildingArea data), the 50-room cap, the Review wall/floor/
furniture scoring formula, and aggregate pseudo-objects (requirements
551..600 with category/rank). Those need the room scoring tables/areas.

**Known data-anchor issue:** the freecraft house has 5 real 木の扉 records
(width 2), but scanning them reports “door frame pillars are not walls”. The
header record position/`dir` is not necessarily the BGParts instance anchor+rot
used by `StartCheckRoom`; the mapping of the exported 8-byte record to the
door anchor is unverified. The algorithm itself is verified with synthetic
doors in tests and with the QA door in the browser.

## B. World fidelity

### B1. Biome block sets (real)

`tables/biomes.json` (from `BiomeAsset` + `BiomeBlockAsset` +
`BiomeDefineAsset`):

- `BiomeAsset._Blocks[5]` reference BiomeBlockAsset **rule sets** (rows from the
  referenced key up to the next ten-key), with `_BlockRates` as weights.
- Rule categories are applied as: **surface = range 3 if present else range 1**
  (grass-top on plains, sand on desert), **filler = range 1**, **water/bedrock
  = range 2**. Verified rows: plains set 1 (2 soil / 80 water / 3 grass top / 1
  bedrock), desert set 20 (11 sand / 80 / 1), forest set 80 (2 soil), sea set
  130 (air).
- `BiomeAsset` height ranges, cave type, coast/lake columns are carried.

Biomap ids: `tables/biomemaps.json` covers **all five** stage PNGs. The PNG
palette assigns hue `(i · golden) mod 1` to the i-th sorted distinct low byte;
`paletteByCluster` recovers that index and `biomeCells` maps it through the
documented candidate list (50 lowest terrain ids excluding 5/6; the sea cluster,
index 4, maps to the real sea biome **7**). This id recovery is approximate;
the returned block sets are real.

### B2. Strata + caves

- Strata (`BiomeStratumCheckJob` unread): surface block, 3 cells of the range-1
  filler, filler down to a range-2 bedrock at y=0. The categories are real,
  the depth rule is a stand-in.
- Caves (`BiomeCaveJob$$shave` body not transcribed): 3D value-noise threshold
  `> 0.68` inside the real cave Y envelope from `BiomeDefine` rows 6–11
  (`yMin..yMax = 3..7`) and below the surface, only for biomes with
  `_CaveType > 0`. Deterministic per column (hash3, no `Math.random`).
- Heights: biome `_HeightMin/_HeightMax` + deterministic value noise + recovered
  high byte (the 32-cell/16-block/noise×32 WorldGenerateJob rules are not fully
  wired because the engine keeps the wave-2 1-cell=1-block scale).

### B3. Diorama stamping (GetDioramaId)

`tables/dioramas.json` lists 41 placements for 22 small exported levels
(`_Biome > 0`, bin < 60 KB). For each biome, the **k-th cell of that biome**
(x-major scan) receives the **k-th diorama of that biome** in DioramaAsset order.
Stamps copy non-air, non-255 cells, align `groundHeight` to the terrain surface,
and skip out-of-map cells. `?world=island` reports `7 diorama stamps` on stage 1
and `window.dqbWorld.debugStamps` lists their positions (e.g. 隠し宝箱木 at
74,30). Non-air overwrite / full column-shift / air-cell semantics are still
approximate (spec §7).

### B4. Streaming (no boundary hitch)

`ChunkManager` no longer providers every missing chunk inside `refresh()`.
`refresh()` only rebuilds the desired set + a sorted load queue; `pumpLoads()`
takes at most **2 chunks/frame** (`loadsPerFrame`, engine constant) and
`warmup()` loads 9 chunks synchronously once for the spawn column. Meshing stays
worker-budgeted (2 jobs/frame). The overlay shows `load N chunks X ms · queued Q`.

Benchmark receipt (`node scripts/bench-streaming.mjs`; synthetic provider
shaped like the island generator, 6×6 chunk map, radius 2):

```
policy                        frames   total ms  max frame ms max chunks/frame chunks
old: all missing in refresh       24       4.21          2.00                6 36
new: 2 chunks/frame budget        29       1.28          0.08                2 36

max-frame improvement: 26.2x (2.00 ms -> 0.08 ms)
max chunks generated in one frame: 6 -> 2
```

The synthetic cost is not the real island provider (which also runs biome rules,
caves and stamps), so absolute milliseconds are only a policy comparison; the
browser overlay supplies the real `load ms` readout.

## Receipts (2026-12-12)

### Sync

```
biomemap_stage1.json  59 374
biomemaps.json       298 211   (5 stages, palette + biomeCells)
biomes.json          161 371   (255 biome rows + 432 rule rows)
room_parts.json       54 052   (379 parts, 13 doors, 16 lights)
dioramas.json          5 374   (41 placements, 22 levels)
TOTAL               19 639 772 bytes = 18.73 MiB
```

### Gates

- `npm run check` — clean.
- `npm run test` — **16 files / 101 tests passed** (87 wave-4 + 14 wave-5:
  room-door 7, biome/generator/streaming 7).
- `npm run build` — `index-*.js 1 030.80 kB (gzip 284.98 kB)`,
  `index-*.css 10.07 kB (gzip 2.51 kB)`, `mesher.worker 3.80 kB`.
- `npm run dev` — `http://localhost:5173/` (verified, then stopped).

### Browser evidence

- `?world=island&fresh=1&qa=1`: WebGPU 60 fps; overlay
  `island (stage1 biomap 96x96) — sea 80.1% · 33 biomes · real biome block sets ·
  7 diorama stamps · heights/strata/caves heuristic · palette→biome-id approx
  [APPROXIMATE]`; 45 chunks loaded/meshed, stream line present.
  `window.dqbWorld.debugStamps` listed 7 landmarks; `qaTeleport(72,11,30)` showed
  the 隠し宝箱木/狩場 landmark (a real stamped grass/dirt/plant feature) standing
  on the generated terrain.
- `?world=real&level=stage01_01_refugees01&fresh=1&qa=1`: `qaBuildRoom()` placed
  23 real shell blocks + synthetic door/lamp; pressing `R` produced
  **`room recognised: empty room (row 1, score 0)`** with
  `room: empty room (row 1, score 0) · 4 cells (2×2) · door side 1`.
- `?world=real&level=freecraft_02_house&fresh=1`: `R` reports
  `not a room: door frame pillars are not walls` for the real width-2 木の扉
  record — the known anchor/rotation gap above, reported instead of faked.

## 6-step manual QA

1. **Island + biome blocks** — `/?world=island&fresh=1`. Expect varied real
   biome surfaces (grass-top 3, soil 2, sand 11/13, rock 8, water 80) instead of
   the old 4-block mix; overlay says `33 biomes` and `7 diorama stamps`.
2. **Landmark** — same URL with `&qa=1`; run
   `window.dqbWorld.debugStamps` and `window.dqbPlay.qaTeleport(x, y+4, z)` to
   stand next to the 隠し宝箱木. A small planted landmark is visible on the
   generated column.
3. **Stage variants** — `/?world=island&stage=2` (also 3..5) loads the
   corresponding biomap; overlay stage number changes and land/sea shapes differ.
4. **Real room algorithm (QA door)** — `/?world=real&level=stage01_01_refugees01&fresh=1&qa=1`;
   `qaBuildRoom()` then `R`. Expect the empty-room match with `door side`,
   `4 cells (2×2)`. Remove the light (dig block 249) and rescan → “no light”.
5. **Real door predicate** — `/?world=real&level=freecraft_02_house`, press `R`
   near the house. It reports the frame-pillar failure (known anchor gap), not a
   fake room.
6. **Streaming** — stay on the island and fly across chunk borders while
   watching the overlay: each frame loads at most 2 chunks and the `load … ms`
   readout stays small; `queued` drains. Run `node scripts/bench-streaming.mjs`
   for the policy table.

## Approximation list (honest)

1. **Doors**: BGParts `_Kind` is not exported; door = label inference. Header
   record `pos/dir` is not verified against the BGParts instance anchor+rot, so
   real level doors can fail the frame test (freecraft). QA door is synthetic.
2. **Room**: BuildingArea conflict and the 50-room cap are not modelled; Review
   scoring/aggregate pseudo-objects are not reproduced (matching skips `_Type 0`
   only). Overlap history is per-session.
3. **Light**: real bgPart lights only count at spec Y positions; block 249 is a
   QA lamp stand-in accepted anywhere inside (clearly marked).
4. **Biome ids**: PNG palette index → candidate id list is approximate (sea
   anchor verified: index 4 = biome 7); block sets per id are real.
5. **Scale/height**: one biomap cell = 1 block (not 16); heights from biome
   ranges + noise, not the WorldGenerateJob 32-grid noise.
6. **Strata/caves**: depth rule and 3D-noise cave threshold are stand-ins inside
   the real category/envelope; no lakes, coasts, cliffs, ores, BGParts trees or
   fluid flow.
7. **Stamps**: only 22 small exported levels (<60 KB) are copied; GetDioramaId
   k-ordering is over that subset; air cells leave terrain and 255 cells are
   skipped (no bgPart models).
8. **Streaming**: fixed 2 chunks/frame budget is an engine constant (no table
   row); warm-up is 9 chunks.

## Architecture added

```
src/game/room-parts.ts      BGParts doors/lights metadata
src/game/room-detector.ts   real door-seeded detector (+ legacy 3D detector kept for wave-3 tests)
src/game/rooms.ts           skip _Type 0 in matching, lampBlockId meta
src/world/biomes.ts         BiomeAsset/BiomeBlockAsset rule sets, biomap sets, diorama stamps
src/world/biomap-island.ts  real-biome island, strata/caves stand-ins, stamping, deterministic hashes
src/world/load-batch.ts     pure per-frame load budget
src/world/chunk-manager.ts  incremental load queue + warmup + stream readout
scripts/{inspect-wave5-biomes,inspect-wave5-data,bench-streaming}.mjs
tests/{room-door,biomes}.test.ts
```

## Known gaps / next steps

- Recover the door anchor/rotation mapping from `StartCheckRoom` instance bytes
  so real level doors pass; then real BGParts lights will satisfy room scans.
- BuildingArea type-1 data + room Review scoring/aggregate objects.
- Raw biomap `.bytes` via the pipeline (instead of PNG hue recovery); the
  WorldGenerateJob 32-grid/16-block noise rules.
- Transcribe `BiomeStratumCheckJob` and `BiomeCaveJob$$shave`; BGParts decoration
  pass; fluid/lake/cliff rules.
- Load full diorama stamp set (all 41+ placements) once BGParts/decoration is
  available; add BGParts models for room furniture/lights.

---

## Wave 5.1 addendum — BGParts + item icons (2026-12-12)

Two art artifacts landed after the wave-5 pass and are now integrated.

### Data synced

| Artifact | Synced output | Size |
|---|---|---|
| `pipeline/out/art/bgp/` (378 GLBs) | `real/bgp/<key>.glb` — **131 curated parts** (doors 13, lights 15, room-requirement furniture 74, station parts 18, every part referenced by the 7 synced levels 48) + `real/bgp/index.json` | **5 377 728 bytes** |
| `pipeline/out/art/icons/` (1065 entries) | `real/icons/<icon>.png` — **850 unique PNGs** + `real/icons/index.json` | **8 033 246 bytes** |

`real/manifest.json` now carries `bgp_index` and `icons_index` (table entries;
GLB/PNG files are fetched same-origin via the index paths). Total real payload:
**29.93 MiB** (was 18.73 MiB).

`room_parts.json` now also carries the art workstream's authoritative
`isLight`/`lightRadius`/`isRoom` and a `glb` path per copied part. Runtime room
detection uses the real light flags (15 parts) instead of the previous
`_PointLightRadius` heuristic; the door set is still label-inferred (the dump
still has no `_Kind`).

### Rendering

- **BGParts models**: `src/game/bgparts.ts` loads the curated GLBs once,
  clones static scenes, and renders every `m_bgParts` record at its cell
  footprint (`x + cell.x/2`, `z + cell.z/2`, y = record y), rotated by the
  4-way dir (π + dir·π/2, assumption). Mesh 255 cells are now **hidden from the
  mesher** (`real-palette.ts`) and covered by the part models instead of rock.
  The art is geometry + glTF default material (metallic, no env map), so the
  renderer replaces materials with a neutral `MeshBasicMaterial` — geometry
  silhouette only, no original textures yet.
- **Furniture placement mode**: selected items whose `ItemUse._BGParts` is
  non-zero are now placeable on the targeted face (consume 1, spawn the model,
  update the room-detector part map; doors register as door seeds). Placed parts
  persist in **save v3** (`parts: [[key,x,y,z,dir]]`; v2/v1 load and upgrade).
  `?qa=1` adds `qaGiveFurniture()` (one real door item + one real light item) for
  the browser QA.
- **HUD icons**: `src/game/icons.ts` + hotbar `<img>` icons; the “every slot
  shows the same herb” placeholder is gone (verified 4–5 distinct icons on the
  starter/door/torch slots).

### Receipts (wave 5.1)

- `npm run check` — clean.
- `npm run test` — **17 files / 105 tests passed** (101 wave-5 green + 4 art
  integration tests: curated bgp counts/door/light, room-part light flags/GLB,
  icon URL validity, unknown item returns null).
- `npm run build` — `index-*.js 1 036.22 kB (gzip 286.52 kB)`,
  CSS 10.15 kB (gzip 2.55 kB), worker 3.80 kB.
- Browser (freecraft_02_house): 417 BGParts records rendered as models
  (draw draws 977, tris ~55.8k, 60 fps); mesh 255 no longer rock; hotbar icons
  loaded (`/assets/real/icons/1.png`, `918.png`, `463.png`, `282.png`).
- Browser (`stage01_01_refugees01&qa=1`): `qaGiveFurniture()` added
  **wooden door ×1** (icon) and **torch ×1**; selecting the door and right-click
  reached the BGParts placement branch (`target cell is occupied` for the aimed
  wall, as expected); `qaBuildRoom()` still produced
  `room recognised: empty room (row 1, score 0) · door side 1`.
- Save v3 round-trip covered by the updated save tests (`parts` included).

### New approximations

1. BGParts materials are neutral geometry-only (no exported part textures/UV
   atlas); models are untextured silhouettes.
2. Part placement offsets/rotation are assumptions (cell footprint centering +
   π+dir·π/2). No collision/footprint validation beyond “target cell empty”.
3. Curated subset: 131/378 parts; a placed/recorded part outside the subset has
   no model (remains a hidden 255 cell).
4. Icons are the original 1:1 crops; UI atlas identity beyond the PNG is not
   re-derived.
5. Door anchor/rotation gap from wave 5 remains; QA door still synthetic.
