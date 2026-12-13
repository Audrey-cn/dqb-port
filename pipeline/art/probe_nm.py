#!/usr/bin/env python3
"""Read-only probe: scan exported PNGs for the DXT5nm signature (R = 1, B unused, X in alpha, Y in green).

usage: python3 -I pipeline/art/probe_nm.py [name-suffix-regex]
"""
import os
import re
import sys
from collections import Counter

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

Image.MAX_IMAGE_PIXELS = None


def main():
    pat = re.compile(sys.argv[1] if len(sys.argv) > 1 else "_n$")
    idx = __import__("json").load(open(os.path.join(game.OUT_DIR, "art/textures/_index.json"), encoding="utf-8"))
    stats = Counter()
    hits = []
    for e in idx["textures"]:
        if e["status"] != "ok" or not pat.search(e["name"]):
            continue
        img = Image.open(os.path.join(game.OUT_DIR, e["path"])).convert("RGBA")
        n = img.size[0] * img.size[1]
        hr, hg, hb, ha = (img.histogram()[c * 256:(c + 1) * 256] for c in range(4))
        r255 = sum(hr[250:]) / n
        b_ext = (sum(hb[:6]) + sum(hb[250:])) / n
        a_flat = max(ha) / n
        signature = r255 > 0.95 and b_ext > 0.95 and a_flat < 0.95
        stats[(e["format"], "dxt5nm" if signature else "rgb")] += 1
        if signature and len(hits) < 12:
            hits.append((e["name"], e["format"], e["width"], e["height"], round(r255, 3), round(b_ext, 3), round(a_flat, 3)))
        del img
    print("scanned textures matching %r:" % pat.pattern)
    for k, v in sorted(stats.items()):
        print("   %-16s %-8s %d" % (k[0], k[1], v))
    print("DXT5nm-signature examples:", hits)


if __name__ == "__main__":
    main()
