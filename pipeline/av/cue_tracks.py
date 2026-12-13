#!/usr/bin/env python3
"""Inspect multi-track sequences: do all tracks play, or is one track silent?

Prints for selected cues the sequence row, per-track event blob hex, synth items
and resulting waves, next to the cue's own NumRelatedWaveforms. Also dumps the
full 62-row BGM resolution table.

usage: .venv/bin/python -I pipeline/av/cue_tracks.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cue_resolve import load_bank, blob, resolve  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
AV = os.path.join(REPO, "pipeline", "out", "av")


def main():
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    dur = {e["id"]: e["meta"]["durationMs"] for e in manifest if e["kind"] == "audio"}

    # ---- BGM full table
    bgm_res, _, _ = resolve("bgm")
    print("=== BGM cue -> stream table (62 rows) ===")
    for name in sorted(bgm_res, key=lambda n: bgm_res[n]["cueId"]):
        r = bgm_res[name]
        for s in r["streams"]:
            print("  cue %-3d %-32s -> wave %-3d stream %-3d %6.1fs loopFlag=%d nrw=%d"
                  % (r["cueId"], name, s["wave"], s["stream"],
                     dur.get("bgm_%d" % s["stream"], 0) / 1000, s["loop"]["flag"], r["nrw"]))

    # ---- multi-track SE cases
    t, buf = load_bank("se")
    cues = t["Cue"]["rows"]
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}
    seqs, tracks, events, synths, waves = (t["Sequence"]["rows"], t["Track"]["rows"],
                                           t["TrackEvent"]["rows"], t["Synth"]["rows"],
                                           t["Waveform"]["rows"])
    se_res, _, _ = resolve("se")
    print("\n=== selected SE cues: full track/event walk ===")
    for row in (185, 433, 435, 666):
        cname = names.get(row, "?")
        c = cues[row]
        seq = seqs[c["ReferenceIndex"]]
        b = blob(buf, seq["TrackIndex"])
        tr = [int.from_bytes(b[k:k + 2], "big") for k in range(0, len(b), 2)][:seq["NumTracks"]]
        print("%s (cue row %d, id %d, nrw %d, seq type %d, cmdIdx %d, tracks %s)"
              % (cname, row, c["CueId"], c["NumRelatedWaveforms"], seq["Type"], seq["CommandIndex"], tr))
        for t_idx in tr:
            e_idx = tracks[t_idx]["EventIndex"]
            eb = blob(buf, events[e_idx]["Command"])
            s_idx = int.from_bytes(eb[5:7], "big")
            ib = blob(buf, synths[s_idx]["ReferenceItems"])
            items = [(int.from_bytes(ib[k:k + 2], "big"), int.from_bytes(ib[k + 2:k + 4], "big"))
                     for k in range(0, len(ib), 4)]
            ws = []
            for typ, w_idx in items:
                w = waves[w_idx]
                ws.append((w_idx, w["MemoryAwbId"], w["NumSamples"] * 1000.0 / w["SamplingRate"]))
            print("   track %-4d event %-4d evblob=%s synth %-4d items=%s -> waves(wave,stream,ms)=%s"
                  % (t_idx, e_idx, eb.hex(), s_idx, items, ws))

    # NRW agreement across all SE cues
    agree = dis = 0
    for name, r in se_res.items():
        if r["nrw"] == len(r["streams"]):
            agree += 1
        else:
            dis += 1
    print("\nSE cues where NumRelatedWaveforms == resolved wave count: %d agree, %d disagree" % (agree, dis))
    print("disagreeing cues (first 20):")
    n = 0
    for name, r in sorted(se_res.items()):
        if r["nrw"] != len(r["streams"]):
            print("   %-28s nrw=%d resolved=%d tracks=%s" % (name, r["nrw"], len(r["streams"]), r["tracks"]))
            n += 1
            if n >= 20:
                break


if __name__ == "__main__":
    main()
