# spec/content-audit — four-chapter content audit (W9-PREP2)

Status: 2026-12-12. Machine-readable output:
`pipeline/out/data/runtime/audit.json` (199 KB). Re-run:
`.venv/bin/python -I pipeline/data/audit_content.py` (deterministic); detail
probes `pipeline/data/audit_details.py` / `audit_details2.py`. Sources:
`runtime/{stages,quests_all,content_index}.json`, `joined/*.jsonl`,
`gop/*.json`, `world/_index.json` + 490 headers, `art/characters/catalog.json`,
`art/bgp/*.glb`. Conventions per `spec/stages.md` (quest decode, RVAs); all
counts measured, inferences marked **[unverified]**.

## 1. Per-chapter table (measured)

| metric | 0 デバッグ | 1 メルキド | 2 リムルダール | 3 マイラ・ガライヤ | 4 ラダトーム | 5 フリー | 6 編集器 |
|---|---|---|---|---|---|---|---|
| quests | 3 | 44 | 38 | 43 | 21 | 0 | 0 |
| decodable (gather/craft/room) | 0 | 24 | 12 | 18 | 6 | 0 | 0 |
| talk (opaque) | 3 | 20 | 26 | 25 | 15 | 0 | 0 |
| owner body GLB ok | – | 6/6 | 6/6 | 6/6 | **5/7** | – | – |
| rewards resolvable | – | 35/35 | 26/26 | 30/30 | 16/16 | – | – |
| levels attributed / on disk | 32/32 | 58/58 | 73/73 | 89/89 | 58/58 | 60/60 | 0 |
| dioramas (no-resource / missing-file) | 59 (22 / 0) | 61 (0 / 0) | 83 (3 / 0) | 100 (0 / 0) | 72 (0 / 0) | 99 (0 / 0) | 0 |
| root quests (no prereq, auto) | 8,24,30 | **1** | **46** | **80** | **113,114,119** | – | – |
| startDiorama / town / startEvent | 0/0/0 | 7/38/1 | 0/201/4 | 0/401/7 | 0/600+601/10 | 0/801/13 | 0/0/0 |

Notes: rewards = quests carrying item/townNpc rewards; every one resolves in
`item.jsonl`/`town_npc.jsonl`. All 490 world headers parse; **no level named by
any table is missing on disk** (missing-file = 0 everywhere). Scene ids resolve
100% (W9: 0 unresolved across begin/progress/complete). Stations: 49/49 real
rows map `CraftStationAsset._ItemId → ItemAsset._ItemUse →
ItemUseAsset._BGParts → art/bgp/<key>.glb` (row 100 is an empty placeholder,
skipped). Room-requirement objects behind room-type quests: 31 distinct — 23
BGParts-backed, **all 23 have exported GLBs**; the other 8 are block/aggregate
objects (no model needed).

## 2. Blocking gap list

**BLOCKS CHAPTER PLAY (1 cluster):**
1. **ch4 quest owners without any body model** — `TownNpcAsset` 10041 姫
   (label ローラ, `_ActorName`=239) and 10045 ラスタン (`_ActorName`=240):
   `DioramaActorAsset` keys span 0..261 sparse (236 rows) but **rows 239/240 do
   not exist** → no `_BodyModel` → no `CharacterModelAsset._Path` → no GLB in
   `art/characters/catalog.json`. 8 ch4 quests hang on them (姫 6, ラスタン 2),
   including dialogue hosts the quest scenes reference. Fix options: (a) export
   bodies for actors 239/240 from source art **[unverified which family]**;
   (b) add the missing `DioramaActorAsset` rows pointing at an existing body
   (e.g. `c004/e203`, already used once in ch1 headers) and treat as stand-in.

**Cosmetic (13 entries, ranked):**
1. `c003/e998` body GLB not exported — 624 level-header NPC placements
   (113/123/163/225 per chapter) fall back to `c003/e008` (engine fallback,
   verified in W5). Visual fidelity only.
2. ch2 dioramas **227 水場2 / 256 混乱病原体 / 290 リリパット3** are unplaceable
   rows (`_Resource=0`, `_Biome=0`, `Fixed=(-1,0,-1)`) with **no quest marker or
   condition references** — cut/set-piece content; the loader will skip them.
   (probe: `audit_details2.py`, 0 marker refs, 0 type-9 refs.)
3. Cut quests: rows 8/24/30/77 (`_QuestType=0`, labels 削除/没) — never
   activate (`CanActivate` 0x677800 type-0 default true but owner/stage 0).
4. Quest display names have **no EN variant at all** (146/146 rows, ja only —
   no name table exists); scene texts are 100% localized (402/402 checked rows
   have both JA and EN).
5. `content_index.onboarding` covers chapter 1 only; roots for ch2-4 are
   computed in this audit (46 / 80 / 113,114,119) but no tutorial-flag block
   exists for them (`spec/stages.md` §3 is ch1-only).
6. 56 recipes unreferenced by any `CraftStationAsset._Recipes/_RecipeExs`
   (free-craft/quest-gated recipes; expected per `spec/gameplay.md` §3).

## 3. Opaque (`talk`) quest types

