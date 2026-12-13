#!/usr/bin/env python3
"""Probe BlockParamAsset / BlockAsset: id range, gaps, what 0 and 255 mean.

usage: .venv/bin/python -I pipeline/world/probe_blocktable.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def load(name):
    with open(os.path.join(GOP, name), encoding="utf-8") as f:
        return json.load(f)["assetList"]


def main():
    bp = load("BlockParamAsset.json")
    ba = load("BlockAsset.json")
    keys = sorted(r["_key"] for r in bp)
    print("BlockParamAsset rows=%d  keys: min=%d max=%d" % (len(bp), keys[0], keys[-1]))
    gaps = [k for k in range(keys[0], keys[-1] + 1) if k not in set(keys)]
    print("  gaps in key range: %s" % (gaps[:40],))
    print("  has key 0: %s  key 255: %s" % (0 in keys, 255 in keys))
    for r in bp:
        if r["_key"] in (0, 1, 255, keys[-1]):
            print("  key=%-4s _SelfId=%-4s _jlabel=%r _HP=%s _Item=%s"
                  % (r["_key"], r.get("_SelfId"), r.get("_jlabel"), r.get("_HP"), r.get("_Item")))
    # BlockAsset keys
    bkeys = sorted(r["_key"] for r in ba)
    print("BlockAsset rows=%d keys min=%d max=%d  has 255: %s"
          % (len(ba), bkeys[0], bkeys[-1], 255 in bkeys))
    fields = sorted(ba[0].keys())
    print("BlockAsset fields: %s" % fields)
    for r in ba:
        if r["_key"] in (0, 1, 255, bkeys[-1]):
            print("  key=%-4s %s" % (r["_key"], {k: r[k] for k in fields if k not in ("_key", "_JLabel") and not isinstance(r[k], list)}))
    # Where do _SelfId values land?
    selfids = sorted({r.get("_SelfId") for r in bp})
    print("BlockParam _SelfId distinct=%d min=%s max=%s" % (len(selfids), selfids[0], selfids[-1]))
    # any row with _SelfId == 255?
    print("  rows with _SelfId 255: %d" % sum(1 for r in bp if r.get("_SelfId") == 255))


if __name__ == "__main__":
    main()
