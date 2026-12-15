# spec/worldgen — the original island height / strata / cave pipeline

Updated 2026-12-12 (W18, see §8 for corrections and verification) from the decompiled native code
in `pipeline/out/spec/worldgen/*.c` (Ghidra 12.2 + Il2CppDumper labels on the
`pipeline/out/ghidra` project). Section evidence cites the RVA of the function
that was read. Anything not read is listed under **Not resolved** instead of
being presented as fact.

Companion documents: `spec/terrain.md` §1–§5 (coordinate space, diorama job
order, reading caveat) and §6–§8 (block generation summary, now pointing here).

## 0. Pipeline order and scale

`BOX.WorldGeneratorTask` (dump.cs: `m_bEnableBiomeMap` at +0x1C) drives:

1. `BlockGrid.Generate` — heights + full columns (RVA 0x7478E0).
2. `BiomeCaveJob.process` — cave carving (RVA 0x4765C0, shave 0x4766D0).
3. `BiomeResourcesJob`, 4. `DioramaBlockJob`, 5. `BiomeBGPartsJob`.

`BiomeStratumCheckJob` is **not** in this chain: its `Generate`/`process`
(RVA 0x47A720 / 0x47A860) clear block ids in the chunk (`SetBlockIdFast(..., 0)`)
for `y=1..31`, skipping rows with `(z & 0xF) == 8`. It is a runtime/chunk
rebuild helper, not a strata builder.

Scale (all read):
- chunk = 32×32 blocks (`GridX/GridZ` are bytes at BlockGrid +0x10/+0x11,
  multiplied by 0x20).
- biome cell = 16 blocks (biome lookups use `chunk*2`), confirmed by
  `GetBiomeBorder`/`GetCaveBorderTable` writing 16×16 sub-blocks.
- column height clipped to 0..32 blocks; the column loop writes y = 0..h-1.
- the engine keeps the vertical scale 1:1 and compresses horizontally to
  **1 biomap cell = 1 block** by default; the mapping is cell (x,z) → game block
  `(x*16 + 8, z*16 + 8)` for noise sampling (W16 correction: the 24-wide sweep
  indices 4..19 put the cell centre at +8; W13 used +4, see §7 item 9).
- `?world=island&scale=16` samples every native block on a 1536×1536 stage.
  Scales 2, 4 and 8 sample matching native coordinates at strides 8, 4 and 2.
  Height uses the public noise overload throughout. See §8.

Two generation modes exist in `BlockGrid.Generate`:
- `WorldGeneratorTask+0x1C == 0` (no biomap / free-craft): a value-noise height
  from `BOX.Noise.GetNoise(noiseObj, x/1024, z/1024, 32.0, 4, 0)` × 32, columns
  filled with block id 3, plus a checkerboard debug path when bootstrapping
  (`+0x1F`). Not the island path.
- `+0x1C != 0` (real biomaps, every stage): the biome path transcribed below.

## 1. Biome tables and field offsets

`BiomeStruct` (dump.cs: TypeDefIndex 3441) — the fields Generate reads:

| offset | field | use |
|---|---|---|
| +0x54 | `_Type` | |
| +0x58 | `_HeightMin` (sbyte) | height formula min |
| +0x59 | `_HeightMax` (sbyte; 0 = unset) | height formula max |
| +0x5C | `_Noise` | noise row for height at 0x7492BD/0x7493F4 |
| +0x68 | `_ErodeLevel` | border erosion; 0 disables the blend path |
| +0x6C | `_WaterErode` | water-line block |
| +0x88 | `_Coast` | coast block |
| +0x98/+0xA8 | `_LakeSurface` / `_LakeUnderground` | lake blocks |
| +0xBC | `_CaveType` | `2` = cave-capable (CanMakeCave, RVA 0x652770) |
| +0xC0/+0xD0 | `_CliffBlockNoise` / `_CliffBlockNoiseRate` | 3-D cliff noise gate |
| +0xD4/+0xE0 | `_CliffBlockUpper/Lower` | cliff block overrides |
| +0xF8 | `_Blocks` (uint[5]) | BiomeBlockAsset group references |
| +0x100 | `_BlocksStruct` | resolved groups |
| +0x108 | `_BlockRates` | percentages (per reference) |

