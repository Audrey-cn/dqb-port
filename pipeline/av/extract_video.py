#!/usr/bin/env python3
"""Convert the two CRI USM movies into Web-native files.

2619...bundle  VP9 (profile 2) + ADX 5.1 -> IVF reassembled from @SFV chunks -> WebM (VP9 copy + Opus)
680c...bundle  H.264 High + ADX 5.1      -> MP4 (H.264 copy + AAC)

ffmpeg's USM demuxer drops the chunk that carries the IVF header and the first
VP9 keyframe, so libvpx fails on it. We rebuild a plain IVF file from the
container (DKIF header + one IVF frame record per @SFV chunk) and let ffmpeg
copy the VP9 bitstream untouched.

usage: python3 -I pipeline/av/extract_video.py
"""
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
OUT_DIR = os.path.join(REPO, "pipeline", "out")
VIDEO_DIR = os.path.join(OUT_DIR, "av", "video")
FFMPEG = os.path.join(REPO, ".venv", "lib", "python3.14", "site-packages", "imageio_ffmpeg",
                      "binaries", "ffmpeg-macos-aarch64-v9.0")

VIDEOS = [
    "26194812027601c5c59747e41f3a4916.bundle",
    "680c9cb3f68935492ad19b523de31f99.bundle",
]


def rel(path):
    return os.path.relpath(path, OUT_DIR).replace(os.sep, "/")


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def probe(path, decode=True):
    """Parse ffmpeg's banner (and, with decode=True, a full decode-to-null pass)."""
    cmd = [FFMPEG, "-hide_banner", "-i", path]
    if decode:
        cmd += ["-f", "null", "-v", "info", os.devnull]
    r = run(cmd)
    out = r.stderr
    info = {"durationMs": None, "video": None, "audio": None, "pixFmt": None,
            "width": None, "height": None, "fps": None, "codec": None, "channels": None,
            "sampleRate": None, "frameCount": None}
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", out)
    if m:
        info["durationMs"] = round((int(m.group(1)) * 3600 + int(m.group(2)) * 60
                                    + float(m.group(3))) * 1000)
    vline = next((ln for ln in out.splitlines() if "Stream #" in ln and "Video:" in ln), "")
    if vline:
        m = re.search(r"Video: (\w+)", vline)
        info["codec"] = m.group(1) if m else None
        m = re.search(r"Video: \w+ \(([^)]*)\)", vline)
        info["profile"] = m.group(1) if m else None
        m = re.search(r"Video: \w+(?: \([^)]*\))?(?: \([^)]*\))?, ([a-zA-Z0-9]+)", vline)
        info["pixFmt"] = m.group(1) if m else None
        m = re.search(r"(\d{3,})x(\d{3,})", vline)
        if m:
            info["width"], info["height"] = int(m.group(1)), int(m.group(2))
        m = re.search(r"(\d+(?:\.\d+)?) fps", vline)
        if m:
            info["fps"] = float(m.group(1))
    m = re.search(r"Audio: (\w+)[^,]*, (\d+) Hz, ([^,]+)", out)
    if m:
        info["audioCodec"] = m.group(1)
        info["sampleRate"] = int(m.group(2))
        info["channels"] = m.group(3)
    if decode:
        frames = [int(x) for x in re.findall(r"frame=\s*(\d+)", out)]
        if frames:
            info["frameCount"] = max(frames)
        info["decodeRc"] = r.returncode
        info["errors"] = [ln for ln in out.splitlines() if "rror" in ln][-5:]
    else:
        info["decodeRc"] = None
        info["errors"] = []
    return info


def assemble_ivf(chunks):
    """Rebuild a standard IVF from USM @SFV payloads. Returns (bytes, stats)."""
    header = None
    frames = []
    mismatches = 0
    for c in chunks:
        if c.tag != "@SFV" or c.payload_type != 0 or not c.payload:
            continue
        if c.payload[:4] == b"DKIF":
            if header is None:
                header = c.payload
            continue
        rsize = struct.unpack_from("<I", c.payload, 0)[0]
        if rsize + 12 != len(c.payload):
            mismatches += 1
        frames.append(c.payload)
    if header is None:
        raise ValueError("no IVF (DKIF) chunk found")
    hdr = header[:32]
    declared = struct.unpack_from("<I", hdr, 24)[0]
    stats = {"ivfWidth": struct.unpack_from("<H", hdr, 12)[0],
             "ivfHeight": struct.unpack_from("<H", hdr, 14)[0],
             "ivfFpsNum": struct.unpack_from("<I", hdr, 16)[0],
             "ivfFpsDen": struct.unpack_from("<I", hdr, 20)[0],
             "ivfDeclaredFrames": declared,
             "frameRecords": len(frames),
             "recordMismatches": mismatches}
    if len(frames) + 1 != declared:
        stats["frameCountWarning"] = "records+1=%d != declared=%d" % (len(frames) + 1, declared)
    return header + b"".join(frames), stats


