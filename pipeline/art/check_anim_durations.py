#!/usr/bin/env python3
"""Animation sanity: compare GLB clip durations with the source AnimationClip lengths.

For 5 characters (player body, first NPC body, hero female body, slime, monster m002):
  1. GLB animation duration (max sampler time in the GLB JSON)
  2. the exporter's frozen sidecar clip entry (name/source-clip/start/stop/length)
  3. the source AnimationClip object re-read from the bundle via UnityPy, matched by
     source name + (start_time, stop_time) - clip names are shared by ~40 per-model
     variants with different lengths, so name-only matching is ambiguous
Verdict ok when |glb - sidecar.length| <= 1 frame and a bundle object with the same
name and time range exists (its m_StopTime - m_StartTime must also match within 1 frame).

Read-only. usage: .venv/bin/python -I pipeline/art/check_anim_durations.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402
from art.build_char_catalog import glb_metrics  # noqa: E402

SUBJECTS = [
    ("player body", "art/characters/gra/chara/human/c001/e001/e001.glb"),
    ("first NPC body", "art/characters/gra/chara/human/c003/e001/e001.glb"),
    ("hero female body", "art/characters/gra/chara/human/c002/e001/e001.glb"),
    ("slime", "art/characters/gra/chara/monster/m001/e001/e001.glb"),
    ("monster m002", "art/characters/gra/chara/monster/m002/e001/e001.glb"),
]


def source_clips() -> dict:
    """(name, start, stop) -> list of (path_id, length, rate) from every bundle."""
    out = {}
    for prefix in unity.BUNDLE_ORDER:
        env = unity.load_bundle(prefix)
        for obj in unity.typed_objects(env, "AnimationClip"):
            clip = obj.read()
            mc = clip.m_MuscleClip
            if mc is None or mc.m_Clip is None or mc.m_Clip.data is None:
                continue
            start, stop = float(mc.m_StartTime), float(mc.m_StopTime)
            key = (clip.m_Name, round(start, 4), round(stop, 4))
            out.setdefault(key, []).append((obj.path_id, stop - start, float(clip.m_SampleRate or 30.0)))
    return out


def run():
    src = source_clips()
    print("source clip objects indexed: %d distinct (name,start,stop) keys" % len(src))
    hdr = ("%-15s %-20s %-12s %8s %8s %8s %7s %6s  %s")
    print("\n" + hdr % ("subject", "glb clip", "source clip", "glb_s", "sidecar", "bundle", "delta", "frames", "verdict"))
    ok = bad = miss = 0
    for label, rel in SUBJECTS:
        m = glb_metrics(os.path.join(game.OUT_DIR, rel))
        side = json.load(open(os.path.join(game.OUT_DIR, rel[:-4] + ".json")))
        by_name = {}
        for c in side.get("clips", []):
            by_name[c["name"]] = c  # glb animation name -> sidecar entry
        for g in m["clips"]:
            sc = by_name.get(g["name"])
            if sc is None:
                print(hdr % (label, g["name"][:20], "-", g["duration"], "-", "-", "-", "-", "NO SIDECAR"))
                miss += 1
                continue
            rate = float(sc.get("sample_rate") or 30.0)
            tol = max(1.0 / rate, 1.0 / 30.0)
            key = (sc["clip"], round(float(sc["start_time"]), 4), round(float(sc["stop_time"]), 4))
            cands = src.get(key, [])
            b_len = cands[0][1] if cands else None
            d1 = abs(g["duration"] - float(sc["length"]))
            d2 = abs(g["duration"] - b_len) if b_len is not None else 999.0
            frames = max(d1, 0 if b_len is None else d2) * rate
            if b_len is None:
                verdict = "SOURCE NOT FOUND"
                miss += 1
            elif d1 <= tol + 1e-4 and d2 <= tol + 1e-4:
                verdict = "ok"
                ok += 1
            else:
                verdict = "MISMATCH"
                bad += 1
            if len(cands) > 1:
                verdict += " (%d objs)" % len(cands)
            print(hdr % (label, g["name"][:20], sc["clip"][:12], g["duration"],
                         float(sc["length"]), b_len if b_len is not None else -1,
                         max(d1, 0 if b_len is None else d2), frames, verdict))
    print("\nsummary: ok=%d mismatch=%d missing=%d (tolerance = 1 frame, floor 1/30 s)" % (ok, bad, miss))
    print("note: clip names are shared by many per-model source variants; each GLB clip is")
    print("      matched to its source by name + (start_time, stop_time) from the sidecar.")


if __name__ == "__main__":
    run()
