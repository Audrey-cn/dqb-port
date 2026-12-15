#!/usr/bin/env python3
"""Read-only probe: per-bundle object counts as seen by the project's UnityPy (env.objects).

usage: python3 -I pipeline/art/probe_bundles.py
"""
import os
import sys
import time
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402


def main():
    for name in game.unity_bundles():
        t0 = time.time()
        env = game.load(name)
        objs = list(env.objects)
        counts = Counter(o.type.name for o in objs)
        sfs = env.assets
        print("%s file=%s env.files=%d serialized_files=%d objects=%d load=%.1fs" % (
            name[:8], os.path.getsize(os.path.join(game.BUNDLE_DIR, name)), len(env.files), len(sfs), len(objs), time.time() - t0))
        for sf in sfs:
            print("     serialized %r objects=%d is_dependency=%s externals=%d" % (
                getattr(sf, "name", None), len(sf.objects), getattr(sf, "is_dependency", None), len(sf.externals)))
        print("     types: %s" % dict(counts.most_common(12)))


if __name__ == "__main__":
    main()