def convert_one(name):
    src = os.path.join(BUNDLE_DIR, name)
    vid = name.split(".")[0][:8]
    with open(src, "rb") as f:
        buf = f.read()
    chunks = list(cri_parse.iter_usm_chunks(buf))
    counts = {}
    for c in chunks:
        counts[c.tag] = counts.get(c.tag, 0) + 1
    src_info = probe(src, decode=False)
    dkif = next((c for c in chunks if c.tag == "@SFV" and c.payload[:4] == b"DKIF"), None)

    tmpdir = tempfile.mkdtemp(prefix="dqbvid_", dir=os.path.join(OUT_DIR, "av"))
    try:
        if dkif is not None:
            ivf_bytes, ivf_stats = assemble_ivf(chunks)
            ivf = os.path.join(tmpdir, "video.ivf")
            with open(ivf, "wb") as f:
                f.write(ivf_bytes)
            out = os.path.join(VIDEO_DIR, vid + ".webm")
            cmd = [FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-y",
                   "-f", "ivf", "-i", ivf, "-i", src,
                   "-map", "0:v:0", "-map", "1:a:0",
                   "-c:v", "copy", "-c:a", "libopus", "-b:a", "192k", "-vbr", "on",
                   "-map_metadata", "-1", "-f", "webm", out]
            strategy = "vp9-ivf-remux"
            container = "webm"
        else:
            codec = (src_info.get("codec") or "").lower()
            if codec not in ("h264",):
                raise ValueError("unsupported USM video codec %r" % codec)
            ivf_stats = None
            # Single-pass muxing of USM video+ADX into MP4 loses the audio track
            # (timestamp clash), so the soundtrack is encoded to a sidecar first.
            sidecar = os.path.join(tmpdir, "audio.m4a")
            ra = run([FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-y",
                      "-i", src, "-map", "0:a:0", "-c:a", "aac", "-b:a", "192k",
                      "-map_metadata", "-1", "-f", "mp4", sidecar])
            if ra.returncode != 0 or not os.path.isfile(sidecar):
                raise RuntimeError("audio sidecar failed: %s" % ra.stderr.strip()[-500:])
            out = os.path.join(VIDEO_DIR, vid + ".mp4")
            cmd = [FFMPEG, "-nostdin", "-hide_banner", "-v", "error", "-y",
                   "-i", src, "-i", sidecar,
                   "-map", "0:v:0", "-map", "1:a:0",
                   "-c:v", "copy", "-c:a", "copy",
                   "-movflags", "+faststart", "-map_metadata", "-1", "-f", "mp4", out]
            strategy = "h264-remux+aac-sidecar"
            container = "mp4"
        r = run(cmd)
        if r.returncode != 0 or not os.path.isfile(out):
            raise RuntimeError("ffmpeg mux failed: %s" % r.stderr.strip()[-500:])
        info = probe(out, decode=False)          # container stream metadata
        dec = probe(out, decode=True)            # full decode check + frame count
        info["frameCount"] = dec["frameCount"]
        info["decodeRc"] = dec["decodeRc"]
        info["errors"] = dec["errors"]
        return {
            "id": "video_" + vid,
            "container": name,
            "path": rel(out),
            "bytes": os.path.getsize(out),
            "format": container,
            "strategy": strategy,
            "sourceCodec": src_info.get("codec"),
            "sourceProfile": src_info.get("profile"),
            "sourcePixFmt": src_info.get("pixFmt"),
            "width": info.get("width"),
            "height": info.get("height"),
            "fps": info.get("fps"),
            "durationMs": info.get("durationMs"),
            "videoCodec": info.get("codec"),
            "pixFmt": info.get("pixFmt"),
            "frameCount": info.get("frameCount"),
            "audioCodec": info.get("audioCodec"),
            "audioSampleRate": info.get("sampleRate"),
            "audioChannels": info.get("channels"),
            "usmSections": counts,
            "alphaPlane": counts.get("@ALP", 0) > 0,
            "subtitles": counts.get("@SBT", 0) > 0,
            "ivf": ivf_stats,
            "decodeRc": info.get("decodeRc"),
            "decodeErrors": info.get("errors"),
        }
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def main():
    os.makedirs(VIDEO_DIR, exist_ok=True)
    records = []
    errors = []
    for name in VIDEOS:
        try:
            rec = convert_one(name)
            records.append(rec)
            print("OK  %s -> %s (%d bytes, %.0fs, %dx%d @%sfps, frames=%s)"
                  % (name, rec["path"], rec["bytes"], (rec["durationMs"] or 0) / 1000,
                     rec["width"] or 0, rec["height"] or 0, rec["fps"], rec["frameCount"]))
        except Exception as e:
            errors.append({"container": name, "error": str(e)})
            print("FAIL %s: %s" % (name, e))
    index = {"videos": records, "errors": errors,
             "totals": {"found": len(VIDEOS), "converted": len(records), "failed": len(errors)}}
    with open(os.path.join(VIDEO_DIR, "_index.json"), "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("totals:", index["totals"])


if __name__ == "__main__":
    main()
