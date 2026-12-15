"""Spot-check one animation clip entry and one animator JSON (read-only)."""
import json
import os

art = os.path.join(os.path.dirname(__file__), "..", "out", "art")
an = json.load(open(os.path.join(art, "animations", "_index.json")))
clips = an["clips"]
print("clip entries:", len(clips))
# find cbbm_id0
hit = [c for c in clips if c.get("name") == "cbbm_id0"]
print("entries named cbbm_id0:", len(hit))
c = hit[0]
print("fields:", sorted(c.keys()))
print("sample:", json.dumps({k: c[k] for k in ("name", "bundle_id", "path_id", "container", "length",
                                              "sample_rate", "frame_rate", "loop", "encodings",
                                              "curve_counts_per_binding_type", "binding_count", "events")
                             if k in c}, ensure_ascii=False)[:600])
print("bound_path_hashes:", len(c.get("bound_path_hashes", [])), "first:", c.get("bound_path_hashes", [])[:4])
# histogram of names
from collections import Counter
print("distinct clip names:", len({c.get("name") for c in clips}))
# one animator json
import glob
fs = sorted(glob.glob(os.path.join(art, "animators", "gra", "chara", "human", "c001", "e004", "*.json")))
print("e004 animator files:", fs)
if fs:
    d = json.load(open(fs[0]))
    print("animator fields:", sorted(d.keys()))
    print("name:", d["name"], "params:", [(p["name"], p["type"], p["default"]) for p in d["parameters"]][:8])
    lay = d["layers"][0]
    print("layer0:", lay["name"], "states:", len(lay["states"]), "any:", len(lay["anyStateTransitions"]))
    st = lay["states"][0] if lay["states"] else None
    if st:
        print("state0:", json.dumps({k: st[k] for k in ("name", "fullPath", "speed", "loop", "tag")}, ensure_ascii=False))
        if st["transitions"]:
            print("trans0:", json.dumps(st["transitions"][0], ensure_ascii=False)[:400])