**89 of 149** quests (59.7 %) are in the talk bucket: ch1 20/44, ch2 26/38,
ch3 25/43, ch4 15/21 (plus 3 debug). By `_QuestType` (decode per
`spec/stages.md` §4.3 / W9 `quests_all.json:decode`):

| type | n | real semantics (decompiled, 0x677A40 cases) | talk-complete acceptable? |
|---|---|---|---|
| 6 | 30 | wave battle flag (`OnCompleteWave` latch) | yes — wave end already fires the event |
| 1 | 14 | args are RoomAsset-shaped (10/14 labels match room rows) `[unverified]` | partial — skips the build check |
| 10 | 11 | rescue TownNpc (`IsRescued`) | partial — needs the rescue event anyway |
| 11 | 11 | town level ≥ arg | partial — town levels rise passively |
| 5 | 8 | obtain `[itemId,count]` (8/8 args are ItemAsset rows) `[unverified]` | partial — skips the item check |
| 12 | 5 | counter (`StageManager.Notify(0x2a)`) | partial |
| 0 | 4 | cut rows (削除/没) | n/a — never activates |
| 8 | 3 | boss-contents flag | yes — boss end fires the event |
| 2/3/14 | 1+1+1 | defeat-count / quest-chain / sick-NPC | partial |

**`_CompleteArgs` shapes (all 4 distinct; the requested "top 5" is exhaustive):**

| shape (x,y,z nonzero?) | n | representative |
|---|---|---|
| `(x,0,0)` | 42 | q7 town-lv 2, q11 rescue 10003, q133 room 27 |
| `(0,0,0)` | 37 | q36 wave 1-1-1, q65 boss ヘルコンドル (event-latch quests) |
| `(x,y,0)` | 9 | q125 [120,1,0] 竜王を倒す, q6 [124,5,0] 食料の調達 |
| `(x,y,z)` | 1 | q128 [116,117,118] 仲間集め (quest-chain type 3) |

**W7 guidance**: a generic talk-to-complete is **acceptable for the 37
`(0,0,0)` rows** (their completion is event-latched anyway) and tolerable for
the 30 wave + 3 boss rows; for `(x,0,0)` rows the arg is meaningful (rescue/
town-level/room/counter per type) so talk-complete silently skips progression
checks — fine for a first pass, but the eight type-5 obtain quests
(`[itemId,count]`) are the cheapest to promote to `gather` (data shape proven,
8/8 resolve as items).

## 4. Unattributed levels (126) — attribution rule

Existing name-rule (`stageIdForLevel`, `^stage0(\d)_`) leaves **36/126
unresolved** and misses the `stageN_*` (no leading zero) family entirely.
Measured prefix distribution: `stage1_*` 33, `stage02_*` 31, `stage04_*` 19,
`stage01_*` 13, `stage03_*` 10, `pub*` 8, `dioramaNNN` 6, `boss*` 2,
`freecraft_*` 1, other 3 (`sample_nino`, `town`, `vs_town`).

**Refined rule** (implemented in `audit_content.py`, rows in
`audit.json:unattributedLevels.rows`):

```
stage0N_* or stageN_*  -> chapter N          (handles both padded and bare forms)
bossN_*                -> chapter N          (chapter boss floors)
freecraft_*            -> 5
pub* | dioramaNNN      -> 0 (debug)
else                   -> unresolved
```

Result: **123/126 resolved** (97.6 %); 2 conflicts with the old guess —
`boss1_1`/`boss1_2` were filed as debug (0) by the old rule but the refined
`bossN → chapter N` mapping reads them as chapter-1 boss floors (name-based
inference **[unverified]**; stage rows carry per-chapter `_BossXs/_BossZs` but
no level-name link);
3 remain unresolved: `sample_nino`, `town`, `vs_town` (test/multiplayer leftovers
**[unverified]**). Cross-checks: `DioramaResourceAsset` orphan keys (resource
rows whose file no `DioramaAsset` stamps) are recorded per row in audit.json
and cannot confirm a stage; `StageLevelAreaAsset._Map` is map coordinates, not
level names — unusable for attribution.

**Recommendation**: W7 should adopt the refined rule (drop the leading-zero
regex) and treat `unattributedLevels` as stream-later/debug content, not
chapter content — none of the 126 are referenced by any chapter diorama.

## 5. Evidence

- Scripts: `pipeline/data/audit_content.py` (full audit),
  `audit_details.py` / `audit_details2.py` (gap probes: station 100 dummy,
  diorama 227/256/290 refs = 0, actors 239/240 absent).
- Quest decode/RVAs: `spec/stages.md` §4 (`QuestHandler$$CanActivate` 0x677800,
  `$$CanComplete` 0x677A40 cases 0-0xd); W9 decode table
  `runtime/quests_all.json:decode`.
- Owner→body chain: `TownNpcAsset._ActorName`/`_jlabel` → `DioramaActorAsset
  ._BodyModel` → `CharacterModelAsset._Path` → `art/characters/catalog.json`.
- Level presence: `pipeline/out/world/_index.json` (490) vs
  `content_index.chapters.*.levels`.
