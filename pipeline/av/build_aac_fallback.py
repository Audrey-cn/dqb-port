#!/usr/bin/env python3
"""Check the dual-encoded AAC/MP4 mirror or convert a legacy Opus bank.

For clHCA banks both outputs come directly from PCM via extract_audio.py.
--force rebuilds both formats. The following Opus conversion is legacy only.

iOS Safari's ``AudioContext.decodeAudioData`` cannot decode Ogg Opus, so the
web port needs a parallel AAC-LC mirror of every cue (see
``contract/av/PLAYBACK.md`` §3, "iOS Safari limitation").

For every entry in ``pipeline/out/av/audio/_index.json`` this script produces
``pipeline/out/av/audio-aac/<basename>.m4a`` (AAC-LC in MP4, ``+faststart``,
96 kbps stereo / 64 kbps mono), then emits a mirror index at
``pipeline/out/av/audio-aac/_index.json`` carrying ``aacPath``, ``aacBytes``,
``codec``, ``bitrate`` and a decode-verified ``durationMs`` (``ffmpeg -f null``).

Determinism: output paths are fixed; existing outputs newer than their source
are skipped; conversions use fixed encoder settings; the index keeps source
stream order and contains no timestamps.

Read-only over the game build: only reads ``pipeline/out/av/audio`` and writes
``pipeline/out/av/audio-aac``.

Usage (from repo root):
    .venv/bin/python -I pipeline/av/build_aac_fallback.py            # build
    .venv/bin/python -I pipeline/av/build_aac_fallback.py --verify   # build + verify
    .venv/bin/python -I pipeline/av/build_aac_fallback.py --verify --skip-build
"""

import argparse
import collections
import concurrent.futures
import json
import os
import pathlib
import random
import subprocess
import sys
import threading
import time
import traceback

ROOT = pathlib.Path(__file__).resolve().parents[2]
FFMPEG = ROOT / ".venv/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0"
SRC_INDEX = ROOT / "pipeline/out/av/audio/_index.json"
SRC_DIR = ROOT / "pipeline/out/av/audio"
OUT_DIR = ROOT / "pipeline/out/av/audio-aac"
OUT_INDEX = OUT_DIR / "_index.json"

# 64 kbps mono / 96 kbps stereo (stated in the contract's fallback note).
BITRATE_STEREO = 96
BITRATE_MONO = 64
PROGRESS_EVERY = 25
SAMPLE_SIZE = 10
SAMPLE_SEED = 0xAAC
DURATION_TOLERANCE_MS = 50
SCHEMA = "dqb-audio-aac-fallback/1"

_print_lock = threading.Lock()


def log(msg):
    with _print_lock:
        print(msg, flush=True)


def ffmpeg_run(args, timeout=600):
    """Run ffmpeg; returns (rc, stdout, stderr)."""
    return subprocess.run(
        [str(FFMPEG), "-hide_banner", "-nostdin"] + args,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        timeout=timeout,
    )


def probe_duration_ms(path):
    """Decode `path` to /dev/null and return its true duration in ms.

    Uses `-f null` plus `-progress pipe:1`, so the number comes from an actual
    decode pass (AAC priming / edit lists are honoured by the demuxer).
    Returns (duration_ms or None, error_string or "").
    """
    try:
        res = ffmpeg_run(
            ["-loglevel", "error", "-i", str(path), "-f", "null",
             "-nostats", "-progress", "pipe:1", "-"],
            timeout=120,
        )
    except subprocess.TimeoutExpired:
        return None, "ffmpeg duration probe timed out"
    if res.returncode != 0:
        return None, "probe rc=%d: %s" % (res.returncode, res.stderr.strip()[-300:])
    last_us = None
    for line in res.stdout.splitlines():
        if line.startswith("out_time_us="):
            val = line.split("=", 1)[1].strip()
            if val.isdigit():
                last_us = int(val)
    if last_us is None:
        return None, "no out_time_us in ffmpeg progress output"
    return last_us // 1000, ""


