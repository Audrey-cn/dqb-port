# W17-WORLDGEN — block-scale island, single ocean surface, cave-hash / cliff adjacency

Date: 2026-12-12. Scope: the three W16 gaps (`engine/README-WAVE16-WORLDGEN.md`)
and `spec/worldgen.md` §7. Evidence uses the decompiled files in
`pipeline/out/spec/worldgen*/` (RVAs cited inline). No introspection is
presented as fact; the one geometry reduction that remains is labelled
`partially`.

## 1. 1 cell = 16 blocks — `implemented` (option), default unchanged

`?world=island&stage=N&scale=16` (also 2/4/8) builds
`ScaledTerrain` (`engine/src/world/terrain-scaled.ts`). Wiring:
`main.ts` parses/validates `scale` → `sources.ts` → `biomap-island.ts`.

What is real at scale 16 (stage 1, 96×96 biomap cells):

| property | scale 1 (default) | scale 16 |
|---|---|---|
| world blocks | 96×96×32 | **1536×1536×32** |
| chunks (16³) | 6×6×2 = 72 | **96×96×2 = 18 432** |
| columns per cell | 1 | **16×16 = 256** |
| loaded radius / cap | all (r=max) | r=2, cap 64 |
| height sample | cell centre block +8 | same +8 per cell (see below) |
| strata | GetBlockList at cell x,z | GetBlockList at **block x,z** |
| erosion neighbourhood | 40 offsets in cells | 40 offsets in **blocks** |
| cave shave | 1 ellipsoid/cell | block-coordinate shave, 2×16 span |

**Key finding (evidence, not a shortcut):** `BlockGrid.Generate` calls the
**private** `BiomeMapPerlinNoise.GetNoise(Vector2)` (RVA 0x7450A0), not the
octave wrapper, and passes integer block coordinates (`cell*16 - 4 + i`,
i=0..23; interior 4..19 = `cell*16+0..15`). Classic Perlin returns exactly its
lattice value (0.5) at integer coordinates, so **all 16×16 blocks of a cell
share one plain height**; the 24×24 HeightData buffer only varies through the
4-block margin and the biome-border/erosion pass. This is why the 1-cell height
field was already exact and why scale 16 is not a relabelled constant: the
16×16 column geometry, per-block GetBlockList (rule noise id 20 at
`(x+135.25, y-1.23, z+5563.2)` and the settingCondition-3 hash on block x,z) and
the block-coordinate cave shave are the real sub-block features. The test
asserts `perlin.noise2(x*16+8, z*16+8) === 0.5` and that all 256 columns exist
and carry ground.

Caves at scale 16 (`BiomeCaveJob.shave` 0x4766D0, `GetCavePosY` 0x654EC0,
`GetCaveHeight` 0x654B80, `GetBiomeBorder` 0x6535D0/`GetStraightInfo`
0x652140/`GetDiagonalInfo` 0x6518B0): `GetBiomeBorder` clamps the per-cell
2×16 profile to `[4,12]`, so `GetCaveWidth(12-4)=3`; the shave now runs at
block coordinates with radius 1.5 and Y/height noise sampled per carved block
(centre + 4 steps to the edge midpoint; diagonals to the corner). The exact
16-sample border curve inside [4,12] is not rendered (`partially`).

Per-chunk lazy cave masks (`ScaledTerrain.caveMask`) keep memory bounded; no
1536×1536×32 air array is allocated. Cave masks are capped at 512 entries.

Measurement (stage 1; Node provider benchmark + headless Edge WebGL2 1024×768,
`?scale=16&qa=1&webgl=1`):

- world 1536×1536×32, 18 432 chunks, 1 754 land cells / 7 462 sea cells.
- Node: `ScaledTerrain` build 9.6 ms; 26 warm chunks 52.6 ms (**2.0 ms/chunk**);
  47 347 solid blocks in the radius-2 window; RSS 116–141 MB.
- Browser: boot 1 225 ms (scale 1: 838 ms), 21 loaded/meshed chunks, 10 draw
  calls, 38 531 triangles, **16.3 MB JS heap**, **60.1 fps**; idle 1 s frame
  diff 0.01% (marker/character motion only).
- Feasible on the measured desktop; the mobile budget is preserved by keeping
  `scale=1` the default and by streaming radius 2 at scale 16. No blocking
  evidence was found.

## 2. Ocean surface — `implemented` (mesh)

W16 painted one block-80 skin at y=2 per level-area-0 column. W17:

- `RealTerrain.columnAt` / `ScaledTerrain.columnAt` return **no blocks** for
  level area 0 (matches `BiomeMap.IsGenerate` 0x46C500 and
  `BlockGrid.Generate` never writing those cells).
- `render/sea-surface.ts` builds one quad per level-area-0 cell (cell-aligned,
  never overlaps land) into ONE `BufferGeometry` + ONE
  `MeshBasicNodeMaterial`, at `OCEAN_SURFACE_Y + FLUID_TOP_LIFT` = 2.1.
- `renderOrder = 1_000_000_001` (after the W15 merged block-transparent pass),
  `depthWrite:false`, `side:DoubleSide`, `frustumCulled:false`. No atlas UV, so
  no tile checkerboard; no coplanar land/water, so no z-fighting.
- Fixed global plane (7 462 quads for stage 1), not streamed; land lake/coast
  overrides still use the existing transparent block meshes with
  `FLUID_TOP_LIFT`.
- `ChunkManagerOptions.seaSurface` installs the mesh once in the constructor and
  disposes it. `main.ts` passes `source.seaSurface` (one pass-through line).

