# spec/pack — chapter-1 shippable asset pack (W8-PACK)

Status: 2026-12-12, build + validation green. This turns `spec/mobile.md`'s
budget plan into a concrete first-play bundle. Everything below is produced by
`.venv/bin/python -I pipeline/pack/build_ch1.py` and gated by
`.venv/bin/python -I pipeline/pack/validate_pack.py` (deterministic: two
consecutive builds hash-identical). Estimates are labelled **[estimate]**;
all sizes are on-disk bytes measured at build time.

## 1. Pack contents (`pipeline/out/pack/ch1/`)

```
CATEGORY       FILES       MB
atlas              2       2.13   blocks/atlas.png + atlas.json (block atlas page)
audio             50      12.16   25 cues x (.opus + .m4a)
cast               8       9.57   trimmed character/monster GLBs
icons            127       0.88   ch1 item icon subset
levels            58       0.72   ch1 DQBW levels (blocks.bin + header.json)
tables            18       2.03   engine tables (15) + runtime trio + atlas/ui json
ui                95       1.46   HUD sprite atlas (ui/sprites/*.png + ui.json)
TOTAL on disk             28.95   cap 30.00  OK
manifest entries: 358
stream-later pool: 275.99 MB
```

The 30 MB target from `spec/mobile.md` §1 (playable chapter-1 first-play) is met
with ~1.05 MB headroom (29.10 MB counting `manifest.json` + `distribution.json`).
By comparison the same content unpruned was 47.36 MB (full 16-GLB cast, largest
BGMs, all 850 icons) — see the measured table in `spec/mobile.md` §1.

Per-GLB cast sizes (trim verified: joints unchanged, clips reduced, file
re-parses):

```
  characters/gra/chara/human/c001/e001/e001.glb   1.62 -> 1.31 MB  clips 12->4 joints=35  player
  characters/gra/chara/monster/m001/e001/e001.glb 0.32 -> 0.23 MB  clips 11->6 joints=19  combat slime
  characters/gra/chara/monster/m012/e001/e001.glb 1.20 -> 1.03 MB  clips 12->6 joints=45  combat knight
  characters/gra/chara/human/c003/e204/e204.glb   1.72 -> 1.41 MB  clips 12->4 joints=62  quest-owner ロロンド
  characters/gra/chara/human/c004/e008/e008.glb   1.81 -> 1.49 MB  clips 12->4 joints=62  quest-owner ピリン
  characters/gra/chara/human/c003/e008/e008.glb   1.81 -> 1.49 MB  clips 12->4 joints=62  quest-owner ロッシ/ケッパー + fallback
  characters/gra/chara/human/c003/e010/e010.glb   1.72 -> 1.40 MB  clips 12->4 joints=33  quest-owner ショーター
  characters/gra/chara/human/c003/e302/e302.glb   1.54 -> 1.22 MB  clips 12->4 joints=62  quest-owner ゆきのへ
  cast total: 9.57 MB (budget 10 MB) OK
```

## 2. Selection rules

**Cast** (`pipeline/pack/build_ch1.py`, `glb_trim.py`):
1. **Player**: `c001/e001` (hero body).
2. **ch1 quest owners** from `runtime/quests_all.json` (`stage==1`), ranked by
   quest count (ロロンド 21, ピリン 13, ロッシ 6, ケッパー 2, ゆきのへ 1,
   ショーター 1). Owner → body resolution: `TownNpcAsset._jlabel` name-match
   into `DioramaActorAsset._jlabel` → `_BodyModel` → `CharacterModelAsset._Path`;
   ロロンド resolved via `TownNpcAsset._ActorName` (actor 201 → `c003/e204`);
   dedup (ロッシ/ケッパー share `c003/e008`, which is also the engine's NPC
   fallback body and covers the 113 `c003/e998` header placements — that body
   is not exported as a GLB and the engine already falls back to `e008`).
3. **Combat**: slime `m001/e001` + knight `m012/e001` (ch1 level headers carry
   no monsters; these are the mission's combat pair and the README-WAVE4
   fighters).
4. **Optional header bodies** (`c003/e001`, `c003/e004`, …) are added only
   while the 10 MB cast budget allows; all 8 were skipped at 9.57 MB — they
   stream later (distribution.json `streamLater.fullCastExtras`).

