#!/usr/bin/env python3
"""Read-only probe: which path strings do human clips bind to? Brute-force against prefab paths.

usage: python3 -I pipeline/art/probe_paths.py <prefab substring> <clip container substring>
"""
import os
import sys
import zlib
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

CHARA_BUNDLE = "f3e97caac1e232650f16b40d7277e901.bundle"


def crc(s):
    return zlib.crc32(s.encode("utf-8")) & 0xFFFFFFFF


def main():
    psub, csub = sys.argv[1], sys.argv[2]
    env = game.load(CHARA_BUNDLE)
    paths = defaultdict(list)
    names = defaultdict(set)
    for path, obj in game.assets(env):
        if not path.endswith(".prefab") or psub not in path:
            continue
        go = obj.read()
        tr = None
        for c in go.m_Components:
            if c.type.name == "Transform":
                tr = c.deref_parse_as_object()
        # prefix: everything after "/chara/" up to the prefab name, e.g. human/c001/e004/e004
        pref = path.split("/chara/")[1].rsplit(".", 1)[0]

        def walk(t, ppath):
            g = t.m_GameObject.deref_parse_as_object()
            here = (ppath + "/" + g.m_Name) if ppath else g.m_Name
            names[g.m_Name].add(here)
            comps = here.split("/")
            # all suffixes and prefixes of the path, optionally with a model-ish prefix
            for k in range(len(comps)):
                s = "/".join(comps[k:])
                paths[crc(s)].append((path.rsplit("/", 1)[-1], s))
            for pre in (pref, "/".join(pref.split("/")[1:]), path.split("/chara/")[1].replace("/", "_"), "c001", "model", "c001e004_model"):
                paths[crc(pre + "/" + here)].append((path.rsplit("/", 1)[-1], pre + "/" + here))
            for ch in t.m_Children:
                walk(ch.deref_parse_as_object(), here)

        if tr is not None:
            walk(tr, "")
    hits = Counter()
    shown = 0
    ctrl_obj = [(path, o) for path, o in game.assets(env) if csub in path][0][1]
    ctrl = ctrl_obj.read()
    for ptr in ctrl.m_AnimationClips[:1]:
        obj = ptr.deref()
        clip = obj.read()
        gb = clip.m_ClipBindingConstant.genericBindings
        print("clip %r from controller %s bindings=%d" % (clip.m_Name, csub, len(gb)))
        miss = []
        for b in sorted(gb, key=lambda b: (b.path, b.attribute)):
            cand = paths.get(b.path)
            nm = [n for n, v in names.items() if crc(n) == b.path]
            hits["path" if cand else ("name" if nm else "none")] += 1
            if not cand and b.attribute == 1:
                miss.append("%08x%s" % (b.path, "(name:%s)" % nm if nm else ""))
            if shown < 6 and b.attribute == 1:
                shown += 1
                print("   %08x attr=%d -> %s %s" % (b.path, b.attribute, sorted(set(cand))[:1] if cand else None, nm))
        per_prefab = Counter()
        for pf in sorted(set(p for v in paths.values() for p, _s in v)):
            per_prefab[pf] = sum(1 for b in gb if b.attribute == 1 and any(p == pf for p, _s in paths.get(b.path, [])))
        npos = sum(1 for b in gb if b.attribute == 1)
        print("   per-prefab resolved position bindings (of %d): %s" % (npos, dict(per_prefab)))
        print("   unmatched position bindings: %d %s" % (len(miss), miss[:12]))
    print("hit summary:", dict(hits))


if __name__ == "__main__":
    main()
