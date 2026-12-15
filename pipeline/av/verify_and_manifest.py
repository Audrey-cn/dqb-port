#!/usr/bin/env python3
"""Full decode verification + manifest for the extracted audio/video.

- Decodes every .opus/.webm/.mp4 to null (any decoder error fails the row).
- Prints per-file rows for video and aggregate rows for the two audio banks.
- Writes pipeline/out/av/manifest.json (the runtime asset registry contract):
  [{"id", "kind", "path", "bytes", "source": {container, cue}, "meta": {...}}]
  with paths relative to pipeline/out/.

usage: python3 -I pipeline/av/verify_and_manifest.py
"""
import json
import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(REPO, "pipeline", "out")
AV = os.path.join(OUT_DIR, "av")
FFMPEG = os.path.join(REPO, ".venv", "lib", "python3.14", "site-packages", "imageio_ffmpeg",
                      "binaries", "ffmpeg-macos-aarch64-v9.0")


def decode_check(rel_path):
    path = os.path.join(OUT_DIR, rel_path)
    r = subprocess.run([FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-i", path,
                        "-f", "null", os.devnull], capture_output=True, text=True)
    info = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True)
    dur = None
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info.stderr)
    if m:
        dur = round((int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))) * 1000)
    sr = None
    m = re.search(r"Audio: \w+, (\d+) Hz", info.stderr)
    if m:
        sr = int(m.group(1))
    return {
        "path": rel_path,
        "bytes": os.path.getsize(path) if os.path.isfile(path) else 0,
        "durationMs": dur,
        "sampleRate": sr,
        "ok": r.returncode == 0,
        "error": (r.stderr.strip().splitlines() or [""])[-1] if r.returncode != 0 else None,
    }


def human(ms):
    if ms is None:
        return "?"
    return "%d:%02d.%03d" % (ms // 60000, (ms // 1000) % 60, ms % 1000)


def main():
    audio = json.load(open(os.path.join(AV, "audio", "_index.json"), encoding="utf-8"))
    video = json.load(open(os.path.join(AV, "video", "_index.json"), encoding="utf-8"))

    rows = {}
    for rec in audio["streams"]:
        rows[rec["path"]] = decode_check(rec["path"])
    for rec in video["videos"]:
        rows[rec["path"]] = decode_check(rec["path"])

    # --- manifest -----------------------------------------------------------
    entries = []
    for a in audio["streams"]:
        r = rows[a["path"]]
        meta = {
            "durationMs": a["durationMs"],
            "codec": "opus",
            "container": "ogg",
            "sampleRate": a["sampleRate"],
            "channels": a["channels"],
            "hcaFrames": a["hcaFrames"],
            "hcaBlockSize": a["hcaBlockSize"],
            "loopStart": a["loopStart"],
            "loopEnd": a["loopEnd"],
            "cueName": a.get("cueName"),
            "sha256": a["sha256"],
            "verified": r["ok"],
            "decodedDurationMs": r["durationMs"],
        }
        entries.append({
            "id": "%s_%d" % (a["bank"], a["cueId"]),
            "kind": "audio",
            "path": a["path"],
            "bytes": a["bytes"],
            "source": {"container": a["sourceContainer"], "cue": a["cueId"],
                       "bank": a["bank"], "streamIndex": a["streamIndex"]},
            "meta": meta,
        })
    for v in video["videos"]:
        r = rows[v["path"]]
        entries.append({
            "id": v["id"],
            "kind": "video",
            "path": v["path"],
            "bytes": v["bytes"],
            "source": {"container": v["container"], "cue": None},
            "meta": {
                "durationMs": v["durationMs"],
                "codec": v["videoCodec"],
                "container": v["format"],
                "width": v["width"],
                "height": v["height"],
                "fps": v["fps"],
                "frameCount": v["frameCount"],
                "pixFmt": v["pixFmt"],
                "audioCodec": v["audioCodec"],
                "audioSampleRate": v["audioSampleRate"],
                "audioChannels": v["audioChannels"],
                "sourceCodec": v["sourceCodec"],
                "strategy": v["strategy"],
                "alphaPlane": v["alphaPlane"],
                "subtitles": v["subtitles"],
                "verified": r["ok"],
                "decodedDurationMs": r["durationMs"],
            },
        })
    entries.sort(key=lambda e: (e["kind"], e["id"]))
    with open(os.path.join(AV, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(entries, f, ensure_ascii=False, indent=1)
        f.write("\n")

    # manifest self-check: unique ids, existing files, byte sizes agree
    problems = []
    ids = [e["id"] for e in entries]
    if len(set(ids)) != len(ids):
        problems.append("duplicate ids")
    for e in entries:
        p = os.path.join(OUT_DIR, e["path"])
        if not os.path.isfile(p):
            problems.append("missing %s" % e["path"])
        elif os.path.getsize(p) != e["bytes"]:
            problems.append("size mismatch %s" % e["path"])

    # row-level evidence for every decoded file
    with open(os.path.join(AV, "verify.json"), "w", encoding="utf-8") as f:
        json.dump({"files": sorted(rows.values(), key=lambda r: r["path"]),
                   "manifestEntries": len(entries), "manifestProblems": problems},
                  f, ensure_ascii=False, indent=1)
        f.write("\n")

    # --- receipts -----------------------------------------------------------
    print("VERIFY: %d files decoded to null\n" % len(rows))
    print("%-34s %10s %8s %5s %s" % ("video file", "duration", "bytes", "fps", "size/frames/status"))
    for v in video["videos"]:
        r = rows[v["path"]]
        print("%-34s %10s %8d %5s %dx%d frames=%d %s"
              % (v["path"], human(r["durationMs"]), r["bytes"], v["fps"], v["width"],
                 v["height"], v["frameCount"], "ok" if r["ok"] else "FAIL: %s" % r["error"]))

    print("\n%-10s %6s %10s %10s %s" % ("audio bank", "files", "total dur", "total bytes", "status"))
    for bank in ("bgm", "se"):
        recs = [a for a in audio["streams"] if a["bank"] == bank]
        total_ms = sum(a["durationMs"] or 0 for a in recs)
        total_b = sum(a["bytes"] for a in recs)
        bad = [a for a in recs if not rows[a["path"]]["ok"]]
        print("%-10s %6d %10s %10d %s" % (bank, len(recs), human(total_ms), total_b,
                                          "ok" if not bad else "FAIL %d" % len(bad)))
        for a in recs[:2] + recs[-1:]:
            r = rows[a["path"]]
            print("   %-30s %10s %8d %s" % (a["path"], human(r["durationMs"]), r["bytes"],
                                             "ok" if r["ok"] else "FAIL"))
    bad_all = [p for p, r in rows.items() if not r["ok"]]
    print("\nstreams: found=%d converted=%d failed=%d; videos=%d; manifest entries=%d; decode failures=%d"
          % (audio["totals"]["found"], audio["totals"]["converted"], audio["totals"]["failed"],
             len(video["videos"]), len(entries), len(bad_all)))
    print("manifest self-check: %s" % ("ok" if not problems else problems[:5]))
    print("row-level results: pipeline/out/av/verify.json")
    for p in bad_all:
        print("  FAIL %s %s" % (p, rows[p]["error"]))
    return 0 if not bad_all and not problems else 1


if __name__ == "__main__":
    sys.exit(main())