Evidence: water rule `_Block 80, rangeCondition 2 [2,0], settingCondition 1`
(`pipeline/out/data/gop/BiomeBlockAsset.json`); `WorldGrid.Generate` /
`DioramaBlockJob` / `BiomeResourcesJob` still contain no ocean voxel writer,
i.e. the single surface is the faithful rendering analogue of `WaterManager`.

Screenshots (QA artifacts, not committed): `/tmp/dqb-w17/scale16-a.png`,
`/tmp/dqb-w17/coast-a.png`; idle 1.2 s diff at the coast: 114/786 432 px
changed = **0.01%**, mean |delta| 0.02 — no water-sheet flicker.

## 3a. Cave entrance hashed selection — `implemented` (cell graph)

`BiomeMap.GetCaveEntrance` (RVA 0x6543B0) is now transcribed, replacing W16's
"first qualifying cell":

- inside/outside direction selection: `hash((seedIndex*0x60 + z)*0x600 + x)
  *0x10 + m_uSeedRandom + salt) % count == 0` with salts `0x265024af`
  (CaveType 2 + IsCaveIn) and `0x5a5e3d19` (CaveType 1), anchored at the
  entrance cell;
- final cell selection: salt `0x69fb2888`, `% qualifyingCount == 0`.
`caveEntranceHash` + `hashedReservoir` are pure and tested; the resulting dir
graph remains deterministic (`W16 cave routes …` still pass).

## 3b. Cliff decoration adjacency + m_bHighLevelAround — `implemented` (cell), `partially` (per-block header)

From `BlockGrid.Generate` RVA 0x7478E0 ~L1000-1580:

- `m_bHighLevelAround` (HeightData +3) is set when
  `self._ErodeLevel < neighbour._ErodeLevel`; stored per cell
  (`hasHighLevelAround`) even though only BGParts read it.
- Decoration now requires a neighbour with the **same
  `m_uCliffBlockBiome` (+1)** and height within ±1, plus a strictly higher
  neighbour; the upper+lower pair is written only when a same-cliff neighbour is
  exactly one higher, some neighbour is at least two higher, and
  `GetRandomByBlock(x,z,0x798fca69) & 1` is odd; otherwise lower only.
  `cliffDecorationOffsets` is pure/tested. W16's `oneLower` test was wrong
  (native compares `nh - 1 == h`, i.e. one **higher**).
- The per-block cliff header is reduced to the cell-level `cliffBiomeAt`; the
  height comparisons are per block at scale 16 (`partially`, decoration only,
  no terrain height effect).

## §7 status summary

| §7 item | W17 status |
|---|---|
| 1 permutation / Unity RNG | implemented (algorithm), blocked (specific run) — unchanged |
| 2 octave accumulation | implemented — unchanged |
| 3 biome border erosion | implemented (height), partially (border shape) — unchanged |
| 4 ocean water | **implemented (single mesh)**; rule unchanged |
| 5 lake/coast/cliff | **implemented (rules + same-cliff/one-two-higher decoration), partially (per-block header)**; `m_bHighLevelAround` stored |
| 6 cave routes | **implemented (hash entrance; block-scale 2×16 span at scale 16), partially (exact border curve)** |
| 7 stratum job | unchanged (clears columns only) |
| 8 block overlay order | implemented; same-cliff layer rule now included |
| 9 scale conversion | **implemented as an option** (`scale=16`); default 1 cell=1 block retained for mobile |

## Files changed

- `engine/src/world/terrain-real.ts` — ocean skin removed (level area 0 empty),
  hashed `caveEntrance` + `caveEntranceHash`/`hashedReservoir`,
  `cliffDecorationOffsets` (same-cliff + one/two-higher), `highLevelAround`,
  `cliffBiomeAt`/`caveAreaAt`/`isCaveableCell`/`isLakeInfluenced` accessors.
- `engine/src/world/terrain-scaled.ts` — new block-scale `ScaledTerrain`.
- `engine/src/world/biomap-island.ts` — scale selection, block dimensions,
  cell-centre spawn/stamps, provider bounds, sea-surface spec, stream budgets.
- `engine/src/world/sources.ts` — `scale` request field, sea-surface exposure.
- `engine/src/world/chunk-manager.ts` — installs/disposes the sea mesh.
- `engine/src/render/sea-surface.ts` — new merged ocean geometry/material.
- `engine/src/main.ts` — `?scale=` parsing + `seaSurface` pass-through.
- `engine/tests/terrain-real.test.ts` — 6 new W17 cases (43 total).
- `engine/tests/world-source.test.ts` — sea-surface and scale=16 source cases.
- `spec/worldgen.md` — §0 scale note, §6 map/tests, §7 statuses.
- `engine/README-WAVE17-WORLDGEN.md` — this file.

## Gate

`npm run check` clean; `npm run test` **369 passed / 41 files** (terrain-real 43
tests). No changes to `game/play.ts`, `game/scene.ts`, `game/cutscene*`,
`ui/credits.ts`, `engine/ACCEPTANCE.md`, or `npm run build`/git.

## Still open

- Exact `GetBiomeBorder` 16-sample curve inside the [4,12] clamp: the 2×16
  table is read (0x6535D0) but its per-sample shape is not reproduced; the cave
  uses the clamp span (radius 1.5) at block coordinates.
- Per-block cliff-biome header: native stores `m_uCliffBlockBiome` per sub-block;
  the engine uses the cell-level header for the equality test.
- Lake/sea propagation remains cell-level metadata (native scans per block at
  scale 16); block columns reuse the cell flags.
- SPECIFIC_RUN seed match remains impossible (wall-clock seed), unchanged.