`BiomeBlockStruct` (TypeDefIndex 3462): `_Block` +0x54, `_RangeCondition`
+0x60, `_SettingCondition` +0x64, `_Noise` +0x68, `_NoiseMin`/`_NoiseMax`
+0x78/+0x79, `_RangeConditionArgs` (byte[]) +0x80, `_SettingConditionArgs`
(uint[]) +0x88. `_JLabel` (+0x20, GOP_Struct base) marks a group head.

`BiomeNoiseStruct` (3495): `_Smooth` +0x54, `_Level` +0x55, `_Lowest` +0x56,
`_Highest` +0x58, `_Curve` +0x5A, `_CurveType` +0x5C, `_CurveParams` +0x60.
Referenced noise rows (pipeline/out/data/gop/BiomeNoiseAsset.json):
10 border {8,2,0,100}, 11 cave height {8,2,0,100}, 12 cave Y {23,0,0,100},
13 fixed {100,0,50,50}, 20 block noise {20,3,0,100}.

`BiomeDefineAsset` rows are `BiomeDefineId` → int params (TypeDefIndex 3488/3483):
5 border-fixed size = 4, 6/7 cave width min/max = 3/5, 8/9 cave height
min/max = 2/5, 10/11 cave Y min/max = 3/7, 12 cliff-flat = 400.

## 2. Height field — `BlockGrid.Generate` (RVA 0x7478E0)

Per 16×16 sub-block of a chunk the game builds a 24×24 `BlockGrid.HeightData`
buffer (16 interior + 4-block margin), then samples, for every block cell:

```
n = perlin.GetNoise(Vector2(cx*16 - 4 + i, cz*16 - 4 + j), biome._Noise)
```

(x, z are world block coordinates; the code arrives at `x*16-4+i` for a
24-wide sweep). `HeightData` layout (dump.cs TypeDefIndex 241):
`m_uHeight`, `m_uCliffBlockBiome`, `m_uWaterBlock` (initialised to 80),
`m_bHighLevelAround`, `m_bSeaInfluence`, `m_bSea`, `m_bLake`.

Height conversion (the `bVar42`/`fVar48` branch in the .c, inside the
`m_bEnableBiomeMap` path):

```c
if (biome.ErodeLevel == 0 && (biome.HeightMax == 0 || biome.HeightMin == biome.HeightMax))
    h = biome.HeightMin;
else {
    f = (float)(HeightMax - HeightMin + 3) * n + (float)HeightMin;   // float32
    h = (int)(f - 1.0);                                             // trunc toward 0
    h = clamp(h, HeightMin, HeightMax);
}
```

The `+3 … -1` makes the noise span `[min-1, max+2]`; both tails clamp, so
Perlin plateaus read as flat mesas (observed in-game: `HeightMin==HeightMax`
biomes such as the stage-1 highland render as constant-height plateaus).

For positive ErodeLevel, start with noise weight 4.5. Add each erodible
neighbour's own noise at the same coordinates with weight 4.5 minus
distance. Compute self and candidate heights using this weighted mean.
Lower neighbour minima and maxima get a +1 shift when below self's.
For each candidate below the current height apply
`k = ((2.25-distance)/2.25)*4` and
`h = trunc(candidate + (h-candidate)/(exp(k)+1) + 0.5)`.
The constant in XMM14 at 0x749674 is float 2.25 (RVA 0x22714EC).

## 3. Perlin noise — `BiomeMapPerlinNoise`

`BiomeMapPerlinNoise` (dump.cs TypeDefIndex 230) holds a **256-byte permutation
table** (+0x10) and the constants `fNoiseMin=0.15`, `fNoiseMax=0.85`,
`fFrequencyRate=0.6`.

- `Fade` (0x744D10): `((t*6-15)*t+10)*t*t*t`.
- `Grad` 2-D (0x745F50): `(h&1) ? x - y : x + y`.
- `Grad` 3-D (0x745F80): `hf=h&0xF`; first component `hf<8 ? x : y`,
  second `hf<4 ? y : hf==12||hf==14 ? x : z`; sign flips by `hash&1` / `hash&2`; returns sum.
