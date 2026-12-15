#!/usr/bin/env python3
"""Probe: prove the chip-id -> atlas-grid layout by pixel evidence.

Brute-forces tile shape (32/64/128 px, square or rectangular), V orientation and
index order, scoring each hypothesis by hue agreement on top faces of blocks whose
Japanese name implies a colour. Prints per-case evidence for canonical blocks.

Read-only. usage: .venv/bin/python -I pipeline/art/probe_layout.py
"""
from __future__ import annotations

import json
import os
import sys
from collections import defaultdict

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

A001 = -698923798770415817
B001 = -6688504964656208415
C001 = -9133968566779209119
B001D = -7751058891142061241  # block_001_d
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
    if r > g + 40 and r > b + 40:
        return "lava" if g > b + 20 else "brick"
    if g > r + 10 and g > b + 10:
        return "green"
    if b > r + 15 and b > g + 5:
        return "blue"
    if min(r, g, b) > 175:
        return "white"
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


def tile_mean(img, cid, tw, th, yflip, colmajor):
    cols, rows = img.width // tw, img.height // th
    if colmajor:
        y, x = cid % rows, cid // rows
    else:
        x, y = cid % cols, cid // cols
    if not (0 <= x < cols and 0 <= y < rows):
        return None
    py = (rows - 1 - y) * th if yflip else y * th
    px = x * tw
    st = list(img.crop((px, py, px + tw, py + th)).resize((8, 8)).getdata())
    n = len(st)
    return (sum(p[0] for p in st) / n, sum(p[1] for p in st) / n, sum(p[2] for p in st) / n)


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
    print("oracle cases (top faces): %d" % len(cases))

    pages = {m: load_page(p) for m, p in ((0, A001), (1, B001), (3, A001), (4, A001))}

    results = []
    for tw in (32, 64, 128):
        for th in (32, 64, 128):
            for yflip in (False, True):
                for colmajor in (False, True):
                    ok = bad = 0
                    detail = defaultdict(lambda: defaultdict(int))
                    for key, name, mat, ids, exp in cases:
                        img = pages[mat]
                        means = [tile_mean(img, c, tw, th, yflip, colmajor) for c in ids]
                        if any(m is None for m in means):
                            continue
                        rgb = tuple(sum(m[i] for m in means) / 6 for i in range(3))
                        got = hue_class(*rgb)
                        if got == exp:
                            ok += 1
                        else:
                            bad += 1
                        detail[exp][got] += 1
                    if ok + bad >= 20:
                        results.append((ok / (ok + bad), tw, th, yflip, colmajor, ok, bad,
                                        {k: dict(v) for k, v in detail.items()}))
    print("\n=== hypotheses with full coverage (>=20 cases) ===")
    for score, tw, th, yflip, cm, ok, bad, detail in sorted(results, reverse=True)[:8]:
        print("%5.1f%%  tile=%dx%d yflip=%-5s colmajor=%-5s  %d/%d" % (
            score * 100, tw, th, yflip, cm, ok, ok + bad))
        print("        %s" % detail)

    # per-case evidence for canonical blocks on a001/b001
    print("\n=== per-tile evidence (block 2 earth top 41..46, block 3 grass top 49..54,")
    print("    block 18 snow 553..558, block 24 magma 697..702, block 1 bedrock 817..822 on b001) ===")
    for label, img, ids in (("earth-top a001", pages[0], range(41, 47)),
                            ("grass-top a001", pages[0], range(49, 55)),
                            ("snow a001", pages[0], range(553, 559)),
                            ("magma a001", pages[0], range(697, 703)),
                            ("bedrock-top b001", pages[1], range(817, 823))):
        for tw, th, yflip in ((64, 64, False), (64, 64, True), (64, 32, False), (64, 32, True),
                              (32, 32, False), (128, 128, False)):
            means = [tile_mean(img, c, tw, th, yflip, False) for c in ids]
            if any(m is None for m in means):
                print("  %-18s tile=%3dx%-3d yflip=%-5s -> out of range" % (label, tw, th, yflip))
                continue
            rgb = tuple(round(sum(m[i] for m in means) / 6) for i in range(3))
            print("  %-18s tile=%3dx%-3d yflip=%-5s mean=%s class=%s" % (
                label, tw, th, yflip, rgb, hue_class(*rgb)))

    # which page do snow/magma chips look right on?
    print("\n=== snow/magma candidates across pages (tile 64x64 yflip=False row-major) ===")
    for pname, pid in (("original_block_a001_d", A001), ("original_block_b001_d", B001),
                       ("block_001_d", B001D), ("block_a001_d", BLOCK_A), ("block_b001_d", BLOCK_B),
                       ("snow", SNOW), ("lava_d", LAVA)):
        img = load_page(pid)
        for label, ids, exp in (("snow", range(553, 559), "white"), ("magma", range(697, 703), "lava")):
            means = [tile_mean(img, c, 64, 64, False, False) for c in ids]
            means = [m for m in means if m]
            if means:
                rgb = tuple(round(sum(m[i] for m in means) / len(means)) for i in range(3))
                print("  %-24s %-6s mean=%s class=%s (expect %s)" % (pname, label, rgb, hue_class(*rgb), exp))
            else:
                print("  %-24s %-6s out of range" % (pname, label))

    print("\n=== block_c001_d colour palette ===")
    img = load_page(C001)
    print("  size:", img.size)
    for r in rows:
        if r["_MaterialId"] != 2:
            continue
        ids = sorted({v for v in r["_TopFaceVariations"] if v})
        px = [img.getpixel(((c - 1) % 16, (c - 1) // 16)) for c in ids]
        print("  block %-3d %-12s ids=%s px(id-1)=%s" % (r["_key"], r.get("_jlabel") or "", ids, px))


if __name__ == "__main__":
    run()
