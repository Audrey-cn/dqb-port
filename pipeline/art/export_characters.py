#!/usr/bin/env python3
"""Export character prefabs as glTF binary: skinned mesh + skeleton + animation clips.

Route (iii) of the brief: pure Python on top of UnityPy. For every ``.prefab`` of the character
bundle this writes

  pipeline/out/art/characters/<path below Chara/>.glb   skinned mesh(es), skeleton as joints, clips
  pipeline/out/art/characters/<path below Chara/>.json  sidecar in *Unity* coordinates (hierarchy,
                                                        renderers, materials, texture slots, clips)
  pipeline/out/art/characters/_index.json               per-character summary + verification results

GLB conventions (see convert.py): Z axis mirrored, triangle winding reversed, UV v flipped,
metres and seconds. Textures are embedded PNGs (``--textures none`` to skip).

All skinned meshes of a prefab are merged into one skin on the prefab's root node (one glTF mesh,
one primitive per Unity sub-mesh; ``mesh.extras.sources`` maps primitives back to renderers).
Bind matrices are Unity's ``m_BindPose`` expressed in prefab-root space, which is what glTF needs
because the transform of the node that carries a skinned mesh is ignored.

Clip selection per prefab: the clips of the prefab's own Animator controller, then every clip
whose animated transform paths resolve against the prefab's skeleton (coverage >= --min-coverage),
up to --max-clips. AnimatorController state machines are exported by export_animators.py.

usage: python3 -I pipeline/art/export_characters.py [--only <container substring>] [--max-clips N]
                                                    [--min-coverage F] [--textures embed|none]
"""
import json
import math
import os
import struct
import sys
import time
import traceback
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import anim, convert, gltf, mesh as meshmod, unity  # noqa: E402

CONTAINER_ROOT = "Assets/Game/Bundles/Chara/"
PRIORITY = ("walk", "run", "id0", "idle", "atk1", "jump_1", "jump", "dmg", "dead", "ded", "atk2")
NORMAL_SLOTS = ("_BumpMap", "_BumpMap1", "_NormalMap", "_Normal", "_bumpmap")
MAIN_SLOTS = ("_MainTex", "_BaseMap", "_BaseColorMap", "_Texture", "texture")
IDENTITY4 = (1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0)


class Node:
    __slots__ = ("index", "name", "path", "path_hash", "parent", "children", "t", "r", "s", "active", "components", "world")

    def __init__(self, index, name, path, parent, t, r, s, active):
        self.index, self.name, self.path, self.parent = index, name, path, parent
        self.path_hash = unity.crc32(path)
        self.t, self.r, self.s, self.active = t, r, s, active
        self.children, self.components, self.world = [], [], None


def v3(v):
    return [float(v.x), float(v.y), float(v.z)]


def v4(v):
    return [float(v.x), float(v.y), float(v.z), float(v.w)]


def is_identity(m):
    return max(abs(x - y) for x, y in zip(m, IDENTITY4)) <= 1e-7


