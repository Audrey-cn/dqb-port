#!/usr/bin/env python3
"""Dump raw Cue/Sequence/Track/TrackEvent/Synth chain rows for SE to locate the bug."""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "pipeline", "av"))
import cue_resolve  # noqa: E402


def main():
    t, buf = cue_resolve.load_bank("se")

    def blob(cell):
        return buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]

    cues = t["Cue"]["rows"]
    seqs = t["Sequence"]["rows"]
    tracks = t["Track"]["rows"]
    events = t["TrackEvent"]["rows"]
    synths = t["Synth"]["rows"]
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}

    for r in (0, 1, 2, 86, 200, 255, 256, 257, 300, 400, 500, 600, 695):
        c = cues[r]
        nm = names.get(r)
        ri = c["ReferenceIndex"]
        seq = seqs[ri] if ri < len(seqs) else None
        print("\nCUE row %d %r  CueId=%d ReferenceType=%s ReferenceIndex=%s nrw=%s"
              % (r, nm, c["CueId"], c["ReferenceType"], ri, c["NumRelatedWaveforms"]))
        if seq is None:
            print("  seq out of range")
            continue
        tb = blob(seq["TrackIndex"])
        all_tr = [int.from_bytes(tb[k:k + 2], "big") for k in range(0, len(tb), 2)]
        print("  seq[%d] Type=%s NumTracks=%s TrackIndexBlob=%s all16be=%s"
              % (ri, seq["Type"], seq["NumTracks"], (seq["TrackIndex"]["dataOffset"],
                 seq["TrackIndex"]["dataSize"]), all_tr))
        # direct reading: ri as synth row
        if ri < len(synths):
            rb = blob(synths[ri]["ReferenceItems"])
            pairs = [(int.from_bytes(rb[k:k + 2], "big"), int.from_bytes(rb[k + 2:k + 4], "big"))
                     for k in range(0, len(rb), 4)]
            print("  direct synth[ri=%d] ReferenceItems=%s Type=%s" % (ri, pairs, synths[ri]["Type"]))
        for ti in all_tr[:seq["NumTracks"]]:
            if ti >= len(tracks):
                print("   track %d OOR" % ti)
                continue
            tr = tracks[ti]
            e = tr["EventIndex"]
            eb = blob(events[e]["Command"])
            synth = int.from_bytes(eb[5:7], "big")
            print("   track[%d] EventIndex=%s cmd=%s  bytes0..10=%s  synth[5:7]be=%d"
                  % (ti, e, (events[e]["Command"]["dataOffset"], events[e]["Command"]["dataSize"]),
                     [hex(x) for x in eb[:12]], synth))


if __name__ == "__main__":
    main()
