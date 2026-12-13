# contract/av — audio & video extracted from CRIWARE containers

Everything here comes from the original Windows build's bundles in
`DRAGON QUEST BUILDERS/DQB_Data/StreamingAssets/aa/StandaloneWindows64/`. The
files end in `.bundle` but are **not** UnityFS: two are CRI AWB stream banks, two
are ACB cue sheets / DSP config, two are CRI USM movies. All audio and video in
the game lives in these files (the nine UnityFS bundles contain no AudioClip).

Consumer: the web runtime (`engine/`), through `pipeline/out/av/manifest.json`.

## 1. Containers found

| file | bytes | magic | what it is |
|---|---|---|---|
| `4605d41bca1da3305ccdf62ab3367abd.bundle` | 114,304,798 | `AFS2` @0 | BGM bank: 60 HCA streams, all stereo 44.1 kHz |
| `dda081ec7a8a9826b5ce7cd47c74dcd2.bundle` | 38,985,312 | `@UTF` @0 | SE/voice ACB cue sheet with an embedded AFS2 bank @80,320: 642 HCA streams (590 mono + 52 stereo; 636 @48 kHz + 6 @44.1 kHz) |
| `2e7037cf70ea354b3138cb73e2970bbb.bundle` | 13,856 | `@UTF` @0 | BGM ACB cue sheet; embeds a **byte-identical** copy of the BGM bank's AFS2 index (ids + offsets) at 13,444 — i.e. the cue sheet for the 60-stream bank |
| `aba8785ad6ca741caa3731bb5873c467.bundle` | 4,800 | `@UTF` @0 | ACB **DSP settings** table (`DspSettingTable`, `BusTable`, …); no cues, no AFS2, no audio — not a media bank |
| `26194812027601c5c59747e41f3a4916.bundle` | 64,259,808 | `CRID` | USM movie, VP9 + ADX 5.1, 1920×1080 @30 fps, 2:19.87 |
| `680c9cb3f68935492ad19b523de31f99.bundle` | 104,643,456 | `CRID` | USM movie, H.264 High + ADX 5.1, 1920×1088 @30 fps, 2:19.86 |

The two movies are alternate encodings of the same source (`movie.na.usm` in
their metadata; SSIM 0.91 between frames at t=60 s, identical audio levels)
[unverified in the hand-off pass].

**Codec answer (hand-off verified):** `26194812.webm` = **VP9 (profile 0) in
WebM** + Opus; `680c9cb3.mp4` = **H.264 (High, avc1) in MP4 — not VP9** +
AAC-LC. Confirmed by ffmpeg 9.0 banners on the delivered files and (for the VP9
profile) by parsing the first frame header of the source IVF
(frame_marker=0b10, profile bits 0,0).

## 2. Formats, as found (verified byte-level, see `inspect_containers.py`)

### AFS2 / AWB index
Header (`version=2`), **little-endian** in this build (the classic CRI spec is
big-endian):

```
0x00 "AFS2"
0x04 u8 version=2, u8 offset_size=4, u8 id_size=2, u8 subkey=0
0x08 u32 stream_count        (LE; 3c 00 00 00 = 60)
0x0c u16 alignment=32, u16 reserved=0
0x10 id table     (count × u16)
...  offset table (count+1 × u32, absolute from the AFS2 magic)
```

`parse_afs2()` tries both byte orders and keeps the one whose offsets point at
HCA magics; the LE reading wins and is unambiguous (BE count would be 1×10⁹).

### Stream layout inside the banks
Each stream region starts at the stored offset with **0..31 zero pad bytes**,
then an aligned `HCA\0` magic; the HCA payload runs exactly to the next stored
offset (last entry = end of the block). Validation: for all 702 streams
`header_size + frame_count × block_size == len(payload)` (0 mismatches).
The SE bank has 15,764 bytes after the last indexed stream (purpose unknown,
not referenced by the index; not decoded).

### HCA headers
HCA **3.0** (`0x0300`), header size 96, chunks with a 4-byte ASCII tag and
implicit payload sizes (no length field): `fmt`, `comp`, `ciph`, `pad`.

| stream | channels | rate | frames | block size | `ciph` |
|---|---|---|---|---|---|
| BGM #0 | 2 | 44100 | 4361 | 682 | **0 = no key** |
| SE #0 | 1 | 48000 | 56 | 341 | **0 = no key** |

