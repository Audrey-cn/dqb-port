#!/usr/bin/env python3
"""Probe: resolve which atlas page each material renders, and per-case evidence.

(1) tile-level diff original_block_a001_d vs block_a001_d (and b001 pair)
(2) hue-oracle score of each candidate page pair
(3) per-case table (block -> expected vs got) under the winning layout
(4) who uses the magma/snow chip ranges; magma chips on lava_d (32px tiles)

Read-only. usage: .venv/bin/python -I pipeline/art/probe_pages.py
"""
from __future__ import annotations

import json
import os
import sys

from PIL import Image, ImageChops

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

A001 = -698923798770415817
B001 = -6688504964656208415
C001 = -9133968566779209119
B001D = -7751058891142061241
BLOCK_A = 85371374422109810
BLOCK_B = 2777445912142864483
SNOW = -635480865290562260
LAVA = 7964276726420640810

ORACLE = [
    ("マグマ", "lava"), ("熔岩", "lava"), ("溶岩", "lava"),
    ("雪", "white"), ("氷", "cyan"),
    ("草", "green"), ("芝", "green"), ("葉", "green"), ("苔", "green"), ("緑", "green"),
    ("土", "brown"), ("泥", "brown"), ("木", "brown"), ("材", "brown"),
    ("砂", "sand"),
    ("水", "blue"), ("海", "blue"), ("沼", "blue"),
    ("岩", "grey"), ("石", "grey"), ("鉄", "grey"), ("鋼", "grey"), ("灰", "grey"),
    ("金", "yellow"), ("銅", "yellow"),
    ("煉瓦", "brick"), ("レンガ", "brick"),
    ("硝子", "cyan"), ("ガラス", "cyan"),
]


def load_page(path_id: int) -> Image.Image:
    p = os.path.join(game.OUT_DIR, "art/textures/_orphan/bd3e6c28/%d.png" % path_id)
    return Image.open(p).convert("RGB")


def expected_class(name: str) -> str | None:
    low = (name or "").lower()
    for key, cls in ORACLE:
        if key.lower() in low:
            return cls
    return None


def hue_class(r: float, g: float, b: float) -> str:
    if min(r, g, b) > 158 and max(r, g, b) - min(r, g, b) < 45:
        return "white"
    if r > g + 40 and r > b + 40:
        return "lava" if g > b + 20 else "brick"
    if g > r + 10 and g > b + 10:
        return "green"
    if b > r + 15 and b > g + 5:
        return "blue"
    if g > 140 and b > 140 and r < g - 15:
        return "cyan"
    if abs(r - g) < 25 and abs(g - b) < 25:
        return "grey"
    if r > b + 25 and abs(r - g) < 30 and r > 115:
        return "sand"
    if r > g > b and r - b > 25:
        return "brown"
    if r > 150 and g > 115 and b < 115 and r - b > 55:
        return "yellow"
    return "other"


def tile_mean(img, cid, tw=64, th=64):
    cols, rows = img.width // tw, img.height // th
    x, y = cid % cols, cid // cols
    if not (0 <= x < cols and 0 <= y < rows):
        return None
    st = list(img.crop((x * tw, y * th, x * tw + tw, y * th + th)).resize((8, 8)).getdata())
    n = len(st)
    return (sum(p[0] for p in st) / n, sum(p[1] for p in st) / n, sum(p[2] for p in st) / n)


