#!/usr/bin/env python3
"""Third probe: what container paths exist in the Map/Parts bundle and how prefabs are named.

usage: python3 -I pipeline/art/probe_bgp3.py
"""
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

env = game.load("bd3e6c281b8d5ef03a17c255116a182d.bundle")
counts = Counter()
samples = []
for path, obj in game.assets(env):
    top = path.split("/")
    key = "/".join(top[:5]) if len(top) >= 5 else path
    counts[key] += 1
    if path.endswith(".prefab") and len(samples) < 6:
        samples.append(path)
    if "/Map/Parts/" in path and len(samples) < 12:
        samples.append(path)
print("container groups:")
for k, c in counts.most_common(12):
    print("  %-52s %d" % (k, c))
print("samples:")
for s in samples:
    print("  ", s)
print("object types:", Counter(o.type.name for o in env.objects).most_common(8))
