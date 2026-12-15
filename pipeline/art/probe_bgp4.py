#!/usr/bin/env python3
"""Debug why the Map/Parts bundle appears empty through game.load()."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

name = "bd3e6c281b8d5ef03a17c255116a182d.bundle"
path = os.path.join(game.BUNDLE_DIR, name)
print("path:", path, "exists:", os.path.isfile(path), "bytes:", os.path.getsize(path) if os.path.isfile(path) else 0)
try:
    env = game.load(name)
    print("env type:", type(env).__name__)
    print("files:", list(getattr(env, "files", {}).keys())[:5])
    print("container:", len(getattr(env, "container", {}) or {}))
    objs = list(env.objects)
    print("objects:", len(objs), "types:", sorted({o.type.name for o in objs})[:10])
except Exception as exc:
    import traceback
    traceback.print_exc()
