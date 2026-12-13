# W12 — real island biomaps

Scope: replace the PNG colour-cluster approximation with the real
`Assets/Game/Bundles/Biomemap/stage1..5.bytes` TextAssets, then feed the real
biome ids / flags into the engine's `?world=island` generator.

## 1. Pipeline export

`pipeline/world/export_biomap.py` (new) decodes the five TextAssets
(2-byte `96,96` header + 9,216 little-endian u16 cells) and writes:

* `pipeline/out/world/biomap_stage1..5.json`
  (`{schema:"world/biomap/1", stage, width, height, cells, biome, flags,
  byteOrder, cellIndex, source, note}`)
* `pipeline/out/world/biomap_stageN.bin` — 9,216 u16 LE cells (dims in JSON)
* `pipeline/out/world/_biomap_index.json` — per-stage summary

Round-trip: every written `.bin` re-reads to the identical u16 sequence.

| stage | distinct real ids | sea cells | sea share | flags present |
|---|---|---|---|---|
| 1 | 52 | 7,342 | 79.67 % | 0..6 |
| 2 | 64 | 7,231 | 78.46 % | 0..6 |
| 3 | 72 | 6,892 | 74.78 % | 0..10 |
| 4 | 51 | 6,834 | 74.15 % | 0,1,2,3,4,16,17 |
| 5 | 129 | 6,860 | 74.44 % | 0..17,19 |

Stage-1 top areas (real `BiomeAsset._jlabel`): 7 海 7,342 · 6 岩山 365 · 4 森
146 · 52 ST1_4岩山 134 · 31 ST1_2土山2 107 · 26 ST1_1_2森 88 · 2 砂漠 86 ·
3 毒沼 86 · 28 ST1_2土山 78 · 13 ST1_1高原 59 (cells).

Cross-check vs the old PNG table
(`engine/public/assets/real/tables/biomemap_stage1.json`):

* `biomeCells` vs real low byte: **1,874 / 9,216 differ (20.33 %)**. Every real
  land cell is affected: 1,836/1,874 land cells (98 %) differ, plus 38 sea
  cells the palette mislabelled as land.
* old `high[]` vs real high byte: 0/9,216 differ on stage 1. The PNG recovered
  this stage's high byte, but clipped it above 8 (real stage 4/5 carry 16/17/19).

All distinct ids in all five stages resolve to a non-empty `BiomeBlockAsset`
rule set (0 missing), so the fallback is defensive only.

## 2. Engine changes

* `scripts/sync-real-assets.mjs`
  * drops the pack's PNG-derived `biomemaps` / `biomemap_stage1` tables;
  * ships `real/tables/biomap_stage1..5.json` as manifest entries
    (`biomap_stage1..5`, kind `table`) and validates every cell equals
    `(flags << 8) | biome`;
  * derives `real/tables/biomemaps.json` (id `biomemaps`, the island's existing
    lookup) from the five real exports, so `sources.ts` keeps its table id.
* `src/world/biomes.ts`
  * `BiomemapStage` now exposes `cells`, `biome` (real `BiomeAsset._key` low
    byte), `flags` (real high byte), `seaFraction`, `real`.
  * `parseBiomemapSet` reads `biome`/`flags` (and still accepts the legacy
    `biomeCells`/`high` keys for old tables).
  * `BiomeTable.resolve(id)` / `resolveId(id)`: an id without a rule set falls
    back to the **nearest rule-bearing id by absolute distance** (tie = lower
    id), logged once via `console.warn`; height and cave type use the resolved
    row.
  * `pickBlock` keeps the real rule categories (1 filler, 3 surface, 2 water/
    bedrock) but now separates the mixed range-2 set: `water` prefers
    `settingCondition === 1` / block 80 rows, `bedrock` prefers
    `settingCondition === 0` / block 1 rows. Previously both were picked by
    weight, which produced bedrock above sea level.
* `src/world/biomap-island.ts`
  * `cellAt` reads `map.biome` / `map.flags`; height noise still uses
    `flags / 40`; detail string reports the real distinct-id count.
  * Height/strata/cave formulas and the one-cell = one-block scale are
    unchanged.

## 3. Browser verification (preview)

`/?world=island&stage=1&fresh=1&qa=1` (preview `localhost:4173`, 1280×720):

```
island (stage1 biomap 96x96) — sea 79.7% · 52 real biome ids (51 land)
· real BiomeAsset id + BiomeBlockAsset rule sets · flags high byte
· 5 diorama stamps · heights/strata/caves heuristic · 1 cell = 1 block
```

The stats line now reports **52 real ids** (old palette approximation
effectively collapsed land into a small candidate set).

Floor check at `y = 5` (sea level 6), full 96×96 map via `window.dqbWorld`:

* top blocks: 8 岩 7,487 · 2 土 323 · 80 水 285 · 10 岩 175 · 13 砂上面 127 ·
  9 岩 120 · 17 毒沼 101 · 0 air 93 · 12 砂 91 · 4 草 85 (22 distinct ids).
* water↔bedrock adjacency: **0** (previously 80 edges). The artificial
  alternating 水/絶対岩盤 plane is gone; water now only appears on real
  below-sea-level coastal columns and is always block 80.

Idle frame pair 120 ms apart after settling:
**0.01 % changed (88 / 921,600 px)**, mean |delta| 0.01 levels/channel.

Boot (warm preview origin, `?world=island&stage=1&fresh=1&qa=1`, reload):
**238 ms** navigation start → loading overlay hidden; 54 unique resources,
6,738,584 B decoded / 2,568,073 B encoded (2.45 MiB wire). No boot error;
`assets 45/637` in the stats line. Island boot does not fetch cast/audio.

## 4. Gates

```
npm run check   # clean
npm run test    # 36 files / 282 tests (was 280; +2 pure-logic tests)
npm run build   # index JS 1,169.96 kB / 323.86 kB gzip; CSS 17.42 kB / 3.93 kB gzip
verify-wave8-assets.mjs  # QA PASSED (637 entries, 67.31 MiB)
verify-wave9-matrix.mjs  # MATRIX PASSED
```

Manifest payload: **637 entries / 70,582,960 B = 67.31 MiB** (cap 68 MiB).
`real/` on disk is 180.99 MiB including 113.29 MiB of unreferenced leftovers
from earlier syncs (not deleted, not loaded).

## 5. Remaining approximations

* **Height**: biome `_HeightMin/_HeightMax` + value noise + real flag; the
  `BiomeNoiseAsset`/`WorldGenerateJob` noise parameters are not decoded.
* **Strata**: surface, 3 filler cells, filler down to bedrock; the exact
  `BiomeStratumCheckJob` depth formula is unread.
* **Caves**: 3D value-noise threshold 0.68 inside the real cave Y envelope;
  `BiomeCaveJob$$shave` is not transcribed.
* **Block selection refinement**: range-2 rows are separated into water
  (setting 1 / block 80) and bedrock (setting 0 / block 1) categories. This is
  inferred from the rule rows, not from a decoded selector.
* **Stamps**: non-air/non-255 copy, `groundHeight` aligned to the surface;
  full column-shift / air-overwrite semantics unread.
* **Scale**: one biomap cell = one block (wave-2 engine scale, not the original
  16).
* **Flags above 8**: the real data is preserved (stage 4/5), but the height
  heuristic only reads it as a small additive term (`flags / 40`, capped at
  0.2); the original meaning above 8 is unverified.
