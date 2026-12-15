"""Diagnose why export_characters finds no animation clip candidates for e004.

usage: .venv/bin/python -I pipeline/art/probe_clipselect.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import anim, unity  # noqa: E402

PREFAB = "Assets/Game/Bundles/Chara/gra/chara/human/c001/e004/e004.prefab"


def main():
    env = unity.load_bundle(unity.CHARS)
    container = unity.container_paths(env)
    prefabs = [(p, o) for p, o in __import__("common.game", fromlist=["game"]).assets(env)
               if p.endswith(".prefab") and PREFAB in p]
    print("prefab matches:", [p for p, _ in prefabs])
    root = prefabs[0][1]

    # node path hashes of the prefab hierarchy, same walk as export_characters
    from art.export_characters import Exporter, v3, v4  # noqa: F401
    ex = Exporter.__new__(Exporter)  # skip __init__ (no bundle reload needed below)
    ex.env = env
    ex.container = container
    nodes = Exporter.hierarchy(ex, root)
    hashes = {nd.path_hash for nd in nodes}
    print("nodes:", len(nodes), "distinct path hashes:", len(hashes))
    print("sample node paths:", [nd.path for nd in nodes[:8]])

    # animator controller on the prefab
    for nd in nodes:
        for tname, cr in nd.components:
            if tname == "Animator":
                a = cr.read()
                cobj = unity.deref(a.m_Controller)
                print("animator on", nd.path, "controller obj:", cobj.path_id if cobj else None)
                if cobj:
                    ctrl = cobj.read()
                    clips = list(getattr(ctrl, "m_AnimationClips", []) or [])
                    print("  controller name:", getattr(ctrl, "m_Name", None), "clips:", len(clips))
                    print("  controller container paths:", container.get(cobj.path_id))

    readers = unity.typed_objects(env, "AnimationClip")
    print("AnimationClip objects in bundle:", len(readers))
    n_decoded = n_none = n_empty = n_hit = 0
    coverage_bins = {}
    sample_hit = sample_miss = None
    for r in readers:
        try:
            dc = anim.decode_clip(r.read())
        except anim.ClipDecodeError as e:
            n_none += 1
            if n_none <= 3:
                print("  decode fail:", r.path_id, e)
            continue
        if not dc.bindings:
            n_empty += 1
            continue
        n_decoded += 1
        paths = {b.path for b in dc.bindings}
        resolved = len(paths & hashes)
        cov = resolved / len(dc.bindings)
        bucket = round(cov, 1)
        coverage_bins[bucket] = coverage_bins.get(bucket, 0) + 1
        if cov >= 0.5 and sample_hit is None:
            sample_hit = (dc.name, len(dc.bindings), resolved, cov, sorted(paths)[:6])
        if cov < 0.1 and sample_miss is None:
            sample_miss = (dc.name, len(dc.bindings), resolved, cov, sorted(paths)[:6])
    print("decoded:", n_decoded, "decode-failed:", n_none, "no-bindings:", n_empty)
    print("coverage histogram (rounded to 0.1):", dict(sorted(coverage_bins.items())))
    print("sample high-coverage clip:", sample_hit)
    print("sample low-coverage clip:", sample_miss)
    print("node hash sample:", sorted(hashes)[:6])


if __name__ == "__main__":
    main()