def convert_one(src, dst, bitrate_kbps):
    """Encode `src` to AAC-LC in MP4 at `dst` atomically. Returns (ok, err)."""
    part = dst.with_name(dst.name + ".part")
    args = [
        "-loglevel", "error", "-y",
        "-i", str(src),
        "-c:a", "aac", "-profile:a", "aac_low", "-b:a", "%dk" % bitrate_kbps,
        "-movflags", "+faststart", "-f", "mp4",
        str(part),
    ]
    try:
        res = ffmpeg_run(args, timeout=900)
    except subprocess.TimeoutExpired:
        part.unlink(missing_ok=True)
        return False, "encode timed out"
    if res.returncode != 0:
        part.unlink(missing_ok=True)
        return False, "encode rc=%d: %s" % (res.returncode, res.stderr.strip()[-400:])
    if not part.exists() or part.stat().st_size == 0:
        part.unlink(missing_ok=True)
        return False, "encoder produced no/empty output"
    os.replace(part, dst)
    return True, ""


def aac_path_for(opus_rel_path):
    """av/audio/bgm_0.opus -> (repo-relative) av/audio-aac/bgm_0.m4a."""
    name = pathlib.PurePosixPath(opus_rel_path).name
    return "av/audio-aac/" + str(pathlib.PurePosixPath(name).with_suffix(".m4a"))


