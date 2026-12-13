#!/usr/bin/env python3
"""Print the cue_map coverage table and validate with spot checks.

Reads (never writes) pipeline/out/av/cue_map.json + manifest.json and prints:
  * per-table coverage: rows, resolved to a file, unresolved (with reasons)
  * spot checks required by the brief:
      - se_kettei -> short single-wave cue
      - BGM_DQ4_10_machi -> long, stereo, looping track
      - StageBGMAsset bindings all reference real BGMAsset rows that resolve
  * loop/kind invariants (BGM loop=true, ME loop=false)

usage:
    .venv/bin/python -I pipeline/av/validate_cue_map.py
Exit code 0 = all spot checks pass, 1 = a check failed.
"""
from __future__ import annotations

import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
AV = os.path.join(REPO, "pipeline", "out", "av")


def load(name):
    with open(os.path.join(AV, name), encoding="utf-8") as f:
        return json.load(f)


def main():
    cm = load("cue_map.json")
    manifest = load("manifest.json")
    meta = {e["id"]: e.get("meta", {}) for e in manifest if e.get("kind") == "audio"}
    entries = cm["entries"]
    fails = []

    # ---- per-table coverage -------------------------------------------------
    by_table = {}
    for e in entries:
        t = e["table"]
        c = by_table.setdefault(t, {"rows": 0, "resolved": 0, "unresolved": 0,
                                    "reasons": {}})
        c["rows"] += 1
        if e.get("file"):
            c["resolved"] += 1
        else:
            c["unresolved"] += 1
            r = "no-wave (silence)" if e.get("kind") == "bgm" else "no resolved stream"
            c["reasons"][r] = c["reasons"].get(r, 0) + 1

    unlinked = cm.get("unlinked", [])
    unlinked_by_table = {}
    for u in unlinked:
        unlinked_by_table[u[0]] = unlinked_by_table.get(u[0], 0) + 1

    print("== per-table coverage (cue_map entries)")
    print("  %-16s %6s %9s %11s  %s" % ("table", "rows", "resolved", "unresolved", "unresolved reasons"))
    for t in sorted(by_table):
        c = by_table[t]
        reasons = ", ".join("%s=%d" % kv for kv in sorted(c["reasons"].items())) or "-"
        print("  %-16s %6d %9d %11d  %s"
              % (t, c["rows"], c["resolved"], c["unresolved"], reasons))
    print("  notes: %d SEAsset rows listed in `unlinked` (no ACB cue of that name)"
          % unlinked_by_table.get("SEAsset", 0))
    print("  total entries=%d  cueByName=%d  unlinked=%d"
          % (len(entries), len(cm["cueByName"]), len(unlinked)))
    print()

    # ---- lookup helpers -----------------------------------------------------
    def entry_by_cue(name):
        for e in entries:
            if e.get("cueName") == name and e.get("file"):
                return e
        return None

    def meta_of(e):
        if not e or not e.get("file"):
            return {}
        fid = "bgm_" + str(e["streamIndex"]) if e["kind"] in ("bgm", "me") \
            else "se_" + str(e["streamIndex"])
        return meta.get(fid, {})

    # ---- spot check 1: se_kettei is short ----------------------------------
    e = entry_by_cue("se_kettei")
    if not e:
        fails.append("se_kettei did not resolve to a file")
        print("SPOT se_kettei: MISSING")
    else:
        dur = e.get("durationMs") or meta_of(e).get("durationMs") or 0
        ok = 0 < dur <= 1200
        print("SPOT se_kettei: stream=%s file=%s duration=%sms loop=%s -> %s"
              % (e["streamIndex"], e["file"], dur, e.get("loop"), "OK (short)" if ok else "FAIL"))
        if not ok:
            fails.append("se_kettei duration %sms not short" % dur)

    # ---- spot check 2: BGM_DQ4_10_machi long + stereo + looping -----------
    e = entry_by_cue("BGM_DQ4_10_machi")
    if not e:
        fails.append("BGM_DQ4_10_machi did not resolve to a file")
        print("SPOT BGM_DQ4_10_machi: MISSING")
    else:
        m = meta_of(e)
        dur = e.get("durationMs") or m.get("durationMs") or 0
        ch = m.get("channels")
        ok = dur >= 60000 and ch == 2 and e.get("loop") is True
        print("SPOT BGM_DQ4_10_machi: stream=%s file=%s duration=%sms channels=%s loop=%s -> %s"
              % (e["streamIndex"], e["file"], dur, ch, e.get("loop"),
                 "OK (long/stereo/loop)" if ok else "FAIL"))
        if not ok:
            fails.append("BGM_DQ4_10_machi dur=%s ch=%s loop=%s" % (dur, ch, e.get("loop")))

    # ---- spot check 3: stage BGM bindings ---------------------------------
    bgm_rows = {r["_key"]: r for r in json.load(
        open(os.path.join(REPO, "pipeline", "out", "data", "gop", "BGMAsset.json"),
             encoding="utf-8"))["assetList"]}
    ok_file = ok_silence = ok_unset = bad_binds = 0
    referenced = set()
    for row in cm["stageBgmBindings"]:
        for col, b in row["bindings"].items():
            bid = b.get("bgmId")
            fn = b.get("cueName")
            referenced.add(fn)
            if bid in (None, 0):
                ok_unset += 1  # 0 = sentinel "no BGM set" in these columns
                continue
            real_row = bid in bgm_rows and fn == bgm_rows[bid].get("_FileName")
            if not real_row:
                bad_binds += 1
                fails.append("stage row %s %s: bgmId=%s cue=%r not a real BGMAsset row"
                             % (row["rowId"], col, bid, fn))
            elif fn == "NO_BGM":
                ok_silence += 1
            elif entry_by_cue(fn):
                ok_file += 1
            else:
                bad_binds += 1
                fails.append("stage row %s %s: cue %r has no resolved file" % (row["rowId"], col, fn))
    print("SPOT stageBgmBindings: %d/%d resolve (file=%d, NO_BGM/silence=%d, unset(0)=%d, bad=%d)"
          % (ok_file + ok_silence + ok_unset,
             ok_file + ok_silence + ok_unset + bad_binds,
             ok_file, ok_silence, ok_unset, bad_binds))
    print("     distinct referenced BGM cue names: %s"
          % ", ".join(sorted(n for n in referenced if n)))

    # ---- invariants --------------------------------------------------------
    # Opening theme (jyokyoku) and finale (finare) are one-shot, not looping.
    def bgm_should_loop(e):
        n = (e.get("cueName") or "").lower()
        return not ("jyokyoku" in n or "finare" in n)

    bgm_bad = [e["cueName"] for e in entries
               if e["kind"] == "bgm" and e.get("file") and bgm_should_loop(e)
               and e.get("loop") is not True]
    bgm_oneshot = sorted(e["cueName"] for e in entries
                         if e["kind"] == "bgm" and e.get("file") and not bgm_should_loop(e))
    me_bad = [e["cueName"] for e in entries
              if e["kind"] == "me" and e.get("file") and e.get("loop") is not False]
    if bgm_bad:
        fails.append("BGM entries not loop=true: %s" % bgm_bad[:5])
    if me_bad:
        fails.append("ME entries not loop=false: %s" % me_bad[:5])
    print("INVARIANT BGM loop=true: %s"
          % ("OK" if not bgm_bad else "FAIL %s" % bgm_bad[:5]))
    print("INVARIANT BGM one-shot (opening/finale, exempt): %s" % (bgm_oneshot or "-"))
    print("INVARIANT ME  loop=false: %s" % ("OK" if not me_bad else "FAIL %s" % me_bad[:5]))

    # ---- bank stream usage -------------------------------------------------
    used = {"bgm": set(), "se": set()}
    for e in entries:
        if e.get("file") and e.get("streamIndex") is not None:
            bank = "bgm" if e["kind"] in ("bgm", "me") else "se"
            used[bank].add(e["streamIndex"])
    # every stream reachable from an ACB cue (top-level stream + variant waves)
    cue_streams = {"bgm": set(), "se": set()}
    for v in cm["cueByName"].values():
        if v.get("streamIndex") is not None:
            cue_streams[v["bank"]].add(v["streamIndex"])
        for var in (v.get("variants") or []):
            if var.get("streamIndex") is not None:
                cue_streams[v["bank"]].add(var["streamIndex"])
    print("stream coverage: table rows reference bgm %d/60, se %d/642 streams"
          % (len(used["bgm"]), len(used["se"])))
    print("                 all ACB cues reach bgm %d/60, se %d/642 streams"
          % (len(cue_streams["bgm"]), len(cue_streams["se"])))

    print()
    if fails:
        print("RESULT: %d check(s) FAILED" % len(fails))
        for f in fails:
            print("  - %s" % f)
        return 1
    print("RESULT: all spot checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