Every stream in both banks reports `ciph=0`; every one decoded without a key.
`comm` chunks are absent, so the HCA headers carry no loop points; loop flags
live in the ACB (see §7).

### USM
`CRID` header → `@UTF` metadata → sections at 0x800. Sections are
`tag(4) + u32be size`; size counts the bytes after the 8-byte prefix. Each
chunk has a 0x18-byte header (`payload_offset`, padding, stream index,
payload type, time, rate), payload at `+0x18`, padding at the end.

* 2619…: `@SFV` 4199, `@SFA` 13117, **no `@ALP` (alpha), no `@SBT` (subtitles)**
* 680c…: `@SFV` 4200, `@SFA` 4197, **no `@ALP`, no `@SBT`**

The VP9 file is an **IVF stream carried in chunks**: one `DKIF` chunk holds the
32-byte IVF header plus frame 0; every following `@SFV` payload is one IVF frame
record (`u32le size, u64le timestamp, data`). ffmpeg's USM demuxer drops the
DKIF/keyframe chunk, so its VP9 decoder sees inter frames with no reference and
fails. Reassembling the IVF restores a standard VP9 bitstream (profile cached as
"2" by the demuxer was a misparse; the decoded stream is profile 0, 8-bit
`yuv420p`).

## 3. Tools (nothing installed, all pre-existing)

* Python 3.14.7 (`.venv`); `pipeline/av/cri_parse.py` reads the indexes/headers.
* ffmpeg 9.0 (static arm64, from `imageio_ffmpeg`), with `libopus`, `libvpx`,
  `aac`, native `hca` decoder/demuxer and `usm` demuxer.

## 4. Outputs

| kind | count | location | format | rate |
|---|---|---|---|---|
| BGM | 60 | `av/audio/bgm_<id>.opus` | Ogg Opus, constrained VBR | 96 kbps |
| SE/voice | 642 | `av/audio/se_<id>.opus` | Ogg Opus, constrained VBR | 64 kbps |
| movie (VP9) | 1 | `av/video/26194812.webm` | WebM: VP9 copy + Opus 5.1 192k | 43.4 MB, 2:19.87 |
| movie (H.264) | 1 | `av/video/680c9cb3.mp4` | MP4: H.264 copy + AAC 5.1 192k | 85.0 MB, 2:19.86 |

`.opus` files are 48 kHz in the container (Opus is always 48 kHz internally;
source was 44.1 kHz BGM / 48 kHz SE). `_index.json` sits next to each set with
per-stream provenance, and `manifest.json` is the runtime contract.

Realized bitrates after constrained VBR: BGM ≈ 97.0 kbps average (64:51 total),
SE ≈ 64.5 kbps average (31:57 total). A single-pass mux of USM video + ADX into
MP4 produced a silent 0.04 s audio track (timestamp clash), so the H.264 movie's
soundtrack is encoded to an AAC sidecar first and muxed in a second pass with
`-c:v copy -c:a copy`; the VP9/WebM path muxes video-from-IVF plus audio-from-USM
in one pass without issues.

## 5. Manifest contract

`pipeline/out/av/manifest.json` is a JSON **array**; `path` is relative to
`pipeline/out/`:

```json
{ "id": "bgm_0", "kind": "audio", "path": "av/audio/bgm_0.opus", "bytes": 1226580,
  "source": { "container": "4605d41bca1da3305ccdf62ab3367abd.bundle",
              "cue": 0, "bank": "bgm", "streamIndex": 0 },
  "meta": { "durationMs": 101262, "codec": "opus", "container": "ogg",
            "sampleRate": 44100, "channels": 2, "loopStart": null, "loopEnd": null,
            "cueName": null, "sha256": "fbf7b5c2…", "verified": true,
            "decodedDurationMs": 101270 } }
```

Video entries use `source: {container, cue: null}` and meta with
`width/height/fps/frameCount/codec/pixFmt/audioCodec/audioChannels/strategy/
alphaPlane/subtitles`. `id` is `bgm_<cue>`, `se_<cue>`, `video_<first 8 hex of
the container name>`.

