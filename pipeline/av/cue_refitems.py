#!/usr/bin/env python3
"""Resolve Synth.ReferenceItems blobs and the exact cue reference indirection.

For both ACBs:
  * print every cue whose ReferenceIndex would be out of range for the Waveform
    and for the Synth table;
  * decode each Synth's ReferenceItems blob (4-byte items: u16 type + u16 index,
    candidate reading) and compare with the synth row number;
  * for multi-item synths (nrw>1) print the item lists.

usage: .venv/bin/python -I pipeline/av/cue_refitems.py
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
ACB_FILES = {"bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
             "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle"}


def tables(dump):
    return {t["name"]: t for t in dump["tables"].values()}


def main():
    for bank in ("bgm", "se"):
        dump = json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))
        buf = open(os.path.join(BUNDLE_DIR, ACB_FILES[bank]), "rb").read()
        t = tables(dump)
        cues, names, waves, synths = t["Cue"]["rows"], t["CueName"]["rows"], t["Waveform"]["rows"], t["Synth"]["rows"]
        name_of = {n["CueIndex"]: n["CueName"] for n in names}
        print("=== %s (%d cues, %d synths, %d waves)" % (bank, len(cues), len(synths), len(waves)))

        bad_wave = [(c["CueId"], name_of.get(c["CueId"], "?"), c["ReferenceIndex"])
                    for c in cues if c["ReferenceIndex"] >= len(waves)]
        bad_synth = [(c["CueId"], name_of.get(c["CueId"], "?"), c["ReferenceIndex"])
                     for c in cues if c["ReferenceIndex"] >= len(synths)]
        print("cues with ri >= nWaves: %s" % (bad_wave,))
        print("cues with ri >= nSynths: %s" % (bad_synth,))

        # decode ReferenceItems for all synths
        identity = 0
        multi = []
        distinct = {}
        for i, s in enumerate(synths):
            cell = s["ReferenceItems"]
            blob = buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]
            items = []
            for k in range(0, len(blob), 4):
                a = int.from_bytes(blob[k:k + 2], "big")
                b = int.from_bytes(blob[k + 2:k + 4], "big")
                items.append((a, b))
            distinct[len(items)] = distinct.get(len(items), 0) + 1
            if len(items) == 1 and items[0][1] == i:
                identity += 1
            if len(items) != 1:
                multi.append((i, s["Type"], items))
        print("ReferenceItems item-count histogram: %s" % distinct)
        print("synths whose single item (type, idx==row): %d/%d" % (identity, len(synths)))
        print("multi-item synths (first 15):")
        for m in multi[:15]:
            print("   synth[%d] type=%s items=%s" % m)
        # what do single-item type bytes look like?
        types = {}
        for s in synths:
            cell = s["ReferenceItems"]
            if cell["dataSize"] >= 4:
                a = int.from_bytes(buf[cell["dataOffset"]:cell["dataOffset"] + 2], "big")
                types[a] = types.get(a, 0) + 1
        print("first-item type histogram: %s" % types)

        # Synth Type histogram + ControlWorkArea1 == row?
        st = {}
        cw = 0
        for i, s in enumerate(synths):
            st[s["Type"]] = st.get(s["Type"], 0) + 1
            if s["ControlWorkArea1"] == i:
                cw += 1
        print("Synth.Type histogram: %s, ControlWorkArea1==row: %d/%d" % (st, cw, len(synths)))
        print()


if __name__ == "__main__":
    main()
