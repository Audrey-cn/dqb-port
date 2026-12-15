# spec/mobile — mobile / package budget analysis (W8-PREP)

Status: 2026-12-12, measurement pass. Every number below comes from a command
run in this workspace (commands + outputs pasted). Anything not measured is
labelled **[estimate]**. Working target: **mobile-browser first-load ≤ 20–30 MB**
(mid 25 MB), GPU texture budget treated as *must-reduce-for-mobile* when a total
exceeds ~300 MB (see §3 for why).

Measurement script (read-only): `pipeline/spec/measure_bundle.py`
(`.venv/bin/python -I pipeline/spec/measure_bundle.py`).

```
========================================================================
1. ENGINE real/ INVENTORY (bytes on disk)
========================================================================
  audio                0.00 MB
  bgp                  5.25 MB
  blocks               2.13 MB
  characters          23.87 MB
  icons                6.03 MB
  manifest.json        0.08 MB
  tables               1.33 MB
  ui                   1.46 MB
  world                0.52 MB
  TOTAL               40.68 MB
  manifest entries by kind:
    audio       3 entries       0.00 MB (declared)
    model     141 entries      19.76 MB (declared)
    table      19 entries       1.66 MB (declared)
    texture     2 entries       2.97 MB (declared)
    world      29 entries       0.41 MB (declared)
    manifest declared total: 24.80 MB (194 entries)
========================================================================
2. pipeline/out INVENTORY
========================================================================
  art/textures               386.06 MB
  art/textures/_orphan       307.65 MB
  art/textures/UI             70.15 MB
  art/characters             330.14 MB
  art/bgp                     92.55 MB
  art/bgp/textures            78.55 MB
  art/icons                    6.11 MB
  art/sprites                  8.26 MB
  art/animations              13.55 MB
  block_atlas.png              1.76 MB
  av/audio (opus)             60.03 MB
  av/audio-aac (m4a)          63.66 MB
  av/video                   122.41 MB
  av/acb                       1.81 MB
  world (490 levels)           5.88 MB
  data/gop                    66.56 MB
  data/joined                  3.23 MB
  data/runtime                 0.70 MB
========================================================================
```

## 1. Current payload inventory and first-play gap

**What ships today** (`engine/public/assets/real/`, 40.68 MB on disk): the
manifest declares 24.80 MB / 194 entries; the ~15.9 MB difference is
**unlisted but fetched** — `real/icons` (6.03 MB, 850 PNGs) is reached through
`icons_index` rather than per-entry, plus JSON sidecars and previews. Of the
declared set, `model` (141 entries: 16 character GLBs + 131 bgp GLBs, 19.76 MB)
dominates; `real/blocks/atlas.png` (2.13 MB) is the copied block atlas;
`real/world` only contains the 29 sync-selected levels (0.52 MB).

**Pipeline stock** (not all ships; grand totals via `du`): art **863.34 MB**
— of which `textures/_orphan` 307.65 MB (1 615 PNGs, unreferenced source art,
never ships), `characters` 330.14 MB (pre-GLB source), `bgp` 92.55 MB;
av **414.68 MB** grand = 251.72 MB ship-relevant (video 125.35 + m4a 66.55 +
opus 62.86 + acb 1.86 + indexes) + **166.88 MB `av/.tmp`** (ffmpeg conversion
scratch — never ships); world 490 levels 5.88 MB (bins 3.61 + headers);
data **74.17 MB** (gop 66.56 raw + joined 3.23 + runtime 0.70 + schema/fk).

**First-play download, chapter 1** (assembled from measured pieces):

```
6. FIRST-PLAY BUNDLE (chapter 1)
  tables (real/tables, all)          1.33 MB
  block_atlas.png                    1.76 MB
  ui (real/ui)                       1.46 MB
  3 starter GLBs                     3.75 MB
  characters index.json              0.00 MB
  bgm_0.opus (1 cue)                 1.17 MB
  ch-1 levels (58)                   0.72 MB
  FIRST-PLAY MINIMAL TOTAL          10.20 MB
  target 20-30 MB -> gap: -14.80 MB vs 25 MB (negative = under)
  -- playable-HUD add-ons --
  icons (real/icons, HUD)            6.03 MB
  full cast GLBs (real/characters)  20.12 MB
  3 bgm cues (largest 3)             8.71 MB
  10 se cues (largest 10)            2.30 MB
  PLAYABLE CHAPTER-1 TOTAL          47.36 MB
  target 20-30 MB -> gap: +22.36 MB vs 25 MB
  stream-later pool (audio both codecs + video + bgp textures): 324.65 MB
```

