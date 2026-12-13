#!/usr/bin/env python3
"""Hand-off verification for the extracted AV outputs.

1. Counts: .opus on disk vs manifest entries vs audio/_index.json; videos ditto.
2. Decode-to-null a seeded random sample of 3 audio + both videos with the
   imageio-ffmpeg binary, printing duration and size.
3. Codec confirmation from ffmpeg's banner (VP9/WebM; MP4 = VP9 or H.264?).
4. Totals reconciliation: 60 + 642 found vs converted vs failed.

usage: .venv/bin/python -I pipeline/av/verify_handoff.py
"""
from __future__ import annotations

import json
import os
import random
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(REPO, "pipeline", "out")
AV = os.path.join(OUT_DIR, "av")
FFMPEG = os.path.join(REPO, ".venv", "lib", "python3.14", "site-packages",
                      "imageio_ffmpeg", "binaries", "ffmpeg-macos-aarch64-v9.0")


def ffmpeg_decode(path):
    """Decode to null; return (rc, duration_ms, stderr_tail)."""
    r = subprocess.run([FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-i", path,
                        "-f", "null", os.devnull], capture_output=True, text=True)
    info = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True)
    dur = None
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info.stderr)
    if m:
        dur = round((int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))) * 1000)
    tail = (r.stderr.strip().splitlines() or [""])[-1] if r.returncode else ""
    return r.returncode, dur, tail, info.stderr


def stream_lines(banner):
    return [l.strip() for l in banner.splitlines() if l.strip().startswith("Stream #")]


def human(ms):
    return "?" if ms is None else "%d:%02d.%03d" % (ms // 60000, (ms // 1000) % 60, ms % 1000)


def main():
    if not os.access(FFMPEG, os.X_OK):
        raise SystemExit("ffmpeg missing at %s" % FFMPEG)
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    aindex = json.load(open(os.path.join(AV, "audio", "_index.json"), encoding="utf-8"))
    vindex = json.load(open(os.path.join(AV, "video", "_index.json"), encoding="utf-8"))

    # ---- 1. counts ---------------------------------------------------------
    print("== 1. counts ==")
    on_disk = sorted(f for f in os.listdir(os.path.join(AV, "audio")) if f.endswith(".opus"))
    m_audio = [e for e in manifest if e["kind"] == "audio"]
    m_video = [e for e in manifest if e["kind"] == "video"]
    v_on_disk = sorted(f for f in os.listdir(os.path.join(AV, "video"))
                       if f.endswith((".webm", ".mp4")))
    print("  audio .opus on disk:        %d" % len(on_disk))
    print("  manifest entries total:     %d  (audio %d, video %d)"
          % (len(manifest), len(m_audio), len(m_video)))
    print("  audio/_index.json streams:  %d" % len(aindex["streams"]))
    print("  video/ files on disk:       %s" % v_on_disk)
    problems = []
    ids = [e["id"] for e in manifest]
    if len(set(ids)) != len(ids):
        problems.append("duplicate manifest ids")
    m_paths = {e["path"] for e in m_audio}
    disk_paths = {"av/audio/" + f for f in on_disk}
    if m_paths != disk_paths:
        problems.append("audio path set mismatch: only-manifest=%s only-disk=%s"
                        % (sorted(m_paths - disk_paths)[:5], sorted(disk_paths - m_paths)[:5]))
    for e in manifest:
        p = os.path.join(OUT_DIR, e["path"])
        if not os.path.isfile(p):
            problems.append("missing %s" % e["path"])
        elif os.path.getsize(p) != e["bytes"]:
            problems.append("size mismatch %s (%d != %d)" % (e["path"], os.path.getsize(p), e["bytes"]))
    print("  manifest self-check: %s" % ("OK - unique ids, all files present, sizes agree"
                                         if not problems else problems[:6]))

    # ---- 2. decode sample --------------------------------------------------
    print("\n== 2. decode-to-null (imageio-ffmpeg v9.0) ==")
    rng = random.Random(20261212)
    sample = rng.sample(sorted(m_audio, key=lambda e: e["id"]), 3)
    print("  random seed 20261212 -> %s" % [e["id"] for e in sample])
    all_rows = []
    for e in sample + m_video:
        path = os.path.join(OUT_DIR, e["path"])
        rc, dur, tail, banner = ffmpeg_decode(path)
        size = os.path.getsize(path)
        print("  %-28s bytes=%-9d decode_rc=%d duration=%s (%d ms)"
              % (e["id"], size, rc, human(dur), dur or -1))
        if rc != 0:
            print("     ERROR: %s" % tail)
        all_rows.append((e["id"], size, rc, dur, banner))

    # ---- 3. codecs ---------------------------------------------------------
    print("\n== 3. codec confirmation (ffmpeg banner stream lines) ==")
    for eid, size, rc, dur, banner in all_rows:
        if eid.startswith("video"):
            print("  %s:" % eid)
            for l in stream_lines(banner):
                print("    %s" % l)
    for v in vindex["videos"]:
        print("  index %s: format=%s videoCodec=%s audioCodec=%s strategy=%s"
              % (v["id"], v["format"], v["videoCodec"], v["audioCodec"], v["strategy"]))

    # ---- 4. totals ---------------------------------------------------------
    print("\n== 4. totals reconciliation ==")
    bank_counts = {b["bank"]: b["streamCount"] for b in aindex["banks"]}
    print("  source banks: %s  (sum=%d)" % (bank_counts, sum(bank_counts.values())))
    t = aindex["totals"]
    print("  _index.json totals: found=%d converted=%d failed=%d  (found == converted+failed: %s)"
          % (t["found"], t["converted"], t["failed"], t["found"] == t["converted"] + t["failed"]))
    print("  bank streams %d == converted %d: %s"
          % (sum(bank_counts.values()), t["converted"],
             sum(bank_counts.values()) == t["converted"]))
    print("  errors recorded: %d" % len(aindex.get("errors", [])))
    for err in aindex.get("errors", [])[:10]:
        print("    %s" % err)
    per_bank_conv = {}
    for s in aindex["streams"]:
        per_bank_conv[s["bank"]] = per_bank_conv.get(s["bank"], 0) + 1
    print("  converted per bank: %s" % per_bank_conv)
    print("  manifest audio ids unique: %s" % (len({e['id'] for e in m_audio}) == len(m_audio)))
    resid = sum(bank_counts.values()) - t["converted"] - t["failed"]
    print("  residue (found - converted - failed): %d" % resid)


if __name__ == "__main__":
    main()
