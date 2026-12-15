#!/usr/bin/env python3
"""Two evidence checks for the terrain-source question.

1. Sea/land silhouette of each biomemap (value 7 = BiomeAsset 海 = sea).
2. Scan all 9 UnityFS bundles for large raw byte payloads (TextAssets and
   byte[]-heavy assets) - is terrain stored as a blob anywhere?

usage: .venv/bin/python -I pipeline/world/probe_sources.py
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from world import probe_terrain as pt  # noqa: E402

BIOME_SEA = 7


def silhouettes():
    maps = pt.load_biomemaps()
    for name in sorted(maps):
        raw = maps[name]
        w, h = raw[0], raw[1]
        cells = [int.from_bytes(raw[2 + 2 * i:4 + 2 * i], "little") for i in range(w * h)]
        sea = sum(1 for v in cells if (v & 0xFF) == BIOME_SEA)
        # low byte = biome id (BiomeAsset; 7 = 海), high byte = land modifier
        hi_on_sea = sum(1 for v in cells if (v & 0xFF) == BIOME_SEA and (v >> 8))
        hi_on_land = sum(1 for v in cells if (v & 0xFF) != BIOME_SEA and (v >> 8))
        land = len(cells) - sea
        print("%s  %dx%d  sea=%d (%.1f%%) land=%d  highbyte!=0: on sea=%d on land=%d (%.1f%% of land)"
              % (name, w, h, sea, 100.0 * sea / len(cells), land,
                 hi_on_sea, hi_on_land, 100.0 * hi_on_land / max(1, land)))
        step = 2
        for y in range(0, h, step):
            row = ""
            for x in range(0, w, step):
                block = [cells[xx + yy * w] & 0xFF
                         for yy in range(y, min(y + step, h))
                         for xx in range(x, min(x + step, w))]
                row += "." if all(v == BIOME_SEA for v in block) else "#"
            print("  " + row)


def bundle_scan():
    print("=" * 90)
    print("large raw payloads across all UnityFS bundles (>= 64 KiB):")
    for b in game.unity_bundles():
        env = game.load(b)
        big = []
        for path, obj in game.assets(env):
            try:
                size = obj.byte_size
            except Exception:
                continue
            if size >= 65536 and obj.type.name in ("TextAsset", "MonoBehaviour", "RawData"):
                big.append((size, obj.type.name, path))
        big.sort(reverse=True)
        print("  %s: %d large assets" % (b, len(big)))
        for size, tname, path in big[:8]:
            print("     %8d  %-12s %s" % (size, tname, path[:110]))


def main():
    silhouettes()
    bundle_scan()


if __name__ == "__main__":
    main()