def tile_diffs(a: Image.Image, b: Image.Image, tw=64, th=64):
    out = []
    for y in range(a.height // th):
        for x in range(a.width // tw):
            ca = a.crop((x * tw, y * th, (x + 1) * tw, (y + 1) * th))
            cb = b.crop((x * tw, y * th, (x + 1) * tw, (y + 1) * th))
            d = ImageChops.difference(ca, cb)
            st = list(d.resize((4, 4)).getdata())
            m = sum(max(p) for p in st) / len(st)
            out.append((m, y * (a.width // tw) + x))
    return out


def run():
    rows = [json.loads(l) for l in open(os.path.join(game.OUT_DIR, "data/joined/block.jsonl"))]
    cases = []
    for r in rows:
        exp = expected_class(r.get("_jlabel") or "") or expected_class((r.get("name") or {}).get("ja") or "")
        if not exp or r["_MaterialId"] == 2:
            continue
        ids = sorted({v for v in r["_TopFaceVariations"] if v})
        if len(ids) == 6:
            cases.append((r["_key"], r.get("_jlabel") or "", r["_MaterialId"], ids, exp))

    print("=== 1. tile diffs between original_ and plain copies ===")
    for label, pa, pb in (("a001", A001, BLOCK_A), ("b001", B001, BLOCK_B)):
        diffs = sorted(tile_diffs(load_page(pa), load_page(pb)), reverse=True)
        big = [(m, i) for m, i in diffs if m > 12]
        print("  %s: tiles with mean|maxdiff|>12: %d / %d; top: %s" % (
            label, len(big), len(diffs), [(round(m), i) for m, i in big[:10]]))

    print("\n=== 2. oracle score per page pair (31 top-face cases, 64x64, row-major, png-top) ===")
    for label, pid0, pid1 in (("original_a001/b001", A001, B001),
                              ("plain_a001/b001", BLOCK_A, BLOCK_B),
                              ("block_001_d both", B001D, B001D)):
        p0, p1 = load_page(pid0), load_page(pid1)
        ok = bad = 0
        for key, name, mat, ids, exp in cases:
            img = p1 if mat == 1 else p0
            means = [tile_mean(img, c) for c in ids]
            if any(m is None for m in means):
                continue
            rgb = tuple(sum(m[i] for m in means) / 6 for i in range(3))
            if hue_class(*rgb) == exp:
                ok += 1
            else:
                bad += 1
        print("  %-22s %d/%d = %.0f%%" % (label, ok, ok + bad, 100 * ok / (ok + bad)))

    print("\n=== 3. per-case table under original_a001/b001 ===")
    p0, p1 = load_page(A001), load_page(B001)
    for key, name, mat, ids, exp in cases:
        img = p1 if mat == 1 else p0
        means = [tile_mean(img, c) for c in ids]
        if any(m is None for m in means):
            print("  block %-3d %-16s mat=%d out-of-range" % (key, name, mat))
            continue
        rgb = tuple(round(sum(m[i] for m in means) / 6) for i in range(3))
        got = hue_class(*rgb)
        print("  block %-3d %-16s mat=%d ids=%s mean=%-15s got=%-6s expect=%-6s %s" % (
            key, name, mat, ids, rgb, got, exp, "" if got == exp else "MISMATCH"))

    print("\n=== 4. chip range users + magma/snow on other pages ===")
    for lo, hi in ((553, 559), (697, 703)):
        users = [r["_key"] for r in rows
                 if any(lo <= v < hi for f in r.values() if isinstance(f, list) for v in f)]
        print("  ids %d..%d used by blocks: %s" % (lo, hi, users))
    for label, pid, tw in (("lava_d", LAVA, 32), ("lava_d", LAVA, 64),
                           ("snow", SNOW, 16), ("snow", SNOW, 32), ("snow", SNOW, 64)):
        img = load_page(pid)
        for nm, rng, exp in (("magma", range(697, 703), "lava"), ("snow", range(553, 559), "white")):
            means = [tile_mean(img, c, tw, tw) for c in rng]
            means = [m for m in means if m]
            if means:
                rgb = tuple(round(sum(m[i] for m in means) / len(means)) for i in range(3))
                print("  %-8s tile=%d %s mean=%-15s got=%s (expect %s)" % (label, tw, nm, rgb, hue_class(*rgb), exp))

    print("\n=== 5. block_001_d role (earth/grass ids at several tile sizes) ===")
    img = load_page(B001D)
    for tw in (32, 64, 128):
        for nm, rng, exp in (("earth", range(41, 47), "brown"), ("grass", range(49, 55), "green")):
            means = [tile_mean(img, c, tw, tw) for c in rng]
            means = [m for m in means if m]
            if means:
                rgb = tuple(round(sum(m[i] for m in means) / len(means)) for i in range(3))
                print("  tile=%3d %-6s mean=%-15s got=%s (expect %s)" % (tw, nm, rgb, hue_class(*rgb), exp))


if __name__ == "__main__":
    run()
