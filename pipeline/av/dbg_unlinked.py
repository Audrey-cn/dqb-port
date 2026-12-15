#!/usr/bin/env python3
"""Find ACB cue names similar to the SEAsset names that failed to link."""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")

se = json.load(open(os.path.join(ACB, "se_acb.json"), encoding="utf-8"))
cn = [x for x in se["tables"].values() if x["name"] == "CueName"][0]["rows"]
names = sorted(r["CueName"] for r in cn)

targets = ["se_craft_complete", "se_voice_battle", "se_voice_bless", "se_voice_receive",
           "se_voice_joy", "se_voice_trouble", "se_voice_sleep", "se_bg_gaya",
           "se_voice_pcm_atk2", "se_voice_pcf_atk2", "se_pillar_loop", "se_tabinotobira",
           "se_enemy_area", "se_ev_boss", "se_scorpion", "se_yougan", "se_ankoku_dead"]
for t in targets:
    hits = [n for n in names if t.split("_")[1] in n and (t in n or n.startswith(t[:12]))]
    hits = [n for n in names if n.startswith(t) or t in n]
    print("%-22s -> %s" % (t, hits[:12]))

# also print every ACB name that has NO SEAsset row, grouped by prefix
gop = json.load(open(os.path.join(REPO, "pipeline", "out", "data", "gop", "SEAsset.json"),
                     encoding="utf-8"))["assetList"]
se_names = {r["_FileName"] for r in gop if r.get("_FileName")}
orphan = [n for n in names if n not in se_names]
print("\nACB cues with no SEAsset row: %d" % len(orphan))
pref = {}
for n in orphan:
    pref.setdefault(n.rsplit("_", 1)[0], []).append(n)
for k in sorted(pref)[:40]:
    print("   %-28s %s" % (k, pref[k][:4]))