def load_previous_index():
    if not OUT_INDEX.exists():
        return {}
    try:
        prev = json.loads(OUT_INDEX.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return {}
    by_path = {}
    for entry in prev.get("streams", []):
        ap = entry.get("aacPath")
        if ap:
            by_path[ap] = entry
    return by_path


def configured_bitrate(channels):
    return BITRATE_STEREO if int(channels or 1) >= 2 else BITRATE_MONO


def build(entries, force, limit, jobs):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    prev_index = load_previous_index()
    sources = entries[:limit] if limit else entries
    counters = collections.Counter()
    errors = []
    started = time.time()
    total = len(sources)
    done = 0

    def work(entry):
        src_rel = entry["path"]
        src = ROOT / "pipeline/out" / src_rel
        aac_rel = aac_path_for(src_rel)
        dst = ROOT / "pipeline/out" / aac_rel
        br = configured_bitrate(entry.get("channels"))
        result = {
            "bank": entry.get("bank"),
            "cueId": entry.get("cueId"),
            "streamIndex": entry.get("streamIndex"),
            "sourceContainer": entry.get("sourceContainer"),
            "path": src_rel,
            "bytes": entry.get("bytes"),
            "sha256": entry.get("sha256"),
            "sampleRate": entry.get("sampleRate"),
            "channels": entry.get("channels"),
            "sourceDurationMs": entry.get("durationMs"),
            "loopStart": entry.get("loopStart"),
            "loopEnd": entry.get("loopEnd"),
            "cipher": entry.get("cipher"),
            "cueName": entry.get("cueName"),
            "aacPath": aac_rel,
            "codec": "aac",
            "codecProfile": "aac_low",
            "container": "mp4",
            "bitrate": br,
        }
        if not src.exists():
            return result, "fail", "source missing: %s" % src_rel

        prev = prev_index.get(aac_rel)
        reusable = (
            not force
            and dst.exists()
            and dst.stat().st_size > 0
            and dst.stat().st_mtime >= src.stat().st_mtime
        )
        if reusable:
            result["aacBytes"] = dst.stat().st_size
            if (prev and prev.get("aacBytes") == result["aacBytes"]
                    and prev.get("codec") == "aac"):
                result["durationMs"] = prev.get("durationMs")
                result["bitrate"] = prev.get("bitrate", br)
                return result, "skip", ""

        ok, err = convert_one(src, dst, br)
        if not ok:
            return result, "fail", err

        result["aacBytes"] = dst.stat().st_size
        dur_ms, probe_err = probe_duration_ms(dst)
        if dur_ms is None:
            return result, "fail", "duration probe failed: %s" % probe_err
        result["durationMs"] = dur_ms
        return result, "convert", ""

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        futures = {pool.submit(work, e): e for e in sources}
        for fut in concurrent.futures.as_completed(futures):
            entry = futures[fut]
            try:
                result, status, err = fut.result()
            except Exception as exc:  # noqa: BLE001 - record, keep batch alive
                log("EXCEPTION on %s: %s" % (entry.get("path"), exc))
                traceback.print_exc()
                errors.append({"path": entry.get("path"), "error": "exception: %s" % exc})
                counters["failed"] += 1
                done += 1
                continue
            results.append(result)
            if status == "fail":
                counters["failed"] += 1
                errors.append({"path": result["path"], "error": err})
                log("FAIL %s: %s" % (result["path"], err))
            else:
                counters[status] += 1
            done += 1
            if done % PROGRESS_EVERY == 0 or status == "fail" or done == total:
                elapsed = time.time() - started
                log("[%d/%d] converted=%d skipped=%d failed=%d elapsed=%.1fs"
                    % (done, total, counters["convert"], counters["skip"],
                       counters["failed"], elapsed))
                sys.stdout.flush()

    keys = {entry["path"]: i for i, entry in enumerate(entries)}
    results.sort(key=lambda r: keys.get(r["path"], 1 << 30))

    streams = [r for r in results if r.get("durationMs") is not None]
    failed_entries = [r for r in results if r.get("durationMs") is None]
    for r in failed_entries:
        r["durationMs"] = None
    # keep failed rows in the index too (aacPath exists, durationMs null)
    all_streams = sorted(results, key=lambda r: keys.get(r["path"], 1 << 30))

    return counters, errors, all_streams, streams


def build_index_payload(entries, counters, errors, streams):
    source_index = json.loads(SRC_INDEX.read_text(encoding="utf-8"))
    smallest = min(entries, key=lambda e: e.get("bytes") or 0)
    probe_aac = aac_path_for(smallest["path"])
    total_aac_bytes = sum(s.get("aacBytes") or 0 for s in streams)
    total_opus_bytes = sum(s.get("bytes") or 0 for s in streams)
    total_ms = sum(s.get("durationMs") or 0 for s in streams)

    codec_fallback = {
        "preferred": "opus",
        "fallback": "aac",
        "selectionRule": (
            "Boot-time feature detect: fetch the probe Opus cue and call "
            "AudioContext.decodeAudioData on its ArrayBuffer. On success (Chromium, "
            "Firefox, Edge, desktop Safari 17+) keep the .opus set; on rejection "
            "(iOS Safari cannot decode Ogg Opus) use the .m4a mirror. The loader "
            "must also catch a per-decode failure and retry the same cue's aacPath, "
            "so a probe regression never silences a cue."
        ),
        "detectionMime": "audio/ogg; codecs=opus",
        "detectionCodec": "opus",
        "probe": {
            "opusPath": smallest["path"],
            "aacPath": probe_aac,
            "bytes": smallest.get("bytes"),
            "durationMs": smallest.get("durationMs"),
            "note": "smallest cue; decode it once at boot to decide the codec set",
        },
        "variants": {
            "opus": {
                "codec": "opus",
                "container": "ogg",
                "mime": "audio/ogg; codecs=opus",
                "pathKey": "path",
                "pathPrefix": "av/audio/",
                "extension": ".opus",
            },
            "aac": {
                "codec": "aac",
                "codecProfile": "aac_low",
                "container": "mp4",
                "mime": "audio/mp4; codecs=mp4a.40.2",
                "pathKey": "aacPath",
                "pathPrefix": "av/audio-aac/",
                "extension": ".m4a",
            },
        },
        "bitrate": {
            "stereoKbps": BITRATE_STEREO,
            "monoKbps": BITRATE_MONO,
            "rule": "96 kbps when channels >= 2, else 64 kbps",
        },
    }

    histogram = collections.Counter(s.get("bitrate") for s in streams)
    return {
        "schema": SCHEMA,
        "sourceIndex": "av/audio/_index.json",
        "sourceTotals": source_index.get("totals"),
        "banks": source_index.get("banks"),
        "bitrates": {"bgm": BITRATE_STEREO, "se": BITRATE_MONO},
        "codecFallback": codec_fallback,
        "streams": streams,
        "errors": errors,
        "totals": {
            "found": len(entries),
            "converted": counters["convert"],
            "skipped": counters["skip"],
            "failed": counters["failed"],
            "indexed": len(streams),
            "opusBytes": total_opus_bytes,
            "aacBytes": total_aac_bytes,
            "durationMs": sum(s.get("sourceDurationMs") or 0 for s in streams),
            "aacDurationMs": total_ms,
            "bitrateHistogram": {str(k): v for k, v in sorted(histogram.items())},
        },
    }


def write_index(payload):
    tmp = OUT_INDEX.with_name(OUT_INDEX.name + ".part")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, OUT_INDEX)


