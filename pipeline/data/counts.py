#!/usr/bin/env python3
"""Row counts of every exported table: the baseline to compare the running game against.

Counts the rows of the default tables and of every localized variant directly from
the exported JSON files, and states for each variant how it sits against its default.

Writes pipeline/out/data/_counts.json.

usage: python3 -I pipeline/data/counts.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/data/
from common import game  # noqa: E402
import gop_tables  # noqa: E402


def main():
    game.require_game()
    gop = gop_tables.Gop()
    directory = os.path.join(game.OUT_DIR, gop_tables.TABLE_DIR)
    tables = {}
    totals = {"baseTables": 0, "baseRows": 0, "variantTables": 0, "variantRows": 0}
    for name in sorted(gop.index):
        if name.startswith("_"):
            continue
        with open(os.path.join(directory, "%s.json" % name), encoding="utf-8") as f:
            data = json.load(f)
        if "assetList" not in data:
            tables[name] = {"class": gop.index[name]["class"], "rows": None, "shape": "plain lists"}
            continue
        rows = data["assetList"]
        keys = [r["_key"] for r in rows]
        rec = {"class": gop.index[name]["class"], "rows": len(rows)}
        if rows:
            rec["keyMin"], rec["keyMax"] = min(keys), max(keys)
        base, lang = gop_tables.split_name(name)
        if lang:
            totals["variantTables"] += 1
            totals["variantRows"] += len(rows)
        else:
            totals["baseTables"] += 1
            totals["baseRows"] += len(rows)
        tables[name] = rec
    for base in sorted(gop.base_tables):
        tables[base]["variants"] = {lang: {"table": variant, "rows": tables[variant]["rows"],
                                           "sameRowCount": tables[variant]["rows"] == tables[base]["rows"]}
                                    for lang, variant in sorted(gop.variants[base].items())}
    game.dump_json("data/_counts.json", {"_meta": {"source": gop_tables.TABLE_DIR, "note": "rows = len(assetList) of the exported table"}, "totals": totals, "tables": tables})
    print("default tables: %d, rows: %d" % (totals["baseTables"], totals["baseRows"]))
    print("localized variant tables: %d, rows: %d" % (totals["variantTables"], totals["variantRows"]))
    small = [(b, lang, tables[v]["rows"], tables[b]["rows"]) for b in gop.base_tables for lang, v in gop.variants[b].items()
             if tables[v]["rows"] != tables[b]["rows"]]
    print("variants with a row count different from their default: %d %s" % (len(small), small))
    empty = [n for n in gop.base_tables if tables[n]["rows"] == 0]
    print("empty tables: %s" % empty)
    top = sorted(((t["rows"], n) for n, t in tables.items() if t.get("rows")), reverse=True)[:12]
    print("largest default tables: %s" % ", ".join("%s=%d" % (n[:-len("Asset")], c) for c, n in top if n in gop.base_tables)[:300])
    print("wrote %s" % os.path.join(game.OUT_DIR, "data", "_counts.json"))


if __name__ == "__main__":
    main()