- private `GetNoise(Vector2)` (0x7450A0): classic Perlin over the table,
  corner hashes `perm[(perm[(X+dx)&255] + z + dz) & 0xFF]`, output
  `((lerp(lerp(n00,n01,v), lerp(n10,n11,v), u) + 1) * 0.5)` → **[0,1]**.
- private `GetNoise(Vector3)` (0x745820): same with 8 corners and the 3-D grad.
- public `GetNoise(Vector2/3, noiseId)` (0x744D40 / 0x7453B0): resolves the
  `BiomeNoiseStruct` for `noiseId`, then runs `Level+1` octaves at
  `freq = 1/(Smooth+0.001)` (doubled per octave), weighted by 1, 1/2, 1/4, …
  The 2D rotation already incorporates 0.6. The 3D path applies it
  after the matrix operation. Map the weighted mean from [0.15,0.85]
  into [0,1], apply the signed easing curve, remap to Lowest..Highest
  percent and clamp. Row 6 also applies a smooth 10% step.
- `Initialize(seed)` (0x745FD0): for i=0..255:
  `Random.InitState(state); state = uint(Random.value()*2^32); perm[i] = (byte)(Random.value()*255)`.
- Seed source: `BiomeMap.SetSeed` (0x65A170) stores it at +0x38,
  `m_uSeedRandom` at +0x3C = `uint(Random.value()*2^32)` after
  `Random.InitState(seed)`, calls `Noise.SetNoise(seed + 0x1E19C847)` and
  `PerlinNoise.Initialize(seed)`. `GameManager.NewGame` (0xB73E30) passes
  `PTimer.GetNowTicksU32()` — i.e. **wall-clock time**; `MakeByResource`
  (0x656DD0) retries up to 100 times with `seed+1`. Consequently every
  playthrough has a different height field; no fixed seed exists to match.
- The native random stream and fixed-seed byte checks are documented in §8.

## 4. Column blocks — `BlockGrid.GetBlockList` (RVA 0x74AD90)

Signature (dump.cs): `GetBlockList(byte uBiome, byte uBlockIndex, int x, int z,
bool bLake, ref sbyte nHeight, ref byte[] uBlockList)`.

For one call:
1. `BiomeAsset.GetAssetById(uBiome)` → `BiomeStruct`; take
   `Blocks[uBlockIndex]` = head key K into BiomeBlockAsset.
2. Clear the 32-entry block list. Clamp `nHeight` to 0..32.
3. Iterate rules from K upward **until the next `_JLabel` head**
   (a rule with `_JLabel != 0 && key != K` is skipped); this is the rule
   *group*. Verified grouping over the real table: `1→[1,2,3,4]`,
   `150→[150..160]`, `165→[165]`, `175→[175..178]`, `185→[185..189]` etc.
   Four labelled heads (185, 315, 725, 735) are referenced by no biome but
   still terminate the previous group (`engine/src/world/biomes.ts`
   `UNREFERENCED_RULE_HEADS`).
4. For each rule compute `[start,end)` from `_RangeCondition`:

   | condition | band |
   |---|---|
   | 0 | empty (no-op) |
   | 1 | `[floor(a0*h/100), a1 ? ceil(a1*h/100) : start+1)` |
   | 2 | `[a0, a1 ? a1+1 : a0+1)` (absolute y) |
   | 3 | `[h-1, h)` (one top cell) |
5. If `end > nHeight` then `nHeight = end` (the ref is raised for later rules
   in the same call).
6. Noise gate: if `rule._Noise != 0`, sample
   `GetNoise(Vector3(x+135.25, y-1.23, z+5563.2), noiseId)`; skip unless
   `NoiseMin <= v*100 <= NoiseMax`.
