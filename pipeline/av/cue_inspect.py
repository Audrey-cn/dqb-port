#!/usr/bin/env python3
"""Inspect ACB cue/waveform/name rows: how does a cue name reach an AWB stream?

Prints, for both ACBs: CueName rows joined to Cue rows (by CueIndex), the
ReferenceType/ReferenceIndex semantics, Waveform rows (StreamAwbId, LoopFlag),
and WaveformExtensionData (loop points).

usage: .venv/bin/python -I pipeline/av/cue_inspect.py [bgm|se]
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")


def tables(dump):
    return {t["name"]: t for t in dump["tables"].values()}


def main():
    which = sys.argv[1:] or ["bgm", "se"]
    for bank in which:
        dump = json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))
        t = tables(dump)
        cues = t["Cue"]["rows"]
        names = t["CueName"]["rows"]
        waves = t["Waveform"]["rows"]
        print("=== %s: %d cues, %d names, %d waveforms" % (bank, len(cues), len(names), len(waves)))

        rt = {}
        for c in cues:
            rt[c["ReferenceType"]] = rt.get(c["ReferenceType"], 0) + 1
        print("ReferenceType histogram: %s" % rt)
        print("CueId range: %s..%s  (sorted==row order: %s)"
              % (cues[0]["CueId"], cues[-1]["CueId"],
                 [c["CueId"] for c in cues] == sorted(c["CueId"] for c in cues)))
        idx_ok = all(i < len(cues) for i in (n["CueIndex"] for n in names))
        print("all CueIndex < %d: %s" % (len(cues), idx_ok))
        # does CueName row order match Cue row order via CueIndex?
        same = sum(1 for i, n in enumerate(names) if n["CueIndex"] == i)
        print("CueName row order == CueIndex order: %d/%d" % (same, len(names)))

        print("\nfirst 30 (name, cueIndex, cueId, refType, refIndex, numRelWaves):")
        for n in names[:30]:
            c = cues[n["CueIndex"]]
            print("  %-34s idx=%-4d id=%-4d rt=%-2d ri=%-5d nrw=%s"
                  % (n["CueName"], n["CueIndex"], c["CueId"], c["ReferenceType"],
                     c["ReferenceIndex"], c["NumRelatedWaveforms"]))

        print("\nWaveform rows (first 12): MemoryAwbId EncodeType Streaming Chans LoopFlag Rate NumSamples ExtData PortNo StreamAwbId Lip")
        for w in waves[:12]:
            print("  %s" % (w,))
        st = {}
        for w in waves:
            st[w["Streaming"]] = st.get(w["Streaming"], 0) + 1
        print("Streaming histogram: %s" % st)
        lf = {}
        for w in waves:
            lf[w["LoopFlag"]] = lf.get(w["LoopFlag"], 0) + 1
        print("LoopFlag histogram: %s" % lf)
        ids = [w["StreamAwbId"] for w in waves]
        print("StreamAwbId sorted==0..n-1: %s (min %s max %s)" % (sorted(ids) == list(range(len(ids))), min(ids), max(ids)))
        mem = [w["MemoryAwbId"] for w in waves]
        print("MemoryAwbId sorted==0..n-1: %s (min %s max %s)" % (sorted(mem) == list(range(len(mem))), min(mem), max(mem)))

        ext = t.get("WaveformExtensionData", {}).get("rows", [])
        print("\nWaveformExtensionData: %d rows, first 12: %s" % (len(ext), ext[:12]))
        print()


if __name__ == "__main__":
    main()
