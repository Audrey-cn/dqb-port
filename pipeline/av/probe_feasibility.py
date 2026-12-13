#!/usr/bin/env python3
"""Feasibility probe: AFS2 index layout + HCA cipher state + ffmpeg decode of stream #0.

usage: python3 -I pipeline/av/probe_feasibility.py
"""
import os
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
FFMPEG = os.path.join(REPO, ".venv", "lib", "python3.14", "site-packages", "imageio_ffmpeg",
                      "binaries", "ffmpeg-macos-aarch64-v9.0")
OUT = os.path.join(REPO, "pipeline", "out", "av", "_feasibility")

BANKS = [
    ("bgm", "4605d41bca1da3305ccdf62ab3367abd.bundle", 0),
    ("se", "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle", None),  # embedded AFS2, located by scan
]


def hexdump(b, off, n=64):
    return " ".join("%02x" % x for x in b[off:off + n])


def probe(name, filename, afs2_at):
    path = os.path.join(BUNDLE_DIR, filename)
    with open(path, "rb") as f:
        buf = f.read()
    base = cri_parse.find_afs2(buf) if afs2_at is None else afs2_at
    print("== %s  %s  (%d bytes)" % (name, filename, len(buf)))
    print("   AFS2 magic at %d; head: %s" % (base, hexdump(buf, base, 32)))
    afs = cri_parse.parse_afs2(buf, base)
    print("   endian=%s version=%d offset_size=%d id_size=%d subkey=%d count=%d alignment=%d header_end=%d"
          % (afs.endian, afs.version, afs.offset_size, afs.id_size, afs.subkey, afs.count,
             afs.alignment, afs.header_end))
    print("   first ids: %s ... last: %s" % (afs.ids[:8], afs.ids[-3:]))
    print("   offsets[0..3]=%s offsets[-1]=%d" % (afs.offsets[:4], afs.offsets[-1]))
    if afs.offsets[-1] != len(buf) - base:
        afs.warnings.append("last offset %d != block size %d" % (afs.offsets[-1], len(buf) - base))

    # ground truth: every stream must start with HCA magic, and the offset table must agree
    magics = []
    pos = base
    while True:
        pos = buf.find(cri_parse.HCA_MAGIC, pos)
        if pos < 0:
            break
        magics.append(pos - base)
        pos += 4
    listed = [o for o in afs.offsets]
    far = []
    for i in range(afs.count):
        m = buf.find(cri_parse.HCA_MAGIC, base + afs.offsets[i], base + afs.offsets[i + 1])
        if m < 0 or m - (base + afs.offsets[i]) >= 32:
            far.append((i, None if m < 0 else m - (base + afs.offsets[i])))
    print("   HCA magics in block=%d, streams with pad<32 before magic=%d/%d"
          % (len(magics), afs.count - len(far), afs.count))
    if far:
        print("   offsets with pad >=32 or no magic: %s" % far[:8])
    if far:
        print("   offsets with pad >=32 or no magic: %s" % far[:8])
    print("   first magic offsets: %s" % magics[:4])

    # stream 0 header (magic may sit a few pad bytes after the stored offset)
    data = afs.stream_slice(buf, 0)
    hca = cri_parse.parse_hca(data, 0)
    print("   stream#0: id=%s bytes=%d hca_version=0x%04x header_size=%d"
          % (afs.ids[0], len(data), hca.version, hca.header_size))
    for tag, p in hca.chunks:
        print("     chunk %-4s payload=%s" % (tag, p[:24].hex()))
    print("   cipher_type=%r encrypted=%s channels=%r sample_rate=%r frames=%r block=%r loop=%r..%r dur_ms=%r"
          % (hca.cipher_type, hca.encrypted, hca.channels, hca.sample_rate, hca.frame_count,
             hca.block_size, hca.loop_start, hca.loop_end, hca.duration_ms))

    # decode test: one decode pass with volumedetect (stream line + levels in stderr)
    os.makedirs(OUT, exist_ok=True)
    src = os.path.join(OUT, "%s_stream0.hca" % name)
    with open(src, "wb") as f:
        f.write(data)
    vd = subprocess.run([FFMPEG, "-nostdin", "-v", "info", "-y", "-i", src,
                         "-af", "volumedetect", "-f", "null", os.devnull],
                        capture_output=True, text=True)
    stream_line = next((l.strip() for l in vd.stderr.splitlines() if "Stream #" in l), "none")
    print("   decode rc=%d" % vd.returncode)
    print("   stream line: %s" % stream_line)
    for l in vd.stderr.splitlines():
        if "mean_volume" in l or "max_volume" in l:
            print("   %s" % l.strip())
    if vd.returncode != 0:
        print("   ffmpeg stderr tail: %s" % vd.stderr.strip().splitlines()[-3:])
    print()
    for w in afs.warnings:
        print("   WARNING: %s" % w)
    return afs, data


def main():
    if not os.access(FFMPEG, os.X_OK):
        raise SystemExit("ffmpeg missing at %s" % FFMPEG)
    for name, fn, at in BANKS:
        probe(name, fn, at)
    # keep the cut samples as receipts; they are tiny next to the banks
    print("workdir: %s" % OUT)


if __name__ == "__main__":
    main()