> **Contract mismatch to resolve with the runtime**: `engine/src/assets/types.ts`
> declares `ManifestEntry.source: string` (provenance), while this manifest
> (per the AV brief) uses `source` as an object `{container, cue}`. Either the
> registry should accept both (e.g. a union / a `provenance` alias), or the AV
> manifest needs a small remap. Entries are otherwise `{id, kind, path, bytes,
> meta}` exactly as the registry expects.

## 6. Verification

For every output: full decode to null plus a fresh `ffmpeg -i` duration probe.
704/704 files decode with rc=0 and no decoder messages; see `verify_and_manifest.py`.

| item | value |
|---|---|
| audio streams found / converted / failed | 702 / 702 / 0 (60 BGM + 642 SE) |
| videos found / converted / failed | 2 / 2 / 0 |
| manifest entries | 704 |
| decode failures | 0 |
| residue (found − converted − failed) | 0 |

Independent hand-off re-verification (`verify_handoff.py`, 2026-12-12): 702
`.opus` on disk = 702 manifest audio entries = 702 `_index.json` streams;
ids unique, every file present, byte sizes agree. Seeded random decode sample
(seed 20261212) and both videos, decode-to-null rc=0:

| file | bytes | duration |
|---|---|---|
| `se_293.opus` | 34,612 | 4.210 s |
| `se_324.opus` | 32,899 | 4.020 s |
| `se_306.opus` | 18,524 | 2.250 s |
| `26194812.webm` | 43,373,008 | 2:19.870 |
| `680c9cb3.mp4` | 84,977,347 | 2:19.860 |

The two tiny ACBs contributed **0 cues** (`probe_acb.py`): manifest
`source.containers` = 642× `dda081ec…` + 60× `4605d41b…` + 2× movie bundles;
neither `2e7037cf…` nor `aba8785ad6…` appears.

### Fixes applied during hand-off verification

`pipeline/av/fix_video_meta.py` (idempotent; before→after receipt printed):

1. `video_680c9cb3` `audioCodec`: `pcm_s16le` → **`aac`** in
   `video/_index.json`, and null → `aac` in `manifest.json` — the delivered MP4
   carries AAC-LC 5.1 48 kHz 189 kb/s; `pcm_s16le` was the USM demuxer's
   intermediate view.
2. `video_680c9cb3` `pixFmt`: null → **`yuv420p`** (both files).
3. `video_26194812` `sourceProfile`: `Profile 2` → **`Profile 0`** in
   `video/_index.json`, and `sourceProfile` added to both videos' manifest meta
   (`Profile 0` / `High`).
4. `extract_video.probe()` regexes fixed (AAC lines such as `aac (LC) (mp4a …)`,
   double-paren pixFmt) so a regeneration reproduces the corrected fields.

## 7. Not converted / not determined

* **Cue names**: the ACBs contain `CueNameTable`s (62 BGM-side names — 30 BGM,
  12 ME, `NO_BGM`, 19 PSG variants — and hundreds of `se_*` names), but the
  cue → waveform → AWB stream mapping lives in the ACB's nested `WaveformTable` /
  `StreamAwbTocWork`, which needs a full CRI ACB (UTF table) parser. The name
  count does not match the stream count (62 names vs 60 streams), so ordering
  cannot be used as a shortcut. `cueName` is therefore `null` everywhere
  (unknown stays unknown) and ids are the AWB stream ids.
* **Loop points**: no `comm` chunk in any HCA header → no loop information at
  this layer. The ACB (`LoopFlag` column) would be the source once §7.1 is
  parsed.
* **PSG variants** (`PSG_*` cues): named in the BGM ACB but not separable into
  bank streams without the same parser.
* **SE trailing region**: 15,764 bytes after the last indexed SE stream.
* **iOS Safari audio risk [unverified]**: Ogg Opus is not decodable by Safari's
  `decodeAudioData` (Chrome/Firefox/Edge are fine). The engine's `loaders/audio.ts`
  uses `decodeAudioData`. If mobile Safari must be supported, generate an AAC
  `.m4a` fallback set or wrap Opus in WebM/CAF; not produced here because the
  brief fixed Ogg Opus. This was not browser-tested in this session.

