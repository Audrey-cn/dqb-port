#!/usr/bin/env python3
"""Cross-check m_indestructible box against decoded cell values.

If the box interior is mostly one value, that value is likely the
'indestructible' block (BlockParam key 0 = 破壊不可能). If the box is
degenerate everywhere, the field is unused in these assets.

usage: .venv/bin/python -I pipeline/world/probe_indestructible.py
"""
from __future__ import annotations

import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from world import inspect_blocks as ib  # noqa: E402


def main():
    data, header = ib.load_all()
    nondeg = 0
    valhist = collections.Counter()
    examples = []
    for name in sorted(data):
        h, d = header[name], data[name]
        mn = [h.get("m_indestructibleMinX", 0), h.get("m_indestructibleMinY", 0), h.get("m_indestructibleMinZ", 0)]
        mx = [h.get("m_indestructibleMaxX", 0), h.get("m_indestructibleMaxY", 0), h.get("m_indestructibleMaxZ", 0)]
        if mn == mx and mn == [0, 0, 0]:
            continue
        nondeg += 1
        sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
        grid = ib.decode(bytes(d["m_blocks"]), sx, sy, sz)
        vals = collections.Counter()
        for x in range(mn[0], mx[0] + 1):
            for y in range(mn[1], mx[1] + 1):
                for z in range(mn[2], mx[2] + 1):
                    v = grid.get((x, y, z))
                    if v is not None:
                        vals[v] += 1
        valhist.update(vals)
        if len(examples) < 10:
            examples.append((name, mn, mx, vals.most_common(5)))
    print("levels with non-degenerate indestructible box: %d / %d" % (nondeg, len(data)))
    print("value histogram inside boxes: %s" % valhist.most_common(10))
    for e in examples:
        print("  %s box %s..%s values %s" % e)


if __name__ == "__main__":
    main()