def verify(payload, results):
    streams = payload["streams"]
    ok_all = True
    print("\n== verify ==")
    print("entries in _index.json: %d (source found %d, failed %d)"
          % (len(streams), payload["totals"]["found"], payload["totals"]["failed"]))

    missing = []
    null_dur = []
    for s in streams:
        ap = s.get("aacPath")
        if not ap or not (ROOT / "pipeline/out" / ap).exists():
            missing.append(ap or s.get("path"))
        if s.get("durationMs") is None:
            null_dur.append(s.get("path"))
    print("aacPath existence: %d/%d present, missing=%d"
          % (len(streams) - len(missing), len(streams), len(missing)))
    if missing:
        ok_all = False
        print("  missing:", missing[:10])

    # Random sample: decode both opus and m4a, compare durations.
    random.seed(SAMPLE_SEED)
    pool = [s for s in streams if s.get("durationMs") is not None]
    sample = random.sample(pool, min(SAMPLE_SIZE, len(pool)))
    print("\nduration spot-check (opus vs aac, tolerance %d ms):" % DURATION_TOLERANCE_MS)
    print("  %-24s %9s %9s %7s %4s" % ("cue", "opusMs", "aacMs", "delta", "ok"))
    max_delta = 0
    for s in sample:
        opus = ROOT / "pipeline/out" / s["path"]
        aac = ROOT / "pipeline/out" / s["aacPath"]
        o_ms, o_err = probe_duration_ms(opus)
        a_ms, a_err = probe_duration_ms(aac)
        if o_ms is None or a_ms is None:
            print("  %-24s ERROR opus=%s aac=%s" % (s["path"], o_err, a_err))
            ok_all = False
            continue
        delta = abs(o_ms - a_ms)
        max_delta = max(max_delta, delta)
        good = delta <= DURATION_TOLERANCE_MS
        ok_all = ok_all and good
        print("  %-24s %9d %9d %7d %4s" % (s["path"], o_ms, a_ms, delta,
                                            "ok" if good else "FAIL"))
    print("  max delta: %d ms" % max_delta)

    opus_bytes = sum(s.get("bytes") or 0 for s in streams)
    aac_bytes = sum(s.get("aacBytes") or 0 for s in streams)
    print("\npayload: opus %.2f MB (%d B) -> aac %.2f MB (%d B), ratio %.3f"
          % (opus_bytes / 1e6, opus_bytes, aac_bytes / 1e6, aac_bytes,
             (aac_bytes / opus_bytes) if opus_bytes else 0))

    cfg_hist = collections.Counter(s.get("bitrate") for s in streams if s.get("durationMs"))
    print("configured bitrate histogram (kbps): %s"
          % dict(sorted(cfg_hist.items(), key=lambda kv: kv[0] or 0)))
    eff = [s["aacBytes"] * 8 / s["durationMs"] for s in streams
           if s.get("aacBytes") and s.get("durationMs")]
    if eff:
        buckets = collections.Counter()
        for kbps in eff:
            if kbps < 40:
                buckets["<40"] += 1
            elif kbps < 60:
                buckets["40-60"] += 1
            elif kbps < 80:
                buckets["60-80"] += 1
            elif kbps < 100:
                buckets["80-100"] += 1
            else:
                buckets[">=100"] += 1
        print("effective bitrate (aacBytes*8/duration): min %.1f, mean %.1f, max %.1f kbps"
              % (min(eff), sum(eff) / len(eff), max(eff)))
        print("effective histogram:", {k: buckets[k] for k in
                                       ["<40", "40-60", "60-80", "80-100", ">=100"] if buckets[k]})

    print("\nRESULT:", "PASS" if ok_all else "FAIL")
    return ok_all