7. `_SettingCondition` decides whether to write `list[y] = rule._Block`:

   | condition | write when |
   |---|---|
   | 0 | always |
   | 1 | `list[y] == 0` |
   | 2 | `list[y] == SettingArgs[0]` |
   | 3 | deterministic `hash(x,z,y,m_uSeedRandom) % 100 < SettingArgs[0]` |
   | 4 | `bLake == true` |

   The hash (from 0x74AD90) is:
   `u = (u32)((z*0x600 + x)*0x20 + 0xC5FEF0F9 + m_uSeedRandom + y)`;
   `u = (u>>30^u)*0x6C078965 + 1`; `v = (u>>30^u)*0x6C078965 + 2`;
   `u = u*0x800 ^ u`; `v = (v>>30^v)*0x6C078965 + 4`;
   `result = ((v>>11)^u)>>8 ^ u ^ v`, then `% 100`
   (`engine/src/world/terrain-real.ts ruleRandom`).

`BlockGrid.Generate` selects one weighted `_Blocks` slot per source cell
using `_BlockRates`. At 0x749CA0..0x74A2B0, when `m_bHighLevelAround` is
set, neighbours with higher erosion level can own lower layers up to
`trunc((4.5-distance)/4.5 * height)` exclusive. Each contiguous band
takes the corresponding rows of that cell's GetBlockList result. The
top solid cell of a plain height h column is h-1.

Range-2 rows are the absolute-y fills (water `[2,3)` with setting 1, bedrock
`[0,1)` with setting 0); range-1 rows are filler percentages; range-3 rows are
the surface (`setting 2` "replace dirt with grass-top" pattern in 平原).

## 5. Caves — `BiomeCaveJob` + `BiomeMap`

- `BiomeCaveJob.process` (0x4765C0): walk the 96×96 biomap; for each cell with
  `BiomeMap.GetCaveDirFlags(x,z) != 0` and `IsGenerate(cell.levelArea)` true,
  call `generate(x,z)` until `CaveCount` is exhausted.
- `BiomeCaveJob.generate` (0x476520): `BiomeCave.Init(biomeX, biomeZ, 0xFF)`
  then `while (GetInfo(info)) shave(biomeX, biomeZ, info)`.
- **`BiomeCaveJob.shave` (0x4766D0)** — the carve predicate (exact):

  ```c
  yEnd = min(32, info.y + info.height);
  k = info.height / (2 * info.radius);
  for z in [cz-radius, cz+radius), x in [cx-radius, cx+radius), y in [y, yEnd):
      dx = ((cx - x) - 0.5) * k;
      dz = ((cz - z) - 0.5) * k;
      dy = (info.height*0.5 - (y - info.y)) - 0.5;
      if (dx*dx + dy*dy + dz*dz <= (info.height*0.5)^2) SetBlockIdFast(x, y, z, 0);
  ```

  Air overwrite; `info` = `BiomeCave.Info` {centerX, centerZ, radius, y,
  height, borderTable}. The straight-section mask and diagonal geometry are
  described in §8. Scale 1 retains a reduced carve.
- Cave parameters (real):
  - `GetCaveWidth(d)` (0x655150): `clamp(d - 10, widthMin, widthMax)` (3..5).
  - `GetCaveHeight(x,z,bx,bz)` (0x654B80): **2-D** public Perlin `GetNoise`
    (RVA 0x744D40) noise id 11 at
    `(x*16 - 8 + bx + 7.25, z*16 - 8 + bz + 8.621)`, then
    `trunc(v*(max-min+3)) + 1 + min`, clamped to 2..5.
  - `GetCavePosY` (0x654EC0): **2-D** noise id 12 at `(+36.12, +641.45)`,
    same formula clamped to 3..7.
  - `CanMakeCave` (0x652770): any biomap cell in the rect with the same
    level area and `Biome.CaveType == 2`.
- `m_uCaveDirFlags` is the third byte of `BiomeMap.Info` (+0x12); it is
  **zeroed for generated level areas and then written by `MakeCave`**
  (0x657480), which picks entrances per stage level area
  (`StageLevelAreaAsset._BiomeCave` → `BiomeCaveStruct._EntranceNumMin/Max`,
  `_RouteLengthMin/Max`, `_RouteBranchRate`). W16 exports these as
  `real/tables/cave_routes.json` (`pipeline/world/export_cave_routes.py`) and
  uses an approximate route graph (§8).

