#!/usr/bin/env python3
"""Inspect Synth.ReferenceItems item types and the se_mimic_dead case."""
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

    synths = t["Synth"]["rows"]
    cues = t["Cue"]["rows"]
    names = {n["CueIndex"]: n["CueName"] for n in t["CueName"]["rows"]}

    # histogram of item types across all synth ReferenceItems
    hist = {}
    for s in synths:
        b = blob(s["ReferenceItems"])
        for k in range(0, len(b), 4):
            typ = int.from_bytes(b[k:k + 2], "big")
            hist[typ] = hist.get(typ, 0) + 1
    print("ReferenceItems type histogram across all %d synths: %s" % (len(synths), hist))

    # locate se_mimic_dead and dump its resolved synth
    for r, c in enumerate(cues):
        if names.get(r) == "se_mimic_dead":
            print("\nse_mimic_dead cue row=%d CueId=%d ReferenceIndex=%d nrw=%d"
                  % (r, c["CueId"], c["ReferenceIndex"], c["NumRelatedWaveforms"]))
    # synth 434 items
    for si in (434,):
        b = blob(synths[si]["ReferenceItems"])
        items = [(int.from_bytes(b[k:k + 2], "big"), int.from_bytes(b[k + 2:k + 4], "big"))
                 for k in range(0, len(b), 4)]
        print("synth[%d] Type=%s ReferenceItems=%s" % (si, synths[si]["Type"], items))

    # how many synths have a type-7 item; what index does it point at?
    t7 = [(i, s) for i, s in enumerate(synths)
          if any(int.from_bytes(blob(s["ReferenceItems"])[k:k + 2], "big") == 7
                 for k in range(0, len(blob(s["ReferenceItems"])), 4))]
    print("\nsynths containing a type-7 item: %d, e.g. %s" % (len(t7), [i for i, _ in t7[:10]]))


if __name__ == "__main__":
    main()