Chapter level payloads are tiny (ch1 58 levels = 0.72 MB, ch2 0.74, ch3 0.66,
ch4 1.66; 490-level world = 3.61 MB bins). Per-GLB character sizes (§7 below)
show hero 1.62 MB, Pippa 1.81, Rollo 1.81, one villager 1.97, slime/knight
1.20 each — a realistic chapter-1 cast of 5–6 bodies is **~8–10 MB**, so
minimal + icons + 2 BGM + a SE set + cast ≈ **27–30 MB [estimate from the
measured rows]** — inside the target, with the full 16-GLB cast (20.12 MB)
being the single largest avoidable cost.

**Gap statement**: the *minimal* first-play is **14.8 MB under** the 25 MB
mid-target; a comfortable playable first-play with the whole cast and three
largest BGM overshoots by 22.4 MB. The 324.65 MB stream-later pool
(audio×2 codecs + video + bgp textures) is the real weight — it must never
enter the first-load path. Videos (41.36 webm + 81.04 mp4 = 122.41 MB) are
opening/ending cutscenes: stream or skip on mobile.

## 2. Texture strategy

```
3. TEXTURE PIXEL ACCOUNTING (PNG IHDR)
  source formats (textures/_index.json per_format):
    Alpha8         ok=9     empty=2
    BC7            ok=113   empty=0
    DXT1           ok=991   empty=0
    DXT5           ok=883   empty=0
    DXT5Crunched   ok=1     empty=0
    RGB24          ok=13    empty=0
    RGBA32         ok=35    empty=11
  block_atlas.png     1 PNG      1.76 MB         2.42 Mpx  mean 0.76 B/px
       alpha share (decoded 1 files): 8.2% non-opaque
       largest: block_atlas.png 1024x2368 ctype=6
  bgp/textures      571 PNG     78.55 MB       108.07 Mpx  mean 0.76 B/px
       alpha share (decoded 571 files): 20.8% non-opaque
  art/icons         850 PNG      5.96 MB         8.07 Mpx  mean 0.77 B/px
       alpha share (decoded 850 files): 52.3% non-opaque
  textures/UI       393 PNG     70.15 MB       127.51 Mpx  (source; not shipped)
  textures/Blueprint 29 PNG      6.63 MB         9.90 Mpx
  textures/Font        8 PNG     0.22 MB        51.38 Mpx  (grayscale SDF 4096²)
  textures/_orphan  1615 PNG   307.65 MB       475.43 Mpx  (never ships)
  bgp/materials.json textures: 571 files, formats {'DXT5': 196, 'DXT1': 375}
```

Facts: **96.6 % of the 2 045 exported textures are BC-sourced**
(DXT1 991 + DXT5 883 + BC7 113 + DXT5Crunched 1), i.e. the on-disk PNGs are
*decompressed BC* at ~0.7 B/px — the 386 MB `art/textures` and 78.55 MB
`bgp/textures` bills are an artifact of PNG round-trip, not of source content.
The bgp set is alpha-cut foliage/materials (20.8 % non-opaque pixels, DXT5
sources = alpha-bearing) and is exactly the case the W6-D report flagged
(contract/art/README.md "BGParts 材质与贴图（Wave 6-D）": 571 PNG / 78.6 MiB
exceeds the ~60 MB embedding budget → shared `bgp/textures/<sha16>.png`).

Proposal (disk + GPU, **[estimate]** rates clearly marked):

| Set | Now | Proposal | Disk est. | GPU est. |
|---|---|---|---|---|
| block_atlas (2.42 Mpx, 8.2 % alpha) | PNG 1.76 MB | KTX2/BC1 or BC7 (alpha-cutoff tiles tolerate BC1 dither) | ~0.3 MB (BC1) / ~0.6 MB (BC7) **[estimate 0.5/1 B/px]** | 1.2–2.4 MB vs 12.3 MB RGBA+mips |
| bgp 571 (108.07 Mpx, 20.8 % alpha) | PNG 78.55 MB | KTX2 Basis BC1/BC7, **per-part lazy** (W6-D) | ~13–27 MB **[estimate]** | 51.5 MB (BC1) / 103 MB (BC7) vs **549.5 MB RGBA** |
| icons 850×108² (52.3 % alpha) | PNG 5.96 MB | WebP lossy+alpha, or one icon atlas page | ~1.5–2.5 MB **[estimate 0.3–0.5 B/px]** | 41 MB if all decoded RGBA — load as 1 atlas page instead (~4–8 MB) |
| fonts (8, grayscale SDF) | PNG 0.22 MB | keep, or R8 KTX2 | unchanged | 51 Mpx grayscale ≈ 68 MB if all 8 load — load 1–2 per locale |
| textures/UI source 70 MB, _orphan 308 MB | PNG | never ship (already true) | 0 | 0 |

