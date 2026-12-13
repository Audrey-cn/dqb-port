#!/usr/bin/env python3
"""Read-only probe: how do clip binding path-hashes map onto prefab skeletons?

usage: python3 -I pipeline/art/probe_compat.py [--families] [<prefab substring>]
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
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    env = game.load(CHARA_BUNDLE)
    # 1. prefabs
    prefabs = []
    for path, obj in game.assets(env):
        if path.endswith(".prefab"):
            go = obj.read()
            tr = go.m_Transform.deref_parse_as_object() if go.m_Transform else None
            if tr is None:
                for c in go.m_Components:
                    if c.type.name == "Transform":
                        tr = c.deref_parse_as_object()
            prefabs.append((path, obj, go, tr))
    print("prefabs: %d" % len(prefabs))

    def skeleton_paths(tr):
        """-> (full-path hash -> name, name-hash -> [names])"""
        full, short = {}, defaultdict(list)
        animator_paths = {}

        def walk(t, ppath, with_animator):
            g = t.m_GameObject.deref_parse_as_object()
            name = g.m_Name
            here = (ppath + "/" + name) if ppath else name
            full[crc(here)] = here
            short[crc(name)].append(here)
            walk_children(t, here)

        def walk_children(t, ppath):
            for ch in t.m_Children:
                walk(ch.deref_parse_as_object(), ppath, False)

        walk_children(tr, "")
        # root itself: path "" hashes to 0
        g = tr.m_GameObject.deref_parse_as_object()
        full[0] = ""
        return full, short

    skels = {}
    for path, obj, go, tr in prefabs:
        skels[path] = skeleton_paths(tr)

    # 2. clips: container -> clip, binding path hashes
    clips = []
    for obj in env.objects:
        if obj.type.name != "AnimationClip":
            continue
        clips.append(obj)
    clip_info = {}
    for obj in clips:
        clip = obj.read()
        gb = clip.m_ClipBindingConstant.genericBindings
        hashes = sorted(set(b.path for b in gb))
        clip_info[obj.path_id] = (clip.m_Name, obj.container, hashes, len(gb), set((b.typeID if b.typeID is not None else b.classID) for b in gb))

    if args:
        for path, obj, go, tr in prefabs:
            if args[0] not in path:
                continue
            full, short = skels[path]
            print("== %s bones(nodes)=%d" % (path, len(full)))
            n_full = Counter()
            best = []
            for pid, (name, cont, hashes, nb, tids) in clip_info.items():
                hit = sum(1 for h in hashes if h in full)
                n_full[hit == len(hashes)] += 1
                if hit == len(hashes) and len(best) < 400:
                    best.append((cont.split("/chara/")[1], name, len(hashes), nb))
            print("   clips fully resolved: %d / %d" % (n_full[True], len(clip_info)))
            fam = Counter(c[0].rsplit("/", 1)[0] for c in best)
            for k, v in sorted(fam.items()):
                print("      %4d  %s" % (v, k))
    fam_stats = defaultdict(Counter)
    if "--families" in sys.argv:
        fam_prefabs = defaultdict(list)
        for path, obj, go, tr in prefabs:
            if "/chara/" not in path:
                print("   (non-chara prefab: %s)" % path)
                continue
            parts = path.split("/chara/")[1].split("/")
            fam_prefabs["/".join(parts[:2])].append(path)
        print("== prefab families")
        for fam, ps in sorted(fam_prefabs.items()):
            print("   %3d  %s  e.g. %s" % (len(ps), fam, ps[0].split("/")[-1]))
        for fam, ps in sorted(fam_prefabs.items()):
            path = ps[0]
            full, short = skels[path]
            n_full = Counter()
            fams = Counter()
            for pid, (name, cont, hashes, nb, tids) in clip_info.items():
                hit = sum(1 for h in hashes if h in full)
                if hit == len(hashes):
                    n_full["full"] += 1
                    fams[cont.split("/chara/")[1].split("/")[0:2] and "/".join(cont.split("/chara/")[1].split("/")[:2])] += 1
                elif hit == 0:
                    n_full["none"] += 1
                else:
                    n_full["partial"] += 1
            print("   family %s (%s): full=%d partial=%d none=%d ; full clips by clip-family: %s" % (
                fam, path.split("/")[-1], n_full["full"], n_full["partial"], n_full["none"], dict(fams.most_common(6))))


if __name__ == "__main__":
    main()
