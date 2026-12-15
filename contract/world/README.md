# contract/world — Diorama level data (world workstream)

Everything below was derived from the original build's asset bundles and the type
map at `pipeline/out/types/il2cppdumper/dump.cs`, and validated against all 490
dioramas. Consumer: the web runtime (`engine/`).

## 1. Source assets

Bundle `396f9d393281a1e25a506f3ac77dc955.bundle`,
`Assets/Game/Bundles/Diorama/Data/` — 490 `<name>_header.asset` +
`<name>_data.asset` pairs (all decode via embedded typetrees,
`obj.parse_as_dict()`).

`BOX.DioramaHeaderResourceObject` (after the 4 engine MonoBehaviour fields):

| field | type | meaning |
|---|---|---|
| `m_sizeX/Y/Z` | int | grid dimensions in cells |
| `m_groundHeight` | int | ground level marker (0 or 1 in most levels) |
| `m_indestructibleMinX/Y/Z`, `m_indestructibleMaxX/Y/Z` | int | build-protection box (inclusive; all-zero = unused). Interiors are ordinary cells (mostly air) — it is a rules zone, not a block type |
| `m_npcs[]` | `posX,posY,posZ: byte; dir: byte; npcId: ushort` | npc spawn cells (local coords) |
| `m_monsters[]` | same shape, `monsterId` | monster spawn cells |

`BOX.DioramaDataResourceObject`:

| field | type | meaning |
|---|---|---|
| `m_hasFluid` | int (0/1) | any fluid-type block present (water 80, poison 16/17, magma 24 …) |
| `m_blocks` | byte[] | compressed block grid — see §2 |
| `m_bgParts[]` | `posX,posY,posZ,dir: byte; bgPartsId: ushort` | decoration parts (8-byte records; `bgPartsId` → `BGPartsAsset._key`) |

## 2. m_blocks encoding — SOLVED (confidence: proven structurally, 490/490)

Columnar RLE with a u32 offset table ("hypothesis A"):

```
u32 colOffset[sizeX*sizeZ + 1]        // offsets measured in 2-byte tokens
Token tokens[colOffset[last]]         // Token = { u8 count; u8 value; }
```

* Column `c` maps to `(x, z)` with **x fastest**: `x = c % sizeX`, `z = c / sizeX`.
* A column's tokens are `tokens[colOffset[c] : colOffset[c+1]]` and fill the
  column **bottom-up**: first token covers `y = 0 .. count-1`, next continues
  upward; `sum(count) == sizeY` exactly.
* `value` is a literal `BlockAsset._key` (byte):
  * `0` = air (`BlockAsset` key 0, empty jlabel) — 74 % of all cells;
  * `2` = 土 soil, `3` = 土上面草 grass-top soil, `8` = 岩 rock, `16/17` = 毒沼 poison,
    `24` = マグマ magma, `80` = 水 water (`BlockGrid.WATER_BLOCK = 80`) …;
  * `255` = cell **occupied by a bgPart** (not an ordinary block). Counted cells of
    255 = 20,000 vs 20,153 total `m_bgParts` records; 414/490 levels have the
    two position sets exactly equal. The 153-record residue is ground-overlay
    parts whose cell keeps its block value (e.g. pond decorations).
* Header has no record count: the offset table ends at `colOffset[cols]`, which
  equals the number of tokens.

Evidence: all four micro levels match byte-exactly
(`debugstart` 1×1×1 = 8 + 1×2 = 10 B; `quest02` 1×2×1 = 12 B;
`craftstation01` 2×1×2 = 28 B; `kanban01` 2×2×2 = 34 B);
`--validate` prints **STRUCTURE: 490/490 pass** (offsets monotone, first = 0,
last = token count, per-column `sum(count) == sizeY`).

Axis/vertical convention discriminators (all favour x-fastest + bottom-up):

* bgPart at (1,0,0) in `stage02_01_craftstation01` lands exactly on the `255`
  cell only under x-fastest;
* ASCII render of `stage01_01_refugees01` shows a grass-top-soil platform with a
  rock pillar and the NPC in air just above grass;
* NPC placement test (npc cell walkable & cell below solid) on spawns with y>0:
  x-major/up **80.5 %** vs 52 % (z-major/up) vs ≤5 % (top-down).
* Full acceptance run (`--criteria`): positions in bounds 490/490; ids in
  BlockAsset range 0..255 490/490; npc at-or-just-above solid 1075/1221 (88.0 %);
  `stage01_01_debugstart` = 1 cell value `[0]`; `stage02_01_kanban01` 2×2×2 =
  8 cells.

## 3. NPC spawn convention [partially verified]

NPC `posX/Y/Z` is the cell the NPC body occupies: walkable cell (`0` or `255`)
directly above a solid cell, i.e. "just above solid". Residual ~20 % are NPCs on
furniture/bgParts or at y=0 (the diorama is stamped into generated terrain, so
world ground may continue below y=0). The micro levels `kanban01`/`quest02` have
their NPC *in* the single `255` (bgPart) cell with no solid below inside the
diorama — consistent with standing on/next to the decoration.