def main(argv=None):
    global PROGRESS_EVERY
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--verify", action="store_true", help="run verification after the build")
    ap.add_argument("--skip-build", action="store_true", help="verify the existing output only")
    ap.add_argument("--force", action="store_true", help="re-encode even if output is newer")
    ap.add_argument("--limit", type=int, default=0, help="only process the first N entries (smoke test)")
    ap.add_argument("--jobs", type=int, default=max(2, min(6, (os.cpu_count() or 4) // 2)),
                    help="parallel ffmpeg processes (default: half the cores)")
    ap.add_argument("--progress", type=int, default=PROGRESS_EVERY, help="progress print interval")
    args = ap.parse_args(argv)
    PROGRESS_EVERY = max(1, args.progress)

    if not FFMPEG.exists():
        print("ffmpeg missing:", FFMPEG, file=sys.stderr)
        return 2
    source_index = json.loads(SRC_INDEX.read_text(encoding="utf-8"))
    entries = source_index["streams"]

    if args.skip_build:
        payload = json.loads(OUT_INDEX.read_text(encoding="utf-8"))
        return 0 if verify(payload, None) else 1

    if any(s.get("decoder") == "clHCA" for s in entries):
        if args.force:
            cmd = [sys.executable, "-I", str(pathlib.Path(__file__).with_name("extract_audio.py"))]
            if args.limit:
                cmd += ["--limit", str(args.limit)]
            subprocess.run(cmd, check=True)
            if args.limit:
                return 0
            entries = json.loads(SRC_INDEX.read_text(encoding="utf-8"))["streams"]
        payload = json.loads(OUT_INDEX.read_text(encoding="utf-8")) if OUT_INDEX.exists() else {}
        mirrors = payload.get("streams", [])
        if len(mirrors) != len(entries) or any(
            not m.get("aacSha256") or m.get("sha256") != s.get("sha256") or
            not (ROOT / "pipeline/out" / m.get("aacPath", "")).is_file()
            for s, m in zip(entries, mirrors)
        ):
            print("Incomplete PCM mirrors. Run pipeline/av/extract_audio.py.", file=sys.stderr)
            return 1
        print("Preserving both direct clHCA encodes.")
        return 0 if not args.verify or verify(payload, None) else 1

    counters, errors, all_streams, good_streams = build(entries, args.force, args.limit, args.jobs)
    payload = build_index_payload(entries, counters, errors, good_streams)
    # keep failed rows too, so the index mirrors the source 1:1
    if len(all_streams) != len(good_streams):
        by_path = {r["path"]: r for r in good_streams}
        merged = []
        for r in all_streams:
            merged.append(by_path.get(r["path"], r))
        payload["streams"] = merged
    write_index(payload)
    print("\nwrote %s (%d streams)" % (OUT_INDEX.relative_to(ROOT), len(payload["streams"])))
    if counters["failed"]:
        print("!! %d failures (see _index.json errors)" % counters["failed"])

    ok = True
    if args.verify:
        ok = verify(payload, None)
    return 0 if (ok and not counters["failed"]) else 1


if __name__ == "__main__":
    sys.exit(main())
