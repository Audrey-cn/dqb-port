# spec/terrain — how the original game builds its world

Status: first-pass reading of decompiled native code (Ghidra 12.2 + Il2CppDumper
labels), 2026-12-12. Everything below cites the function it came from; anything
inferred rather than read is marked **[unverified]**.

## Source of truth
- Type map: `pipeline/out/types/il2cppdumper/dump.cs` (820k lines, class/field/method names).
- Decompiled: `pipeline/out/spec/terrain/*.c`, produced by
  `pipeline/tools/ghidra/DecompileTo.java` on the labelled project
  `pipeline/out/ghidra` (see `.learnings/ERRORS.md` for the macOS native-decompiler build).
- Level data contract: `contract/world/README.md`.

## 1. Coordinate space
- `BOX.BiomeMap` holds the per-stage biome map as a 2-D array indexed `[x][z]`
  over a 96×96 grid; each cell is a `BiomeMap.Info` with
  `+0x10 = biome id (byte)` and `+0x11 = level-area id (byte)`.
  Evidence: `BOX.BiomeMap$$GetLevelArea` returns `*(byte*)(cell + 0x11)` and
  bounds-checks `x, z <= 0x5f` (95). This confirms the world-README reading of
  `Biomemap/stageN.bytes` (u16 per cell: low byte biome, high byte level area).
- `BOX.BiomeMap$$GetBiome` (+`GetBiomeBorder`) return the low byte (+0x10).

## 2. Which diorama goes where
`BOX.BiomeMap$$GetDioramaId(x, z)`:
```
iterate DioramaAsset rows (GOP table DioramaAsset, field _Biome)
  match row._Biome == cell.biome (byte at +0x10)
  n-th match (1-based) -> return row id (+0x10)
none -> 0 (no diorama at that cell)
```
So diorama placement is a **manifest table lookup keyed by biome**, not stored
per coordinate: the k-th diorama of a biome is stamped on the k-th cell of that
biome along the scan order the caller uses **[unverified: caller's iteration order]**.

## 3. Generation order (job chain)
`BOX.WorldGenerateJob$$process` walks a range of `WorldGrid` objects and for each
calls `BOX.WorldGrid$$Generate(grid)`. `WorldGrid.Generate` is a 2-line
delegator:
```
Box.BlockGrid.Generate(grid.blockGrid)   // block grid = the voxel storage
<second component>.Generate(grid.other)  // grid.other, same pattern
```
Cave/stratum shaping are separate jobs, each a `generate`/`process`/`shave` triple:
- `BOX.BiomeStratumCheckJob$$Generate` / `$$process`
- `BOX.BiomeCaveJob$$generate` / `$$process` / `$$shave` (1015 bytes — the
  substantive one)

The block grid itself (`BOX.BlockGrid$$Generate`) has not been read yet; that is
where per-cell block selection from `BiomeBlockAsset` (`_Block`, `_Noise`,
`_RangeCondition`) must happen **[unverified]**.

## 4. Reading caveat (important for anyone else reading these .c files)
IL2CPP identical-code folding makes Il2CppDumper attach *wrong* names to some
addresses: calls printed as `Unity_Services_UaaL…set_UserId` /
`UnityEngine_UIElements…RegisterChange` are really generic helpers
(`List<T>.Enumerator.Dispose`, a delegate registration). Always verify by
argument shape, not by the printed name. The project itself is labelled
correctly (names come from script.json symbols), but callees are not.

## 5. What to read next (in value order) — W13 update
Everything in items 1–3 and 5 below has been transcribed in
**`spec/worldgen.md`** (evidence in `pipeline/out/spec/worldgen/*.c`). Remaining
open questions are tracked in `spec/worldgen.md` §7. Items left here for
reading order/history only.

## 6. Block generation — see `spec/worldgen.md` §0/§2/§4
Corrections to the earlier reading:
- `BOX.Noise.GetNoise(..., 32.0, 4, 0)` × 32 and the `SetBlockId(x, y, z, 3)`
  fill belong to the **no-biomap/free-craft mode** (`WorldGeneratorTask+0x1C ==
  0`), not the stage island path.
- The island path (`m_bEnableBiomeMap` true) uses **`BiomeMapPerlinNoise`**:
  `h = clamp(trunc((HeightMax-HeightMin+3)*noise + HeightMin - 1),
  [HeightMin,HeightMax])`, one 2-D Perlin sample per **block** (24×24 margin
  sweep per 16×16 sub-cell), then per-column `BlockGrid.GetBlockList` rule
  groups (rangeCondition 1/2/3, settingCondition 0..4, noise gates). Full
  transcription and RVAs: `spec/worldgen.md` §2–§4.
- 32×32 chunks and 16×16-block biomap cells are unchanged (see §1).
- The 4×4/2×2 biome windows feed `BiomeMap.GetBiomeBorder` (RVA 0x6535D0);
  its per-sub-cell border profile is read (W16) but only feeds cliff-neighbour
  detection, not column heights. Column-height erosion is the `_ErodeLevel`
  blend in `BlockGrid.Generate`, transcribed in `spec/worldgen.md` §2 and
  `engine/README-WAVE16-WORLDGEN.md`.
- W16 adds: erosion blend, lake/sea/coast/cliff overrides, ocean surface y=2,
  Unity xorshift128, MakeCave dir graph with real BiomeCave parameters, and the
  cell-centre `+8` sampling correction (`spec/worldgen.md` §7).

## 7. Diorama stamping — see `spec/worldgen.md` §0
`BOX.DioramaBlockJob$$generate` (RVA 0x47B810) stamps non-air cells with
`World.SetBlockIdFast`, maps fluid cells to block 80, and shifts a column to a
Perlin/height-range target when the target column has no terrain. Exact
per-cell shift/air rules remain `[unverified]`; the engine keeps the W12
"copy non-air, non-255, align groundHeight" stand-in.

## 8. Consequences for the port — W13/W16
- The engine uses the transcribed island pipeline
  (`engine/src/world/terrain-real.ts`): 2-D Perlin heights, per-biome
  `HeightMin/HeightMax`, erosion blend, GetBlockList strata, lake/sea/coast/
  cliff overrides, BiomeCave.shave ellipsoid carve and the MakeCave dir graph.
- Remaining reductions are enumerated with impact in `spec/worldgen.md` §7:
  the 16-block border/cave cross-sections, the WaterManager ocean plane and the
  wall-clock seed. Scale (1 cell = 1 block, +8 sampling) is documented there and
  in `engine/README-WAVE16-WORLDGEN.md`.
- Diorama stamping stays data-driven; the W12 placement rule is unchanged.
