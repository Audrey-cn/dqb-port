#!/usr/bin/env python3
"""Diagnostic: how many distinct SE streams do cueByName entries reach?

Prints the distribution of streamIndex / variants over se-sheet cues, and checks
against the ACB Waveform table's MemoryAwbId values.
"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "pipeline", "av"))


def main():
    cm = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "cue_map.json"),
                        encoding="utf-8"))
    bank_se = {k: v for k, v in cm["cueByName"].items() if v.get("bank") == "se"}
    print("se cueByName entries:", len(bank_se))
    with_idx = {k: v for k, v in bank_se.items() if v.get("streamIndex") is not None}
    print("  with streamIndex:", len(with_idx))
    distinct0 = {v["streamIndex"] for v in with_idx.values()}
    print("  distinct streamIndex:", len(distinct0), "min", min(distinct0), "max", max(distinct0))
    distinct_all = set(distinct0)
    for v in bank_se.values():
        for var in (v.get("variants") or []):
            if var.get("streamIndex") is not None:
                distinct_all.add(var["streamIndex"])
    print("  distinct incl variants:", len(distinct_all), "min", min(distinct_all), "max", max(distinct_all))
    missing = sorted(set(range(642)) - distinct_all)
    print("  missing stream ids:", len(missing), missing[:20])
    # variants presence
    nvar = sum(1 for v in bank_se.values() if v.get("variants"))
    print("  entries with variants:", nvar)

    # ACB waveform table MemoryAwbId distribution
    idx = json.load(open(os.path.join(REPO, "pipeline", "out", "av", "acb", "se_acb.json"),
                         encoding="utf-8"))
    wf = [t for t in idx["tables"].values() if t["name"] == "Waveform"][0]
    memids = [r["MemoryAwbId"] for r in wf["rows"]]
    print("waveform rows:", len(memids), "distinct MemoryAwbId:", len(set(memids)),
          "min", min(memids), "max", max(memids))
    sa = [r["StreamAwbId"] for r in wf["rows"]]
    print("distinct StreamAwbId:", len(set(sa)), "min", min(sa), "max", max(sa))


if __name__ == "__main__":
    main()
