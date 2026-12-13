# W16-WORLDGEN — world-generation gap report

Date: 2026-12-12. Scope: `spec/worldgen.md` §7 items 1–9. Evidence files were
decompiled with Ghidra into `pipeline/out/spec/worldgen/` (W13) and
`pipeline/out/spec/worldgen-w16/` (this wave). Nothing below is inferred without
its RVA/evidence file; approximations are labelled `partially`.

## Tooling / evidence

```bash
JAVA_HOME=$PWD/.tools/jdk/Contents/Home GHIDRA_HEADLESS_MAXMEM=16G \
  .tools/ghidra/support/analyzeHeadless pipeline/out/ghidra DQB -process \
  GameAssembly.dll -noanalysis -scriptPath pipeline/tools/ghidra \
  -postScript DecompileTo.java pipeline/out/spec/worldgen-w16 <RVA>...
```

New W16 evidence files (do not edit the W13 ones):

| RVA | function | why |
|---|---|---|
| 0x7478E0 | `BlockGrid.Generate` | erosion blend, lake/sea/coast/cliff/ocean height rules |
| 0x6535D0 | `BiomeMap.GetBiomeBorder` | 2×16 border table (cliff-neighbour detection) |
| 0x656290 / 0x656170 / 0x6560C0 | `IsCaveIn` / `IsCaveBranchEnable` | cave route gating |
| 0x654D00 / 0x655A40 / 0x655A80 / 0x655AD0 | `GetCaveOffset` / level-area helpers | direction + range helpers |
| 0x654160 / 0x654080 / 0x653F90 | `GetCaveCount` / corner/center helpers | route geometry |
| 0x659530 | `MakeLevelAreaList` | which level areas generate |
| 0x74C010 | `BlockGrid.cctor` | 40-entry `s_aroundDataList`, 8-entry `s_nCliffAround` |
| 0x2DF570 | `exp` helper | erosion cliff-flat sigmoid |
| 0x46C4A0 / 0x655FC0 | `GetRandomByBlock` | cliff decoration parity |
| 0x7C2140 / 0x47B810 / 0x478380 | `WorldGrid.Generate` / `DioramaBlockJob.generate` / `BiomeResourcesJob.generate` | checked for an ocean writer |

Static tables were decoded from `global-metadata.dat`:
`B960…` (16 B `m_fBorderOffset` = `[[45.23, 32.22], [16.27, 85.2]]`),
`A665…` (64 B = 8 cliff neighbour pairs), `5DB8…` (cave/height neighbour list).

## §7 item status

### 1. Cave routes — `partially`

Implemented: `BiomeMap.MakeCave()` (0x657480), recursive
`MakeCave(index, BiomeCaveStruct, x, z)` (0x6579A0), `GetCaveRange` (0x654FE0),
`CanMakeCave` (0x652770), `GetCaveEntrance` (0x6543B0), `IsCaveIn` (0x656290),
`IsCaveBranchEnable` (0x656170/0x6560C0), `GetCaveDir` (0x654320/0x654350).
The direction-bit graph, entrance clearing, entrance count, route length,
branch rate and reward rate use the **real** `BiomeCaveStruct` values, shipped as
`real/tables/cave_routes.json` (exported by `pipeline/world/export_cave_routes.py`).

Not reproduced: `GetStraightInfo`/`GetDiagonalInfo` (0x652140/0x6518B0) derive
the cave cross-section from the 2×16 block border table
(`GetCaveBorderTable` 0x653CB0). A 16-block cross-section cannot be represented
when one biomap cell is one block. The engine reduction (`carveCaves`) places one
shaved ellipsoid at each route cell centre and one at each connection midpoint,
with the real `GetCaveWidth`/`GetCaveHeight`/`GetCavePosY` noise (0x655150 /
0x654B80 / 0x654EC0). The level-area border mask that keeps a cave inside its
biome is implemented as `caveArea` (each route cell records its level area).
`GetCaveEntrance` keeps the first qualifying candidate instead of the native
hashed later one.

