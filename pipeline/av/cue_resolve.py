#!/usr/bin/env python3
"""Resolve ACB cue names to AWB streams and validate the walk semantically.

Chain (evidence: pipeline/out/spec/audio/ghidra/*, see contract/av/PLAYBACK.md):
  CueName.CueName -> Cue[row CueIndex] (ReferenceType=3)
  -> Sequence[ReferenceIndex] -> TrackIndex blob -> Track[t].EventIndex=e
  -> TrackEvent[e].Command bytes[5:7] BE = Synth index
  -> Synth[s].ReferenceItems items (type=1 -> Waveform row)
  -> Waveform[w] -> StreamAwbId (bgm bank) / MemoryAwbId (se bank)
  -> stream index == file id bgm_<n>.opus / se_<n>.opus

Validations printed:
  * every cue resolves in-range; alternate direct ri->Synth reading compared
  * wave NumSamples/Rate vs manifest durationMs (proves stream binding)
  * ME_* cues short, BGM_* long; PSG_* vs BGM_* pairs similar length
  * *_loop SE cues -> LoopFlag=2 waves; NO_BGM resolves to silence-sized wave

usage: .venv/bin/python -I pipeline/av/cue_resolve.py
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ACB = os.path.join(REPO, "pipeline", "out", "av", "acb")
AV = os.path.join(REPO, "pipeline", "out", "av")
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
FILES = {"bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
         "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle"}


def tables(dump):
    return {t["name"]: t for t in dump["tables"].values()}


def load_bank(bank):
    dump = json.load(open(os.path.join(ACB, "%s_acb.json" % bank), encoding="utf-8"))
    buf = open(os.path.join(BUNDLE_DIR, FILES[bank]), "rb").read()
    t = tables(dump)
    return t, buf


def blob(buf, cell):
    return buf[cell["dataOffset"]:cell["dataOffset"] + cell["dataSize"]]


def resolve(bank):
    """Return {cueName: {cueId, seq, tracks, synths, waves, streams, loop...}} for a bank."""
    t, buf = load_bank(bank)
    cues, names = t["Cue"]["rows"], t["CueName"]["rows"]
    waves = t["Waveform"]["rows"]
    synths = t["Synth"]["rows"]
    seqs = t["Sequence"]["rows"]
    tracks = t["Track"]["rows"]
    events = t["TrackEvent"]["rows"]
    ext = t.get("WaveformExtensionData", {}).get("rows", [])
    name_by_row = {n["CueIndex"]: n["CueName"] for n in names}

    def synth_waves(s_idx):
        out = []
        if not 0 <= s_idx < len(synths):
            return out
        b = blob(buf, synths[s_idx]["ReferenceItems"])
        for k in range(0, len(b), 4):
            typ = int.from_bytes(b[k:k + 2], "big")
            idx = int.from_bytes(b[k + 2:k + 4], "big")
            out.append((typ, idx))
        return out

    def event_synth(e_idx):
        b = blob(buf, events[e_idx]["Command"])
        # TrackEvent command blob (10 bytes):
        #   07 d0 04 00 02 <u16be synthIndex> 00 00 00
        # The synth index is BIG-endian at bytes [5:7]; reading [6:8] LE drops the
        # high byte and wraps every synth >= 256 into 0..255 (SE bank has 781
        # synths / 642 waves, so this silently mis-bound 440 cues).
        return int.from_bytes(b[5:7], "big") if len(b) >= 7 else None

    resolved = {}
    problems = []
    for r, c in enumerate(cues):
        cname = name_by_row.get(r)
        if cname is None:
            problems.append("cue row %d has no CueName" % r)
            continue
        ri = c["ReferenceIndex"]
        if c["ReferenceType"] != 3:
            problems.append("%s: unexpected ReferenceType %s" % (cname, c["ReferenceType"]))
            continue
        if not 0 <= ri < len(seqs):
            problems.append("%s: ReferenceIndex %d outside Sequence table" % (cname, ri))
            continue
        seq = seqs[ri]
        b = blob(buf, seq["TrackIndex"])
        tr_idxs = [int.from_bytes(b[k:k + 2], "big") for k in range(0, len(b), 2)]
        tr_idxs = tr_idxs[:seq["NumTracks"]]
        wave_rows = []
        syn_rows = []
        for t_idx in tr_idxs:
            if not 0 <= t_idx < len(tracks):
                problems.append("%s: track %d out of range" % (cname, t_idx))
                continue
            e_idx = tracks[t_idx]["EventIndex"]
            if not 0 <= e_idx < len(events):
                problems.append("%s: event %d out of range" % (cname, e_idx))
                continue
            s_idx = event_synth(e_idx)
            if s_idx is None or not 0 <= s_idx < len(synths):
                problems.append("%s: event %d -> synth %s out of range" % (cname, e_idx, s_idx))
                continue
            syn_rows.append(s_idx)
            for typ, w_idx in synth_waves(s_idx):
                if typ == 7:
                    # Single occurrence in the SE bank (se_mimic_dead 2nd layer):
                    # a non-waveform generator (noise/silence/command) that the
                    # ACB does NOT count in NumRelatedWaveforms (that cue reports
                    # nrw=1 while carrying 2 tracks). Skip it; the waveform layer
                    # still resolves the cue.
                    continue
                if typ != 1:
                    problems.append("%s: synth %d item type %d idx %d (not a waveform ref)"
                                    % (cname, s_idx, typ, w_idx))
                    continue
                if not 0 <= w_idx < len(waves):
                    problems.append("%s: wave %d out of range" % (cname, w_idx))
                    continue
                wave_rows.append(w_idx)

        streams = []
        for w_idx in wave_rows:
            w = waves[w_idx]
            sid = w["StreamAwbId"] if bank == "bgm" else w["MemoryAwbId"]
            loop = None
            if w["LoopFlag"] == 2 and w["ExtensionData"] < len(ext):
                e = ext[w["ExtensionData"]]
                loop = {"flag": w["LoopFlag"], "start": e["LoopStart"], "end": e["LoopEnd"],
                        "rate": w["SamplingRate"]}
            else:
                loop = {"flag": w["LoopFlag"], "start": None, "end": None, "rate": w["SamplingRate"]}
            streams.append({"wave": w_idx, "stream": sid, "numSamples": w["NumSamples"],
                            "rate": w["SamplingRate"], "channels": w["NumChannels"], "loop": loop})
        resolved[cname] = {"cueId": c["CueId"], "row": r, "seq": ri, "tracks": tr_idxs,
                           "synths": syn_rows, "streams": streams, "seqType": seq["Type"],
                           "nrw": c["NumRelatedWaveforms"]}
    return resolved, problems, waves


def main():
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    dur = {e["id"]: e["meta"]["durationMs"] for e in manifest if e["kind"] == "audio"}

    all_res = {}
    for bank in ("bgm", "se"):
        resolved, problems, waves = resolve(bank)
        all_res[bank] = resolved
        print("=== %s: %d cues resolved, %d problems" % (bank, len(resolved), len(problems)))
        for p in problems[:15]:
            print("   PROBLEM %s" % p)

        # stream binding check: wave duration vs file duration
        ok = bad = 0
        worst = 0.0
        for cname, r in resolved.items():
            for s in r["streams"]:
                fid = "%s_%d" % (bank, s["stream"])
                expect = s["numSamples"] * 1000.0 / s["rate"]
                got = dur.get(fid)
                if got is None:
                    bad += 1
                    continue
                d = abs(expect - got)
                worst = max(worst, d)
                if d < 200:
                    ok += 1
                else:
                    bad += 1
        print("   wave->stream duration check: ok=%d bad=%d worst_delta=%.0fms" % (ok, bad, worst))

    # semantic checks
    print("\n=== semantic checks ===")
    bgm = all_res["bgm"]
    se = all_res["se"]

    def d_of(bank, cname):
        r = all_res[bank].get(cname)
        if not r or not r["streams"]:
            return None
        return dur.get("%s_%d" % (bank, r["streams"][0]["stream"]))

    me = {n: d_of("bgm", n) for n in bgm if n.startswith("ME_")}
    long_bgm = {n: d_of("bgm", n) for n in bgm
                if n.startswith("BGM_") and not n.endswith("_ACT")}
    print("ME cues: %d, durations: %s" % (len(me), sorted(v / 1000 for v in me.values() if v)))
    shorts = [n for n, v in long_bgm.items() if v is not None and v < 20000]
    print("BGM cues: %d, any < 20 s: %s" % (len(long_bgm), shorts))
    print("NO_BGM -> %s" % [s for s in bgm.get("NO_BGM", {}).get("streams", [])])

    # PSG pairs
    print("\nPSG vs BGM pair durations (same song, two arrangements):")
    psg = [n for n in bgm if n.startswith("PSG_")]
    for n in sorted(psg):
        base = "BGM_" + n[4:]
        d1, d2 = d_of("bgm", base), d_of("bgm", n)
        if d1 and d2:
            print("   %-34s %6.1fs  vs %-34s %6.1fs  ratio %.2f"
                  % (base, d1 / 1000, n, d2 / 1000, d1 / d2))
        else:
            print("   %-34s %s vs %-34s %s" % (base, d1, n, d2))

    # loop flags vs *_loop names
    loops = [n for n in se if n.endswith("_loop") or n.endswith("_lp")]
    f2 = sum(1 for n in loops if se[n]["streams"] and se[n]["streams"][0]["loop"]["flag"] == 2)
    print("\nSE cues named *_loop/_lp: %d, of which LoopFlag=2: %d" % (len(loops), f2))
    nonloops = [n for n in se if not (n.endswith("_loop") or n.endswith("_lp"))]
    f2b = sum(1 for n in nonloops if se[n]["streams"] and se[n]["streams"][0]["loop"]["flag"] == 2)
    print("SE cues NOT named *_loop/_lp: %d, of which LoopFlag=2: %d" % (len(nonloops), f2b))
    print("se_kettei -> %s" % [s for s in se.get("se_kettei", {}).get("streams", [])])

    multi = {n: r for n, r in se.items() if len(r["streams"]) > 1}
    print("\nSE cues resolving to >1 wave: %d" % len(multi))
    for n, r in list(multi.items())[:10]:
        print("   %-24s nrw=%d waves=%s" % (n, r["nrw"], [(s["wave"], s["stream"]) for s in r["streams"]]))

    # both-chain comparison: direct ri -> Synth reading
    print("\n=== chain comparison (seq walk vs direct synth[ri]) ===")
    for bank in ("bgm", "se"):
        t, buf = load_bank(bank)
        cues, names = t["Cue"]["rows"], t["CueName"]["rows"]
        synths = t["Synth"]["rows"]
        waves = t["Waveform"]["rows"]
        name_by_row = {n["CueIndex"]: n["CueName"] for n in names}
        agree = dis = impossible = 0
        for r, c in enumerate(cues):
            ri = c["ReferenceIndex"]
            seq_walk = [s["stream"] for s in all_res[bank][name_by_row[r]]["streams"]]
            direct = []
            if ri < len(synths):
                b = blob(buf, synths[ri]["ReferenceItems"])
                for k in range(0, len(b), 4):
                    typ = int.from_bytes(b[k:k + 2], "big")
                    w_idx = int.from_bytes(b[k + 2:k + 4], "big")
                    if typ == 1 and w_idx < len(waves):
                        w = waves[w_idx]
                        direct.append(w["StreamAwbId"] if bank == "bgm" else w["MemoryAwbId"])
            else:
                impossible += 1
                continue
            if seq_walk == direct:
                agree += 1
            else:
                dis += 1
        print("   %s: agree=%d disagree=%d direct-synth-out-of-range=%d" % (bank, agree, dis, impossible))


if __name__ == "__main__":
    main()
