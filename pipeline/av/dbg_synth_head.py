#!/usr/bin/env python3
"""Verify nested-table num_rows straight from the raw headers, and dump the
BGM/SE Sequence + Synth item chains to settle the cue reference indirection."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import utf_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")
FILES = {"bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
         "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle"}

for bank in ("bgm", "se"):
    buf = open(os.path.join(BUNDLE_DIR, FILES[bank]), "rb").read()
    dump = json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))
    t = {x["name"]: x for x in dump["tables"].values()}
    print("=== %s" % bank)
    for name in ("Cue", "CueName", "Synth", "Sequence", "Track"):
        off = t[name]["offset"]
        hdr_rows = int.from_bytes(buf[off + 0x1C:off + 0x20], "big")
        hdr_cols = int.from_bytes(buf[off + 0x18:off + 0x1A], "big")
        hdr_len = int.from_bytes(buf[off + 0x1A:off + 0x1C], "big")
        print("  %-10s @%-6d header: cols=%d rowlen=%d rows=%d   (parsed rows=%d)"
              % (name, off, hdr_cols, hdr_len, hdr_rows, t[name]["rowCount"]))

    # Sequence rows sample
    seqs = t["Sequence"]["rows"]
    print("  Sequence columns: %s" % [(c["name"], c["type"], c["storage"]) for c in t["Sequence"]["columns"]])
    for i in (0, 1, 61 if bank == "bgm" else 666):
        if i < len(seqs):
            print("  seq[%d] = %s" % (i, {k: v for k, v in seqs[i].items()}))

    # Synth items: (type, idx) per row, plus which cue references the synth
    synths = t["Synth"]["rows"]
    cues = t["Cue"]["rows"]
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}
    cue_of_synth = {}
    for r, c in enumerate(cues):
        cue_of_synth.setdefault(c["ReferenceIndex"], []).append((c["CueId"], names.get(r, "?")))
    nonid = []
    for i, s in enumerate(synths):
        cell = s["ReferenceItems"]
        blob = buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]
        items = [(int.from_bytes(blob[k:k + 2], "big"), int.from_bytes(blob[k + 2:k + 4], "big"))
                 for k in range(0, len(blob), 4)]
        if not (len(items) == 1 and items[0][1] == i):
            nonid.append((i, items, cue_of_synth.get(i)))
    print("  non-identity synths (%d):" % len(nonid))
    for row in nonid[:25]:
        print("    synth[%d] items=%s cue=%s" % row)
    print()
