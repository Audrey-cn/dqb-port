# contract/av/PLAYBACK — runtime audio & video playback spec

Status: implementable spec for `engine/` (TypeScript + WebAudio), derived from the
original build's CRIWARE wiring. Companion data: `pipeline/out/av/cue_map.json`
(what plays when) and `pipeline/out/av/manifest.json` (files). Provenance claims
cite Ghidra output in `pipeline/out/spec/audio/ghidra/` and ACB dumps in
`pipeline/out/av/acb/`.

## 1. How the original game wires sound (evidence)

The whole path is data-driven by **string cue names**:

1. GOP tables store names: `BGMAsset._FileName`/`_PSGFileName`, `MEAsset._FileName`,
   `SEAsset._FileName` (all values are ACB cue names verbatim).
2. `BOX.SoundController$$GetBGMResourcePath` (RVA 0x521F60), `GetPSGResourcePath`
   (0x522590), `GetMEResourceFileName` (0x5223F0), `GetSEResourceFileName`
   (0x522660) return `asset row + 0x58` = `_FileName`.
   `SoundController.Implement$$PlayBGM/PlaySE/PlayME` (0x519910 / 0x51A250 /
   0x519E10) pass that string to `BOX.DQB1.SoundManager.Play`.
3. `BOX.SoundManager$$loadQues` (0x8254C0) + `SoundQueData$$CreateAllQues`
   (0x8286F0) call `CriAtomExAcb.GetCueInfoList` per cue sheet and build
   `m_Sounds[cueName] -> {CueName, CueID}` — **the ACB cue name is the RecordID**.
4. ACB chain to audio data
   (`Cue -> Sequence[ReferenceIndex] -> Track -> TrackEvent -> Synth ->
   ReferenceItems -> Waveform -> StreamAwbId/MemoryAwbId`), fully decoded in
   `pipeline/out/av/cue_map.json` → stream index → `av/audio/bgm_<n>.opus` /
   `av/audio/se_<n>.opus`. 841/841 resolved wave refs (61 BGM + 780 SE) match
   manifest durations within 134 ms, and all 60 BGM + 642 SE streams are
   ACB-reachable. The synth index is `u16be` at command bytes `[5:7]` (see §8).

Two cue sheets: BGM sheet (62 cues: 29 BGM + 19 PSG + 12 ME + `NO_BGM`) feeds
SoundType.BGM, SE sheet (696 cues) feeds SoundType.SE. `BOX.SoundType` also
defines `VOICE = 2` — used for `se_voice_*` player grunts.

## 2. `cue_map.json` schema (`dqb-cue-map/1`)

```jsonc
{
  "entries": [                      // one per sound-naming table row
    {
      "table": "BGMAsset",          // BGMAsset | MEAsset | SEAsset | FootstepsAsset
      "rowId": 1,                   // _key; FootstepsAsset uses "<key>.<Role>"
      "name": "街(夜)（Ⅳ）",        // _jlabel (ja)
      "kind": "bgm",                // bgm | se | me | footstep | footstep_land | voice | unknown
      "cueName": "BGM_DQ4_11_machi_yoru",
      "cueId": 53,                  // ACB CueId
      "streamIndex": 22,            // AFS2 stream id (== file id suffix)
      "file": "av/audio/bgm_22.opus",
      "durationMs": 74374,
      "loop": true,                 // true: wave loop region; false: no wave loop; null: silence
      "loopStartMs": 5672,          // present when loop region exists (samples @ wave rate)
      "loopEndMs": 74309,
      "playMode": "single",         // single | select (1-of-N variants) | layered (play all)
      "variants": [ … ],            // when playMode != single: every variant's stream/file/duration/loop
      "role": "FootstepsSe",        // FootstepsAsset rows only
      "evidence": "…"               // table field + RVA chain used for this row
    }
  ],
  "cueByName": { "<ACB cue name>": { bank, kind, cueId, streamIndex, file, durationMs,
                                     loop, nrw, seqType, playMode, variants } },
  "stageBgmBindings": [ { rowId, name,
      "bindings": { "_TownDaytimeBGM": { bgmId, cueName, file }, … } } ],  // 13 rows
  "fadeProfiles": [ { rowId, name, fadeDuration, blankDuration } ],        // 8 rows
  "coverage": { … }, "acbCoverage": { … }, "unlinked": [ … ]
}
```