Tests: `W16 cave routes …` (`parses the real BiomeCave parameters`,
`builds a deterministic dir-flag graph and carves it`, `does not open caves in
un-generated sea cells`, `maps native direction indices and flags`).

Measurement: stage 1 with `cave_routes` and seed 2024 → 75 graph cells, 78 carved
cells (`node --experimental-strip-types` call to `caveGraphCellCount()` /
`caveCellCount()`).

### 2. Biome border erosion — `implemented` (formula), `partially` (border shape)

The *height* erosion is the `_ErodeLevel != 0` branch inside `BlockGrid.Generate`
(0x7478E0, ~L880–1085), not `GetBiomeBorder` itself. Transcribed exactly:

```
sum = noise*4.5; denom = 4.5
for up to 3 distinct neighbour biomes in the 40-cell AroundData window:
    if neighbour.ErodeLevel != 0: w = 4.5 - distance; sum += noise*w; denom += w
h = formula(self.Min, self.Max, sum/denom)
for each neighbour:
    nMin = n.Min (+1 if < self.Min); nMax = n.Max/0 (+1 if < self.Max)
    cand = n.ErodeLevel ? formula(nMin,nMax,sum/denom) : nMin
    if cand < h:
        w = 4.5 - distance
        k = ((4.0 - w)/2.25) * (BiomeDefine 12 = 400 / 100)
        h = trunc(h + (cand-h)/(exp(k)+1) + 0.5)
```

`GetBiomeBorder` (0x6535D0) still builds the 2×16 border profile that feeds the
cliff-neighbour detection and the cave border table; its per-sub-cell shape is
**not** rendered because the engine has no 16-block cell. The column height is
correctly eroded; the 16-sample border curve is not represented.

Tests: `W16 BlockGrid.Generate erosion blend …` (`smooths toward a lower
neighbour…`, `collects the native AroundData window`).

### 3. Lake / coast / cliff overrides — `implemented` (rules), `partially` (decoration)

`HeightData` rules from 0x7478E0:
- `m_bSeaInfluence = (biome == 7)`.
- height == 2 propagates: sea-influenced → `m_bSea`, otherwise `m_bLake`, over
  the 40 `s_aroundDataList` offsets.
- block 80 ('P') → `m_uWaterBlock` (default 80; overwritten by a collected
  neighbour `_WaterErode`).
- `_Coast` replaces the top solid cell when `m_bSea && height < 4`.
- `_LakeSurface` at y=2 when `m_bLake && height >= 3`; `_LakeUnderground` at y=1
  when `m_bLake && height >= 2` (both `height < 4`).
- `_CliffBlockUpper/Lower` decoration above the top cell: native checks the 8
  `s_nCliffAround` neighbours, a higher neighbour, a neighbour exactly one lower,
  and `GetRandomByBlock(x,z,0x798fca69)` parity; plus the 3-D
  `_CliffBlockNoise`/`_CliffBlockNoiseRate` gate. The engine implements this with
  the same conditions; the native detail that requires a same-cliff-biome
  neighbour header is not represented.
- `m_bHighLevelAround` is computed but only consumed by `BiomeBGPartsJob`, not
  by block columns; it is therefore not stored.

Tests: `W16 lake / coast / cliff / ocean rules …` (`replaces the water
placeholder and applies the coast top block`, `replaces water with the
neighbour water-erode block`, `applies the lake surface at y=2 and underground
at y=1`, `marks lake influence…`, `marks sea influence where stage 4 generates
sea-biome cells`). Stage 4 has 48 sea-biome cells with generated level areas
(verified with `jq`), which exercises the sea path.

### 4. Ocean surface — `partially`

Evidence: the water rule is `_Block 80, _RangeCondition 2, args [2,0],
_SettingCondition 1` (pipeline/out/data/gop/BiomeBlockAsset.json row 2), i.e. y=2
and only when the cell is empty; height == 2 also drives the lake/sea
propagation. `BlockGrid.Generate` never writes level-area-0 cells
(`IsGenerate` 0x46C500). `WorldGrid.Generate` (0x7C2140) only calls
`BlockGrid.Generate`; `DioramaBlockJob.generate` (0x47B810) and
`BiomeResourcesJob.generate` (0x478380) write diorama/parts, not sea voxels.
The in-game ocean is therefore not a voxel column: `WaterManager` renders the
water grid/materials (`spec/terrain.md` §7 keeps that as rendering work).