## 6. Engine implementation map

`engine/src/world/terrain-real.ts`:

| game function | engine |
|---|---|
| `BiomeMapPerlinNoise.Initialize` | `makePermutation` + `UnityRandom` |
| private `GetNoise(Vector2/3)` | `PerlinNoise.noise2/noise3` |
| public octave `GetNoise(pos, noiseId)` | `noise2ForId` / `noise3ForId` + `mapNoise` |
| height formula | `biomeHeightFormula` |
| GetBlockList band/random/group | `ruleBand`, `ruleRandom`, `applyRuleGroup`, `buildColumn` |
| shave | `carveEllipsoid` |
| cave width/height/Y | `caveWidth`, `caveHeight`, `cavePosY` |
| MakeCave / GetCaveRange / GetCaveEntrance | `caveGraph()` + `makeCaveRoute` / `caveEntrance` |
| erode blend | `erodedBiomeHeight` |
| lake/sea/coast/cliff overrides | `applyColumnOverrides`, `applyCliffDecoration` |
| ocean surface | `render/sea-surface.ts` (one merged mesh) |
| Unity RNG | `UnityRandom`, `makePermutation`, `makeStateRandom` |
| 16-block cell option (W17) | `terrain-scaled.ts` `ScaledTerrain` |
| per-cell pipeline | `RealTerrain.heightAt/columnAt/blockAt/isCaveAir` |
| per-block pipeline (W17) | `ScaledTerrain.heightAt/columnAt/blockAt/isCaveAir` |
| 2×16 border and 2×2×32 cave table | `biome-border.ts` |
| Cave shape and masking | `cave-sections.ts` |
| Native per-block height windows | `terrain-headers.ts` |

Pure tests are in `engine/tests/terrain-real.test.ts`.

## 7. W16–W17 historical status (superseded by §8)

> This section records the earlier assumptions, old test names and old timing results. For current behavior, use §§0–6 and §8.

Status vocabulary: **implemented** = formula/rules transcribed and tested;
**partially** = the transcribed part is implemented but a 16-block detail is
reduced at the 1-cell scale; **blocked** = impossible by construction or data
missing. Evidence: `pipeline/out/spec/worldgen-w16/*.c`,
`engine/README-WAVE16-WORLDGEN.md`, W17 additions in
`engine/README-WAVE17-WORLDGEN.md`.

1. **Permutation table.** ~~The engine reproduces a xorshift128-style
   generator but not the byte-identical Unity generator.~~ **Status W16:
   implemented (algorithm), blocked (specific run).** `UnityRandom` now follows
   Unity's documented xorshift128 (InitState = seed ×4 + four advances;
   value = Next()/2^32, float32) and preserves the `Initialize` float32
   round-trip. No playthrough can be byte-matched because
   `PTimer.GetNowTicksU32()` seeds it from the wall clock.
   Test: `W16 UnityEngine.Random (xorshift128) reproduction`.
2. **Octave accumulation / `Process`.** **Status W16: implemented.** The
   instruction trace at 0x744D40 (not the decompiled C) shows the loop
   accumulates octaves (`addss xmm0,xmm7`), divides by the octave count
   (`divss xmm11,xmm7`), then applies `(v-0.15)/0.70` and
   `Lowest + (Highest-Lowest)*p`. The engine already used the mean; the 2-D
   transform is corrected to native order `(0.3z+0.5196x, -0.3x+0.5196z)`. The
   3-D path calls `Matrix3.op_Multiply` at 0x3634E0, whose 79-byte body sums
   each matrix column and scales the corresponding component, so with the
   constructed columns the sample becomes `(0.366x, y, 1.366z)` (implemented as
   observed; the folded operator is documented in `terrain-real.ts`).
   `_CurveType 1` easing is still not applied (all transcribed rows use
   `_Curve=0`).
   Tests: `the octave wrapper stays within the noise-row percentage band`,
   `W16 1 cell = 1 block scale`.
