#!/usr/bin/env python3
"""Read-only verification of the BGParts material pass: coverage, sizes, references, structure.

usage: .venv/bin/python -I pipeline/art/verify_bgp_materials.py
"""
import hashlib
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import game  # noqa: E402
from art import validate_glb  # noqa: E402

BG = os.path.join(game.OUT_DIR, "art", "bgp")


def main():
    index = json.load(open(os.path.join(BG, "index.json"), encoding="utf-8"))
    mats = json.load(open(os.path.join(BG, "materials.json"), encoding="utf-8"))
    parts = index["parts"]
    print("index: count=%d unresolved=%d geometry=%.1f MB textures=%d (%.1f MB)" % (
        index["count"], index["unresolvedParts"], index["totalBytes"] / 1048576,
        index["textureFiles"], index["textureBytes"] / 1048576))
    textured = sum(1 for p in parts if p.get("textured"))
    print("coverage: textured=%d colourOnly=%d none=%d" % (
        textured, sum(1 for p in parts if not p.get("textured") and p.get("materials")),
        sum(1 for p in parts if not p.get("materials"))))
    print("primitives: %d across %d renderers" % (
        sum(p["primitives"] for p in parts), sum(p["renderers"] for p in parts)))
    alpha, dbl, shaders, uv = Counter(), 0, Counter(), 0
    by_key_total = 0
    for key, lst in mats["parts"].items():
        for m in lst:
            alpha[m["alphaMode"]] += 1
            dbl += 1 if m["doubleSided"] else 0
            shaders[m["shader"]] += 1
            if tuple(m["unity"]["uvTransform"][:2]) != (1.0, 1.0) or tuple(m["unity"]["uvTransform"][2:]) != (0.0, 0.0):
                uv += 1
        if not os.path.exists(os.path.join(game.OUT_DIR, "art", "bgp", "%s.glb" % key)):
            print("MISSING glb for part", key)
    print("materials: %d  alphaMode=%s  doubleSided=%d  non-identityUV=%d" % (
        sum(alpha.values()), dict(alpha), dbl, uv))
    print("shaders:", sorted(shaders.items(), key=lambda kv: -kv[1]))
    missing = [sha for sha, t in mats["textures"].items()
               if not os.path.exists(os.path.join(BG, t["uri"]))]
    print("shared PNGs: %d referenced, %d missing on disk, bytes sum=%.1f MB" % (
        len(mats["textures"]), len(missing), sum(t["bytes"] for t in mats["textures"].values()) / 1048576))
    print("missing:", missing[:5])
    bad_hash = []
    for sha, t in mats["textures"].items():
        path = os.path.join(BG, t["uri"])
        if os.path.exists(path):
            with open(path, "rb") as f:
                data = f.read()
            if hashlib.blake2b(data, digest_size=8).hexdigest() != sha or len(data) != t["bytes"]:
                bad_hash.append(sha)
    print("shared PNG sha/content mismatches: %d" % len(bad_hash))
    used_paths = {t for lst in mats["parts"].values() for m in lst for t in m["textures"].values()}
    unref = [sha for sha, t in mats["textures"].items() if t["path"] not in used_paths]
    print("textures written but not referenced by any part material: %d" % len(unref))
    print("MASK entries without alphaCutoff: %d" % sum(
        1 for lst in mats["parts"].values() for m in lst
        if m["alphaMode"] == "MASK" and "alphaCutoff" not in m))
    # structural check (shared validator) + external image references
    bad = []
    for p in parts:
        path = os.path.join(game.OUT_DIR, p["glb"])
        problems, stats = validate_glb.check_glb(path)
        if problems:
            bad.append((p["glb"], problems[:3]))
    print("validator: %d ok, %d failed" % (len(parts) - len(bad), len(bad)))
    for b in bad[:5]:
        print("  FAIL", b)
    print("total output: %.1f MB" % ((index["totalBytes"] + index["textureBytes"]) / 1048576))


if __name__ == "__main__":
    main()
