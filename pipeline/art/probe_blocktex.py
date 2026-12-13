#!/usr/bin/env python3
"""Probe: find the variation-id (chip id) -> texture mapping for block faces.

Read-only. Prints evidence in sections:
  A. chip id usage stats from joined/block.jsonl
  B. candidate textures (names, sizes) from all bundles
  C. Material -> shader -> texture bindings for block materials
  D. UITexListAsset shape

usage: .venv/bin/python -I pipeline/art/probe_blocktex.py
"""
from __future__ import annotations

import json
import os
import re
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

FACES = ("_TopFaceVariations", "_BottomFaceVariations", "_LeftFaceVariations",
         "_RightFaceVariations", "_FrontFaceVariations", "_BackFaceVariations")
KEYWORDS = re.compile(r"block|chip|map|field|atlas|terrain|ground|grid|stone|rock|soil|grass|earth|sand|snow|lava|water", re.I)


def section_a():
    print("=== A. chip id usage (joined/block.jsonl) ===")
    rows = [json.loads(l) for l in open(os.path.join(game.OUT_DIR, "data/joined/block.jsonl"))]
    by_id = {r["_key"]: r for r in rows}
    all_ids = []
    per_face_minmax = {}
    for f in FACES:
        ids = [v for r in rows for v in r[f] if v]
        per_face_minmax[f] = (min(ids), max(ids)) if ids else None
        all_ids += ids
    print("rows=%d  distinct chip ids=%d  min=%d  max=%d" % (
        len(rows), len(set(all_ids)), min(all_ids), max(all_ids)))
    for f, mm in per_face_minmax.items():
        print("  %-22s min/max=%s" % (f, mm))
    # rows/cols under a 16-wide grid hypothesis
    rows16 = Counter(v // 16 for v in all_ids)
    cols16 = Counter(v % 16 for v in all_ids)
    print("under id=row*16+col: row range %d..%d (distinct rows=%d), col histogram=%s"
          % (min(rows16), max(rows16), len(rows16), dict(sorted(cols16.items()))))
    # per-material id ranges
    mat = defaultdict(list)
    for r in rows:
        if any(v for f in FACES for v in r[f]):
            mat[r["_MaterialId"]].append(min(v for f in FACES for v in r[f] if v))
    for m in sorted(mat):
        ids = [v for r in rows if r["_MaterialId"] == m for f in FACES for v in r[f] if v]
        print("  _MaterialId=%d blocks=%d chip range %d..%d distinct=%d"
              % (m, len(mat[m]), min(ids), max(ids), len(set(ids))))
    # typical gap between top group and left group
    deltas = Counter()
    for r in rows:
        t = [v for v in r["_TopFaceVariations"] if v]
        l = [v for v in r["_LeftFaceVariations"] if v]
        if t and l:
            deltas[min(l) - min(t)] += 1
    print("min(left)-min(top) histogram:", dict(sorted(deltas.items())))
    # consecutive-run check
    runs = Counter()
    for r in rows:
        for f in FACES:
            v = [x for x in r[f] if x]
            if v:
                runs[all(v[i + 1] - v[i] == 1 for i in range(len(v) - 1))] += 1
    print("face variation lists that are 6 consecutive ids:", dict(runs))
    return rows


def section_b():
    print("\n=== B. textures in bundles ===")
    out = []
    for prefix in unity.BUNDLE_ORDER:
        env = unity.load_bundle(prefix)
        cp = unity.container_paths(env)
        for obj in unity.typed_objects(env, "Texture2D"):
            try:
                tex = obj.read()
                name, w, h = tex.m_Name, tex.m_Width, tex.m_Height
            except Exception as e:  # noqa: BLE001
                print("  ! read fail", prefix, obj.path_id, e)
                continue
            cont = (cp.get(obj.path_id) or [""])[0]
            out.append((prefix, name, cont, w, h, obj.path_id))
    print("total Texture2D:", len(out))
    # (1) keyword names
    hits = [t for t in out if KEYWORDS.search(t[1]) or KEYWORDS.search(t[2])]
    print("-- name/container keyword hits: %d" % len(hits))
    for t in sorted(hits, key=lambda t: -(t[3] * t[4])):
        print("  %-9s %-28s %-60s %dx%d pathid=%d" % t)
    # (2) large textures (>=256 in both dims) without keyword -> possible atlas
    big = [t for t in out if t[3] >= 256 and t[4] >= 256 and t not in hits]
    print("-- non-keyword large textures (>=256x256): %d, top 40 by area" % len(big))
    for t in sorted(big, key=lambda t: -(t[3] * t[4]))[:40]:
        print("  %-9s %-28s %-60s %dx%d pathid=%d" % t)
    return out


def section_c():
    print("\n=== C. Material bindings (block/grid materials) ===")
    for prefix in (unity.MAP, unity.SHADERS):
        env = unity.load_bundle(prefix)
        cp = unity.container_paths(env)
        mats = unity.typed_objects(env, "Material")
        print("  [%s] total materials=%d" % (prefix, len(mats)))
        if prefix == unity.MAP:
            print("   all names:", sorted({o.read().m_Name for o in mats}))
        for obj in mats:
            d = obj.parse_as_dict()
            name = d.get("m_Name", "?")
            if not re.match(r"^(Block|Fluid|AttachBlock|DamageBlock|mat_snow|Whitecap|CubeCorner|Color|glass)", str(name)):
                continue
            print("  [%s] material=%r container=%r" % (prefix, name, (cp.get(obj.path_id) or [""])[0]))
            saved = d.get("m_SavedProperties", {})
            for envd in saved.get("m_TexEnvs", []):
                if isinstance(envd, (list, tuple)) and len(envd) == 2:
                    tname_field, envd = envd
                else:
                    tname_field = envd.get("name") or envd.get("first")
                texptr = {}
                if isinstance(envd, dict):
                    texptr = envd.get("second") or envd.get("m_Texture") or {}
                pid = texptr.get("m_PathID", 0) if isinstance(texptr, dict) else 0
                if not pid:
                    continue
                tobj = None
                try:
                    for o in env.objects:
                        if o.path_id == pid and o.type.name == "Texture2D":
                            tobj = o.read()
                            break
                except Exception:  # noqa: BLE001
                    pass
                print("      tex %-18s -> %r pathid=%d size=%sx%s" % (
                    tname_field, getattr(tobj, "m_Name", "?"), pid,
                    getattr(tobj, "m_Width", 0), getattr(tobj, "m_Height", 0)))


def section_d():
    print("\n=== D. UITexListAsset ===")
    p = os.path.join(game.OUT_DIR, "data/gop/UITexListAsset.json")
    d = json.load(open(p))
    lst = d.get("assetList", [])
    print("assetList entries:", len(lst))
    if lst:
        print("first entry:", json.dumps(lst[0], ensure_ascii=False)[:500])
        keys = Counter(k for e in lst for k in e)
        print("keys:", dict(keys))
        # any numeric fields that could be chip ids?
        for e in lst[:5]:
            print("  sample:", json.dumps(e, ensure_ascii=False)[:300])


def section_e(rows):
    print("\n=== E. face-list shapes + material chip-id overlap ===")
    shown = 0
    for r in rows:
        for f in FACES:
            v = [x for x in r[f] if x]
            if len(v) == 6 and any(v[i + 1] - v[i] != 1 for i in range(5)):
                if shown < 12:
                    print("  block %-3d %-22s %s (mat=%d)" % (r["_key"], f, v, r["_MaterialId"]))
                    shown += 1
    sets = {}
    for r in rows:
        ids = {v for f in FACES for v in r[f] if v}
        sets.setdefault(r["_MaterialId"], set()).update(ids)
    for m in sorted(sets):
        print("  mat=%d distinct=%d min=%d max=%d" % (m, len(sets[m]), min(sets[m]), max(sets[m])))
    m0, m1 = sets.get(0, set()), sets.get(1, set())
    print("  mat0 & mat1 overlap=%d  mat0-only=%d  mat1-only=%d" % (
        len(m0 & m1), len(m0 - m1), len(m1 - m0)))
    # rows 0..N occupancy under 32-wide and 16-wide hypotheses
    for w in (16, 32, 64):
        occ = defaultdict(set)
        for s in sets.values():
            for v in s:
                occ[v // w].add(v % w)
        rows_used = sorted(occ)
        print("  grid %d-wide: rows used=%d (max row=%d), cols per row sample=%s" % (
            w, len(rows_used), max(rows_used),
            {r_: len(occ[r_]) for r_ in rows_used[:8]}))


if __name__ == "__main__":
    want = set(sys.argv[1:]) or {"a", "b", "c", "d", "e"}
    if "a" in want or "e" in want:
        rows = section_a()
    if "b" in want:
        section_b()
    if "c" in want:
        section_c()
    if "d" in want:
        section_d()
    if "e" in want:
        section_e(rows)
