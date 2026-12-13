#!/usr/bin/env python3
"""Print the JSON document of one exported BGParts GLB (read-only sanity check).

usage: .venv/bin/python -I pipeline/art/probe_bgpout.py [partKey]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import game  # noqa: E402
from art import validate_glb  # noqa: E402


def main():
    key = sys.argv[1] if len(sys.argv) > 1 else "1"
    path = os.path.join(game.OUT_DIR, "art", "bgp", key + ".glb")
    js, _bin, problems = validate_glb.read_glb(path)
    print("problems:", problems)
    print(json.dumps({k: js.get(k) for k in ("materials", "images", "textures", "samplers")},
                     ensure_ascii=False, indent=1)[:3000])


if __name__ == "__main__":
    main()
