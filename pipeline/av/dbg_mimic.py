#!/usr/bin/env python3
"""Dump cue se_mimic_dead chain and neighboring synths 430..440."""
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

    cues, seqs, tracks, events, synths = (
        t["Cue"]["rows"], t["Sequence"]["rows"], t["Track"]["rows"],
        t["TrackEvent"]["rows"], t["Synth"]["rows"])
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}
    waves = t["Waveform"]["rows"]

    print("synths 428..440:")
    for si in range(428, 441):
        b = blob(synths[si]["ReferenceItems"])
        items = [(int.from_bytes(b[k:k + 2], "big"), int.from_bytes(b[k + 2:k + 4], "big"))
                 for k in range(0, len(b), 4)]
        print("  synth %d Type=%s items=%s" % (si, synths[si]["Type"], items))

    print("\ncue se_mimic_dead chain:")
    for r in (432, 433, 434, 435):
        c = cues[r]
        seq = seqs[c["ReferenceIndex"]]
        tb = blob(seq["TrackIndex"])
        trs = [int.from_bytes(tb[k:k + 2], "big") for k in range(0, len(tb), 2)][:seq["NumTracks"]]
        print("  cue row %d %-24s CueId=%d ri=%d nrw=%d seqType=%d tracks=%s"
              % (r, names.get(r), c["CueId"], c["ReferenceIndex"], c["NumRelatedWaveforms"], seq["Type"], trs))
        for ti in trs:
            e = events[tracks[ti]["EventIndex"]]
            eb = blob(e["Command"])
            print("     track %d event %d evblob=%s synth(be5:7)=%d"
                  % (ti, tracks[ti]["EventIndex"], eb.hex(), int.from_bytes(eb[5:7], "big")))

    print("\nwave rows 432..440:")
    for w in range(432, 441):
        row = waves[w]
        print("  wave %d MemoryAwbId=%d NumSamples=%d" % (w, row["MemoryAwbId"], row["NumSamples"]))


if __name__ == "__main__":
    main()
