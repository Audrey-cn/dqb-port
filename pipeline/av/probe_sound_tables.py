#!/usr/bin/env python3
"""Probe the sound tables (BGM/SE/ME/footsteps) and try to bridge to the extracted cues."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    path = os.path.join(GOP, name + ".json")
    if not os.path.exists(path):
        return []
    return json.load(open(path, encoding="utf-8")).get("assetList", [])


for name in ("BGMAsset", "SEAsset", "MEAsset", "StageBGMAsset", "FootstepsAsset", "SoundFadeoutTimeAsset"):
    data = rows(name)
    print("== %s: %d rows" % (name, len(data)))
    if data:
        print("   fields:", sorted(data[1].keys()) if len(data) > 1 else sorted(data[0].keys()))
        for r in data[1:4]:
            print("   ", json.dumps(r, ensure_ascii=False)[:320])

av_index = json.load(open(os.path.join(game.OUT_DIR, "av", "audio", "_index.json"), encoding="utf-8"))
bank = av_index.get("banks", [])
print("audio index banks:", [(b.get("bank"), b.get("streamCount")) for b in bank])
cues = av_index.get("cues") or av_index.get("audio") or []
print("cue count in index:", len(cues) if isinstance(cues, list) else "n/a")
if isinstance(cues, list) and cues[:2]:
    print("cue sample:", json.dumps(cues[0], ensure_ascii=False)[:300])
