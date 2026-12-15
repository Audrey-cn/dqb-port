# dqb-engine — Wave 8: curated chapter pack, 44 MiB first play, parallel boot

Wave 8 replaces the engine's ad-hoc 105 MiB asset sync with the verified
`pipeline/out/pack/ch1/` pack (W8-PACK: 28.95 MiB, 7/7 validation PASS) plus a
short, explicit list of non-chapter-1 essentials. The manifest payload drops
**105.44 → 44.25 MiB** (referenced on disk **44.63 MiB**), and the boot path
loads the cast and BGParts through one bounded queue (6 in flight) instead of
one asset at a time.

```
cd engine
node scripts/sync-real-assets.mjs        # pack/ch1 -> real/, + start levels/BGP/audio index
node scripts/verify-wave8-assets.mjs     # QA: files/bytes/audio/bgp/levels/budget
npm run check                            # tsc --noEmit clean
npm run test                             # 28 files / 217 tests
npm run build                            # 1 117.55 kB raw, 308.80 kB gzip (dist real 44.86 MiB)
npm run preview                          # http://localhost:4173
```

## 1. What ships now

`real/manifest.json`: **559 entries / 46 399 216 B = 44.25 MiB**.

| category | entries | bytes | MiB | source |
|---|---:|---:|---:|---|
| bgp-textures | 113 | 14 423 890 | 13.76 | BGP GLB image closure (boot levels) |
| audio | 52 | 12 755 797 | 12.16 | pack 25 cues × opus+aac + se_148 probe |
| model | 8 | 10 036 884 | 9.57 | pack animation-trimmed cast |
| table | 27 | 3 309 658 | 3.16 | 15 engine tables + runtime trio + derived |
| texture | 1 | 1 845 860 | 1.76 | pack block atlas |
| bgp-models | 54 | 1 391 712 | 1.33 | boot-level parts (54/378) |
| ui-sprites | 93 | 1 272 250 | 1.21 | pack HUD sprites |
| icons | 127 | 920 130 | 0.88 | pack ch1 icon subset |
| world | 84 | 480 419 | 0.46 | 58 ch1 + 5 start/QA + 22 island stamps |

World coverage: all 58 chapter-1 levels from the pack, the chapter 2–4 +
free-craft start levels (`stage02_01_startpoint`, `stage03_01_startpoint`,
`stage04_01_startpoint`, `freecraft_02_house`), `stage01_01_refugees01` (Pippa
QA), and every island landmark stamp in `dioramas.json`.

Cast is the pack's 8 trimmed bodies under the existing ids (`character:hero_c001`,
`monster_m001`, `monster_m012_e001`, `npc_c003_e008/e010/e204/e302`,
`npc_c004_e008`). The four chapter-1 quest owners therefore resolve to real
bodies; `c003/e998` keeps the documented `e008` fallback.

Audio is the pack's 25 cues in both codecs (opus + `.m4a` mirror) plus the 354 B
`se_148` codec probe. `audio/index.json` lists exactly those 26 streams; a cue
map stream that is not shipped is reported as `missingStreams` and the BGM stays
silent (never a boot error).

## 2. Pack pipeline

`.venv/bin/python -I pipeline/pack/build_ch1.py` → `pipeline/out/pack/ch1/`
(validator: `.../validate_pack.py`). Pack entries already use the engine
manifest shape; `meta.enginePath` gives the engine target, and the cast/audio
ids match the engine's. `sync-real-assets.mjs` now:

1. copies every pack table (remapping `table:runtime:*` → `quests_all`,
   `stages_all`, `content_index`; `ui:*` → `ui_layout`/`ui_manifest`), the atlas
   PNG, 127 icons, 93 HUD sprites, 58 levels and the 8 trimmed GLBs;
2. copies both audio codecs per cue and rewrites `real/audio/index.json`;
3. derives the engine-only tables the pack does not emit — `chapters.json`,
   `world/index.json`, `audio_cue_map`, `icons/index.json` (paths rewritten from
   `art/icons/` to `real/icons/`);
4. adds the 5 non-pack levels and 22 island stamps;
5. curates BGParts to the 54 parts referenced by the boot levels (+ door 69 /
   torch 78) and copies their 113 transitive PNGs.

Everything the pack provides comes from the pack; no pipeline character/audio/
icon source is copied where the pack has the same asset.

## 3. Where the 105 MiB went

| removed / reduced | before | after | saved |
|---|---:|---:|---:|
| audio streams (all BGM/SE/ME, dual codec) | 34.20 MiB / 178 entries | 12.16 MiB / 52 | −22.04 |
| cast bodies (13 untrimmed → 8 trimmed) | 15.24 MiB | 9.57 | −5.67 |
| BGP GLBs (146 → 54 parts) | 5.75 MiB | 1.33 | −4.42 |
| BGP textures (289 → 113 PNG) | ~38.3 MiB | 13.76 | −24.5 |
| item icons (851 PNG → 127) | 7.8 MiB | 0.88 | −6.9 |
| raw atlas table (`block_atlas_data`) | 0.37 MiB | — | −0.37 |