Engine: un-generated cells get a one-block water skin at
`OCEAN_SURFACE_Y = 2` (block 80). `config.world.seaLevel` (6) remains only as
the spawn-height guard; it is not the water surface.

Test: `paints the transcribed ocean surface on un-generated sea cells` (every
level-area-0 cell has block 80 at y=2 and nothing else; >1000 cells).

### 5. Unity native RNG — `implemented` (algorithm), `blocked` (byte match)

`BiomeMapPerlinNoise.Initialize` (0x745FD0) and `BiomeMap.SetSeed` (0x65A170)
call `UnityEngine.Random.InitState/GetValue`. The engine now reproduces the
documented Unity xorshift128: `InitState` writes the seed into all four words and
advances four times; `value = Next()/2^32` (float32). The float32 round-trip in
`Initialize` (`state = trunc(value*2^32)`) is preserved, including its precision
loss: with seed 12345 the first state is 63731272 but the second becomes
4045279232 instead of the exact xorshift output 4045279288, and the first
permutation bytes are `[2,144,12,78,177]`.

Why a specific playthrough cannot be matched: `GameManager.NewGame` seeds from
`PTimer.GetNowTicksU32()` (wall clock), so every run has a different table; there
is no shipped seed. `MakeByResource` retries with `seed+1` up to 100 times.

Tests: `W16 UnityEngine.Random (xorshift128) reproduction` (fixed sequence and
permutation bytes; the fixed values are the documented algorithm, not a live
game capture).

### 6. 1 cell = 1 block scale — `partially` (decision corrected)

The original geometry is 16-block biomap cells, 32-block chunks, 32-block height
band and block-resolution noise (`spec/worldgen.md` §0). The engine keeps
vertical 1:1 and compresses horizontally to one cell = one block. W16 fixes the
sampling point: `BlockGrid.Generate`'s 24-wide sweep covers cell indices 4..19,
so the cell centre is `x*16 + 8`; the W13 code sampled `+4`. `BIOME_CELL` stays
16 so noise frequency is unchanged; only the output grid is compressed. This is
still a presentation compression, not a 1:16 geometry port.

Test: `W16 1 cell = 1 block scale` (`samples each biomap cell at its centre
block (x*16 + 8)`).

### 7–9. Remaining §7 notes

- `BiomeStratumCheckJob` is a chunk rebuild helper (clears ids), not a strata
  builder — unchanged, no implementation needed.
- Block overlay order is now faithful for water/coast/lake/cliff; the native
  `local_1e0..local_1e8` block at ~L1180 was re-read and is the cliff-neighbour
  3-D noise gate implemented above.
- `m_bHighLevelAround` / cliff decoration's same-biome neighbour header are the
  two remaining unrepresented details (BGParts/decoration only, not terrain).

## Files changed

- `engine/src/world/terrain-real.ts` — RNG, noise coordinate transforms, erosion blend,
  overrides, cave routes/carve, ocean surface, +8 sampling.
- `engine/src/world/sources.ts` — loads `cave_routes`, passes stage params.
- `engine/src/world/biomap-island.ts` — passes cave routes to `RealTerrain`.
- `engine/tests/terrain-real.test.ts` — 17 new W16 tests (20 → 37).
- `pipeline/world/export_cave_routes.py` — new exporter.
- `pipeline/out/world/cave_routes.json` — new export.
- `pipeline/out/spec/worldgen-w16/*.c` — new decompile receipts.
- `engine/scripts/sync-real-assets.mjs` — syncs `cave_routes` table.
- `engine/public/assets/real/tables/cave_routes.json` + manifest — synced.

## Gate

`npm run check` clean; `npm run test` 348 passed / 41 files (including 37
terrain-real tests). The cutscene failures observed mid-wave were another
subagent's in-progress files and were gone when the final gate ran.
