"""Deep-dive: for the best-coverage e004 clip, which binding paths resolve and which do not.

usage: .venv/bin/python -I pipeline/art/probe_cov.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import anim, unity  # noqa: E402
from common import game  # noqa: E402

PREFAB = "Assets/Game/Bundles/Chara/gra/chara/human/c001/e004/e004.prefab"


def main():
    env = unity.load_bundle(unity.CHARS)
    prefabs = [(p, o) for p, o in game.assets(env) if p.endswith(".prefab") and PREFAB in p]
    root = prefabs[0][1]

    from art.export_characters import Exporter
    ex = Exporter.__new__(Exporter)
    ex.env = env
    ex.container = unity.container_paths(env)
    nodes = Exporter.hierarchy(ex, root)
    by_hash = {}
    for nd in nodes:
        by_hash.setdefault(nd.path_hash, nd)
    # also hash of lower-case path
    by_hash_lower = {}
    for nd in nodes:
        by_hash_lower.setdefault(unity.crc32(nd.path.lower()), nd)

    readers = unity.typed_objects(env, "AnimationClip")
    best = None
    for r in readers:
        try:
            dc = anim.decode_clip(r.read())
        except anim.ClipDecodeError:
            continue
        tpaths = [b.path for b in dc.bindings if b.kind != "float"]
        if not tpaths:
            continue
        resolved = sum(1 for p in set(tpaths) if p in by_hash)
        cov = resolved / len(set(tpaths))
        if best is None or cov > best[0]:
            best = (cov, dc, set(tpaths))
    cov, dc, tpaths = best
    print("best clip:", dc.name, "coverage:", cov, "distinct transform paths:", len(tpaths))
    resolved = sorted(p for p in tpaths if p in by_hash)
    unresolved = sorted(p for p in tpaths if p not in by_hash)
    print("resolved:", len(resolved), "unresolved:", len(unresolved))
    print("resolved -> nodes:", [(hex(p), by_hash[p].path) for p in resolved[:10]])
    print("unresolved hashes:", [hex(p) for p in unresolved[:15]])
    # do unresolved match lower-case node paths?
    hits = [(hex(p), by_hash_lower[p].path) for p in unresolved if p in by_hash_lower]
    print("unresolved matched via lower-case node path:", hits[:10])
    # per-binding detail: which bindings are transforms vs float
    from collections import Counter
    print("binding kinds:", Counter((b.kind, b.attribute, b.type_id) for b in dc.bindings))
    # show what full binding table looks like for first 20 bindings
    for b in dc.bindings[:20]:
        nd = by_hash.get(b.path)
        print("  bind path=%s attr=%d type=%d kind=%s -> %s" % (
            hex(b.path), b.attribute, b.type_id, b.kind, nd.path if nd else "MISS"))


if __name__ == "__main__":
    main()
