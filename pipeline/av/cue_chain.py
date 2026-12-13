#!/usr/bin/env python3
"""Walk the cue -> synth -> waveform chain and validate against the extracted
opus durations.

Checks:
  1. Cue ReferenceType/ReferenceIndex vs Synth table (does ri index Synth rows?)
  2. Synth rows: Type + ReferenceItems semantics (how a synth names waveforms)
  3. CueName list vs BGMAsset/SEAsset _FileName values
  4. duration consistency: Waveform.NumSamples/SamplingRate vs manifest durationMs
     for the stream the waveform maps to (StreamAwbId for BGM, MemoryAwbId for SE)

usage: .venv/bin/python -I pipeline/av/cue_chain.py
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")
GOP = os.path.join(REPO, "pipeline", "out", "data", "gop")
AV = os.path.join(REPO, "pipeline", "out", "av")


def tables(dump):
    return {t["name"]: t for t in dump["tables"].values()}


def load(bank):
    return json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))


def main():
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    dur = {e["id"]: e["meta"]["durationMs"] for e in manifest if e["kind"] == "audio"}

    for bank in ("bgm", "se"):
        dump = load(bank)
        t = tables(dump)
        cues, names, waves = t["Cue"]["rows"], t["CueName"]["rows"], t["Waveform"]["rows"]
        synths = t["Synth"]["rows"]
        print("=== %s: %d cues, %d synths, %d waves" % (bank, len(cues), len(synths), len(waves)))
        print("Synth columns: %s" % [(c["name"], c["type"]) for c in t["Synth"]["columns"]])
        ri_vals = sorted(set(c["ReferenceIndex"] for c in cues))
        print("Cue ReferenceIndex set: %s..%s (%d distinct, max synth idx %d)"
              % (ri_vals[0], ri_vals[-1], len(ri_vals), len(synths) - 1))
        # sample synth rows
        for i in (0, 1, 2, 31, 61 if len(synths) > 61 else 0):
            if i < len(synths):
                print("  synth[%d] = %s" % (i, synths[i]))
        print()

        # ---- chain: name -> cue -> synth -> ? and duration validation
        cue_by_name = {n["CueName"]: cues[n["CueIndex"]] for n in names}
        ok = bad = 0
        samples = []
        for n in names:
            c = cues[n["CueIndex"]]
            w_idx = c["ReferenceIndex"]
            if w_idx < len(waves):
                w = waves[w_idx]
                sid = w["StreamAwbId"] if bank == "bgm" else w["MemoryAwbId"]
                fid = "%s_%d" % (bank, sid)
                expect = w["NumSamples"] * 1000.0 / w["SamplingRate"]
                got = dur.get(fid)
                if got is not None and abs(expect - got) < 60:
                    ok += 1
                else:
                    bad += 1
                    samples.append((n["CueName"], fid, expect, got))
        print("wave-direct interpretation (ri indexes Waveform rows): ok=%d bad=%d" % (ok, bad))
        for s in samples[:8]:
            print("   MISMATCH %s -> %s expect=%.0fms got=%s" % s)
        print()


if __name__ == "__main__":
    main()
