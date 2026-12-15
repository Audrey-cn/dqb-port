#!/usr/bin/env python3
"""Export the GOP master tables (items, recipes, blocks, monsters, quests, ...) to JSON.

Reference entry script: copy the sys.path prologue and the shape of main() for new
pipeline scripts. Every localized variant is exported next to its default (Japanese) table.

usage: python3 -I pipeline/data/export_gop.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP_BUNDLE = "9b84eaa0342e1d9530044b00c1997aa3.bundle"


def main():
    game.require_game()
    env = game.load(GOP_BUNDLE)
    index = {}
    for path, data, script in game.mono_behaviours(env):
        name = path.split("/")[-1].replace(".asset", "")
        if script is None:
            print("  no script: %s" % path)
            continue
        out = game.dump_json("data/gop/%s.json" % name, game.body(data))
        index[name] = {
            "class": "%s.%s" % (script.m_Namespace, script.m_ClassName) if script.m_Namespace else script.m_ClassName,
            "bytes": os.path.getsize(out),
        }
    game.dump_json("data/gop/_index.json", index)
    print("exported %d tables -> %s" % (len(index), os.path.join(game.OUT_DIR, "data", "gop")))


if __name__ == "__main__":
    main()