Net manifest/sync payload 105.44 → **44.63 MiB referenced** (−60.8 MiB).
On disk `public/assets/real/` is 165.81 MiB because un-referenced leftovers from
earlier waves must not be deleted (121.18 MiB, not loaded). The build now prunes
**dist** to the manifest: `dist/assets/real` is **44.86 MiB logical** instead of
209 MiB (vite `ship-only-curated-real-assets`; source files untouched).

## 4. Parallel boot (measured)

New `src/core/concurrency.ts` (`createTaskQueue` / `mapConcurrent`): one 6-slot
queue is shared by `Cast.spawn` and `BgPartRenderer.renderMarkers`, which now run
together in `PlaySession.spawnWorld`; the audio tables start right after the
manifest. A body/part whose GLB is not shipped is skipped or rendered as a
fallback box with a warning instead of aborting the spawn.

Same method before/after: `npm run preview` on a fresh origin + browser tab,
wall-clock from navigation to the loading overlay hiding (100 ms polling).

| | before (W7 sync) | after (W8 pack) |
|---|---:|---:|
| first-load (chapter 1) | **713 ms** | **481 ms** |
| bytes fetched | 11.52 MB / 94 resources | 8.58 MB / 97 resources |

The 9 s frozen-percentage stall in the report was not reproducible on this
machine/browser (both runs warm-GPU, locally served); the measured change is the
byte/decode reduction plus overlapping cast+BGP loads. `[unverified]` on slower
disk/network the gain is larger because the heavy GLB/texture fetches now overlap.

Interactive checks: `?chapter=1` level `stage01_01_tutorial01`, 44 quests,
endQuest 204; `?chapter=2/3/4` start levels with 38/43/21 quests; `?chapter=5`
freecraft; `?world=real&level=stage01_01_refugees01` shows **Pippa** (actor 28);
`?demo=character`, `?ui=plain`, fixture world all boot. Chapter-1 BGP: 143/143
instances, 16 keys, 0 missing; textures render (screenshot). Audio unlocks on
first click, BGM `BGM_DQ4_11_machi_yoru`, 0 missing streams. Island idle 100 ms
frame diff **0.10%** (wave-6e script).

## 5. Still streams later (not in the first play)

- remaining BGP GLBs/textures for furniture not placed by the boot levels
  (~68 MB of the 82.4 MB exported texture set);
- full cast extras: remaining ch1 header bodies + all ch2–4 casts (13.3 MB);
- remaining audio (other BGM/SE/ME cues, dual codec: 60 + 64 MB archives);
- video/opening-ending cutscenes (122–128 MB, stream only);
- ch2–4/free-craft full level sets (2.4 MB; only start levels ship now);
- full icon set (the remaining ~724 PNGs, ~6.9 MB).

Chapter 2–4 BGM is one of those later streams: the pack carries the chapter-1
binding row only, so those worlds boot and play silently (`missingStreams`).

## 6. QA

```
node scripts/verify-wave8-assets.mjs   # -> QA PASSED
  manifest: 559 entries, 44.25 MiB
  audio: 26 cues, probe se_148.opus, 12.16 MiB
  bgp: 54 parts, 113 textures, 119 GLB image refs
  levels: 28 required, 84 shipped
```

Checks: every manifest path exists byte-accurately; both codecs of every indexed
cue exist; every GLB image URI resolves under `real/bgp`; all chapter start
levels + Pippa + island stamps have world entries; payload ≤45 MiB. `bgparts`/
`art`/`bgp-textures` tests assert each shipped part has a GLB and manifest
entry; `room-door` uses the real `freecraft_02_house` header; `icons` resolves
`real/icons/*.png`.

Browser QA list: the URLs in §4 plus `?world=island&stage=1` frame diff. For
optional pack levels (`stage01_01_town`), 3 bgp records fall back to boxes and 3
later-chapter actors are skipped — logged, never fatal.

## 7. Deviations (honest)

1. **BGParts are curated to 54**, not the 146-part wave-6 catalogue: only
   levels the engine boots need real models. Unplaced furniture streams later;
   placing it before its GLB arrives renders the deterministic fallback box.
2. **Four test thresholds changed** (bgparts/art/bgp-textures `>100` → `>50`,
   audio `>150` → `>=20`) because the pack intentionally ships 54 parts and 26
   streams. Test count is unchanged (28 files / 217 tests).
3. **Chapter 2–4 BGM is silent** (pack ships binding row 1 only); audio unlock
   and BGM playback are verified on chapter 1.
4. A few pack ch1 levels reference bodies/parts outside the boot set
   (`c003/e001`, `c003/e006`, `c004/e002`, unplaced furniture); those URLs boot
   with skipped actors / fallback boxes. The four chapter URLs and the Pippa URL
   are fully real.
5. `public/assets/real/real/` (created by an early path bug during this work)
   and the old sync leftovers remain on disk, un-referenced and excluded from
   dist. Nothing was deleted.
6. The report's ~9 s first load was not reproducible here; the measured baseline
   was 713 ms. If your environment still shows seconds of stall, measure with
   the same fresh-origin preview method.