Coverage (printed by `pipeline/av/build_cue_map.py`): 685 table entries —
bgm 30 (29 files + `NO_BGM` silence), me 12, se 505, voice 24, footstep 75 +
footstep_land 39 (114 footstep-family rows);
758 ACB cues total (757 with file). 33 SEAsset rows are listed in `unlinked`
(§7).

## 3. Runtime API (TypeScript, sits on `assets/loaders/audio.ts`)

```ts
type CueName = string;                    // e.g. "se_kettei", "BGM_DQ4_10_machi"
type CueHandle = number;                  // opaque playback handle

interface PlayOptions {
  volume?: number;          // multiplies table volume; default 1
  loop?: boolean;           // override; default = cue_map loop
  fadeInMs?: number;        // default 0
  position?: [number, number, number]; // 3-D; omit for 2-D (table default)
  rate?: number;            // playback rate, default 1
}

class SoundSystem {
  async init(): Promise<void>;            // fetch cue_map.json; create AudioContext lazily
  play(cue: CueName, opts?: PlayOptions): CueHandle;   // SE/voice box
  playBGM(id: number, opts?: PlayOptions): CueHandle;  // BGMAsset._key; PSG switch aware
  playME(id: number, nextBgmId?: number): CueHandle;   // MEAsset._key; jingle semantics
  stop(h: CueHandle, fadeMs?: number): void;
  pause(h: CueHandle, fadeMs?: number): void;          // ME uses 600 ms
  setVolume(bus: 'bgm' | 'se' | 'me', rate: number, fadeMs?: number): void;
  setPsgEnabled(on: boolean): void;       // BOX.SoundController.SetPSGSoundEnable
  playFootstep(material: number, kind: 'walk' | 'land',
               barefoot?: boolean, baby?: boolean): CueHandle;
}
```

Mirrors the original surface (`BOX.SoundController.Implement`: `PlayBGM(layer,
eBGM)`, `PlayME(eME, eNextBGM)`, `PlaySE(eSE[, x,y,z])`, `SetPSGSoundEnable`,
`SetAllBGMvolumeRate`, `SetAllSEvolumeRate`, `PreloadResidentResources`) with
the same integer ids from the GOP tables. BGM layers exist in the original
(5 slots, ME walks slots 4→0, `Pause(…, 600)`); **port: 2 slots are enough**
(current + paused-previous to resume after ME).

### Decode / preload policy

* Transport: `fetch(url)` → `arrayBuffer` → `decodeAudioData` via the existing
  `engine/src/assets/loaders/audio.ts` (`getAudioContext()` creates the
  `AudioContext` lazily; `decodeAudio(bytes, path)` does `bytes.slice().buffer`
  then `decodeAudioData`). No SharedArrayBuffer needed. Reuse that module rather
  than adding a second context: browsers suspend a fresh context until a user
  gesture, but `decodeAudioData` still works while suspended, so decode-time
  preload is safe before the first click.
* **SE**: 200 rows carry `SEAsset._Resident == 1` (198 resolvable, 556 s of
  audio ≈ 155 MB decoded f32 at source rates) — too much to decode at boot on
  the web. Policy: treat `_Resident` as **cache-pin** (decode lazily on first use,
  never evict), optionally incremental-preload the smallest N during loading
  screens (the original's `PreloadResidentResources(uint[] puCounter)` is also
  budgeted, per-frame). All other SE: lazy + LRU cache (64 MB cap).
* **BGM/ME**: decode on first play (arranged BGM 34–317 s; 44.1 kHz stereo
  ≈ 12–112 MB decoded each; ME 1.7–21.3 s). Keep only current + next decoded;
  release on stop.
  The original *streams* BGM (AWB `Streaming=1`); a WebAudio `AudioBuffer` is
  not streaming — if memory becomes a problem, use `HTMLAudioElement` +
  `MediaElementAudioSourceNode` for loop-free BGM playback (loop points then
  need the §4 repeat trick).
* Fetch BGM with `Range` not required — whole-file is fine at these sizes.

### iOS Safari limitation [verified against MDN/browser data, not tested here]

`AudioContext.decodeAudioData` **cannot decode Ogg Opus on iOS Safari** (Chrome,
Firefox, Edge, desktop Safari 17+ are fine). Options, in order of preference:

1. Detect once at boot: decode a 1-frame probe buffer; on failure switch to an
   AAC `.m4a` mirror set (`av/audio/*.m4a`, same ids; generate with
   `ffmpeg -i x.opus -c:a aac -b:a 96k x.m4a` — **not generated in this wave**).
2. Or wrap Opus in WebM/CAF — still not universally decodable via
   `decodeAudioData`.
3. Or state the limitation: ship the port desktop-first.

The cue map keys are codec-independent (ids, not paths), so the fallback is a
loader-level path swap.

## 4. Gain, loop, fade, ducking

* **Buses**: master → `bgm`, `se`, `me` gains (`SetAllBGMvolumeRate`,
  `SetAllSEvolumeRate` are the original's knobs; expose all three).
* **Channels / polyphony (port choice, not an original limit)**:
  - **BGM**: exactly **one** `AudioBufferSourceNode` at a time (plus a paused-
    previous handle kept only while an ME jingle plays, so it can resume). A
    second `playBGM` first stops/crossfades the current one.
  - **SE**: a fixed pool of **N = 32 simultaneous voices** (24 on mobile); when
    exhausted, steal the oldest (or quietest) voice. Each *cue* may hold at most
    **4** concurrent instances, and footstep cues at most **2**, so spam cannot
    starve one-shots. Voice cues (`se_voice_*`) are normal SE voices but share a
    sub-cap of 4.
  - **ME**: one voice; it ducks rather than overlaps (see below).
* **Per-cue volume**: `BGMAsset._Volumes = [normal, psg]` (index 0/1 by PSG
  mode), `MEAsset._Volume`; SE defaults to 1 (BOX.SoundConstData default from
  `loadQues`). Multiply bus × cue × call-site volume.
* **PSG mode**: `setPsgEnabled(true)` makes `playBGM(id)` use
  `BGMAsset._PSGFileName` as the cue name and `_Volumes[1]` as its volume
  (index 0 = arranged `BGMAsset._FileName`, index 1 = PSG — **[inferred]** from
  the two-entry `_Volumes` and `GetMusicVolume`; the decompiled path only shows
  the name switch). PSG cues are the short chip arrangements (18–121 s) vs
  arranged BGM (34–317 s).
* **Loop**: from `cue_map` `loop`/`loopStartMs`/`loopEndMs`:
  `AudioBufferSourceNode.loop = true; loopStart/loopEnd = ms/1000` when
  `loop == true` (loop region always runs to the end of the wave). `loop ==
  false` plays once. Cues named `*_loop`/`*_lp`/`se_bg_*` whose wave has no
  region rely on game-level repeat (`BOX.SoundConstData.Loop`): restart the
  source on `ended` when the caller asked for a looping SE.
* **BGM switch (one channel, crossfade)**: `SoundController.PlayBGM` stops the
  old handle with 600 ms and pauses the lower layer with 600 ms. Implement
  `playBGM(id)` as: ramp the current `bgm` source gain 1→0 over **600 ms**, start
  the new buffer at gain 0→1 over **600 ms**, then stop the old node. For an
  explicit stop of the same BGM, ramp over `BGMAsset._FadeoutDuration` seconds
  (default 10 s) but only after `_TimeToFadeout` seconds from the loop end
  (`_TimeToFadeout = 0` in this build); use the `SoundFadeoutTimeAsset` profile
  below when the *reason* is an event (area/time-zone/battle/ME), not a cue stop.
* **Fade profiles** (`SoundFadeoutTimeAsset`, `fadeProfiles` in the cue map) —
  [fade, blank] seconds, applied before the named event:
  | id | event | fade | blank |
  |----|-------|------|-------|
  | 1 | area change | 2.0 | 0.2 |
  | 2 | time-zone change (day/night) | 6.0 | 4.0 |
  | 3 | before ME (duck BGM) | 0.5 | 0.2 |
  | 4 | after ME (fade BGM back in) | 0.5 | 0.2 |
  | 5 | battle start | 0.5 | 0.2 |
  | 6 | tategoto (instrument) | 2.0 | 1.0 |
  | 7 | instant stop | 0 | 0 |
  Also `BGMAsset._FadeoutDuration` (10 s) / `_TimeToFadeout` (0) per cue —
  post-loop tail fade when stopping that BGM (see the switch bullet above).
* **ME (jingle) semantics** (`PlayME`, RVA 0x519E10): pause current BGM with a
  600 ms fade (or stop instantly when `eNextBGM != 0`), play the ME **once**
  (all ME waves are `loop=false`), then fade BGM back in (profile 4). ME also
  ducks SE via `PauseAllSE_ByME(…, 500 ms)`; ME ids 1 (`ME_DQ1_03_levelup`),
  11 (`ME_DQB_01_kansei`), 12 (`ME_DQB_02_jyouka`) pass a different ducking
  variant (RVA 0x519E10 special-cases `me == 1 | 11 | 0xC`) — variant semantics
  (full pause vs. volume duck) **[unverified]**; implement as: level-up /
  blueprint-complete / purification keep SE audible, other ME pause SE 500 ms.
* **Battle/area BGM selection**: `stageBgmBindings` — per chapter/mode
  (メルキド編, free-craft, diorama editor…) a BGM id for town-day, town-night,
  field-day, field-night, town-lvmax-day/night. `TownNightBGM = 26` is
  `NO_BGM` (silence). Time-zone switches use fade profile 2.

## 5. Footsteps

`FootstepsAsset` rows (materials: 土 石 砂利 草 木 鉄 砂 雪 沼 溶岩 絨毯 浅い水
深い水) map to six `SEAsset` ids each: `_FootstepsSe` (walk), `_LandSe` (land),
`_BarefootFootstepsSe`, `_BarefootLandSe`, `_FootstepsSeBaby`, `_LandSeBaby`.
Trigger rule for the port:

1. On the footstep animation event (or velocity crossing per step): read the
   block material under the actor → `FootstepsAsset` row. Look the cue up in
   `cue_map.entries` with `table == "FootstepsAsset"` and
   `rowId == "<materialKey>.<role>"` (`role` ∈ `FootstepsSe`, `LandSe`,
   `BarefootFootstepsSe`, `BarefootLandSe`, `FootstepsSeBaby`, `LandSeBaby`;
   walk roles carry `kind: "footstep"`, the three land roles `footstep_land`).
2. Play the role's cue with `playMode: select` semantics: the parent cue
   (`se_fs_*`) owns 2–4 variant waves (`_order0/1` alternate left/right steps —
   keep a per-actor toggle; `_rand*` pick uniformly).
3. Landing after a jump/fall > threshold → the `_LandSe` role (barefoot/baby
   variants by actor state).

The ACB also exposes the raw children (`se_fs_sol_order0` …) as first-class
cues in `cueByName` if the port wants explicit control.

## 6. Video (opening movie)

Both extracted videos are alternate encodes of the **single** movie in the
game: `OpeningMovieSequence.MOVIE_FILE_PATH = "movie.na.usm"` (dump.cs:46397),
`MOVIE_FPS = 30`, played by `MoviePlayer` + `CriManaMovieMaterial` at first
boot/title (states WAIT_TITLE → LOADING → READY → PLAYING → END), skippable by
any key. CutSceneAsset/EventScene* are in-engine scripted cutscenes (command
scripts, no video) — no other movie exists (only one `.usm` string in the
binary).

* `av/video/680c9cb3.mp4` — H.264 High + AAC-LC 5.1 (85 MB, 2:19.86) —
  **use this** for the web port (Safari/iOS compatible).
* `av/video/26194812.webm` — VP9 + Opus 5.1 (43 MB, 2:19.87) — smaller
  alternative where VP9 is supported.

Playback: `<video>` element, full-screen at title, self-contained 5.1 audio
(downmix to stereo on playback), no subtitles/alpha in the USM (`@SBT`/`@ALP`
absent). Fade-in over the title, stop at input (original skips to title).

## 7. Known gaps / unresolved

1. **33 SEAsset rows have no ACB cue** (`unlinked` in cue_map.json):
   `se_craft_complete`, `se_voice_battle`, `se_voice_bless_m1/m2/f1/f2`,
   `se_voice_receive_*`, `se_voice_joy_*`, `se_voice_trouble_*`,
   `se_voice_sleep_*`, `se_bg_gaya_S/L_loop`, `se_voice_pcm_atk2`,
   `se_voice_pcf_atk2`, `se_pillar_loop`, `se_tabinotobira_loop`,
   `se_enemy_area_loop`, `se_ev_boss`, `se_scorpion_atk`, `se_yougan_atk`,
   `se_ankoku_dead`. No cue with those names exists in either cue sheet and no
   other GOP table references them — the original would no-op
   (`m_Sounds` lookup fails). Treat as silence or map to the nearest family
   (e.g. `se_ev_boss` → `se_ev_boss1_loop`/`se_ev_boss2/3`).
2. **LoopFlag semantics**: read here as `LoopFlag=2` ⇒ wave-carried loop region
   [LoopStart, LoopEnd] ending at NumSamples, `LoopFlag=1` ⇒ no wave loop points.
   Cross-check: 24 of the 25 SE cues named `*_loop`/`*_lp` carry flag=2 (the
   exception is a cue whose name is misleading) vs only 4 of 671 non-loop-named
   cues — strong evidence for this reading. All 12 ME + Overture + Finale are
   flag=1 (one-shots). If the original additionally looped whole files for some
   `*_loop` names, those would still need a game-level repeat; the port can
   confirm by ear and set `loop: true` without a region.
3. **5 layered cues** (`se_mimic_dead`, `se_moji_old`, `se_moji_old_skip`,
   `se_voice_pcm_atk1_rand0/1`) run two tracks while the ACB's
   `NumRelatedWaveforms` says 1. `se_moji_old*` and `se_voice_pcm_atk1_rand*`
   play the **same** wave on both tracks; `se_mimic_dead`'s second track is a
   non-waveform type-7 generator (noise/silence, not counted in nrw), so it
   resolves to its one waveform. Read the same-wave pairs as layered double-trigger
   (or dedupe); variant vs layered cannot be distinguished from data alone.
4. iOS AAC fallback set is **not generated** (§3).
5. 3-D positioning (`PlaySE(x,y,z)`, MinDistance/MaxDistance/Doppler in
   `SoundConstData`) is specified away by default (2-D); add `PannerNode` when
   spatial audio is wanted.

## 8. Re-run

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I pipeline/av/acb_parse.py        # @UTF ACB parser: cue names/ids/waves/AFS2 + count validation
.venv/bin/python -I pipeline/av/acb_dump.py         # ACB tables -> pipeline/out/av/acb/*.json
.venv/bin/python -I pipeline/av/cue_resolve.py      # chain walk + semantic checks (wave durations, loops)
.venv/bin/python -I pipeline/av/build_cue_map.py    # -> pipeline/out/av/cue_map.json
.venv/bin/python -I pipeline/av/validate_cue_map.py # coverage table + spot checks (exit 1 on failure)
```

All five are deterministic and read-only over the game folder. `acb_parse.py`
asserts the table geometry (BGM 62 cues/60 waves/60 streams; SE 696/642/642) so a
parser regression fails loudly.

> **Bug fixed in this wave:** the TrackEvent synth index is a **big-endian u16 at
> command bytes `[5:7]`** (`07 d0 04 00 02 <hi> <lo> 00 00 00`). An earlier
> `[6:8]` little-endian read discarded the high byte, wrapping every synth ≥256
> into 0..255 and silently mis-binding **440 of 696 SE cues** (only 256/642
> streams reachable). After the fix all 642 SE and all 60 BGM streams are
> reachable and 24/25 `*_loop` cues carry `LoopFlag=2` (was 12/25).

## 9. iOS AAC fallback set (generated; supersedes §3 option 1 and §7 item 4)

Every cue that ships as `av/audio/<name>.opus` now has a byte-for-byte parallel
AAC-LC mirror at `av/audio-aac/<name>.m4a` (AAC-LC in MP4, `+faststart`). The
`.opus` set is untouched and remains the primary codec. Build: 702/702 converted,
0 failed; sampled decode durations matched the Opus source exactly (0 ms delta
on all 10 random cues; tolerance 50 ms).

### Asset layout

```
av/audio/          <name>.opus          Opus-in-Ogg   (primary: Chromium/Firefox/Edge/iPadOS 17+ Safari)
av/audio-aac/      <name>.m4a           AAC-LC in MP4 (iOS Safari fallback)
av/audio/_index.json        source index (702 streams: path, bytes, durationMs, sampleRate, channels, …)
av/audio-aac/_index.json    mirror index  (schema "dqb-audio-aac-fallback/1")
```

`av/audio-aac/_index.json` mirrors the source `streams` array 1:1 (same
`bank`/`cueId`/`streamIndex`/`path`/`bytes`/`sha256`/`loopStart`/`loopEnd`/
`cueName`) and adds per cue:

| field | meaning |
|-------|---------|
| `aacPath` | `av/audio-aac/<basename>.m4a` |
| `aacBytes` | encoded file size |
| `codec` / `codecProfile` / `container` | `"aac"` / `"aac_low"` / `"mp4"` |
| `bitrate` | kbps: **96** when `channels >= 2`, else **64** |
| `durationMs` | duration re-read from the `.m4a` by an `ffmpeg -f null` decode pass |
| `sourceDurationMs` | original Opus index `durationMs` (kept for comparison) |

Top-level `codecFallback` block: `preferred: "opus"`, `fallback: "aac"`,
`detectionMime: "audio/ogg; codecs=opus"`, a `probe` pointing at the smallest
cue (`se_148`, 354 B, 939 ms), and `variants` (codec/container/mime/extension/
pathKey). Paths in it are relative to `av/`.

### Selection rule (loader-level path swap)

Cue ids are codec-independent, so nothing above the loader changes. Decide once
at boot, then swap only the path extension:

1. **Feature-detect** by decoding the probe cue's bytes through the *same*
   `AudioContext` the game uses (`decodeAudioData` works while the context is
   suspended, so this is safe before the first user gesture). `<audio>.canPlayType`
   is at best an advisory pre-filter; the decode result is the real test:

```ts
// Resolve true only if the browser can actually decode Ogg Opus.
function probeOpus(ctx: BaseAudioContext, bytes: ArrayBuffer): Promise<boolean> {
  return new Promise((resolve) => {
    const fail = () => resolve(false);
    try {
      const maybe = ctx.decodeAudioData(bytes.slice(0), () => resolve(true), fail);
      if (maybe && typeof (maybe as Promise<AudioBuffer>).then === "function") {
        (maybe as Promise<AudioBuffer>).then(() => resolve(true), fail);
      }
    } catch {
      resolve(false);
    }
  });
}
```

   Simplest robust wiring: `fetch(cue_map stream "probe".opusPath)` → 354 B →
   `decodeAudioData`. Chromium/Firefox/Edge/desktop Safari 17+ resolve; iOS
   Safari rejects (Ogg container/codec unsupported) → use the `.m4a` set.
2. **Per-decode safety net**: even after a successful probe, catch a rejected
   `decodeAudioData` and retry the same cue's `aacPath` once. A cue is never
   silently dropped because of codec detection, and no `canPlayType` string
   parsing is load-bearing.
3. Map at load time: `const path = useAac ? stream.aacPath : stream.path;`
   (or `stream.path.replace("av/audio/", "av/audio-aac/").replace(/\.opus$/i, ".m4a")`
   if only the Opus path is at hand). Same `fetch` → `arrayBuffer` →
   `decodeAudioData` pipeline; no format-specific work elsewhere.

### Cost (measured)

* Opus source: **62.66 MB** (702 files; 1.61 h of audio: 60 BGM + 642 SE).
* AAC mirror: **66.37 MB** (702 files) = **1.059×** the Opus set. The extra
  ~3.7 MB is per-file MP4 container overhead concentrated in very short SE cues
  (702 files at 64/96 kbps; effective per-file bitrate ranges 9.7–159.8 kbps
  because a 300 ms cue carries ~2–4 KB of container overhead, not because of
  encoder overshoot; configured histogram is exactly 590 × 64 kbps + 112 ×
  96 kbps). Shipping both codecs costs ~129 MB in total; a build can ship only
  one set when the target is known.
* Total AAC duration 5 807 852 ms vs source 5 808 109 ms (−257 ms summed, ≤1 ms
  per cue from ms rounding).

### Re-run

```sh
cd /Users/audrey/项目/dqb-port
# build (skips outputs newer than their .opus source) + verify
.venv/bin/python -I pipeline/av/build_aac_fallback.py --verify
# force re-encode everything (e.g. after changing bitrates)
.venv/bin/python -I pipeline/av/build_aac_fallback.py --force --verify --progress 50
# verify only, from the existing index/files
.venv/bin/python -I pipeline/av/build_aac_fallback.py --skip-build --verify
```

The builder reads only `pipeline/out/av/audio/*.opus` + `_index.json`, writes
only `pipeline/out/av/audio-aac/`, and records failures under
`_index.json.streams[*].durationMs == null` + `_index.json.errors`. Verification
fails (exit 1) on a missing `.m4a`, a null duration, or a sample delta > 50 ms.