class Exporter:
    def __init__(self, max_clips: int, min_coverage: float, embed_textures: bool) -> None:
        self.max_clips, self.min_coverage, self.embed = max_clips, min_coverage, embed_textures
        self.env = unity.load_bundle(unity.CHARS)
        self.container = unity.container_paths(self.env)
        self.mesh_cache = {}
        self.clip_cache = {}
        self.png_cache = {}
        self.tex_lookup = {}
        for e in unity.read_json(os.path.join(unity.ART_DIR, "textures", "_index.json"))["textures"]:
            if e["status"] == "ok":
                self.tex_lookup[(e["bundle_id"], e["path_id"])] = e
        # clip path_id -> sorted controller container paths that reference it
        origins = defaultdict(set)
        for obj in unity.typed_objects(self.env, "AnimatorController"):
            paths = self.container.get(obj.path_id, [])
            for ptr in obj.read().m_AnimationClips:
                origins[ptr.m_PathID].add(paths[0] if paths else "controller:%d" % obj.path_id)
        self.clip_origins = {k: sorted(v) for k, v in origins.items()}
        self.clip_readers = unity.typed_objects(self.env, "AnimationClip")
        self.by_pid = {r.path_id: r for r in self.clip_readers}

    # ---- lookups ---------------------------------------------------------------------------
    def clip(self, reader):
        hit = self.clip_cache.get(reader.path_id)
        if hit is None:
            try:
                dc, err = anim.decode_clip(reader.read()), None
            except anim.ClipDecodeError as e:  # noqa: BLE001 - recorded, the clip is skipped
                dc, err = None, str(e)
            origins = self.clip_origins.get(reader.path_id, [])
            hit = {"clip": dc, "error": err, "origins": origins,
                   "paths": frozenset(b.path for b in dc.bindings) if dc else frozenset(),
                   "bindings": len(dc.bindings) if dc else 0}
            self.clip_cache[reader.path_id] = hit
        return hit

    def decoded_mesh(self, ptr):
        obj = unity.deref(ptr)
        if obj is None:
            return None
        hit = self.mesh_cache.get(obj.path_id)
        if hit is None:
            hit = meshmod.decode_mesh(obj.read())
            self.mesh_cache[obj.path_id] = hit
        return hit

    def texture(self, ptr):
        obj = unity.deref(ptr)
        return self.tex_lookup.get((unity.CHARS, obj.path_id)) if obj is not None else None

    def png(self, path):
        """PNG bytes of an exported texture, given its ``path`` relative to pipeline/out/."""
        if not self.embed or not path:
            return None
        data = self.png_cache.get(path)
        if data is None:
            with open(os.path.join(game.OUT_DIR, path), "rb") as f:
                data = f.read()
            self.png_cache[path] = data
        return data

    # ---- hierarchy --------------------------------------------------------------------------
    def hierarchy(self, root_reader):
        go = root_reader.read()
        tr_ptr = next((c for c in go.m_Components if c.type.name == "Transform"), None)
        if tr_ptr is None:
            raise ValueError("prefab root has no Transform")
        nodes = []

        def walk(tr, parent, ppath, parent_world):
            # Unity animation paths are relative to the Animator's transform and *exclude* the
            # root itself (root path = "", child = "name", grandchild = "parent/name"); the
            # binding hash of a path is its CRC32 (probe_anim: same convention as muscle names).
            g = tr.m_GameObject.deref_parse_as_object()
            path = "" if parent is None else (ppath + "/" + g.m_Name if ppath else g.m_Name)
            nd = Node(len(nodes), g.m_Name, path, parent, v3(tr.m_LocalPosition), v4(tr.m_LocalRotation), v3(tr.m_LocalScale), bool(g.m_IsActive))
            nd.components = [(c.type.name, c.deref()) for c in g.m_Components]
            nodes.append(nd)
            local = convert.trs_to_mat4(nd.t, nd.r, nd.s)
            nd.world = convert.mat4_mul(parent_world, local) if parent is not None else local
            for ch in tr.m_Children:
                nd.children.append(walk(ch.deref_parse_as_object(), nd.index, path, nd.world))
            return nd.index

        walk(tr_ptr.deref_parse_as_object(), None, "", None)
        return nodes

    # ---- materials --------------------------------------------------------------------------
    def material(self, b, mat_reader, mat_map):
        """-> (glTF material index, plain description for the sidecar)."""
        hit = mat_map.get(mat_reader.path_id)
        if hit is not None:
            return hit
        mat = mat_reader.read()
        props = mat.m_SavedProperties
        floats = {name: float(val) for name, val in props.m_Floats}
        ints = {name: int(val) for name, val in props.m_Ints}
        colors = {name: [float(val.r), float(val.g), float(val.b), float(val.a)] for name, val in props.m_Colors}
        slots = {}
        for name, env in props.m_TexEnvs:
            entry = self.texture(env.m_Texture)
            slots[name] = {"texture": entry["path"] if entry else None,
                           "scale": [float(env.m_Scale.x), float(env.m_Scale.y)],
                           "offset": [float(env.m_Offset.x), float(env.m_Offset.y)]}
        shader = unity.read(mat.m_Shader)
        if shader is None:
            shader_name = None
        else:
            parsed = getattr(shader, "m_ParsedForm", None)
            shader_name = parsed.m_Name if parsed is not None and getattr(parsed, "m_Name", None) else (getattr(shader, "m_Name", None) or None)
        raw_kw = mat.m_ShaderKeywords
        keywords = list(raw_kw) if isinstance(raw_kw, (list, tuple)) else ([] if raw_kw is None else [raw_kw])
        queue = int(mat.m_CustomRenderQueue) if mat.m_CustomRenderQueue is not None else -1
        cull = floats.get("_Cull", 2.0)
        alpha_test = floats.get("ENABLE_ALPHA_TEST", 0.0) >= 0.5 or queue in (2450, 2451) or "ALPHATEST_ON" in keywords
        doc = {"name": mat.m_Name,
               "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.9},
               "doubleSided": cull == 0.0}
        main = next((s for n, s in slots.items() if n in MAIN_SLOTS and s["texture"]), None)
        if main is None:
            main = next((s for n, s in slots.items() if s["texture"] and not n.startswith(NORMAL_SLOTS)), None)
        if main is not None and self.png(main["texture"]) is not None:
            doc["pbrMetallicRoughness"]["baseColorTexture"] = {"index": b.texture(b.image(self.png(main["texture"])))}
        normal = next((s for n, s in slots.items() if s["texture"] and n.startswith(NORMAL_SLOTS)), None)
        if normal is not None and floats.get("NORMALMAP", 1.0) >= 0.5 and self.png(normal["texture"]) is not None:
            doc["normalTexture"] = {"index": b.texture(b.image(self.png(normal["texture"]))), "scale": floats.get("_BumpScale", 1.0)}
        if alpha_test:
            doc["alphaMode"] = "MASK"
            doc["alphaCutoff"] = floats.get("_Cutoff", 0.5)
        doc["extras"] = {"unityShader": shader_name, "unityKeywords": keywords, "unityRenderQueue": queue,
                         "textures": {n: s["texture"] for n, s in slots.items()}, "floats": floats, "colors": colors}
        b.doc["materials"].append(doc)
        idx = len(b.doc["materials"]) - 1
        desc = {"name": mat.m_Name, "shader": shader_name, "keywords": keywords, "render_queue": queue, "cull": cull,
                "alpha_test": alpha_test, "textures": slots, "floats": floats, "ints": ints, "colors": colors,
                "main_texture": main["texture"] if main else None, "normal_texture": normal["texture"] if normal else None}
        if main is not None:
            desc["uv_transform"] = main["scale"] + main["offset"]  # Unity: uv * scale + offset
        mat_map[mat_reader.path_id] = (idx, desc)
        return idx, desc

    # ---- geometry ---------------------------------------------------------------------------
    def geometry(self, b, dm, joint_remap, world, want_tangent, uv_transform):
        """-> (attributes, winding agreement or None). ``joint_remap`` maps Unity bone indices to skin joints."""
        n = dm.vertex_count
        pos, nrm = list(dm.position), list(dm.normal)
        inv = None
        if world is not None and not is_identity(world):
            inv = convert.mat4_inv(world)
            for i in range(n):
                pos[i * 3:i * 3 + 3] = convert.xform_point(world, pos[i * 3:i * 3 + 3])
                if nrm:
                    # normals transform by the inverse transpose: column r of inv is row r of its transpose
                    nx, ny, nz = nrm[i * 3:i * 3 + 3]
                    nrm[i * 3:i * 3 + 3] = [inv[0] * nx + inv[4] * ny + inv[8] * nz,
                                           inv[1] * nx + inv[5] * ny + inv[9] * nz,
                                           inv[2] * nx + inv[6] * ny + inv[10] * nz]
        positions = []
        for i in range(n):
            positions.extend((pos[i * 3], pos[i * 3 + 1], -pos[i * 3 + 2]))
        attrs = {"POSITION": b.accessor_float(positions, 3, gltf.ARRAY_BUFFER)}
        normals = None
        if nrm:
            normals = []
            for i in range(n):
                x, y, z = nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]
                ln = math.sqrt(x * x + y * y + z * z)
                if ln > 1e-6:
                    x, y, z = x / ln, y / ln, z / ln
                normals.extend((x, y, -z))
            attrs["NORMAL"] = b.accessor_float(normals, 3, gltf.ARRAY_BUFFER)
        if dm.uv:
            su, sv, ou, ov = uv_transform if uv_transform else (1.0, 1.0, 0.0, 0.0)
            uvs = []
            for i in range(n):
                u, v = dm.uv[0][i * 2], dm.uv[0][i * 2 + 1]
                uvs.extend((u * su + ou, 1.0 - (v * sv + ov)))
            attrs["TEXCOORD_0"] = b.accessor_float(uvs, 2, gltf.ARRAY_BUFFER)
        if want_tangent and dm.tangent:
            tangents = []
            for i in range(n):
                tangents.extend(convert.tangent(dm.tangent[i * 4:i * 4 + 4]))
            attrs["TANGENT"] = b.accessor_float(tangents, 4, gltf.ARRAY_BUFFER)
        if joint_remap is not None:
            joints, weights = [], []
            for i in range(n):
                s = sum(dm.weights[i * 4:i * 4 + 4])
                for k in range(4):
                    joints.append(joint_remap[dm.joints[i * 4 + k]])
                    weights.append(dm.weights[i * 4 + k] / s if s > 1e-6 else 0.0)
            attrs["JOINTS_0"] = b.accessor_indices(joints, 4)
            attrs["WEIGHTS_0"] = b.accessor_float(weights, 4, gltf.ARRAY_BUFFER)
        agreement = None
        if normals:
            flat = []
            for idx in dm.submeshes:
                flat.extend(convert.triangles(idx))
            agreement = convert.winding_agreement(positions, flat, normals)
        return attrs, agreement

    def materials_for(self, b, renderer, mat_map):
        out = []
        for mp in renderer.m_Materials or []:  # weapon prefabs carry renderers with no materials
            mr = unity.deref(mp)
            out.append(self.material(b, mr, mat_map) if mr is not None else (None, None))
        return out

    # ---- animation --------------------------------------------------------------------------
    def channels(self, dc, nodes, by_hash, stats):
        out = []
        for bind in dc.bindings:
            ni = by_hash.get(bind.path)
            if ni is None:
                stats["unresolved_bindings"] += 1
                stats["unresolved_paths"].add(bind.path)
                continue
            if bind.kind == "float":
                stats["non_transform_bindings"] += 1
                continue
            track = dc.track(bind)
            if track is None:
                stats["empty_tracks"] += 1
                continue
            times, vals = track
            nk, width = len(times), bind.count
            nd = nodes[ni]
            rest_t, rest_r, rest_s = convert.point(nd.t), convert.quaternion(nd.r), list(nd.s)
            parts = ([("translation", 0, 3, rest_t), ("rotation", 3, 7, rest_r), ("scale", 7, 10, rest_s)] if bind.kind == "trs"
                     else [(bind.kind, 0, bind.count, {"translation": rest_t, "rotation": rest_r, "scale": rest_s}[bind.kind])])
            for kind, off, cnt, rest in parts:
                sub = [vals[k * width + off + c] for k in range(nk) for c in range(cnt)]
                if kind == "rotation":
                    prev = None
                    for k in range(nk):
                        q = convert.quaternion(sub[k * 4:k * 4 + 4])
                        ln = math.sqrt(sum(v * v for v in q))
                        stats["quaternion_norm_min"] = min(stats["quaternion_norm_min"], ln)
                        stats["quaternion_norm_max"] = max(stats["quaternion_norm_max"], ln)
                        q = [v / ln for v in q] if ln > 1e-9 else [0.0, 0.0, 0.0, 1.0]
                        if prev is not None and sum(a * c for a, c in zip(prev, q)) < 0.0:
                            q = [-v for v in q]
                        prev = q
                        sub[k * 4:k * 4 + 4] = q
                    stats["rotation_keys"] += nk
                elif kind == "translation":
                    for k in range(nk):
                        sub[k * 3 + 2] = -sub[k * 3 + 2]
                if all(abs(sub[k * cnt + c] - rest[c]) <= 1e-6 for k in range(nk) for c in range(cnt)):
                    stats["rest_constant_dropped"] += 1
                    continue
                out.append({"node": ni, "path": kind, "times": times, "values": sub, "ncomp": cnt})
        return out

    # ---- one prefab -------------------------------------------------------------------------
    def export_prefab(self, prefab_path, root_reader, out_dir):
        nodes = self.hierarchy(root_reader)
        by_hash, by_tr = {}, {}
        for nd in nodes:
            by_hash.setdefault(nd.path_hash, nd.index)
            for tname, cr in nd.components:
                if tname == "Transform":
                    by_tr[cr.path_id] = nd.index
        b = gltf.GLTFBuilder()
        for nd in nodes:
            b.node(nd.name, translation=convert.point(nd.t), rotation=convert.quaternion(nd.r), scale=list(nd.s),
                   children=list(nd.children), extras={"unityPath": nd.path, "unityActive": nd.active})
        b.set_roots([0])

        mat_map, renderers, sources, all_prims = {}, [], [], []
        winding = []
        # ---- skinned meshes: one merged skin in prefab-root space
        joint_nodes, joint_ibm, joint_remaps, smr_info = [], {}, [], []
        skinned = [(nd, cr) for nd in nodes for tname, cr in nd.components if tname == "SkinnedMeshRenderer"]
        for nd, cr in skinned:
            r = cr.read()
            dm = self.decoded_mesh(r.m_Mesh)
            if dm is None or dm.vertex_count == 0:
                continue
            bone_nodes = []
            for bp in r.m_Bones:
                obj = unity.deref(bp)
                if obj is None or obj.path_id not in by_tr:
                    raise ValueError("skinned mesh %r on '%s' refers to a bone outside the prefab" % (dm.name, nd.path))
                bone_nodes.append(by_tr[obj.path_id])
            if len(bone_nodes) != len(dm.bind_pose):
                raise ValueError("skinned mesh %r: %d bones but %d bind poses" % (dm.name, len(bone_nodes), len(dm.bind_pose)))
            inv_root = convert.mat4_inv(nd.world)  # renderer space -> prefab-root space
            remap = []
            worst_rest = 0.0
            for k, bn in enumerate(bone_nodes):
                if bn not in joint_nodes:
                    joint_nodes.append(bn)
                    joint_ibm[bn] = convert.mat4_mul(dm.bind_pose[k], inv_root)  # Unity: bindPose = inv(bone) * renderer
                j = joint_nodes.index(bn)
                remap.append(j)
                worst_rest = max(worst_rest, max(abs(x - y) for x, y in zip(joint_ibm[bn], convert.mat4_inv(nodes[bn].world))))
            joint_remaps.append(remap)
            mats = self.materials_for(b, r, mat_map)
            uv = mats[0][1]["uv_transform"] if mats and mats[0][1] else None
            if any(m[1] and m[1]["uv_transform"] != uv for m in mats):
                uv = None  # differing tiling per sub-mesh: keep raw UVs, the sidecar has every transform
            attrs, agree = self.geometry(b, dm, remap, nd.world, any(m[0] is not None and "normalTexture" in b.doc["materials"][m[0]] for m in mats), uv)
            winding.append(agree)
            prims = []
            for si, idx in enumerate(dm.submeshes):
                if not idx or len(idx) < 3 or si >= len(mats) or mats[si][0] is None:
                    continue
                prims.append({"attributes": attrs, "indices": b.accessor_indices(convert.triangles(idx)), "mode": 4, "material": mats[si][0]})
                sources.append({"renderer": nd.path, "mesh": dm.name, "submesh": si})
            all_prims.extend(prims)
            smr_info.append({"node": nd.path, "mesh": dm.name, "vertices": dm.vertex_count, "bones": len(bone_nodes),
                             "bone_paths": [nodes[x].path for x in bone_nodes], "materials": [m[1] for m in mats if m[1]],
                             "triangles": sum(len(i) // 3 for i in dm.submeshes), "rest_vs_bind_max_abs_diff": worst_rest})
        # Unity bind poses and our temporary transforms are row-major. glTF
        # consumes column-major MAT4 bytes in the mirrored coordinate system.
        # Reconstructing a bind pose from a prefab's default pose would lose
        # authored eyelid and hair offsets on swappable head parts.
        merged_ibm = []
        for bn in joint_nodes:
            mirrored = convert.matrix(joint_ibm[bn])
            merged_ibm.extend(mirrored[r * 4 + c] for c in range(4) for r in range(4))
        if all_prims:
            mesh_idx = b.mesh(smr_info[0]["mesh"] if len(smr_info) == 1 else (root_reader.peek_name() or "skinned"),
                              [dict(p, extras={"source": sources[i]}) for i, p in enumerate(all_prims)])
        # ---- static meshes stay on their own node
        for nd in nodes:
            mf = mr = None
            has_smr = False
            for tname, cr in nd.components:
                if tname == "SkinnedMeshRenderer":
                    has_smr = True
                elif tname == "MeshFilter":
                    mf = cr.read()
                elif tname == "MeshRenderer":
                    mr = cr.read()
            if has_smr or mf is None or mr is None or mf.m_Mesh is None or mf.m_Mesh.m_PathID == 0:
                continue
            dm = self.decoded_mesh(mf.m_Mesh)
            if dm is None or dm.vertex_count == 0:
                continue
            mats = self.materials_for(b, mr, mat_map)
            attrs, agree = self.geometry(b, dm, None, None, any(m[0] is not None and "normalTexture" in b.doc["materials"][m[0]] for m in mats),
                                         mats[0][1]["uv_transform"] if mats and mats[0][1] else None)
            if agree is not None:
                winding.append(agree)
            prims = [p for p in ({"attributes": attrs, "indices": b.accessor_indices(convert.triangles(idx)), "mode": 4,
                                  "material": mats[si][0]} for si, idx in enumerate(dm.submeshes)
                                 if idx and len(idx) >= 3 and si < len(mats) and mats[si][0] is not None)]
            if prims:
                b.attach(nd.index, b.mesh(dm.name, prims), None)
                smr_info.append({"node": nd.path, "mesh": dm.name, "vertices": dm.vertex_count, "bones": 0, "static": True,
                                 "materials": [m[1] for m in mats if m[1]], "triangles": sum(len(i) // 3 for i in dm.submeshes)})

        # ---- animations
        an = next((cr for tname, cr in nodes[0].components if tname == "Animator"), None)
        animator, own = None, set()
        if an is not None:
            a = an.read()
            av = unity.read(a.m_Avatar)
            cobj = unity.deref(a.m_Controller)
            ctrl = cobj.read() if cobj is not None else None
            animator = {"controller": self.container.get(cobj.path_id, [None])[0] if cobj else None,
                        "controller_name": getattr(ctrl, "m_Name", None), "avatar": getattr(av, "m_Name", None),
                        "apply_root_motion": bool(a.m_ApplyRootMotion)}
            for ptr in getattr(ctrl, "m_AnimationClips", []) or []:
                if ptr.m_PathID:
                    own.add(ptr.m_PathID)
        node_hashes = set(by_hash)
        candidates = []
        for reader in self.clip_readers:
            info = self.clip(reader)
            dc = info["clip"]
            if dc is None or not info["bindings"]:
                continue
            tpaths = {b.path for b in dc.bindings if b.kind != "float"}
            resolved = len(tpaths & node_hashes)
            if reader.path_id not in own and (not tpaths or resolved / len(tpaths) < self.min_coverage):
                continue
            origin = info["origins"][0] if info["origins"] else ""
            rank = next((i for i, kw in enumerate(PRIORITY) if kw in origin + dc.name), len(PRIORITY))
            candidates.append((0 if reader.path_id in own else 1, rank, dc.name, origin, reader.path_id, resolved))
        candidates.sort()
        clips, used = [], set()
        stats = {"unresolved_bindings": 0, "unresolved_paths": set(), "non_transform_bindings": 0, "empty_tracks": 0,
                 "rest_constant_dropped": 0, "rotation_keys": 0, "quaternion_norm_min": 9.0, "quaternion_norm_max": 0.0}
        for own_rank, rank, name, origin, pid, resolved in candidates[: self.max_clips]:
            info = self.clip(self.by_pid[pid])
            dc = info["clip"]
            chans = self.channels(dc, nodes, by_hash, stats)
            aname = name
            if aname in used:
                folder = origin.rsplit("/", 1)[0].rsplit("/", 1)[-1] if "/" in origin else "clip"
                aname = "%s@%s" % (name, folder)
                k = 2
            while aname in used:
                aname = "%s@%s~%d" % (name, folder, k)
                k += 1
            used.add(aname)
            b.animation(aname, chans, {"unityClip": name, "controller": origin, "loopTime": dc.loop_time, "sampleRate": dc.sample_rate})
            clips.append({"name": aname, "clip": name, "controller": origin, "length": dc.length, "loop": dc.loop_time,
                          "sample_rate": dc.sample_rate, "channels": len(chans), "bindings": info["bindings"],
                          "resolved_bindings": resolved, "start_time": dc.start_time, "stop_time": dc.stop_time,
                          "wrap_mode": dc.wrap_mode, "events": dc.events})
        stats["unresolved_paths"] = len(stats["unresolved_paths"])

        if all_prims:
            skin_idx = b.skin((animator or {}).get("avatar") or "skeleton", joint_nodes, b.accessor_float(merged_ibm, 16),
                              skeleton=_common_ancestor(nodes, joint_nodes))
            b.attach(0, mesh_idx, skin_idx)
        rel = prefab_path[len(CONTAINER_ROOT):].rsplit(".", 1)[0]
        out_glb = os.path.join(out_dir, rel + ".glb")
        size = b.write(out_glb)
        g = self.read_glb(out_glb)
        g_anims, g_skins, g_mats, g_imgs = g.get("animations", []), g.get("skins", []), g.get("materials", []), g.get("images", [])
        glb_skinned_verts = sum(g["accessors"][p["attributes"]["POSITION"]]["count"] for p in all_prims)
        checks = {
            "unity_vertices": sum(s["vertices"] for s in smr_info if not s.get("static")),
            "glb_skinned_vertices": glb_skinned_verts,
            "unity_bones": len(joint_nodes),
            "glb_joints": len(g_skins[0]["joints"]) if g_skins else 0,
            "per_renderer": [{"node": s["node"], "vertices": s["vertices"], "bones": s["bones"]} for s in smr_info],
            "rest_equals_bind_pose": all(s["rest_vs_bind_max_abs_diff"] < 1e-3 for s in smr_info if not s.get("static")),
            "rest_vs_bind_max_abs_diff": max([s["rest_vs_bind_max_abs_diff"] for s in smr_info if not s.get("static")] or [0.0]),
            "winding_agreement_min": min(winding) if winding else None,
            "winding_agreement_mean": sum(winding) / len(winding) if winding else None,
            "glb_animations": len(g_anims), "glb_channels": sum(len(a["channels"]) for a in g_anims),
            "glb_nodes": len(g["nodes"]), "glb_materials": len(g_mats), "glb_images": len(g_imgs),
        }
        checks["vertex_count_ok"] = checks["glb_skinned_vertices"] == checks["unity_vertices"]
        checks["bone_count_ok"] = checks["glb_joints"] == checks["unity_bones"] and all(s["bones"] <= checks["glb_joints"] for s in smr_info)
        sidecar = {
            "schema": "art/character/1",
            "prefab": prefab_path,
            "glb": "art/characters/" + rel + ".glb",
            "glb_bytes": size,
            "conventions": "GLB: right-handed (Unity Z mirrored), triangle winding reversed, UV v flipped, metres, seconds. This sidecar: Unity coordinates.",
            "animator": animator,
            "nodes": [{"name": nd.name, "path": nd.path, "parent": nodes[nd.parent].path if nd.parent is not None else None,
                       "children": [nodes[c].path for c in nd.children], "active": nd.active,
                       "position": nd.t, "rotation": nd.r, "scale": nd.s} for nd in nodes],
            "renderers": smr_info,
            "clips": clips,
            "animation_stats": stats,
            "checks": checks,
        }
        return sidecar, rel

    @staticmethod
    def read_glb(path):
        with open(path, "rb") as f:
            raw = f.read()
        if raw[:4] != b"glTF":
            raise ValueError("bad GLB magic")
        jl = struct.unpack("<I", raw[12:16])[0]
        return json.loads(raw[20:20 + jl].decode("utf-8"))


def _common_ancestor(nodes, indices):
    """Lowest node that is an ancestor (or self) of every joint - glTF ``skin.skeleton``."""
    chains = []
    for i in indices:
        chain, cur = set(), i
        while cur is not None:
            chain.add(cur)
            cur = nodes[cur].parent
        chains.append(chain)
    common = set.intersection(*chains)
    best = max(common, key=lambda i: _chain_len(nodes, i))
    return best


def _chain_len(nodes, i):
    n = 0
    while i is not None:
        n += 1
        i = nodes[i].parent
    return n


def main():
    args = sys.argv[1:]

    def opt(name, default, cast):
        return cast(args[args.index(name) + 1]) if name in args else default

    only = opt("--only", None, str)
    max_clips = opt("--max-clips", 12, int)
    min_cov = opt("--min-coverage", 0.9, float)
    embed = opt("--textures", "embed", str) != "none"
    t0 = time.time()
    game.require_game()
    convert.self_test()
    ex = Exporter(max_clips, min_cov, embed)
    prefabs = sorted(((path, obj) for path, obj in game.assets(ex.env) if path.endswith(".prefab") and path.startswith(CONTAINER_ROOT)),
                     key=lambda kv: kv[0])
    if only:
        prefabs = [kv for kv in prefabs if only in kv[0]]
    index, failures = [], []
    with unity.Staging("characters") as out:
        for path, reader in prefabs:
            try:
                sidecar, rel = ex.export_prefab(path, reader, out.dir)
            except Exception as e:  # noqa: BLE001 - recorded per prefab, the run continues
                failures.append({"prefab": path, "error": "%s: %s" % (type(e).__name__, e),
                                 "traceback": traceback.format_exc(limit=8)})
                continue
            sidecar["glb"] = "art/characters/" + rel + ".glb"
            sidecar["json"] = "art/characters/" + rel + ".json"
            unity.write_json(os.path.join(out.dir, rel + ".json"), sidecar)
            c = sidecar["checks"]
            index.append({"prefab": path, "glb": sidecar["glb"], "json": sidecar["json"], "bytes": sidecar["glb_bytes"],
                          "nodes": len(sidecar["nodes"]),
                          "skinned_meshes": sum(1 for r in sidecar["renderers"] if not r.get("static")),
                          "static_meshes": sum(1 for r in sidecar["renderers"] if r.get("static")),
                          "animations": len(sidecar["clips"]), "channels": sum(x["channels"] for x in sidecar["clips"]),
                          "vertices": c["glb_skinned_vertices"], "joints": c["glb_joints"],
                          "winding_agreement": c["winding_agreement_mean"], "rest_equals_bind_pose": c["rest_equals_bind_pose"],
                          "vertex_count_ok": c["vertex_count_ok"], "bone_count_ok": c["bone_count_ok"]})
        totals = {
            "prefabs": len(prefabs), "exported": len(index), "failed": len(failures),
            "with_skin": sum(1 for e in index if e["skinned_meshes"]), "with_animations": sum(1 for e in index if e["animations"]),
            "with_3plus_animations": sum(1 for e in index if e["animations"] >= 3),
            "animations": sum(e["animations"] for e in index), "channels": sum(e["channels"] for e in index),
            "bytes": sum(e["bytes"] for e in index),
            "vertex_count_ok": sum(1 for e in index if e["vertex_count_ok"]), "bone_count_ok": sum(1 for e in index if e["bone_count_ok"]),
            "rest_equals_bind_pose": sum(1 for e in index if e["rest_equals_bind_pose"]),
            "min_winding_agreement": min((e["winding_agreement"] for e in index if e["winding_agreement"] is not None), default=None),
        }
        unity.write_json(os.path.join(out.dir, "_index.json"), {
            "schema": "art/characters-index/1",
            "conventions": "GLB: right-handed (Unity Z mirrored), triangle winding reversed, UV v flipped, metres, seconds; textures embedded PNG. Sidecar JSON: Unity coordinates.",
            "options": {"max_clips": max_clips, "min_coverage": min_cov, "textures": "embed" if embed else "none"},
            "summary": totals, "failures": failures, "characters": index})
    print("characters: %d prefabs, %d exported, %d failed; %d with skin, %d with animations (%d clips, %d channels), %.1f MB, %.1fs" % (
        totals["prefabs"], totals["exported"], totals["failed"], totals["with_skin"], totals["with_animations"],
        totals["animations"], totals["channels"], totals["bytes"] / 1e6, time.time() - t0))
    print("checks: vertex_count_ok=%d bone_count_ok=%d rest_equals_bind_pose=%d min_winding_agreement=%s with>=3 animations=%d" % (
        totals["vertex_count_ok"], totals["bone_count_ok"], totals["rest_equals_bind_pose"], totals["min_winding_agreement"],
        totals["with_3plus_animations"]))
    for f in failures[:20]:
        print("  FAILED %s: %s" % (f["prefab"], f["error"]))


if __name__ == "__main__":
    main()
