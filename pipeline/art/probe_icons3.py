#!/usr/bin/env python3
"""Probe whether UIIconList sprite names exist in the exported sprite index."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


icons = rows("UIIconListAsset")
paths = {r["_Path"] for r in icons if r.get("_Path")}
sprites = json.load(open(os.path.join(game.OUT_DIR, "art", "sprites", "index.json"), encoding="utf-8"))
entries = sprites.get("sprites", sprites if isinstance(sprites, list) else [])
print("sprite index entries:", len(entries), "fields:", sorted(entries[0].keys()) if entries else None)
names = {}
for e in entries:
    n = e.get("name") or ""
    names.setdefault(n, e)
hit = [p for p in paths if p in names]
print("icon sprite names found in sprite index:", len(hit), "/", len(paths))
print("sample hit:", hit[:5])
if hit:
    print("sample entry:", json.dumps(names[hit[0]], ensure_ascii=False)[:300])
# also check prefix families
pref = {}
for p in paths:
    pref[p[:5]] = pref.get(p[:5], 0) + 1
print("path prefixes:", sorted(pref.items(), key=lambda kv: -kv[1])[:8])
