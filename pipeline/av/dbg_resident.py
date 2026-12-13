#!/usr/bin/env python3
"""Count SEAsset._Resident rows and total decoded-size estimate for preload policy."""
import json
import os

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
rows = json.load(open(os.path.join(REPO, "pipeline", "out", "data", "gop", "SEAsset.json"),
                      encoding="utf-8"))["assetList"]
res = [r for r in rows if r.get("_Resident")]
print("SEAsset rows: %d, _Resident=1: %d, _ResidentVita=1: %d"
      % (len(rows), len(res), sum(1 for r in rows if r.get("_ResidentVita"))))

cue = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "cue_map.json"), encoding="utf-8"))
by_name = cue["cueByName"]
tot_ms = 0
n = 0
for r in res:
    e = by_name.get(r["_FileName"])
    if e and e.get("durationMs"):
        tot_ms += e["durationMs"]
        n += 1
print("resident cues resolved: %d, total duration %.1f s" % (n, tot_ms / 1000))
print("decoded stereo 48 kHz f32 estimate: %.1f MB (SE mostly mono -> ~half)"
      % (tot_ms / 1000 * 48000 * 2 * 4 / 1e6))
