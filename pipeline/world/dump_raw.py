#!/usr/bin/env python3
"""Dump full raw m_blocks arrays + headers of specific dioramas to JSON for offline analysis."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

DIORAMA_BUNDLE = "396f9d393281a1e25a506f3ac77dc955.bundle"
DATA_PREFIX = "Assets/Game/Bundles/Diorama/Data/"


def main():
    names = sys.argv[1:]
    if not names:
        names = ["stage01_01_debugstart", "stage01_02_quest02", "stage04_01_camera01",
                 "stage02_01_craftstation01", "stage02_01_kanban01", "stage1_kanban_01",
                 "stage03_01_cave01", "stage03_02_cave01", "stage01_01_refugees01",
                 "freecraft_treasure_normal", "freecraft_float_treasure_01",
                 "freecraft_01_travelgate", "stage01_01_travelgate", "boss1_1"]
    env = game.load(DIORAMA_BUNDLE)
    data = {}
    header = {}
    for path, obj in game.assets(env):
        if not path.startswith(DATA_PREFIX) or obj.type.name != "MonoBehaviour":
            continue
        name = path.split("/")[-1].replace(".asset", "")
        d = game.body(obj.parse_as_dict())
        if name.endswith("_header"):
            header[name[:-7]] = d
        elif name.endswith("_data"):
            data[name[:-5]] = d
    outdir = os.path.join(game.OUT_DIR, "world", "raw")
    os.makedirs(outdir, exist_ok=True)
    for name in names:
        if name not in data:
            print("MISSING %s" % name)
            continue
        blob = {
            "name": name,
            "header": header.get(name),
            "data": data[name],
        }
        with open(os.path.join(outdir, name + ".json"), "w") as f:
            json.dump(blob, f, ensure_ascii=False, indent=1)
        print("wrote %s (%d ints)" % (name, len(data[name].get("m_blocks") or [])))


if __name__ == "__main__":
    main()