## 8. Reproduction

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/av/probe_feasibility.py        # AFS2/HCA + decode proof
.venv/bin/python -I pipeline/av/inspect_containers.py       # full container inventory
.venv/bin/python -I pipeline/av/probe_acb.py                # tiny-ACB identity + cue check
.venv/bin/python -I pipeline/av/extract_audio.py            # 702 Ogg Opus (~67 MB)
.venv/bin/python -I pipeline/av/extract_video.py            # 2 movies (~128 MB)
.venv/bin/python -I pipeline/av/verify_and_manifest.py      # decode-check + manifest
.venv/bin/python -I pipeline/av/verify_handoff.py           # independent re-verify
.venv/bin/python -I pipeline/av/fix_video_meta.py           # metadata corrections (idempotent)
```

`extract_audio.py --index-only` rebuilds `_index.json` from existing `.opus`
files without calling ffmpeg. Scripts read the game folder but never write to
it; outputs land under the git-ignored `pipeline/out/`.

## 9. Cue map — which sound plays when (added 2026-12-12, wave 6)

The gap left open in §7 ("Cue names: … needs a full CRI ACB parser") is now
closed. Deliverables: `pipeline/out/av/cue_map.json` (data),
`contract/av/PLAYBACK.md` (runtime spec), ACB table dumps in
`pipeline/out/av/acb/`, decompiled evidence in `pipeline/out/spec/audio/ghidra/`.

### 9.1 The bridge: game table id → CRI cue

`BGMAsset/MEAsset/SEAsset._FileName` values **are** ACB cue names verbatim, and
they are the runtime RecordIDs:

* `BOX.SoundController$$GetBGMResourcePath` RVA 0x521F60 /
  `GetPSGResourcePath` 0x522590 / `GetMEResourceFileName` 0x5223F0 /
  `GetSEResourceFileName` 0x522660 each return `asset row + 0x58` = `_FileName`;
  `SoundController.Implement$$PlayBGM/PlaySE/PlayME` (0x519910 / 0x51A250 /
  0x519E10) hand that string to `BOX.DQB1.SoundManager.Play`.
* `BOX.SoundManager$$loadQues` (0x8254C0) + `SoundQueData$$CreateAllQues`
  (0x8286F0): `CriAtomExAcb.GetCueInfoList` → `SoundQueData{CueName, CueID}`,
  `m_Ques`/`m_Sounds` keyed by `CueName`. PSG toggle
  (`SetPSGSoundEnable`, PlayBGM +0x8c flag) switches `_FileName` ↔
  `_PSGFileName` (19 PSG chip arrangements live in the BGM cue sheet).

### 9.2 ACB internals (full @UTF parser: `pipeline/av/utf_parse.py`)

`Cue → Sequence[ReferenceIndex] → Track → TrackEvent (command
07 d0 04 00 02 00 <u16le synth> 00 00) → Synth.ReferenceItems (type 1 =
waveform row) → Waveform → StreamAwbId (BGM, streaming) / MemoryAwbId (SE,
memory) → AFS2 stream index → av/audio/{bgm,se}_<n>.opus`.

* BGM sheet `2e7037cf…`: 62 cues (29 BGM + 19 PSG + 12 ME + `NO_BGM`) → 60
  waves, one per bank stream, exactly once; `NO_BGM` resolves to **no wave**
  (silence sentinel).
* SE sheet `dda081ec…`: 696 cues → 642 waves; 691/696 cues' wave counts match
  the ACB's own `NumRelatedWaveforms` (5 two-wave cues are layered, see
  PLAYBACK §7). Variant children (`*_order0/1`, `*_rand0..3`) are first-class
  cues.
* Loop data: `Waveform.LoopFlag=2` + `WaveformExtensionData{LoopStart,LoopEnd}`
  (samples; LoopEnd == NumSamples in every row) = loop region; `LoopFlag=1` =
  no wave loop points (all ME + Overture + Finale).
* Validation: 742/742 resolved waves — HCA `NumSamples/Rate` matches manifest
  `durationMs` within 131 ms (Opus encode slop); ME durations 1.7–21.3 s, BGM
  34–317 s, PSG 18–121 s (NES-length loops), `se_kettei` = 0.17 s.

### 9.3 Coverage (`cue_map.json`, 685 table entries + 758 cueByName)

| kind | table rows | with file | silence |
|------|-----------|-----------|---------|
| bgm  | 30 | 29 | 1 (`NO_BGM`) |
| me   | 12 | 12 | 0 |
| se   | 505 | 505 | 0 |
| voice | 24 | 24 | 0 |
| footstep | 114 | 114 | 0 |

33 `SEAsset` rows have no ACB cue (`unlinked`; cut content — `se_craft_complete`,
`se_voice_bless/receive/joy/trouble/sleep_*`, `se_bg_gaya_*`, `se_ev_boss`,
…); the original's `m_Sounds` lookup would no-op on them.

Game-side "when": `StageBGMAsset` (13 rows → BGM ids for town/field ×
day/night × lvmax; `TownNightBGM=26`=`NO_BGM`) and `SoundFadeoutTimeAsset`
(8 fade profiles: area 2 s/0.2 s, time-zone 6 s/4 s, ME pre/post 0.5 s/0.2 s,
battle 0.5 s/0.2 s, tategoto 2 s/1 s, instant 0) are in the cue map as
`stageBgmBindings` / `fadeProfiles`. Footsteps: `FootstepsAsset` (13 materials)
→ six SE ids each (walk / land / barefoot×2 / baby×2) → `se_fs_*` cues with
2–4 step variants.

### 9.4 Videos identified

Both USM-derived files are the **opening movie**: `OpeningMovieSequence`
(dump.cs:46389) has `MOVIE_FILE_PATH = "movie.na.usm"`, `MOVIE_FPS = 30`,
played by `MoviePlayer`+`CriManaMovieMaterial` at first boot/title, skippable.
No other `.usm` reference exists in the binary; CutSceneAsset/EventScene* are
in-engine command scripts (no video). Port should use `av/video/680c9cb3.mp4`
(H.264+AAC, Safari-safe); `26194812.webm` (VP9+Opus) is the smaller alternative.

### 9.5 Re-run (wave 6 additions)

```sh
.venv/bin/python -I pipeline/av/acb_dump.py       # ACB @UTF tables -> out/av/acb/*.json
.venv/bin/python -I pipeline/av/cue_resolve.py    # cue chain walk + semantic checks
.venv/bin/python -I pipeline/av/build_cue_map.py  # -> out/av/cue_map.json + coverage
```

Other wave-6 scripts (`cue_inspect.py`, `cue_chain.py`, `cue_refitems.py`,
`cue_tracks.py`, `track_walk.py`, `dbg_*.py`) are the step-by-step evidence for
§9.2 and are safe to re-run.

## 10. Cue-map correction (wave 6-B) — authoritative numbers

Addendum to §9. A parser bug in the TrackEvent walk made §9's SE numbers wrong;
this section replaces the affected figures. Where §9 and §10 disagree, **§10
wins**.

### 10.1 The bug and the fix

The TrackEvent `Command` blob is 10 bytes,
`07 d0 04 00 02 <u16be synth> 00 00 00` — the Synth row index is **big-endian at
bytes `[5:7]`**. §9/the first parser read `[6:8]` little-endian, which drops the
high byte and wraps every synth ≥256 into 0..255. The SE sheet has 781 synths /
642 waves, so **440 of 696 SE cues were silently mis-bound** (only 256/642
streams reachable; `*_loop` correlation was 12/25). Fixed in
`pipeline/av/cue_resolve.py`; `pipeline/av/acb_parse.py` is the standalone parser
and asserts the ACB geometry on every run.

### 10.2 Corrected validation (receipts: `cue_resolve.py`, `validate_cue_map.py`)

| claim | corrected value |
|---|---|
| wave refs matching manifest duration | **841/841** (61 BGM + 780 SE), within 134 ms |
| ACB-reachable streams | **60/60 BGM, 642/642 SE** (was 256/642) |
| SE cues matching `NumRelatedWaveforms` | **692/696** (4 exceptions are layered same-wave pairs) |
| `*_loop`/`*_lp` cues carrying `LoopFlag=2` | **24/25** (was 12/25) |
| `se_kettei` spot check | stream **345**, `se_345.opus`, **427 ms**, mono |
| `BGM_DQ4_10_machi` spot check | stream 21, `bgm_21.opus`, **97.6 s**, **stereo**, loop=true |

The one SE cue with a non-waveform reference item is `se_mimic_dead` (2nd track =
type-7 noise/silence generator, not counted in `NumRelatedWaveforms`); it
correctly resolves to its single waveform.

### 10.3 Corrected per-table coverage (`cue_map.json`, 685 entries, 758 cues)

| table | entries | resolved to file | unresolved |
|---|---|---|---|
| `BGMAsset` | 30 | 29 | 1 (`NO_BGM` = silence sentinel) |
| `MEAsset` | 12 | 12 | 0 |
| `SEAsset` | 565 | 565 | 0 |
| `FootstepsAsset` (6 roles × 13 materials) | 78 | 78 | 0 |

Plus 33 `SEAsset` rows with no ACB cue (`unlinked`) and 758 `cueByName` records.
`StageBGMAsset`: **78/78** bindings resolve to real `BGMAsset` rows — 56 to files,
16 to `NO_BGM`, 6 unset (`bgmId=0`), 0 bad. `SoundFadeoutTimeAsset`: 8 profiles.

### 10.4 Re-run

```sh
.venv/bin/python -I pipeline/av/acb_parse.py          # parse + validate ACB geometry
.venv/bin/python -I pipeline/av/acb_dump.py           # nested tables -> out/av/acb/
.venv/bin/python -I pipeline/av/cue_resolve.py        # corrected chain walk
.venv/bin/python -I pipeline/av/build_cue_map.py      # -> out/av/cue_map.json
.venv/bin/python -I pipeline/av/validate_cue_map.py   # coverage + spot checks (exit 1 on fail)
```

Runtime consumption is specified in `contract/av/PLAYBACK.md` §2 (schema) and
§3–§5 (preload/decode, BGM/SE/ME mixing, footsteps).

## 11. Chapter 2–4 BGM map (W11-PACK3)

`pipeline/out/pack/ch1/audio/chapter_bgm.json` (`schema:
pack/audio-chapter-bgm/1`) closes the "chapters 2–4 boot silent" stub. Source:
`pipeline/out/av/cue_map.json.stageBgmBindings` rows 2/3/4; `chapters.json`
sets `stageId == chapter id` for chapters 1–4, so the mapping is direct and
needs no level-name heuristics.

Shape:

```
{
  "chapters": {
    "2": {"stageRow": 2, "rowName": "＊＊＊編", "roles": {
      "_TownDaytimeBGM":      {"cueName": "BGM_DQ3_11_night_village",
                               "bgmId": 22, "file": "audio/bgm_15.opus",
                               "m4a": "audio/bgm_15.m4a", "durationMs": 96409,
                               "loop": true, "playMode": "single", "nrw": 1,
                               "status": "resolved", "inPack": true,
                               "addedThisWave": true, "alsoUsedByChapters": [2]},
      "_FieldNightBGM":       {"cueName": "BGM_DQ1_07_doukutu",
                               "file": "audio/bgm_5.opus", "alsoUsedByChapters": [1,2,3,4]},
      "_TownNightBGM":        {"cueName": "NO_BGM", "file": null, "status": "NO_BGM"},
      ...
    }}, "3": {...}, "4": {...}
  },
  "cues": {"bgm_15": {"file": "audio/bgm_15.opus", "m4a": "...", "chapters": [2]}, ...},
  "added": {"cues": 9, "bytes": 20978042, "list": ["bgm_1", ...]},
  "sharedWithCh1": ["bgm_21","bgm_22","bgm_3","bgm_5"]
}
```

Rules for the engine:
- Resolve a chapter's BGM by `chapter_bgm.chapters[str(chapter)].roles[role]`;
  play `file` (opus) or `m4a` on Safari. `file: null` + `status: "NO_BGM"`
  means **silence**, not a fallback/other cue.
- `bgm_5` is shared with ch1 and is not duplicated; only 9 new stems were
  copied (opus + aac, 20,978,042 B / 20.01 MiB).
- Chapter rows 2–4 each resolve 4/6 roles; `_TownNightBGM` and
  `_TownLvMaxNightBGM` are intentionally `NO_BGM` in the source table.
- Pack audio is now 34 cues x 2 codecs; manifest ids are `audio:bgm_N` and
  `audio:bgm_N_m4a`, plus table `audio:chapter_bgm`.

Verification: `pipeline/pack/build_w11_pack.py` emits the map; the pack gate
`pipeline/pack/validate_pack.py` checks ch2/3/4 = 4/4 resolved roles, all files
present, and the 13 BGM manifest cues (4 ch1 + 9 new).
