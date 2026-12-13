#!/usr/bin/env python3
"""Read-only probe: survey Mesh + SkinnedMeshRenderer layouts in a bundle.

usage: python3 -I pipeline/art/probe_mesh.py [chara|map]
"""
import os
import struct
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

def bundle(prefix):
    """Resolve a bundle by the first 8 hex chars (typos in full hashes fail silently in UnityPy)."""
    hits = [n for n in game.unity_bundles() if n.startswith(prefix)]
    if len(hits) != 1:
        raise SystemExit("bundle prefix %r matches %d bundles" % (prefix, len(hits)))
    return hits[0]


BUNDLES = {"chara": "f3e97caa", "map": "bd3e6c28", "ui": "cc0fabb3"}


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "chara"
    env = game.load(bundle(BUNDLES[which]))
    stats = Counter()
    layouts = Counter()
    examples = {}
    smr_stats = Counter()
    mesh_users = defaultdict(list)
    for obj in env.objects:
        t = obj.type.name
        stats["type:" + t] += 1
        if t == "SkinnedMeshRenderer":
            r = obj.read()
            smr_stats["smr"] += 1
            smr_stats["smr_materials=%d" % len(r.m_Materials)] += 1
            smr_stats["smr_null_materials"] += sum(1 for m in r.m_Materials if not m)
            smr_stats["smr_bones==bindposes" if r.m_Mesh and len(r.m_Bones) == len(r.m_Mesh.deref_parse_as_object().m_BindPose) else "smr_bones!=bindposes"] += 1
            smr_stats["smr_quality=%s" % r.m_Quality] += 1
            if r.m_Mesh:
                mesh_users[r.m_Mesh.m_PathID].append(obj.path_id)
            smr_stats["smr_blendshape_weights=%d" % len(r.m_BlendShapeWeights or [])] += 1
        elif t == "MeshFilter":
            r = obj.read()
            if r.m_Mesh:
                mesh_users[r.m_Mesh.m_PathID].append(obj.path_id)
        elif t == "MeshRenderer":
            r = obj.read()
            stats["meshrenderer_staticbatch=%s" % bool(r.m_StaticBatchInfo)] += 1
        elif t == "Mesh":
            m = obj.read()
            vd = m.m_VertexData
            cm = m.m_CompressedMesh
            sig = tuple((ci, ch.dimension, ch.format, ch.stream) for ci, ch in enumerate(vd.m_Channels or []) if ch.dimension)
            layouts[sig] += 1
            stats["mesh"] += 1
            stats["meshCompression=%s" % m.m_MeshCompression] += 1
            stats["indexFormat=%s" % m.m_IndexFormat] += 1
            stats["use16=%s" % m.m_Use16BitIndices] += 1
            stats["streamData=%s" % bool(m.m_StreamData and m.m_StreamData.path)] += 1
            stats["vertexCount>65535"] += int(vd.m_VertexCount > 65535)
            stats["has_bones4=%s" % bool(m.m_Skin)] += 1
            stats["bindposes>0"] += int(len(m.m_BindPose) > 0)
            stats["shapes=%s" % (type(m.m_Shapes).__name__ if m.m_Shapes is not None else None)] += 1
            stats["colors=%s" % bool(m.m_Colors)] += 1
            stats["legacy_fields(vert/norm/uv lists)=%s" % bool(m.m_Vertices)] += 1
            for name in ("m_Vertices", "m_UV", "m_Normals", "m_Tangents", "m_Weights", "m_Triangles"):
                pb = getattr(cm, name, None)
                stats["cm_%s_nonempty" % name] += int(pb is not None and pb.m_NumItems > 0)
            topo = tuple(sm.topology for sm in m.m_SubMeshes)
            stats["submeshes=%d" % len(m.m_SubMeshes)] += 1
            stats["topology=%s" % (topo,)] += 1
            users = mesh_users.get(obj.path_id, [])
            if users:
                examples.setdefault(("vcount", vd.m_VertexCount > 65535), (obj.path_id, m.m_Name, vd.m_VertexCount, len(m.m_SubMeshes)))
    print("== object stats")
    for k in sorted(stats):
        print("   %-50s %d" % (k, stats[k]))
    print("== SMR stats")
    for k in sorted(smr_stats):
        print("   %-50s %d" % (k, smr_stats[k]))
    print("== vertex channel layouts (channel, dim, format, stream): count")
    for sig, n in layouts.most_common():
        print("   %5d  %s" % (n, sig))
    # meshes shared between users
    multi = sum(1 for pid, u in mesh_users.items() if len(set(u)) > 1)
    print("meshes referenced by >1 renderer: %d of %d referenced" % (multi, len(mesh_users)))


if __name__ == "__main__":
    main()
