#!/usr/bin/env python3
"""Compact verification table for the art workstream (read-only receipts).

usage: .venv/bin/python -I pipeline/art/verify.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import unity  # noqa: E402

art = unity.ART_DIR


def j(rel):
    return unity.read_json(os.path.join(art, rel))


def count_files(root, ext):
    n = 0
    for base, _d, files in os.walk(os.path.join(art, root)):
        n += sum(1 for f in files if f.endswith(ext))
    return n


print("== textures ==")
tex = j("textures/_index.json")
print("summary:", tex["summary"])
print("per_format:", json.dumps(tex["per_format"], ensure_ascii=False))
print("png files on disk:", count_files("textures", ".png"))

print()
print("== sprites ==")
sp = j("sprites/index.json")
print("summary:", sp["summary"])

print()
print("== characters ==")
ch = j("characters/_index.json")
print("summary:", ch["summary"])
gltfs = []
for base, _d, files in os.walk(os.path.join(art, "characters")):
    for f in files:
        if f.endswith(".glb"):
            gltfs.append(os.path.join(base, f))
print("glb files on disk:", len(gltfs))
# clip distribution
import collections  # noqa: E402
dist = collections.Counter(c["animations"] for c in ch["characters"])
print("animations-per-character histogram:", dict(sorted(dist.items())))
print("failures:", ch["summary"]["failed"])

print()
print("== animations / animators ==")
an = j("animations/_index.json")
print("clips summary:", an["summary"])
ac = j("animators/_controllers.json")
print("controllers summary:", ac["summary"])
n_anim_files = sum(1 for _b, _d, fs in os.walk(os.path.join(art, "animators")) for f in fs if f.endswith(".json"))
print("animator json files on disk:", n_anim_files)

print()
print("== manifest ==")
mf = j("manifest.json")
print("summary:", mf["summary"])

print()
print("== contract ==")
c = os.path.join(os.path.dirname(art), "..", "..", "contract", "art", "README.md")
print("contract/art/README.md:", "EXISTS" if os.path.exists(os.path.abspath(c)) else "MISSING")
