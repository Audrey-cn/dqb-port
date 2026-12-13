#!/usr/bin/env python3
"""Read-only probe: channel statistics of a texture PNG, overall and per alpha-mask region.

usage: python3 -I pipeline/art/probe_normalmap.py <png under pipeline/out>
"""
import os
import sys
from collections import Counter

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402


def main():
    path = os.path.join(game.OUT_DIR, sys.argv[1])
    img = Image.open(path).convert("RGBA")
    w, h = img.size
    px = list(img.get_flattened_data()) if hasattr(img, "get_flattened_data") else list(img.getdata())
    hist = [Counter() for _ in range(4)]
    for p in px:
        for c in range(4):
            hist[c][p[c]] += 1
    n = w * h
    for c, name in enumerate("RGBA"):
        top = hist[c].most_common(3)
        print("%s: distinct=%d top=%s (%.1f%% in top1)" % (name, len(hist[c]), top, 100.0 * top[0][1] / n))
    groups = {"A=0": [], "A=255": [], "A=other": []}
    for p in px:
        key = "A=0" if p[3] == 0 else ("A=255" if p[3] == 255 else "A=other")
        groups[key].append(p)
    for key, pts in groups.items():
        if not pts:
            continue
        means = [sum(p[c] for p in pts) / len(pts) for c in range(4)]
        # would a reconstructed z make sense? x,y in [-1,1] from R,G
        bad = sum(1 for p in pts if ((p[0] / 127.5 - 1) ** 2 + (p[1] / 127.5 - 1) ** 2) > 1.0)
        print("%-8s n=%7d mean=(%.1f, %.1f, %.1f, %.1f)  out-of-unit-circle(x,y)=%d (%.1f%%)" % (
            key, len(pts), *means, bad, 100.0 * bad / len(pts)))


if __name__ == "__main__":
    main()