3. **Biome border erosion.** **Status W16: implemented (height), partially
   (border shape).** The column-height erosion is the `_ErodeLevel != 0` blend
   (up to 3 distinct neighbour biomes from the 40-entry `s_aroundDataList`,
   weight `4.5-distance`, cliff-flat sigmoid with BiomeDefine 12 = 400). It is
   transcribed in `erodedBiomeHeight`. `GetBiomeBorder`'s 2×16 per-sub-cell
   profile is read but only feeds cliff-neighbour detection and the cave border
   table; a 16-sample border cannot be represented at 1 cell = 1 block.
   Tests: `W16 BlockGrid.Generate erosion blend …`.
4. **Ocean water.** **Status W16: partially (rule found, rendering differs).**
   The surface rule is `_Block 80, rangeCondition 2 args [2,0],
   settingCondition 1`, plus `HeightData height == 2` propagation; level area 0
   cells are not voxel-generated and the game renders the ocean through
   `WaterManager` (not a block column). The engine painted one block-80 skin at
   `y=2` (`OCEAN_SURFACE_Y`) and keeps `config.seaLevel` only as a spawn guard.
   Test: `paints the transcribed ocean surface on un-generated sea cells`.
   **Status W17: implemented (mesh).** The per-column skin is gone: level area 0
   columns now return no blocks (matching `IsGenerate` 0x46C500), and
   `render/sea-surface.ts` draws ONE quad per level-area-0 cell in one merged
   mesh + one material at `OCEAN_SURFACE_Y + FLUID_TOP_LIFT` (2.1), renderOrder
   `1_000_000_001` after the block-transparent pass, `depthWrite:false`. No
   coplanar land/water, no atlas checkerboard. The sea plane is fixed (7 462
   quads for stage 1), not streamed; land lake/coast rules are unchanged.
   Tests: `leaves un-generated sea cells empty for the single sea-surface mesh`,
   `covers every level-area-0 cell with one quad on the lifted sea plane`.
5. **Lake flag / coast / cliff overrides.** **Status W16: implemented
   (rules), partially (cliff decoration).** `m_bSeaInfluence = (biome == 7)`;
   height == 2 propagates `m_bLake`/`m_bSea` over the 40 offsets; block 80 →
   `m_uWaterBlock`; `_Coast` on the top cell when `m_bSea && height < 4`;
   `_LakeSurface` y=2 / `_LakeUnderground` y=1 when `m_bLake && height < 4`;
   `_CliffBlockUpper/Lower` decoration + 3-D `_CliffBlockNoise` gate.
   `m_bHighLevelAround` is BGParts-only and not stored. The native cliff
   decoration's same-biome neighbour-header test is reduced to the observed
   height/parity conditions.
   Tests: `W16 lake / coast / cliff / ocean rules …` (5 cases, including the
   48 stage-4 sea-biome land cells that exercise `m_bSea`).
   **Status W17: implemented (decoration), partially (per-block header).**
   Evidence from 0x7478E0 ~L1466-1580: `m_bHighLevelAround` (+3) is set when
   `self.ErodeLevel < neighbour.ErodeLevel` (stored as `hasHighLevelAround`);
   the decoration requires a neighbour with the **same
   `m_uCliffBlockBiome` (+1) whose height is within ±1**, a strictly higher
   neighbour, and then one-higher (`nh == h+1`) + two-higher (`nh >= h+2`) with
   odd `GetRandomByBlock(0x798fca69)` parity for upper+lower vs lower only.
   `cliffDecorationOffsets` implements this; the per-block header is the
   cell-level `cliffBiomeAt` at scale 1 and per-block height at scale 16.
   Tests: `requires a same-cliff-biome neighbour header …`,
   `computes the BGParts-only m_bHighLevelAround metadata`.