**Clip trim** (pure-Python GLB rewrite: JSON+BIN parse, drop `animations`,
prune orphan `accessors`/`bufferViews`, compact BIN with 4-byte alignment,
remap indices; mesh/skin/bones/texture bytes preserved):
- keep iff name starts with `cbbm_` (base rig) and matches
  idle (`id0|idle|wait`) / walk / run / attack (`atk`) / damage (`dmg`) /
  death (`ded`);
- drop retarget variants (`cbem_*`, `cbnm_*`, `*@human`) — the engine's clip
  picker (`clipsFor()` in `sync-real-assets.mjs`) takes the **first**
  name-match and every human GLB lists `cbbm_*` first, so these are never
  bound; drop carry variants (`bp_*`, `sht_*`), `run_away`, and non-core
  monster states (`enco|notice|skill_*|sleep|faint|repelled`);
- `cbbm_pick1_run1_fix` is kept: it is the engine's current `/run/`
  first-match on human GLBs.
- Result: humans 12→4 clips, slime 11→6, knight 12→6; joints identical
  (35/19/45/62/33/62/62/62); ~80 % of original bytes (embedded PNG textures
  dominate what remains — `spec/mobile.md` §2).

**Audio** (both codecs per cue; `av/cue_map.json` is the authority):
- **4 BGM** = the exact `stageBgmBindings` row 1 (メルキド編) real cues:
  `_TownDaytimeBGM` BGM_DQ4_11_machi_yoru (bgm_22), `_FieldDaytimeBGM`
  BGM_DQ1_05_kouyawoyuku (bgm_3), `_FieldNightBGM` BGM_DQ1_07_doukutu (bgm_5),
  `_TownLvMaxDaytimeBGM` BGM_DQ4_10_machi (bgm_21). Night slots bind `NO_BGM`.
  (11.86 MB dual-codec — the largest single category.)
- **SE/ME (21)**: confirm (`se_kettei`, `se_kettei_craft`), menu
  (`se_cursor`), dig (`se_dig`), break (`se_break_soil/stone/wood/sand`),
  place (`se_locate_grass`), block-hit (`se_hit_stone/wood/sand`), **4 ground
  types × footstep+land** from `FootstepsAsset` rows 1–4 resolved through
  `SEAsset._FileName` (soil `se_fs_sol`/`se_landing_sol`, stone, gravel,
  grass), and 1 ME (`ME_DQ1_03_levelup`, streamed as `bgm_31.*` — MEs live in
  the bgm bank per `cue_map`).
- `distribution.json` carries `fadeProfiles` (area switch 2.0/0.2 s, timezone
  6.0/4.0, ME pre/post 0.5/0.2) for the playback layer.

**Levels**: the 58 chapter-1 levels from `runtime/content_index.json`
(chapters."1".levels) — 0.72 MB, verified against `world/_index.json`.

**Tables**: all 15 engine `real/tables/*.json` (incl. the four load-critical
config/blocks/items/recipes — "the four runtime tables" of the brief is
satisfied by shipping the runtime trio **and** the engine table set) + the 3
runtime tables (`stages/quests_all/content_index` → `tables/runtime/`).

**UI**: the engine's curated `real/ui` (95 files, 1.46 MB: `ui.json` +
`manifest.json` + 93 sprite PNGs).

**Icons**: ch1 item ids = stage-1 recipes (125 products/materials, `_StageLevels[0]
!= 99`) ∪ ch1 quest rewards/condition/gather targets ∪ stage-1 start items →
127 items → 127 unique icons via `real/icons/index.json` `items[]` map
(item→icon id→png) → 0.88 MB. This is the icons-subset rule requested; the
full 850-icon set (5.96 MB) streams later.

## 3. Manifest and engine-sync consumption

`pipeline/out/pack/ch1/manifest.json` is the **engine entry shape**
(`engine/public/assets/real/manifest.json`):
`{id, kind, path, bytes, source, meta}` — 358 entries, kinds
`table|world|model|texture|audio`. Compatibility notes for the future
`sync-real-assets.mjs` consumer:

- `path` is **pack-relative** (`characters/…`, `audio/…`, `world/…`); where a
  canonical engine target exists, `meta.enginePath` gives the `real/…` path
  (e.g. `real/tables/config.json`, `real/blocks/atlas.png`, `real/ui/…`).
- **ids match engine ids** where the engine already has them: tables
  (`config`, `blocks`, `items`, …), `world:<level>`, `character:hero_c001` /
  `character:npc_c003_e008` / `character:monster_m001` …, `audio:<stem>` —
  so entries can be unioned with (or replace slices of) the engine manifest.
- audio twins: `audio:<stem>` (kind audio, the `.opus`) plus a companion
  `audio:<stem>_m4a` entry; `meta.m4a` on the primary records the fallback
  path, mirroring `contract/av/PLAYBACK.md` §9 (`preferred: opus, fallback:
  aac`, probe = smallest cue). Sync should pick one codec set per session.
- `meta.priority` mirrors `spec/mobile.md` §4 (`first`/`cast`/`hud`/`audio`/
  `level`) for loader staging.
- `distribution.json`: category totals, the 8 trimmed-GLB reports (clip
  in/out lists, joints), owner→body resolution table, audio picks with
  durations/loop flags, the ch1 icon item list, `fadeProfiles`, and
  `streamLater` (bgp textures 78.6 MB, full-cast extras, ch2–4 levels,
  remaining audio 60+64 MB, video 122 MB) — the 275.99 MB that must never
  enter the first-load path.

## 4. Validation

`.venv/bin/python -I pipeline/pack/validate_pack.py` — exit 0 required. Final
run: **VALIDATION PASSED (0 warnings)** across 8 checks: manifest resolves
(358/358, unique ids, byte-accurate), pack ≤ 30 MB (29.10 MB incl. manifests),
cast ≤ 10 MB (9.57), GLB validity 8/8 (magic/length/JSON/skin joints/meshes),
audio pairs 25/25 (both codecs), bgm count 4, levels 58/58 (bin+header parse),
tables+icons (21/21 parse, 127/127 present).

## 5. Approximations and open points

1. **Clip trim is engine-behavior-preserving, not original-preserving**: the
   original game binds `cbem_/cbnm_/@human` variants per character form; the
   port's picker never selects them today. If the engine later switches to
   form-aware clip binding, the dropped variants must come back for those
   bodies (they are in `pipeline/out/art/characters/**`, untouched).
2. **`c003/e998` (113 header placements) has no GLB** in the art export; the
   engine already falls back to `c003/e008`, which the pack ships. If e998
   gets exported later it should be added as its own body.
3. **Icon subset = item ids reachable from ch1 data** (recipes/rewards/conditions/
   start items). Items granted only by later chapters, shop/drop tables, or
   diorama contents rewards are excluded — the HUD falls back to a missing-icon
   placeholder for those until the full icon set streams in.
4. **"Four runtime tables"** read as: the runtime trio
   (`stages/quests_all/content_index`) + the engine table set whose four
   load-critical members are `config/blocks/items/recipes`; both are packed.
5. **Night BGM slots are NO_BGM** in the stage-1 bindings; no night-town cue is
   packed beyond `_FieldNightBGM` (cave). If the runtime wants a night-town
   variant, `BGM_DQ4_11_machi_yoru` (day town is already a night-named cue) is
   the data-side closest pick — **[unverified]** gameplay preference.
6. m4a byte sizes are the AAC mirrors produced in Wave-6 (PLAYBACK §9); no
   re-encode was performed here.
7. The pack does **not** include bgp textures/levels of later chapters/video —
   `streamLater` totals are measured live at build time (275.99 MB).

## 6. Owner bodies (W10-PACK2)

Status: 2026-12-12, additive pass on the W8 pack. W9's four-chapter matrix
passed but owner-body coverage was ch1 5/6, ch2 4/6, ch3 2/6, ch4 0/7. This
pass ships the missing owner bodies from `runtime/town_npc_bodies.json`
(`owners[]`, the authoritative W9-FIX1 map: TownNpc `_Name` ->
DioramaActorAsset `_Name` + hair/face fingerprint -> `_BodyModel` ->
CharacterModelAsset `_Path`).

