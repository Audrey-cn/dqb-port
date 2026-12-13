#!/usr/bin/env python3
"""Dump the CRI ACB cue sheets' nested UTF tables to JSON.

Parses the BGM ACB (2e7037cf..., 62 cues / 60 waves) and the SE ACB
(dda081ec..., cues + embedded AFS2 bank @80320), then writes one JSON per ACB
under pipeline/out/av/acb/ with every nested table's columns and rows, so the
cue name -> cue id -> waveform -> AWB stream id chain can be read off directly.

usage: .venv/bin/python -I pipeline/av/acb_dump.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402
import utf_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
OUT = os.path.join(REPO, "pipeline", "out", "av", "acb")

ACBS = {
    "bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
    "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle",
}


def jsonable(v):
    if isinstance(v, tuple) and len(v) == 3 and v[0] == "data":
        return {"dataOffset": v[1], "dataSize": v[2]}
    return v


def main():
    os.makedirs(OUT, exist_ok=True)
    for bank, fn in ACBS.items():
        path = os.path.join(BUNDLE_DIR, fn)
        with open(path, "rb") as f:
            buf = f.read()
        root = utf_parse.parse_utf(buf, 0)
        print("== %s ACB (%s) root table %r: %d cols x %d rows"
              % (bank, fn[:8], root.name, len(root.columns), len(root.rows)))

        tables = {}
        # every nested @UTF inside the root block, parsed and keyed by its own name
        for off in utf_parse.find_nested(buf, 0)[1:]:
            try:
                t = utf_parse.parse_utf(buf, off)
            except ValueError as e:
                print("   nested @UTF at %d: SKIP %s" % (off, e))
                continue
            key = "%s@%d" % (t.name, off)
            tables[key] = {
                "offset": off,
                "name": t.name,
                "rowCount": len(t.rows),
                "rowLength": t.row_length,
                "columns": [{"name": c.name, "type": c.type, "storage": c.storage,
                             "constant": jsonable(c.constant)} for c in t.columns],
                "rows": [{k: jsonable(v) for k, v in r.items()} for r in t.rows],
            }
            print("   nested %-28s @%-6d %4d rows x %2d bytes  cols=%s"
                  % (t.name, off, len(t.rows), t.row_length,
                     ",".join(c.name for c in t.columns)))

        # root row: scalar fields + nested-table pointers + raw data cells
        root_row = {k: jsonable(v) for k, v in root.rows[0].items()}
        dump = {
            "file": fn,
            "rootTable": root.name,
            "rootColumns": [{"name": c.name, "type": c.type, "storage": c.storage} for c in root.columns],
            "rootRow": root_row,
            "tables": tables,
        }

        # AFS2 TOC (SE bank embeds the real one; BGM ACB embeds an index-only stub)
        base = cri_parse.find_afs2(buf)
        if base >= 0:
            afs = cri_parse.parse_afs2(buf, base, bounds=False)
            dump["afs2"] = {"offset": base, "count": afs.count, "ids": afs.ids,
                            "offsets": afs.offsets, "endian": afs.endian}
            print("   AFS2 @%d: %d streams (ids %s..%s)" % (base, afs.count, afs.ids[:3], afs.ids[-3:]))

        out_path = os.path.join(OUT, "%s_acb.json" % bank)
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(dump, f, ensure_ascii=False, indent=1)
        print("   -> %s" % out_path)
        print()


if __name__ == "__main__":
    main()