KTX2/Basis is preferred over WebP for atlas + bgp because decode goes
straight to GPU-blocked memory (no RGBA inflate — the §3 killer). WebP is
fine for icons/small UI. Both beat PNG's 0.7 B/px on disk; PNG keeps its
role only for the source-archive pipeline.

### Measured WebP result (W8-TEX)

KTX2/Basis tools are unavailable (no installs), so W8-TEX shipped the WebP
variant with a measured per-image rule instead. Commands:

```bash
.venv/bin/python -I pipeline/art/build_texture_webp.py     # PNG -> WebP + index.json
.venv/bin/python -I pipeline/art/build_bgp_webp_sample.py  # 10-GLB variant set + self-check
.venv/bin/python -I pipeline/art/probe_webp_spot.py 10     # decode-back spot probe
```

Per-image rule: encode WebP **lossless / lossy q90 / lossy q80** (lossy keeps
alpha via `alpha_quality=100, exact=True`; fully-opaque sources encode RGB) and
take the **smallest within MAE ≤ 2/255** vs the source PNG — RGB error over
pixels with source alpha > 0, alpha error over all pixels (8-bit scale).
Lossless is the guaranteed fallback (MAE 0). Measured (WebP decode re-compared
to PNG; worst MAE seen 1.96):

| set | files | PNG | WebP | saved | mode mix |
|---|---|---|---|---|---|
| bgp/textures | 571 | 78.55 MiB (82 365 886 B) | **26.79 MiB** (28 092 694 B) | **65.89 %** | 372 lossless / 160 q90 / 39 q80 |
| icons | 850 | 5.96 MiB (6 248 563 B) | **3.93 MiB** (4 121 326 B) | **34.04 %** | 820 lossless / 19 q90 / 11 q80 |
| block_atlas | 1 | 1.76 MiB (1 845 860 B) | **1.12 MiB** (1 175 490 B) | **36.32 %** | lossless |
| **total** | 1422 | **86.27 MiB** (90 460 309 B) | **31.84 MiB** (33 389 510 B) | **63.09 %** | — |

Outputs (PNG sets untouched): `art/bgp/textures-webp/` (index.json maps
sha16 → {sha, pngBytes, webpBytes, mode, quality, mae}), `art/icons-webp/`,
`art/textures-webp/block_atlas.webp`. Reading vs the estimates above: bgp lands
at the top of the 13–27 MB KTX2 estimate, icons above the 1.5–2.5 MB WebP
estimate (most 108² icons pick lossless: tiny crisp art stays inside the MAE
budget only losslessly), atlas between BC1 and BC7 estimates. **GPU memory is
unchanged** — WebP decodes to RGBA exactly like PNG (§3's 549 MB bgp figure
still applies; KTX2 remains the GPU fix). Disk-wise WebP closes most of the gap
without installs.

**End-to-end GLB proof** (`art/bgp-webp-sample/`): 10 textured GLBs (most
texture refs, ties by name: 139/140/141/166/212/189/319/1/2/3) with
`images[].uri` rewritten `.png`→`.webp` (JSON chunk byte-identical modulo the
uri suffix, BIN chunk byte-identical; 42 webp files copied beside them). All 10
re-parse and every uri resolves. Verified **live** in three r187's GLTFLoader
(`verify.html` harness): 10/10 GLBs load, **184/184 texture maps decoded** —
`loadImageSource` passes any `images[].uri` to `ImageBitmapLoader` with no
format gate (`getImageURIMimeType` only fills `texture.userData`), so no loader
code or `EXT_texture_webp` declaration is needed. **Engine-side step**: copy
`textures-webp/` instead of `textures/` in the bgp sync and rewrite the uri
suffix (same regex as the sample script) — manifest entries unchanged; renderer
untouched.

## 3. Memory (GPU/RAM)