**Why bodies were missing.** W8 resolved 10003 ロロンド through
`_ActorName` to `c003/e204`; W9-FIX1 replaced that with the fingerprint
resolution `c003/e301`. The pack keeps `character:npc_c003_e204` (additive
rule, it is still a usable body) but 10003 is now covered by `c003/e301`.

**Owner -> body map.** 25 owner rows resolve to 12 distinct bodies; 4 were
already shipped (`c003/e008` covers 10006/10007/10015/10032, `c004/e008`
covers 10005/10018/10022/10025/10033, `c003/e010` 10008, `c003/e302`
10004). The 8 missing bodies + the `m012/e003` knight were trimmed with the
unchanged `glb_trim.py` rule (keep `cbbm_*` idle/walk/run/attack/damage/death;
joints, skins, meshes and every texture byte preserved; 12 clips -> 4 on
humans, 12 -> 6 on the knight). Inclusion order follows chapter priority
ch4 -> ch3 -> ch2 -> ch1 -> knight, with a ~10 MiB add budget (+0.25 MiB
soft slack; a candidate that does not fit is deferred, not skipped ahead).

```
body                       engineId                     ch  owners                     in -> out bytes     clips  joints
gra/chara/human/c003/e005  character:npc_c003_e005       4  10045 ラスタン,10046 オーレン   1719016 -> 1387220  12->4  62
gra/chara/human/c003/e301  character:npc_c003_e301       1  10003,10042 ロロンド          1739976 -> 1408188  12->4  62
gra/chara/human/c003/e305  character:npc_c003_e305       4  10040 ムツヘタ              1928008 -> 1596220  12->4  62
gra/chara/human/c004/e301  character:npc_c004_e301       2  10014,10044 エル             1849600 -> 1517812  12->4  31
gra/chara/human/c004/e302  character:npc_c004_e302       3  10029,10043 アメルダ          1695412 -> 1363588  12->4  29
gra/chara/human/c004/e303  character:npc_c004_e303       4  10041 姫                  1837872 -> 1506076  12->4  33
gra/chara/human/c003/e006  character:npc_c003_e006       3  10027 ガロン,10028 ベイパー, 2067808 -> 1735864  12->4  62
                                                             10030 ギエラ
                         added 7 files                     12,837,692 -> 10,514,968 B (12.24 -> 10.03 MiB)
```

`meta.chapter` is the **first** chapter that needs the body (shared bodies
also list `meta.ownerChapters`, e.g. `c003/e301` = [1,4], `c004/e301` =
[2,4], `c004/e302` = [3,4]); `meta.ownerIds` carries the exact owner rows.

**Coverage after this pass**: ch1 6/6, ch2 5/6, ch3 6/6, ch4 7/7 (12 distinct
bodies: 4 pre-existing + 7 added + 1 deferred).

**Deferred (budget, not missing art)**:
- `gra/chara/human/c003/e303` (10019 ゲンローワ, ch2): 1,841,604 -> 1,509,816 B, 12->4 clips, 62 joints.
- `gra/chara/monster/m012/e003` (pub03_1 knight `しにがみのきし`, W9 skip): 1,225,792 -> 1,049,432 B, 12->6 clips, 45 joints.
Both stay in `pipeline/out/art/characters/**` and are recorded in
`distribution.json` `ownerBodiesW10.deferred`. Shipping them would add
2.56 MiB (trimmed), taking the add to 12.59 MiB.

**New pack totals** (payload excludes `manifest.json` + `distribution.json`;
the two indexes add 164,180 B more): payload 40,887,991 B (38.99 MiB; 39.15 MiB
with the indexes), manifest 365 entries / 40,559,285 B, cast 15 GLBs /
20,551,852 B (19.60 MiB). Cap values moved with the raised engine payload cap:
pack 30 -> 46 MiB, cast 10 -> 24 MiB (`distribution.json.capBytes`,
`castBudgetBytes`; `validate_pack.py` mirrors them). Existing manifest ids,
paths and byte counts are unchanged; only totals and the appended block moved.