## 4. Exported format — `pipeline/out/world/`

Produced by `pipeline/world/export_diorama.py`. Per level, deterministic:

* `<name>.header.json` — dims, groundHeight, hasFluid, indestructible box,
  npcs, monsters, bgParts (local byte coords + ids).
* `<name>.blocks.bin` — **DQBW v1** little-endian container:

```
 0   4s   magic "DQBW"
 4   u16  version = 1
 6   u16  sizeX
 8   u16  sizeY
10   u16  sizeZ
12   u16  groundHeight
14   6×u8 indestructible minX/minY/minZ/maxX/maxY/maxZ
20   u8   hasFluid
21   u8   reserved (0)
22   u16  nNpc
24   u16  nMonster
26   u16  nBgParts
28   u32  nCells (= sizeX*sizeY*sizeZ)
32   u8 × nCells   block ids, index = x + sizeX*(z + sizeZ*y)   (x fastest, then z, then y)
..   8 × nNpc     u8 x, y, z, dir; u16 npcId;    u16 pad
..   8 × nMonster u8 x, y, z, dir; u16 monsterId;u16 pad
..   8 × nBgParts u8 x, y, z, dir; u16 bgPartsId;u16 pad
```

Every export is round-trip checked (magic/version/length) before writing.
Totals: 490 levels, 3,596,510 cells, 3,784,054 bytes of `.blocks.bin`.
`_index.json` lists per level: dims, counts, cells, bin size, file names.

## 5. Where the main island terrain comes from — answer: generated at load (a)

The dioramas total 3.6 M cells and are **set pieces**, not the islands. The
islands are **procedurally generated at load** from a per-stage biome map plus
GOP tables; dioramas are then stamped in at biome cells. Evidence:

1. `Biomemap/stage1..5.bytes` (same bundle, TextAsset) = 2 bytes (96, 96) then
   96×96 LE u16. Low byte = `BiomeAsset._key` (7 = 海 = sea; 2 = 砂漠, 3 = 毒沼,
   4 = 森, 5 = 土山, 6 = 岩山, plus named stage regions ST1_1拠点 …). Rendering the
   low byte as sea/land shows clear island silhouettes for every stage
   (`pipeline/out/world/biomemap_stage{1..5}.png`, sea = 74–80 %).
   High byte = land modifier: ≠ 0 on 93–100 % of land cells, ~0 on sea
   (exact meaning [unverified] — candidate: cave-direction / level-area flags,
   cf. `BiomeMap.GetCaveDirFlags`, `GetLevelArea`).
2. `StageAsset._BiomeMap` links stages to these files (`"stage1"`…`"stage5"`).
3. Type map: `BiomeMap` (TypeDefIndex 229) is the map service
   (`Load(uStageIndex)`, `MakeByResource`, `GetBiome`, `GetLevelArea`,
   `GetDioramaId(posX,posZ)`, `GetCaveDirFlags`, `GetLevelAreaRange`,
   `BiomeMapPerlinNoise m_oNoise`). `WorldGenerateJob.process` +
   `BiomeResourcesJob`/`BiomeStratumCheckJob`/`BiomeCaveJob`/`BiomeBGPartsJob`
   generate the blocks; `DioramaArrangeJob.arrange`/`DioramaBlockJob.generate(
   nBiomeX,nBiomeZ)`/`DioramaPartsJob.generate` stamp dioramas and parts.
4. Ruled out (c): scanning all 9 UnityFS bundles for payloads ≥ 64 KiB finds no
   terrain blobs — only GOP tables, diorama data assets, profanity wordlists,
   `TimeArchive` (receipt in `pipeline/world/probe_sources.py`).

Supporting tables (exported under `pipeline/out/data/gop/`):
`BiomeAsset` (256 biome/region ids), `BiomeBlockAsset` (block placement rules
per biome: `_Block`, `_Noise`, `_RangeCondition` — row 2 places `_Block: 80`
water), `BiomeNoiseAsset`, `BiomeCaveAsset`, `GroundPopTableAsset` (per-biome
population: `_Plain/_Desert/_Swamp/_Forest/_SatMountain/_RockyMountain/
_DesertRock/_OpZone`), `LevelAreaAsset` (20 progress levels) +
`StageLevelAreaAsset` (51 rows, has `Map:{x,y}`), `DioramaAsset` (placement:
`_Stage,_LevelArea,_Biome,_Cave,_Resource,_FixedDir,Fixed:{x,y,z}`,
`_HeightCorrectionRange,_Underground`), `DioramaResourceAsset` (496 rows:
`_key → _FileName`, e.g. 1 → `diorama000` 廃墟), `DioramaContentsStage1..4Asset`.

## 6. Open questions / next native-code reads

* Exact meaning of biomemap high byte [unverified] — read `BiomeMap.MakeByResource`
  (RVA 0x656DD0), `GetLevelArea` (RVA 0x655C40), `GetCaveDirFlags` (RVA 0x654240).
