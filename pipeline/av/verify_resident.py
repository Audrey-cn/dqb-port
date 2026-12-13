#!/usr/bin/env python3
"""Check the SEAsset _Resident claim used in PLAYBACK §3."""
import json
import os

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main():
    se = json.load(open(os.path.join(REPO, "pipeline", "out", "data", "gop",
                                     "SEAsset.json"), encoding="utf-8"))["assetList"]
    cm = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "cue_map.json"),
                        encoding="utf-8"))
    unlinked = {u[2] for u in cm["unlinked"] if u[0] == "SEAsset"}
    res1 = [r for r in se if r.get("_Resident") == 1 and r.get("_FileName")]
    res1_unlinked = [r for r in res1 if r["_FileName"] in unlinked]
    # total duration of resolvable resident files
    dur = 0
    f32_bytes = 0
    manifest = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "manifest.json"),
                              encoding="utf-8"))
    meta = {e["id"]: e.get("meta", {}) for e in manifest if e.get("kind") == "audio"}
    by_cue = {e["cueName"]: e for e in cm["entries"] if e.get("file")}
    for r in res1:
        e = by_cue.get(r["_FileName"])
        if e:
            dur += (e.get("durationMs") or 0)
            m = meta.get("se_%s" % e["streamIndex"], {})
            sr = m.get("sampleRate") or 48000
            ch = m.get("channels") or 1
            f32_bytes += (e.get("durationMs") or 0) / 1000.0 * sr * ch * 4
    print("SEAsset rows:", len(se))
    print("_Resident==1 rows with _FileName:", len(res1))
    print("  of those unlinked (no cue):", len(res1_unlinked), [r["_FileName"] for r in res1_unlinked])
    print("  resolvable:", len(res1) - len(res1_unlinked))
    print("  total duration of resolvable resident (s):", round(dur / 1000, 1))
    print("  decoded f32 size (MB):", round(f32_bytes / 1e6, 1))


if __name__ == "__main__":
    main()