**Engine-sync flag.** The mission baseline is an engine manifest payload of
45.62 MiB against the 46 MiB cap. This pack adds 10.03 MiB to that union, so
the next engine pass must free/replace headroom (or replace the previously
synced model entries rather than union them) before the manifest can be
within 46 MiB; `distribution.json.ownerBodiesW10.addedBytes` is the exact
delta. The engine should add the 7 paths in the table above and drop nothing.

**Re-run (from repo root, project venv only)**:
```bash
.venv/bin/python -I pipeline/pack/survey_w10_bodies.py   # owner->body plan (read-only)
.venv/bin/python -I pipeline/pack/measure_w10_bodies.py  # trimmed size probe -> /tmp only
.venv/bin/python -I pipeline/pack/build_w10_bodies.py    # trim + append (idempotent)
.venv/bin/python -I pipeline/pack/validate_pack.py       # gate: 365/365, 46/24 MiB caps
```
`build_w10_bodies.py` is idempotent: entries already carrying
`meta.ownerIds` count against the same add budget, so a re-run ships nothing
new and keeps `c003/e303` + the knight deferred.

## W11 — chapter 2–4 BGM, deferred bodies, pub03_1 BGP (W11-PACK3)

Status: 2026-12-12. Produced by
`.venv/bin/python -I pipeline/pack/build_w11_pack.py` (idempotent: two
consecutive runs are byte-identical) and gated by
`.venv/bin/python -I pipeline/pack/validate_pack.py` (393/393 entries,
**PASS**, 0 warnings). Everything here is additive: no existing manifest
id/path/byte count was renamed or removed.

### 1. Chapter 2–4 BGM (`audio/chapter_bgm.json`)

Chapters 2/3/4 map to `StageBGMAsset` rows 2/3/4 (`chapters.json` stageId ==
chapter id for 1–4). Each row has 6 BGM roles; **4 resolve**, 2 are `NO_BGM`
(`_TownNightBGM`, `_TownLvMaxNightBGM`). `bgm_5` (`BGM_DQ1_07_doukutu`) was
already shipped for ch1 and is shared as `_FieldNightBGM` by all three rows.
9 distinct cues are new (opus + aac), **20,978,042 B = 20.01 MiB**:

```
stem    cueName                       ch  role                    opus B   aac B
bgm_15  BGM_DQ3_11_night_village      2   _TownDaytimeBGM         1169514  1200885
bgm_23  BGM_DQ4_15_yusyanofurusato    2   _FieldDaytimeBGM       1106669  1131685
bgm_14  BGM_DQ3_10_village             2   _TownLvMaxDaytimeBGM    1540235  1580152
bgm_13  BGM_DQ3_06_night_town          3   _TownDaytimeBGM         526493   540198
bgm_8   BGM_DQ2_06_harukanarutabiji     3   _FieldDaytimeBGM        1049167  1070352
bgm_12  BGM_DQ3_05_machi               3   _TownLvMaxDaytimeBGM     923235   948404
bgm_10  BGM_DQ2_10_rekuiemu             4   _TownDaytimeBGM        1566958  1619040
bgm_20  BGM_DQ3_28_arefugarudonite      4   _FieldDaytimeBGM        540562   559514
bgm_1   BGM_DQ1_02_radatomu             4   _TownLvMaxDaytimeBGM   1930875  1974104
```

`audio/chapter_bgm.json` (`schema: pack/audio-chapter-bgm/1`) is chapter →
role → cue/file (+ `m4a`, `durationMs`, `loop`, `playMode`, `nrw`,
`addedThisWave`, `alsoUsedByChapters`). A `NO_BGM` role keeps `file: null` and
is played as silence, not as a fallback cue. The manifest also carries the map
as table `audio:chapter_bgm`. Pack audio is now **34 cues / 33.74 MB**
(25 previous + 9; each cue is opus + aac).

### 2. Previously deferred bodies (now shipped)

Trimmed with the unchanged `glb_trim.py` rule (cbbm_* core only; joints, skins,
meshes and texture bytes preserved), additive manifest entries:

```
body                                engineId                       ch  bytes in -> out    clips  joints
gra/chara/human/c003/e303/e303      character:npc_c003_e303        2   1841604 -> 1509816   12->4   62
gra/chara/monster/m012/e003/e003    character:monster_m012_e003    1   1225792 -> 1049432   12->6   45
```

