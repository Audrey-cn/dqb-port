#!/usr/bin/env python3
"""Probe UIIconListAsset rows and how they map onto the exported UI textures."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


icons = rows("UIIconListAsset")
print("rows:", len(icons))
print("fields:", sorted(icons[1].keys()))
for r in icons[1:5]:
    print(json.dumps(r, ensure_ascii=False)[:360])

paths = [r.get("_Path") for r in icons if r.get("_Path")]
print("non-empty paths:", len(paths), "distinct:", len(set(paths)))
print("sample paths:", paths[:8])

tex_index = json.load(open(os.path.join(game.OUT_DIR, "art", "textures", "_index.json"), encoding="utf-8"))
tex = tex_index["textures"]
byname = {}
for e in tex:
    cpath = e.get("containerPath") or ""
    byname[cpath.split("/")[-1]] = e
print("exported textures:", len(tex))
hit = 0
for p in set(paths):
    base = p.split("/")[-1]
    if base in byname or base.replace(".dds", ".png") in byname:
        hit += 1
print("icon paths whose file exists among exported textures:", hit, "/", len(set(paths)))
sample_hit = [p for p in paths if p.split("/")[-1] in byname][:5]
print("sample hit:", sample_hit)