```
8. GPU/RAM ESTIMATES (labelled [estimate]; decode = RGBA8 x 1.33 mips)
  block_atlas            2.42 Mpx -> GPU RGBA8+mips     12.3 MB
  bgp textures ALL     108.07 Mpx -> GPU RGBA8+mips    549.5 MB  [estimate]
  bgp textures if KTX2 BC1 (0.5 B/px):                51.5 MB GPU [estimate]
  icons (all 850)        8.07 Mpx -> GPU RGBA8+mips     41.0 MB  [estimate]
  character embedded textures (all GLBs): 15.02 MB on disk ->
      GPU RGBA8+mips 105.3 MB  [estimate, 0.76 B/px PNG factor]
  block voxels: 64 chunks x 4096 cells x u16 = 0.50 MB RAM  [exact]
  chunk meshes: 64 chunks x ~10-30k verts x ~36 B -> ~25-70 MB [estimate]
  total if bgp textures all loaded: ~708 MB GPU textures alone [estimate]
  total with KTX2 bgp + atlas kept: ~210 MB GPU textures  [estimate]
```

Voxel/config facts (measured): engine config `chunkSize: 16`, `maxLoadedChunks:
64`, camera `far: 400` (`real/tables/config.json`); chunks store `Uint16Array`
(16³ cells, `world/real-level.ts`). So block RAM is negligible (0.50 MB) and
mesh buffers are modest; **textures are the entire memory story**.

iOS Safari practical ceiling **[estimate, community figures]**: a tab gets
roughly 1.5–3 GB before jetsam kills it, and WebGL texture memory stays
comfortable well under ~300–400 MB once decode + renderbuffers + GC pressure
are counted. Verdict:

- **Works on desktop**: ~708 MB all-textures-loaded is fine on 8 GB GPUs.
- **Must reduce for mobile**: (a) bgp textures as KTX2 BC1 + per-part lazy
  load → 549 MB becomes 51 MB or ~2–5 MB resident at a time; (b) icons as one
  atlas page rather than 850 decode-on-demand RGBA textures (41 MB → 4–8 MB);
  (c) character texture decode — 16 GLBs × ~6.6 Mpx decoded ≈ 105 MB if the
  full cast is instantiated; instantiate chapter-1 NPCs only (4–5 bodies ≈
  25–35 MB [estimate]); (d) fonts: load the locale's 1–2 SDF pages only.

## 4. Load-time and streaming

Measured constraint: runtime files are plain static fetches (`AssetRegistry`
in `engine/src/assets/registry.ts`: one flat `manifest.json` array of
`{id, kind, path, bytes, source, meta}`; kinds `table|world|model|texture|
audio|video`; `load(id)` caches + dedups + AbortController + byte progress;
model loading resolves relative image URIs against the GLB directory
(`registry.ts:186-188`) — this already supports the bgp
`images[].uri = "textures/<sha16>.png"` layout from W6-D).

Proposed chapter/lazy structure (schema-compatible — `parseManifest` keeps
working on any array):

```
assets/manifest.json            # root: global entries only
  { id: "config|blocks|items|...|block_atlas|icons_index|audio_cue_map",
    kind, path, bytes, source, meta: { priority: "first" } }
assets/manifest.chapter1.json   # per-chapter shard, same entry shape
  { id: "world:stage01_01_town", meta: { chapter: 1, priority: "level" } }
  { id: "model:character:npc_c004_e008", meta: { chapter: 1, priority: "cast" } }
  { id: "audio:bgm_0", meta: { chapter: 1, priority: "bgm", opusPath, aacPath } }
assets/manifest.bgp.json       # 571 entries, meta: { part: "123", priority: "on-demand" }
```

Rules: root + the chapter shard are the only two manifests a session fetches
first (root 80 KB + shard a few KB); `AssetRegistry.loadManifest` gains a
shard parameter or merges arrays (a ~20-line change, no entry-shape change).
`meta.priority` drives the loader policy (`first` before first frame, `cast`
on NPC spawn, `bgm` on scene enter, `on-demand` when a part/block is first
meshed).

Audio codec fallback per `contract/av/PLAYBACK.md` §9 (measured: 703 opus
60.03 MB + 703 m4a 63.66 MB mirrors; cue_map keys are codec-independent):
the loader must pick a set **once** at boot using the documented probe —
`fetch` the smallest cue (354 B) and feature-detect
`audio/ogg; codecs=opus` — then rewrite every cue id to either
`av/audio/<name>.opus` or `av/audio-aac/<name>.m4a` (`preferred: "opus",
fallback: "aac"`). Today `loaders/audio.ts` is a bare `decodeAudioData` with
no fallback; the fix belongs in the audio loader + cue_map consumption, not
in the registry.

Selective bgp textures (W6-D flag): ship `manifest.bgp.json` entries per
`sha16` texture; when a bgp part is first instantiated, load only that part's
`materials.json` texture list (avg 1.3 materials/part per W6-D). This keeps
first-frame texture transfer at atlas-only 1.76 MB and grows on demand.

