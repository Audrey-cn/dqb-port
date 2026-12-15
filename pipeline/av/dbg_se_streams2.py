#!/usr/bin/env python3
"""Diagnostic #2: which waveform rows / synths do the SE cues actually reference?"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "pipeline", "av"))
import cue_resolve  # noqa: E402


def main():
    t, buf = cue_resolve.load_bank("se")
    cue_resolve.resolve("se")

    def blob(cell):
        return buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]

    waves = t["Waveform"]["rows"]
    synths = t["Synth"]["rows"]
    events = t["TrackEvent"]["rows"]
    cues = t["Cue"]["rows"]
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}

    # direct: for each cue, follow seq->track->event->synth->referenceitems
    synth_used = set()
    wave_rows_used = set()
    for r, c in enumerate(cues):
        seq = t["Sequence"]["rows"][c["ReferenceIndex"]]
        b = blob(seq["TrackIndex"])
        trs = [int.from_bytes(b[k:k + 2], "big") for k in range(0, len(b), 2)][:seq["NumTracks"]]
        for ti in trs:
            e = events[t["Track"]["rows"][ti]["EventIndex"]]
            cb = blob(e["Command"])
            s = int.from_bytes(cb[5:7], "big")
            synth_used.add(s)
            rs = blob(synths[s]["ReferenceItems"])
            for k in range(0, len(rs), 4):
                typ = int.from_bytes(rs[k:k + 2], "big")
                idx = int.from_bytes(rs[k + 2:k + 4], "big")
                if typ == 1:
                    wave_rows_used.add(idx)
    print("cues=%d synths=%d events=%d waves=%d" % (len(cues), len(synths), len(events), len(waves)))
    print("synths used by cues: %d (max %d)" % (len(synth_used), max(synth_used)))
    all_synths = [s["ReferenceItems"] for s in synths]
    print("wave rows used by cues: %d (max %d)" % (len(wave_rows_used), max(wave_rows_used)))

    # how many waveform rows are reachable from ANY synth at all?
    reachable = set()
    for s in synths:
        rs = blob(s["ReferenceItems"])
        for k in range(0, len(rs), 4):
            typ = int.from_bytes(rs[k:k + 2], "big")
            idx = int.from_bytes(rs[k + 2:k + 4], "big")
            if typ == 1:
                reachable.add(idx)
    print("wave rows reachable from all synths: %d (max %d)" % (len(reachable), max(reachable)))

    mem = [w["MemoryAwbId"] for w in waves]
    print("\nwave row -> MemoryAwbId sample:")
    for i in (0, 1, 57, 86, 256, 257, 258, 259, 640, 641):
        if i < len(waves):
            w = waves[i]
            print("  row %3d MemoryAwbId=%4d NumSamples=%6d LoopFlag=%d usedByCue=%s"
                  % (i, w["MemoryAwbId"], w["NumSamples"], w["LoopFlag"], i in wave_rows_used))
    print("\nMemoryAwbId sequential 0..641?", mem == list(range(len(mem))))

    # Are the high-MemoryAwbId rows referenced by *any* synth (reachable set)?
    hi_unreachable = [i for i in range(len(waves)) if i not in reachable]
    print("wave rows unreachable from any synth: %d, e.g. %s" % (len(hi_unreachable), hi_unreachable[:12]))
    # distinct MemoryAwbId among waves reachable from all synths
    print("distinct MemoryAwbId among reachable waves: %d"
          % len({waves[i]["MemoryAwbId"] for i in reachable}))


if __name__ == "__main__":
    main()
