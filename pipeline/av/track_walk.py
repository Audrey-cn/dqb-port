#!/usr/bin/env python3
"""Decode the Sequence -> Track -> TrackEvent/Command -> Synth -> Waveform chain.

Prints for both banks: Track rows (per-row fields + constants), TrackEvent
command blobs, SeqCommand/TrackCommand blobs, and the per-sequence track lists.

usage: .venv/bin/python -I pipeline/av/track_walk.py
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")
FILES = {"bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
         "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle"}


def main():
    for bank in ("bgm", "se"):
        buf = open(os.path.join(BUNDLE_DIR, FILES[bank]), "rb").read()
        dump = json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))
        t = {x["name"]: x for x in dump["tables"].values()}
        print("=== %s" % bank)

        tr = t["Track"]["rows"]
        print("Track per-row columns: %s"
              % [c["name"] for c in t["Track"]["columns"] if c["storage"] == "per-row"])
        for i in range(min(6, len(tr))):
            print("  track[%d] = %s" % (i, tr[i]))

        te = t["TrackEvent"]["rows"]
        print("TrackEvent rows: %d; command blobs (first 6):" % len(te))
        for i in range(min(6, len(te))):
            cell = te[i]["Command"]
            blob = buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]
            print("  event[%d] len=%d hex=%s" % (i, len(blob), blob.hex()))

        for tname in ("SeqCommand", "TrackCommand", "SynthCommand"):
            if tname not in t:
                continue
            rows = t[tname]["rows"]
            print("%s rows: %d; blobs (first 8):" % (tname, len(rows)))
            for i in range(min(8, len(rows))):
                cell = rows[i]["Command"]
                blob = buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]
                print("  cmd[%d] len=%d hex=%s" % (i, len(blob), blob.hex()))

        seqs = t["Sequence"]["rows"]
        print("sequence -> track lists (first 6 + any NumTracks>1):")
        for i, s in enumerate(seqs):
            cell = s["TrackIndex"]
            blob = buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]
            tracks = [int.from_bytes(blob[k:k + 2], "big") for k in range(0, len(blob), 2)]
            if i < 6 or len(tracks) > 1:
                print("  seq[%d] tracks=%s cmdIdx=%s type=%s" % (i, tracks, s["CommandIndex"], s["Type"]))
        print()


if __name__ == "__main__":
    main()
