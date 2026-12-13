#!/usr/bin/env python3
"""Print a few representative cue_map entries for doc examples."""
import json
import os

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main():
    d = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "cue_map.json"),
                       encoding="utf-8"))
    for name in ("BGM_DQ4_11_machi_yoru", "se_kettei", "se_fs_sol", "ME_DQ1_03_levelup"):
        for e in d["entries"]:
            if e.get("cueName") == name:
                print("==", name)
                print(json.dumps(e, ensure_ascii=False, indent=1))
                break
    # a footstep row
    print("== first FootstepsAsset entry")
    for e in d["entries"]:
        if e["table"] == "FootstepsAsset":
            print(json.dumps(e, ensure_ascii=False, indent=1))
            break
    # counts of resident SE and loop flags
    print("== resident SE rows:", sum(1 for e in d["entries"] if e["table"] == "SEAsset" and "resident" in e))


if __name__ == "__main__":
    main()