Coverage is now complete: **ch1 6/6, ch2 6/6, ch3 6/6, ch4 7/7**, and
`pub03_1` spawns **18/18** monsters (the 815 `しにがみのきし` body exists; 17
were already `m012/e001`). Cast is 17 GLBs / 22.04 MiB (24 MiB budget).
`distribution.json.ownerBodiesW10.deferred` is emptied and the new block
`ownerBodiesW11` records the two assets + full coverage.

### 3. pub03_1 level-scoped BGP set (`bgp/levels/pub03_1.json`)

The header has **36 bgPart instances / 6 distinct keys**. Before W11 the
engine's 54-part payload curated only 4 of the 6 keys (1, 42, 47, 221) →
**21/36 instances**, 15 deterministic fallback boxes. W11 ships the missing
keys:

| key | name | instances | GLB B | WebP textures B |
|---|---|---|---|---|
| 48 | 壊れレンガ | 11 | 15,240 | 77,622 + 21,822 |
| 50 | 壊れ柵 | 4 | 21,948 | 12,198 + 16,196 |

Total **165,026 B**. Coverage becomes **36/36 instances / 6/6 keys, zero
fallback boxes**. Layout mirrors the engine target (`bgp/<key>.glb` +
`bgp/textures/<sha>.webp`); the two GLB copies have `images[].uri` rewritten to
the validated WebP variants (`textures-webp/index.json`, per-file MAE ≤ 2).
`bgp/levels/pub03_1.json` (`schema: pack/bgp-level/1`) records all 6 parts
(in-pack flag, texture closure, instance count), the 36 instance records
(x/y/z/dir/bgPartsId), and before/after coverage so the engine can sync per
level. It is manifested as table `bgp:levels:pub03_1`; both parts are
`bgp:48`/`bgp:50` and the 4 textures are `bgp:texture:<sha>`.

### 4. Totals + gates

```
payload (excl. the two indexes) 64,611,277 B = 61.62 MiB   cap 64 MiB  OK
manifest                        393 entries / 64,282,571 B = 61.30 MiB
cast                            17 GLBs / 23,111,100 B = 22.04 MiB (cap 24)
audio                           34 cues / 33.74 MB
bgp                             7 files / 0.17 MB
```

Cap rationale: the engine's manifest is the lazy catalog, not the boot payload.
The added chapter BGM + bodies + bgp raise the catalog from 46 to **64 MiB**
(`distribution.json.capBytes`, `validate_pack.py`); first-play boot bytes are
unchanged and remain under the old 46 MiB. The engine sync (`sync-real-assets.mjs`)
still declares 58 MiB and must move to 64 MiB in the same pass.

**Engine-sync additions (pack paths / ids):**
- audio: `audio:bgm_1`, `bgm_8`, `bgm_10`, `bgm_12`, `bgm_13`, `bgm_14`,
  `bgm_15`, `bgm_20`, `bgm_23` (+ `_m4a` twins), `audio:chapter_bgm`
  (`audio/chapter_bgm.json`). `bgm_5` is already synced.
- characters: `character:npc_c003_e303`
  (`characters/gra/chara/human/c003/e303/e303.glb`),
  `character:monster_m012_e003`
  (`characters/gra/chara/monster/m012/e003/e003.glb`) → engine targets
  `real/characters/npc_c003_e303.glb`, `real/characters/monster_m012_e003.glb`.
- bgp: `bgp:48`, `bgp:50` (`bgp/48.glb`, `bgp/50.glb` → `real/bgp/`), 4
  `bgp:texture:<sha>` (`bgp/textures/*.webp` → `real/bgp/textures/`),
  `bgp:levels:pub03_1` (`bgp/levels/pub03_1.json`).
- engine cap: `MANIFEST_CAP_MIB` 58 → 64.

**Re-run:**
```bash
.venv/bin/python -I pipeline/pack/build_w11_pack.py   # BGM + bodies + bgp + totals (idempotent)
.venv/bin/python -I pipeline/pack/validate_pack.py    # gate: 393/393, 64/24 MiB, 36/36 bgp
```