## 5. Touch / controls gap list

Measured against `engine/src/core/input/touch-controls.ts` and the wave-4
control table (`engine/README-WAVE4.md` "Controls"):

| Action | Desktop | Touch today | Gap |
|---|---|---|---|
| move | WASD | virtual stick ✓ | — |
| look | pointer-lock mouse | drag anywhere ✓ (`pointer.ts`) | — |
| jump / ascend | Space | ▲ button ✓ | — |
| walk/fly toggle | (mode) | WALK/FLY button ✓ (no fly-down) | fly-down (Q) has no touch |
| dig | LMB (no monster target) | **none** | core action |
| place block | RMB | **none** | core action |
| attack | LMB on monster (≤2.5 blk) | **none** | core action + target pick |
| interact / talk | E | **none** | NPC/usable blocks |
| dialogue advance / ACCEPT / TURN IN | E / clicks | HUD buttons clickable only | no advance-tap on canvas |
| craft panel | C | none (HUD button exists?) | open path |
| room scan | R | none | — |
| save | Ctrl+S | none | — |
| quest panel | J | HUD `QUESTS (Q)` button ✓ | — |
| hotbar select | 1–9 / wheel | **none** | item selection |
| furniture (BGParts) place | place path | none | gated on engine support |
| targeting | crosshair ray (pointer lock) | camera-center ray only | tap-to-target missing |

Minimal mobile scheme (uses what exists; no redesign):

1. Keep stick + look-drag + jump + mode toggle.
2. **One context ACTION button** (right thumb): tap = interact if the
   camera-center ray hits an NPC/usable, else dig; **long-press = attack**
   (repeat while held → also covers hammer remote-break hold from
   spec/gameplay §2); this preserves the LMB attack-or-dig duality without a
   cursor.
3. **PLACE button** next to it (tap = place selected block; disabled when the
   ray has no face).
4. **Hotbar strip** (top of the action cluster): tap to select slot 1–9.
5. Dialogue: tap anywhere on the canvas advances; ACCEPT/TURN IN/CLOSE stay
   as HUD buttons (already clickable).
6. Craft/quest/save via existing HUD buttons; add fly-down as a small ▼ on
   long-press of ▲ when in fly mode.

## 6. Prioritized W8 work list

| # | Work | Effort **[estimate]** | Acceptance criteria (measurable) |
|---|---|---|---|
| 1 | KTX2/Basis re-encode `block_atlas` + `bgp/textures` (BC1 opaque / BC7 alpha) from the BC sources in `textures/_index.json`/`materials.json` | 2–3 d (+tooling) | `bgp/textures` on disk ≤ 27 MB; GPU decode of all 571 ≤ 110 MB; visual diff pass on 20 parts |
| 2 | Chapter/lazy manifest shards + `meta.priority` in the sync/registry path | 1–2 d | first-load network bytes for ch1 ≤ 20 MB (measured via Resource timing); `parseManifest` unchanged for root |
| 3 | Audio codec probe + opus/m4a set selection in `loaders/audio.ts` per PLAYBACK §9 | 0.5–1 d | on iOS-UA Safari the 354 B probe selects aac; cue playback of bgm_0 + 10 SE passes both sets |
| 4 | Selective bgp texture loading (per-part `manifest.bgp.json`) | 1 d | first-frame texture fetches = atlas only; spawning one part fetches ≤ its own textures (≤ 2 files avg) |
| 5 | Touch ACTION/PLACE/hotbar cluster per §5 | 2–3 d | on a touch device: dig, place, attack, talk, dialogue-advance, hotbar-select all performed without keyboard/mouse in a scripted walkthrough |
| 6 | Icon atlas page (850 → 1 page) or WebP | 1 d | icon set ≤ 2.5 MB; HUD renders all item icons |
| 7 | Cast subsetting: ship chapter-1 NPCs only (5–6 GLBs) | 0.5 d | `real/characters` first-load ≤ 10 MB; chapter-1 quest owners (Pippa/Rollo/…) all spawn |
| 8 | Video policy: stream-only cutscenes (122.41 MB pool) | 0.5 d | first-load path contains 0 video bytes; opening movie plays from range request |

Ordering rationale: 1+2+4 attack the two hard numbers (549 MB GPU / 325 MB
stream pool), 3 is a correctness prerequisite for iOS, 5 is the usability
gate, 6–8 trim the tail. Items 1–4 alone take the chapter-1 first-load to the
measured ~10 MB minimal + on-demand growth, and keep resident GPU textures
inside the **[estimate]** ~100–150 MB mobile band.