* Height/noise generation: `BiomeMapPerlinNoise` + `WorldGenerateJob.process`
  (RVA 0x47DA80) + `BiomeStratumCheckJob` — how `BiomeNoiseAsset`,
  `BiomeBlockAsset._NoiseMin/Max` produce heights [unverified].
* Diorama stamping rules: is `value 0` "set to air" or "don't overwrite world
  terrain"? `DioramaBlockJob.generate` (RVA 0x47B810) decides. The export
  preserves 0 as plain air; the runtime must pick the stamp semantics.
* bgPart anchor semantics: parts sit *in* their cell (fences at 255 cells) vs
  *on* a cell (pond decorations on solid cells) — `BGPartsAsset._Cell`
  (footprint, `BGPartsCellAsset`: W1H2D1 …), `_IsOverwrite` flag.
* NPC exact pose (feet cell vs standing-on cell) — `Diorama.GetNpcPos` /
  `DioramaHeaderResource.Npc` readers.

## 7. Tooling (re-runnable)

```
.venv/bin/python -I pipeline/world/inspect_blocks.py --validate   # 490/490 structure
.venv/bin/python -I pipeline/world/inspect_blocks.py --hist       # value histogram
.venv/bin/python -I pipeline/world/inspect_blocks.py --npc        # npc convention test
.venv/bin/python -I pipeline/world/inspect_blocks.py --bgparts    # 255 vs bgParts
.venv/bin/python -I pipeline/world/inspect_blocks.py --fluid      # hasFluid vs value 80
.venv/bin/python -I pipeline/world/inspect_blocks.py --ascii NAME # ASCII slices
.venv/bin/python -I pipeline/world/inspect_blocks.py --ladder NAME
.venv/bin/python -I pipeline/world/export_diorama.py              # write exports
.venv/bin/python -I pipeline/world/probe_blocktable.py            # block id ranges
.venv/bin/python -I pipeline/world/probe_terrain.py --ascii --png # biomemaps
.venv/bin/python -I pipeline/world/probe_sources.py               # silhouettes + bundle scan
.venv/bin/python -I pipeline/world/probe_indestructible.py        # box vs values
```

## 8. Real biomap export (W12)

The island stages are stored as TextAssets in the same Diorama bundle:
`Assets/Game/Bundles/Biomemap/stage1..5.bytes`. Each file is exactly
`2 + 2*96*96` bytes: `u8 width = 96, u8 height = 96`, then 9,216
little-endian `u16` cells with index `x + z*width`.

* **low byte = `BiomeAsset._key`** (real biome id; `7 = 海` sea). This is the
  value the runtime must use for `_Blocks` -> `BiomeBlockAsset` rule sets.
* **high byte = land modifier / flag**, real and **not clipped** to 0..8:
  stage 4 carries flags 16/17 and stage 5 carries 0..17,19. The PNG-derived
  table's `high[]` happened to match stage 1 byte-for-byte, but the PNG itself
  clipped those values, so it was never a reliable general source.

Producer: `pipeline/world/export_biomap.py` (run with
`.venv/bin/python -I pipeline/world/export_biomap.py`). It writes
`pipeline/out/world/biomap_stage1..5.json` (`{schema: "world/biomap/1",
width, height, cells, biome, flags, ...}`) and a compact
`biomap_stageN.bin` (9,216 u16 LE cells; dimensions live in the JSON), plus
`_biomap_index.json`. The script round-trips every `.bin` and prints distinct
biome ids (with `BiomeAsset._jlabel`), sea share and the flag histogram.

Stage summary (real ids, all distinct ids resolve to a non-empty
`BiomeBlockAsset` rule set):

| stage | distinct ids | sea cells | sea share | flag range |
|---|---|---|---|---|
| 1 | 52 | 7,342 | 79.67 % | 0..6 |
| 2 | 64 | 7,231 | 78.46 % | 0..6 |
| 3 | 72 | 6,892 | 74.78 % | 0..10 |
| 4 | 51 | 6,834 | 74.15 % | 0,1,2,3,4,16,17 |
| 5 | 129 | 6,860 | 74.44 % | 0..17,19 |

Cross-check vs the old PNG approximation
(`engine/public/assets/real/tables/biomemap_stage1.json`): `biomeCells` vs the
real low byte differ on **1,874 / 9,216 cells (20.33 %)**, i.e. 1,836 of the
1,874 real land cells (98 %) plus 38 false-positive sea cells. The old
`high[]` matched the real high byte on stage 1 (0 / 9,216 differ), consistent
with the high byte being recoverable from brightness at this stage but clipped
above 8 (see stage 4/5).

Consumer: `engine/scripts/sync-real-assets.mjs` ships the five per-stage JSONs
as `real/tables/biomap_stage1..5.json` (manifest ids `biomap_stage1..5`) and
derives the aggregate `real/tables/biomemaps.json` (id `biomemaps`) from them.
The pack's PNG-derived `biomemaps` / `biomemap_stage1` tables are dropped at
sync. `engine/src/world/biomes.ts` parses `biome` / `flags` as the real
id/flag view; `engine/src/world/biomap-island.ts` consumes them directly.
