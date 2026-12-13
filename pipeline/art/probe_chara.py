#!/usr/bin/env python3
"""Read-only probe: describe one character prefab (hierarchy, renderers, animator, clips).

usage: python3 -I pipeline/art/probe_chara.py [<container path substring>] [--clips]
"""
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

CHARA_BUNDLE = "f3e97caac1e232650f16b40d7277e901.bundle"


def ptr_desc(ptr):
    if not ptr or ptr.m_PathID == 0:
        return "null"
    try:
        r = ptr.deref()
    except Exception as e:  # noqa: BLE001
        return "unresolved(%s)" % e
    name = ""
    try:
        name = r.peek_name() or ""
    except Exception:  # noqa: BLE001
        pass
    return "%s#%d:%s" % (r.type.name, r.path_id, name)


def main():
    needle = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else "chara/human/c001/e004/e004.prefab"
    env = game.load(CHARA_BUNDLE)
    paths = Counter()
    for path, obj in game.assets(env):
        parts = path.split("/")
        paths["/".join(parts[:6])] += 1
    print("== container prefix histogram")
    for k, v in sorted(paths.items()):
        print("  %5d  %s" % (v, k))
    print("== container entries by extension")
    ext = Counter(p.rsplit(".", 1)[-1] for p, _ in game.assets(env))
    print(" ", dict(ext))

    targets = [(p, o) for p, o in game.assets(env) if needle in p]
    print("== matching container entries for %r: %d" % (needle, len(targets)))
    for p, o in targets[:40]:
        print("  %s  %s" % (o.type.name, p))

    if not targets:
        return
    path, root_obj = targets[0]
    print("== prefab %s -> %s" % (path, root_obj.type.name))
    go = root_obj.read()
    print("root GameObject name=%r active=%s layer=%s tag=%s" % (go.m_Name, go.m_IsActive, go.m_Layer, go.m_Tag))
    tr_ptr = go.m_Transform
    tr = tr_ptr.deref_parse_as_object()
    print("root transform: localpos=%s localrot=%s localscale=%s children=%d father=%s" % (
        (tr.m_LocalPosition.x, tr.m_LocalPosition.y, tr.m_LocalPosition.z),
        (tr.m_LocalRotation.x, tr.m_LocalRotation.y, tr.m_LocalRotation.z, tr.m_LocalRotation.w),
        (tr.m_LocalScale.x, tr.m_LocalScale.y, tr.m_LocalScale.z),
        len(tr.m_Children), ptr_desc(tr.m_Father),
    ))

    n_smr = n_mr = n_animator = 0
    smrs = []

    def walk(tptr, depth, chain):
        nonlocal n_smr, n_mr, n_animator
        t = tptr.deref_parse_as_object()
        g = t.m_GameObject.deref_parse_as_object()
        comps = []
        for c in t.m_GameObject.deref_parse_as_object().m_Components:
            cr = c.deref()
            tn = cr.type.name
            extra = ""
            if tn == "SkinnedMeshRenderer":
                n_smr += 1
                r = cr.read()
                extra = " mesh=%s bones=%d mats=%s" % (ptr_desc(r.m_Mesh), len(r.m_Bones), [ptr_desc(m) for m in r.m_Materials])
                smrs.append((chain + [g.m_Name], r))
            elif tn == "MeshRenderer":
                n_mr += 1
            elif tn == "MeshFilter":
                r = cr.read()
                extra = " mesh=%s" % ptr_desc(r.m_Mesh)
            elif tn == "Animator":
                n_animator += 1
                r = cr.read()
                extra = " avatar=%s controller=%s" % (ptr_desc(r.m_Avatar), ptr_desc(r.m_Controller))
            comps.append("%s%s" % (tn, ("{" + extra + "}") if extra else ""))
        print("%s- %s [active=%s] %s" % ("  " * depth, g.m_Name, g.m_IsActive, " ".join(comps)))
        for ch in t.m_Children:
            walk(ch, depth + 1, chain + [g.m_Name])

    walk(tr_ptr, 0, [])
    print("== counts: SkinnedMeshRenderer=%d MeshRenderer=%d Animator=%d" % (n_smr, n_mr, n_animator))

    for chain, r in smrs:
        print("== SMR on /%s" % "/".join(chain))
        print("   rootBone=%s quality=%s aabb center=%s extent=%s" % (
            ptr_desc(r.m_RootBone), r.m_Quality,
            (r.m_AABB.m_Center.x, r.m_AABB.m_Center.y, r.m_AABB.m_Center.z),
            (r.m_AABB.m_Extent.x, r.m_AABB.m_Extent.y, r.m_AABB.m_Extent.z)))
        for i, b in enumerate(r.m_Bones):
            bt = b.deref_parse_as_object()
            bg = bt.m_GameObject.deref_parse_as_object()
            print("   bone[%d] %s" % (i, bg.m_Name))
        m = r.m_Mesh.deref_parse_as_object()
        print("   mesh %r: bindposes=%d submeshes=%d" % (m.m_Name, len(m.m_BindPose), len(m.m_SubMeshes)))
        vd = m.m_VertexData
        print("   vertexCount=%d dataSize=%d" % (vd.m_VertexCount, len(vd.m_DataSize or b"")))
        for ci, ch in enumerate(vd.m_Channels):
            if ch.dimension:
                print("     channel[%d] dim=%d format=%d offset=%d stream=%d" % (ci, ch.dimension, ch.format, ch.offset, ch.stream))
        for si, s in enumerate(vd.m_Streams or []):
            print("     stream[%d] mask=0x%x offset=%d stride=%d" % (si, s.channelMask, s.offset, s.stride))
        cm = m.m_CompressedMesh
        print("   compressed: verts=%s uvs=%s normals=%s weights=%s tris=%s meshCompression=%s indexFormat=%s" % (
            cm.m_Vertices.m_NumItems, cm.m_UV.m_NumItems, cm.m_Normals.m_NumItems,
            cm.m_Weights.m_NumItems, cm.m_Triangles.m_NumItems, m.m_MeshCompression, m.m_IndexFormat))
        print("   skin entries=%s boneNameHashes=%s" % (len(m.m_Skin or []), len(m.m_BoneNameHashes or [])))
        sd = m.m_StreamData
        print("   streamData=%s" % ((sd.path, sd.offset, sd.size) if sd else None,))
        for mat in r.m_Materials:
            if not mat:
                continue
            mobj = mat.deref_parse_as_object()
            sh = mobj.m_Shader.deref_parse_as_object() if mobj.m_Shader else None
            print("   material %r shader=%s keywords=%s" % (mobj.m_Name, sh.m_Name if sh else None, mobj.m_ShaderKeywords))
            sp = mobj.m_SavedProperties
            for t in sp.m_TexEnvs:
                nm, pp = t
                print("      tex %s -> %s" % (nm, ptr_desc(pp.m_Texture)))


if __name__ == "__main__":
    main()
