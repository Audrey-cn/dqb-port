#!/usr/bin/env python3
"""Fix video metadata discrepancies found during hand-off verification.

1. video_680c9cb3 (.mp4) is recorded with audioCodec "pcm_s16le" (the USM demuxer's
   intermediate format) although the delivered MP4 carries AAC-LC; pixFmt is null
   although the stream is yuv420p. Re-probe the OUTPUT files and patch.
2. video_26194812 (.webm) is recorded with sourceProfile "Profile 2" (from
   ffmpeg's lossy USM demuxer view). The VP9 profile is read directly from the
   first frame header of the rebuilt IVF (= the delivered bitstream, stream copy).

Patches pipeline/out/av/video/_index.json and pipeline/out/av/manifest.json in
place (deterministic JSON) and prints a before/after receipt.

usage: .venv/bin/python -I pipeline/av/fix_video_meta.py
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402
import extract_video  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(REPO, "pipeline", "out")
AV = os.path.join(OUT_DIR, "av")
FFMPEG = extract_video.FFMPEG
BUNDLE_DIR = extract_video.BUNDLE_DIR


def probe_output(path):
    """Codec facts from the delivered file's ffmpeg banner."""
    r = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True)
    out = r.stderr
    res = {}
    vline = next((l for l in out.splitlines() if "Video:" in l), "")
    m = re.search(r"Video: (\w+)", vline)
    res["videoCodec"] = m.group(1) if m else None
    m = re.search(r"Video: \w+ \([^)]*\)(?: \([^)]*\))?, ([a-zA-Z0-9]+)", vline)
    res["pixFmt"] = m.group(1) if m else None
    m = re.search(r"Video: (\w+) \(([^)]*)\)", vline)
    res["profile"] = m.group(2) if m else None
    aline = next((l for l in out.splitlines() if "Audio:" in l), "")
    m = re.search(r"Audio: (\w+)", aline)
    res["audioCodec"] = m.group(1) if m else None
    m = re.search(r"Audio: [^,]+, (\d+) Hz, ([^,]+)", aline)
    if m:
        res["audioSampleRate"] = int(m.group(1))
        res["audioChannels"] = m.group(2).strip()
    return res


def vp9_profile_from_source():
    """Parse the profile bits of the first VP9 frame header in the source IVF."""
    src = os.path.join(BUNDLE_DIR, "26194812027601c5c59747e41f3a4916.bundle")
    with open(src, "rb") as f:
        buf = f.read()
    chunks = list(cri_parse.iter_usm_chunks(buf))
    ivf, _stats = extract_video.assemble_ivf(chunks)
    # skip the 32-byte DKIF header; first record: u32le size + 8-byte timestamp
    pos = 32
    size = int.from_bytes(ivf[pos:pos + 4], "little")
    frame = ivf[pos + 12:pos + 12 + size]
    b0 = frame[0]
    marker = (b0 >> 6) & 0x3
    profile_low = (b0 >> 5) & 1
    profile_high = (b0 >> 4) & 1
    profile = profile_low | (profile_high << 1)
    return {"frame_marker": bin(marker), "profile_low": profile_low,
            "profile_high": profile_high, "profile": profile,
            "first_bytes": frame[:8].hex()}


def dump(path, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")


def main():
    vpath = os.path.join(AV, "video", "_index.json")
    mpath = os.path.join(AV, "manifest.json")
    vindex = json.load(open(vpath, encoding="utf-8"))
    manifest = json.load(open(mpath, encoding="utf-8"))
    changes = []

    # --- direct bitstream truth for the VP9 profile ---
    vp9 = vp9_profile_from_source()
    print("VP9 first-frame header of source IVF (= delivered webm, stream copy):")
    print("   %s" % vp9)
    print("   ffmpeg banner on delivered webm: %s"
          % probe_output(os.path.join(AV, "video", "26194812.webm"))["profile"])

    for v in vindex["videos"]:
        out_path = os.path.join(OUT_DIR, v["path"])
        p = probe_output(out_path)
        if v["id"] == "video_680c9cb3":
            if v.get("audioCodec") != p["audioCodec"]:
                changes.append((v["id"], "audioCodec", v.get("audioCodec"), p["audioCodec"]))
                v["audioCodec"] = p["audioCodec"]
            if v.get("pixFmt") != p["pixFmt"]:
                changes.append((v["id"], "pixFmt", v.get("pixFmt"), p["pixFmt"]))
                v["pixFmt"] = p["pixFmt"]
        if v["id"] == "video_26194812":
            real = "Profile %d" % vp9["profile"]
            if v.get("sourceProfile") != real:
                changes.append((v["id"], "sourceProfile", v.get("sourceProfile"), real))
                v["sourceProfile"] = real

    # mirror into manifest video entries (verify_and_manifest copies these fields)
    for e in manifest:
        if e["kind"] != "video":
            continue
        vid = e["id"]
        for key in ("audioCodec", "pixFmt", "sourceProfile"):
            for v in vindex["videos"]:
                if v["id"] == vid and key in v and e["meta"].get(key) != v[key]:
                    changes.append((vid, "meta." + key, e["meta"].get(key), v[key]))
                    e["meta"][key] = v[key]

    if changes:
        dump(vpath, vindex)
        dump(mpath, manifest)
    print("\nchanges applied to video/_index.json + manifest.json:")
    for vid, key, old, new in changes:
        print("   %-16s %-16s %r -> %r" % (vid, key, old, new))
    if not changes:
        print("   (none)")


if __name__ == "__main__":
    main()
