#!/usr/bin/env python3
"""Identify the two tiny CRI cue-sheet files and check whether they carry audio.

  2e7037cf70ea354b3138cb73e2970bbb.bundle  (labelled bgm_cue_sheet)
  aba8785ad6ca741caa3731bb5873c467.bundle  (labelled dsp_settings)

For each: size, magic, UTF-table presence, AFS2 stub vs the real bgm bank,
HCA payload count, interesting strings. Cross-checks manifest source.containers
to prove which files contributed cues.

usage: .venv/bin/python -I pipeline/av/probe_acb.py
"""
from __future__ import annotations

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
AV = os.path.join(REPO, "pipeline", "out", "av")

FILES = [
    "2e7037cf70ea354b3138cb73e2970bbb.bundle",
    "aba8785ad6ca741caa3731bb5873c467.bundle",
    "4605d41bca1da3305ccdf62ab3367abd.bundle",   # bgm bank, for comparison
    "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle",   # se bank, for comparison
]


def ascii_strings(buf, minlen=4):
    return re.findall(rb"[\x20-\x7e]{%d,}" % minlen, buf)


def main():
    blobs = {}
    for fn in FILES:
        with open(os.path.join(BUNDLE_DIR, fn), "rb") as f:
            blobs[fn] = f.read()

    for fn in FILES:
        buf = blobs[fn]
        print("== %s  %d bytes" % (fn, len(buf)))
        print("   magic[0:16] = %r" % buf[:16])
        utf_at = buf.find(b"@UTF")
        print("   @UTF (ACB/UTF table) at: %s" % (utf_at if utf_at >= 0 else "none"))
        hca = []
        pos = 0
        while True:
            pos = buf.find(cri_parse.HCA_MAGIC, pos)
            if pos < 0:
                break
            hca.append(pos)
            pos += 4
        print("   HCA magic count: %d %s" % (len(hca), hca[:5]))
        base = cri_parse.find_afs2(buf)
        if base >= 0:
            try:
                afs = cri_parse.parse_afs2(buf, base, bounds=False)
                print("   AFS2 stub at %d: count=%d ids[:4]=%s offsets[:4]=%s last=%d"
                      % (base, afs.count, afs.ids[:4], afs.offsets[:4], afs.offsets[-1]))
                if len(buf) - base < afs.offsets[-1]:
                    print("   -> index-only stub: offsets reach %d but only %d bytes follow"
                          % (afs.offsets[-1], len(buf) - base))
            except Exception as e:
                print("   AFS2 at %d: parse failed: %s" % (base, e))
        else:
            print("   no AFS2")
        strs = [s.decode("ascii") for s in ascii_strings(buf)]
        interesting = [s for s in strs if re.search(r"(?i)cue|name|bgm|se|wave|dsp|track|music",
                                                    s)][:15]
        print("   strings (%d total), interesting: %s" % (len(strs), interesting))
        print()

    # stub vs real bgm bank comparison
    print("== stub vs bgm bank ==")
    stub = cri_parse.parse_afs2(blobs[FILES[0]], cri_parse.find_afs2(blobs[FILES[0]]),
                                bounds=False)
    bank = cri_parse.parse_afs2(blobs[FILES[2]], 0)
    print("   ids equal: %s   offsets equal: %s"
          % (stub.ids == bank.ids, stub.offsets == bank.offsets))
    if stub.ids == bank.ids and stub.offsets != bank.offsets:
        print("   offset deltas[:4]: %s"
              % [s - b for s, b in zip(stub.offsets[:4], bank.offsets[:4])])

    # did any cue come from these two files?
    print("\n== manifest source containers ==")
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    counts = {}
    for e in manifest:
        c = e["source"]["container"]
        counts[c] = counts.get(c, 0) + 1
    for c, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        mark = " <-- tiny ACB" if c in FILES[:2] else ""
        print("   %-46s %d entries%s" % (c, n, mark))
    print("   cues contributed by the two tiny files: %d"
          % sum(counts.get(f, 0) for f in FILES[:2]))


if __name__ == "__main__":
    main()