6. **Cave routes.** **Status W16: partially.** `MakeCave()` (0x657480),
   recursive `MakeCave()` (0x6579A0), `GetCaveRange`, `CanMakeCave`,
   `GetCaveEntrance`, `IsCaveIn`, `IsCaveBranchEnable`, `GetCaveDir` and the
   dir-bit graph are implemented with the **real** `BiomeCaveStruct`
   entrance/route/branch/reward values (`real/tables/cave_routes.json`). The
   `GetStraightInfo`/`GetDiagonalInfo` 2×16 border cross-sections
   (0x652140/0x6518B0) cannot be represented at 1 cell = 1 block; the engine
   shaves one ellipsoid per route cell and per connection midpoint with the
   real width/height/Y noise. Entrance selection keeps the first qualifying cell
   instead of the native hashed later one.
   Tests: `W16 cave routes (MakeCave …)` (4 cases).
   **Status W17: implemented (hash), partially (border curve).**
   `GetCaveEntrance` (0x6543B0) hashed selection is transcribed: inside/outside
   direction `hash(seedIndex, cell, m_uSeedRandom, +0x265024af/+0x5a5e3d19)
   % count == 0`, final cell `+0x69fb2888 % count == 0` (`caveEntranceHash`,
   `hashedReservoir`). `GetBiomeBorder` (0x6535D0) clamps each 2×16 profile to
   `[BORDER_FIXED_SIZE, 16-BORDER_FIXED_SIZE] = [4,12]`, so
   `GetCaveWidth(12-4)=3`: at scale 16 the shave now places a 3-block tunnel at
   block coordinates with `GetCavePosY/GetCaveHeight` sampled per carved block,
   straights to the edge midpoint and diagonals to the corner
   (`ScaledTerrain.carveNode`). The exact per-sub-block border curve is reduced
   to the [4,12] span (the 16-sample values are not rendered).
   Tests: `hashes cave-entrance candidates instead of keeping the first`,
   `carves caves at block coordinates with the 2×16 cross-section span`.
7. **Stratum job semantics.** Unchanged: `BiomeStratumCheckJob` only clears
   columns; it does not build strata.
8. **Block overlay order.** **Status W16: implemented.** The
   `local_1e0..local_1e8` block at ~L1180 is the cliff-neighbour 3-D noise gate
   (not a separate overlay). Water/coast/lake/cliff corrections are transcribed
   in `applyColumnOverrides` + `applyCliffDecoration`. **W17** additionally
   applies the same-cliff-biome header and one/two-higher layer rule (item 5).
9. **Scale conversion.** **Status W16: partially (decision corrected).**
   The cell centre is `x*16 + 8` (24-wide sweep indices 4..19, centre 12), not
   `+4`; `BIOME_CELL` stays 16 so the noise frequency is unchanged. The
   horizontal 1 cell = 1 block compression remains a presentation decision, not
   a 1:16 geometry port.
   Test: `W16 1 cell = 1 block scale`.
   **Status W17: implemented (block-scale option), default unchanged.**
   `?world=island&scale=16` builds `ScaledTerrain`
   (`engine/src/world/terrain-scaled.ts`): world 1536×1536×32, 18 432 chunks,
   16×16 block columns per cell, block-distance erosion, per-block GetBlockList
   strata and the block-coordinate cave shave above. Default `scale=1` keeps
   the 1-cell world and mobile budget. Measured (stage 1, WebGL2 headless
   Edge, 1024×768): boot 1 225 ms, 21 loaded/meshed chunks in the radius-2
   window, 10 draw calls, 38 531 triangles, 16.3 MB JS heap, 60.1 fps; idle
   1 s frame diff 0.01% (marker/character, no water flicker). Node provider:
   build 9.6 ms, 26 warm chunks 52.6 ms (2.0 ms/chunk), RSS ~116-141 MB.
   Tests: `generates 16×16 block columns per cell at the native +8 sample`,
   `scales the island to native 16-block cells when requested`.

## 8. W18 verification and corrections

### 8.1 Where the earlier interpretation changed

The two calls at 0x7492BD and 0x7493F4 load the noise row from
`BiomeStruct+0x5C` into R8D, then call 0x744D40. Ghidra omitted that
argument when displaying the C. At integer block coordinates the private
lattice value would always be 0.5. The public overload rotates, scales and
combines octaves first, so hills also vary within a single biome.

