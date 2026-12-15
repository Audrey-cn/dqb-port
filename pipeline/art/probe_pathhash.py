"""Verify how AnimationClip generic-binding path hashes relate to string paths.

Checks, on a sample of character clips:
  1. which legacy/editor curve lists carry *string* paths (m_PPtrCurves, m_FloatCurves, ...)
  2. whether crc32(string) (zlib, as unity.crc32) matches genericBindings[].path
  3. what the string paths look like relative to a prefab hierarchy (root excluded?)

usage: .venv/bin/python -I pipeline/art/probe_pathhash.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import anim, unity  # noqa: E402


def main():
    env = unity.load_bundle(unity.CHARS)
    readers = unity.typed_objects(env, "AnimationClip")
    n_with_strings = n_hash_match = n_hash_mismatch = 0
    samples = []
    for r in readers:
        clip = r.read()
        strings = {}  # path string -> (attribute-ish tag, kind)
        for kind in ("m_PPtrCurves", "m_FloatCurves", "m_PositionCurves", "m_RotationCurves",
                     "m_ScaleCurves", "m_EulerCurves", "m_CompressedRotationCurves"):
            for cur in getattr(clip, kind, None) or []:
                p = getattr(cur, "path", None)
                if isinstance(p, str) and p:
                    strings.setdefault(p, kind)
        if not strings:
            continue
        n_with_strings += 1
        try:
            dc = anim.decode_clip(clip)
        except anim.ClipDecodeError:
            continue
        hashes = {int(b.path) for b in dc.bindings}
        # does crc32 of any string match any binding hash?
        matched = {p: unity.crc32(p) for p in strings}
        hit = [p for p, h in matched.items() if h in hashes]
        if hit:
            n_hash_match += 1
        else:
            n_hash_mismatch += 1
        if len(samples) < 6:
            samples.append({"clip": clip.m_Name, "n_strings": len(strings),
                            "sample_strings": sorted(strings)[:6],
                            "binding_hashes": sorted(hashes)[:6],
                            "crc_hits": hit[:4]})
    print("clips with string paths:", n_with_strings)
    print("crc32(string) hit a binding hash:", n_hash_match, "miss:", n_hash_mismatch)
    for s in samples:
        print(s)


if __name__ == "__main__":
    main()