The PC build's `UnityPlayer.dll` binding table maps InitState and get_value
to 0x12DBE0 and 0x12E620. The four state words start with the seed, then
three repetitions of `s[i] = 0x6C078965 * s[i - 1] + 1` (uint32).
Each value advances xorshift128 and uses the low 23 bits multiplied by
`float32(1 / 8388607)`. For seed 12345 the first raw word is 692788716,
the first re-seed is 2520504576 and the table begins E5 AF 44 20 5B.

### 8.2 Border samples, ownership and cave sections

`biome-border.ts` implements 0x6535D0. The constructor (0x65A340) supplies
the two axis starts (8,0), (0,8), increments (0,1), (1,0) and float offsets
(45.23,32.22), (16.27,85.2). Sample row 10 at 16 positions on each axis
from `16*(cx,cz) + start + i*increment + offset`. Start bounds [4,12].
A zero erosion level at either near corner brings its own bound to 8.
When both near corners erode, asymmetric far corners taper one bound near
the midpoint. Apply `clamp(trunc((hi-lo+3)*sample + lo - 1), lo, hi)`.
The first profile is an X threshold indexed by Z and the second is a Z
threshold indexed by X. The ownership window starts at (cx*16+8,cz*16+8).
A four-connected flood keeps components attached to the perimeter and
replaces enclosed islands from the left. This substitutes for the native
row labelling at 0x748833..0x748CEE.

`GetCaveBorderTable` (0x653CB0) stitches four windows to form two pairs of
32-sample lower and upper bounds. A flat profile gives 8 and 24 on each
axis, a span of 16 and width 5. `cave-sections.ts` resolves the strict centre
crossing (0x652420), axis sections (0x652140), diagonal corner crossings
(0x654080) and width interpolation (0x6518B0). Straight sections are
clipped to both pairs of bounds. Diagonal sections connect to the corner
without that clip. World coordinates are local coordinates plus
`(16*cx-8,16*cz-8)`. The mask is generated per requested chunk, so both
neighbouring chunks consume the same geometry at the seam.

### 8.3 HeightData, coast and cliff

`terrain-headers.ts` resolves a 32×32 owner window for each 24×24 height
window. It collects up to three different neighbour IDs in the order of
the 40 AroundData offsets, blends noise, fills single-block pits and
checks the column owner's 3D cliff gate at (x,5*height,z) over an 18×18
area. The selected lower neighbour supplies the decoration IDs.
Height 2 propagates to itself and all 40 offsets, using sea if the source
is biome 7 or collected biome 7 during erosion, otherwise lake.
The header's high-level flag enables vertical band selection (§4).

A cliff needs a neighbouring header with the same cliff ID within one
height unit, plus a higher neighbour. A same-ID neighbour exactly one
higher, any neighbour at least two higher and odd hash parity allow
lower then upper. The single-layer case writes upper (0x7478E0,
decompiled lines 1513–1546). A water block suppresses decoration.
ScaledTerrain retains at most 128 header windows, 512 border windows
and 512 chunk masks. Un-generated cells still have empty voxel columns.

### 8.4 What was verified

Isolated x64 execution using Unicorn read the user's local DLLs. The
Unity state accessor returned scratch memory. Two GameAssembly binding
calls were redirected to the corresponding UnityPlayer functions.
The harness supplied array layouts, original noise rows, erosion flags,
fixed border size 4, row 10 and the floor operation. Native routines
performed random generation, permutation, Perlin and border arithmetic.
No binary data or emulator dependency is needed by the runtime.

`engine/tests/terrain-real.test.ts` compares SHA-256 of all 256 bytes for
seeds 0, 42, 2024 and 12345, 11 two-dimensional plus two three-dimensional
noise calls, and every border byte for 16 corner masks at (49,37), seed
2024. The latter uses four distinct IDs, NW/NE/SW/SE mapped to bits 0..3.
Separate tests check block ownership, straight and diagonal cross-sections,
chunk seams, preview sampling, flags, band selection and cliff writes.

These isolated comparisons do not validate a whole saved world. The
flood substitute, map-edge clamping, route graph (single cursor, branch
heuristic), diorama stamps, compressed preview and merged ocean remain
approximations. The header and cave integration tests check structural
properties, not a voxel dump from a live Unity playthrough.
