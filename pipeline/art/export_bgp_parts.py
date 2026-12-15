#!/usr/bin/env python3
"""Export BGParts (furniture / stations / doors / lamps) as static GLB + materials + an index.

Chain (verified by probe_bgp2/probe_bgp3): BGPartsAsset._SubModels -> BGPartsModelResourceAsset
keys -> ._FileName -> `Assets/Game/Bundles/Map/Parts/<FileName>.prefab`.

Geometry pass (Wave 5) exported POSITION/NORMAL/TEXCOORD_0 with one default material. This pass
adds the prefabs' real materials: every MeshRenderer's m_Materials is resolved per sub-mesh,
emits a glTF material (base colour tint, doubleSided, alpha mode, metallic 0.0 / roughness 0.9
matching export_characters.py) and references the PNGs of the base-colour and normal-map slots.

Texture strategy (stated, see contract/art/README.md): the 584 distinct BGParts textures total
~83 MB of PNG, which exceeds the ~60 MB embed budget and would be duplicated inside every part
GLB, so PNGs are written once to ``pipeline/out/art/bgp/textures/<sha16>.png`` and the GLBs
reference them with relative glTF image URIs (``textures/<sha16>.png``). ``bgp/materials.json``
lists every material per part for consumers that do not parse the GLBs.

Every GLB uses convert.py's conventions (Z mirrored, winding reversed, UV v flipped).

usage: .venv/bin/python -I pipeline/art/export_bgp_parts.py [--max-parts N]
"""
import argparse
import hashlib
import json
import os
import struct
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import convert, gltf, mesh as meshmod, unity  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")
OUT = os.path.join(game.OUT_DIR, "art", "bgp")
TEX_DIR = os.path.join(OUT, "textures")
PREFAB_DIR = "Assets/Game/Bundles/Map/Parts/"

# Slot names seen on BOX/Parts/* shaders (probe_bgpmat.py): _MainTex is the base colour, the one
# normal slot is _NormalMap1 (plus a single _BumpMap1 legacy material).
MAIN_SLOTS = ("_MainTex", "_BaseMap", "_BaseColorMap", "_Texture", "texture", "_MainTex2")
NORMAL_SLOTS = ("_NormalMap1", "_NormalMap", "_NormalMap2", "_BumpMap1", "_BumpMap")
WRAP = {"Repeat": 10497, "Clamp": 33071, "Mirror": 33648, "MirrorOnce": 33648,
        "repeat": 10497, "clamp": 33071, "mirror": 33648}
METALLIC, ROUGHNESS = 0.0, 0.9  # same defaults as export_characters.py
IDENTITY_UV = (1.0, 1.0, 0.0, 0.0)


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


def v3(v):
    return [float(v.x), float(v.y), float(v.z)]


def v4(v):
    return [float(v.x), float(v.y), float(v.z), float(v.w)]


def prefab_roots(env):
    """FileName -> GameObject ObjectReader for prefabs under Map/Parts."""
    out = {}
    for path, ptr in env.container.items():
        if not path.startswith(PREFAB_DIR) or not path.endswith(".prefab"):
            continue
        try:
            obj = ptr.deref()
        except Exception:  # noqa: BLE001
            continue
        out[path[len(PREFAB_DIR):-7]] = obj
    return out


def collect(root_obj):
    """-> list of (world_matrix, mesh_reader, MeshRenderer_reader, path) under the root."""
    go = root_obj.read()
    tr_ptr = next((c for c in go.m_Components if c.type.name == "Transform"), None)
    if tr_ptr is None:
        return []
    found = []

    def walk(tr, world, parent_path):
        g = tr.m_GameObject.deref_parse_as_object()
        local = convert.trs_to_mat4(v3(tr.m_LocalPosition), v4(tr.m_LocalRotation), v3(tr.m_LocalScale))
        here = convert.mat4_mul(world, local) if world is not None else local
        name = g.m_Name
        path = (parent_path + "/" + name) if parent_path else name
        comps = {c.type.name: c.deref() for c in g.m_Components if c.deref() is not None}
        renderer = comps.get("MeshRenderer")
        filt = comps.get("MeshFilter")
        if renderer is not None and filt is not None:
            mesh_obj = unity.deref(filt.read().m_Mesh)
            if mesh_obj is not None:
                found.append((here, mesh_obj, renderer, path))
        for child in tr.m_Children:
            walk(child.deref_parse_as_object(), here, path)

    walk(tr_ptr.deref_parse_as_object(), None, "")
    return found


def static_renderers(part, resources, prefabs):
    """One stationary high-detail state per part, plus its material layers.

    Legacy v1 flattened all LODs and every alternative submodel. Keep
    source order here so legacy_layout can select identical primitives.
    """
    names = [resources[i]["_FileName"] for i in part["_SubModels"] if i]
    source = next((name for name in names if name in prefabs), None)
    if not source:
        return
    # Glass and water are separate visible layers, unlike interchangeable
    # crops, placement offsets, moving vs. closed assemblies and flag levels.
    active = 0
    if part["_SubModelType"] == 1:
        active = len(names) - 1  # mature crop
    elif part["_key"] in (189, 190, 191, 192):
        active = 1              # first standing banner
    elif part["_AttachSubModelId"] == 2:
        active = 2              # combined closed mesh for a stationary prop
    wanted = {names[i] for i in (active, part["_GlassSubModelId"], part["_WaterSubModelId"])
              if i and i < len(names)}
    if not active:
        wanted.add(names[0])
    for name in names:
        if name not in prefabs:
            continue
        for renderer in collect(prefabs[name]):
            path = renderer[3]
            # A double door has two leaves in variant 1. Planets also
            # contain several real layers sharing the same source prefix.
            prefix = path.rsplit("/", 1)[-1].split("_", 1)[0]
            keep = name == source and "/lod/high/" in path and prefix in wanted
            yield name, renderer, keep


def legacy_layout(parts, resources, prefabs):
    """Emit legacy primitive indices for the loader without writing any GLBs."""
    result = {}
    for part in parts:
        picks = []
        n = 0
        for _, (_, obj, _, _), keep in static_renderers(part, resources, prefabs):
            size = sum(len(sub) >= 3 for sub in meshmod.decode_mesh(obj.read()).submeshes)
            if keep:
                picks.extend(range(n, n + size))
            n += size
        if not picks:
            raise ValueError("No static model for part %d" % part["_key"])
        if picks != [0]:
            result[part["_key"]] = picks
    return result


def shader_name(mat):
    shader = unity.read(mat.m_Shader)
    if shader is None:
        return None
    parsed = getattr(shader, "m_ParsedForm", None)
    if parsed is not None and getattr(parsed, "m_Name", None):
        return parsed.m_Name
    return getattr(shader, "m_Name", None) or None


class MaterialLib:
    """Resolves Unity materials to glTF descriptors and owns the shared PNG files."""

    def __init__(self):
        self.tex = {}
        for e in unity.read_json(os.path.join(unity.ART_DIR, "textures", "_index.json"))["textures"]:
            if e["status"] == "ok":
                self.tex[(e["bundle_id"], e["path_id"])] = e
        self.png = {}          # exported path -> bytes
        self.sha = {}          # exported path -> sha16
        self.files = {}        # sha16 -> texture record (written once)
        self.total_bytes = 0
        self.descs = {}        # material path_id -> descriptor

    # ---- textures --------------------------------------------------------------------------
    def entry(self, ptr):
        obj = unity.deref(ptr)
        return self.tex.get((unity.MAP, obj.path_id)) if obj is not None else None

    def png_bytes(self, path):
        data = self.png.get(path)
        if data is None:
            with open(os.path.join(game.OUT_DIR, path), "rb") as f:
                data = f.read()
            self.png[path] = data
            self.sha[path] = hashlib.blake2b(data, digest_size=8).hexdigest()
        return data

    def texture(self, entry):
        """Write the PNG once and return its shared-file record (or None)."""
        if entry is None:
            return None
        sha = self.sha.get(entry["path"])
        if sha is None:
            data = self.png_bytes(entry["path"])
            sha = self.sha[entry["path"]]
        else:
            data = self.png[entry["path"]]
        hit = self.files.get(sha)
        if hit is None:
            os.makedirs(TEX_DIR, exist_ok=True)
            path = os.path.join(TEX_DIR, sha + ".png")
            if not os.path.exists(path):
                unity.write_bytes(path, data)
            hit = {"sha16": sha,
                   "uri": "textures/" + sha + ".png",
                   "path": "art/bgp/textures/" + sha + ".png",
                   "bytes": len(data),
                   "source": entry["path"],
                   "width": entry["width"], "height": entry["height"],
                   "format": entry["format"],
                   "wrapS": WRAP.get(entry["wrap_u"], 10497), "wrapT": WRAP.get(entry["wrap_v"], 10497)}
            self.files[sha] = hit
            self.total_bytes += len(data)
        return hit

    # ---- one material ----------------------------------------------------------------------
    def desc(self, mat_obj):
        pid = mat_obj.path_id
        hit = self.descs.get(pid)
        if hit is not None:
            return hit
        mat = mat_obj.read()
        props = mat.m_SavedProperties
        floats = {name: float(val) for name, val in props.m_Floats}
        ints = {name: int(val) for name, val in props.m_Ints}
        colors = {name: [float(val.r), float(val.g), float(val.b), float(val.a)] for name, val in props.m_Colors}
        slots = {}
        for name, env in props.m_TexEnvs:
            entry = self.entry(env.m_Texture)
            slots[name] = {"entry": entry,
                          "path": entry["path"] if entry else None,
                          "scale": [float(env.m_Scale.x), float(env.m_Scale.y)],
                          "offset": [float(env.m_Offset.x), float(env.m_Offset.y)]}
        shader = shader_name(mat)
        queue = int(mat.m_CustomRenderQueue) if mat.m_CustomRenderQueue is not None else -1
        raw_kw = mat.m_ShaderKeywords
        keywords = list(raw_kw) if isinstance(raw_kw, (list, tuple)) else ([] if raw_kw is None else [raw_kw])
        cull = floats.get("_Cull", 2.0)

        main_name = next((name for name, s in slots.items() if name in MAIN_SLOTS and s["entry"]), None)
        if main_name is None:
            main_name = next((name for name, s in slots.items() if s["entry"] and name not in NORMAL_SLOTS
                              and name not in ("_VCTex", "_PBBrightnssMap", "_PBFlowMap", "_UVBFlowMap")), None)
        main = slots.get(main_name) if main_name else None
        normal_name = next((name for name, s in slots.items() if name in NORMAL_SLOTS and s["entry"]), None)
        normal = slots.get(normal_name) if normal_name else None
        mode = floats.get("_Mode", 0.0)
        cutoff = floats.get("_Cutoff", 0.5)
        # CullOff leaves use binary alpha even when the queue is inherited.
        # Glass alpha lies entirely below 0.5, so a mask would hide the pane.
        alpha_mode = "OPAQUE"
        if shader == "BOX/Parts/Transparency":
            alpha_mode = "BLEND"
        elif shader in ("BOX/Parts/CullOffBase", "BOX/Parts/CullOffBill2"):
            alpha_mode = "MASK"
            cull = 0.0
        elif queue >= 2450 or mode >= 1.0:
            alpha_mode = "BLEND" if (mode >= 2.0 or (shader and ("AlphaBlend" in shader or "AddBlend" in shader))) else "MASK"
        elif shader and ("AddBlend" in shader or "AlphaBlend" in shader or "Transparency" in shader):
            alpha_mode = "BLEND"
        tint = [max(0.0, min(1.0, x)) for x in colors.get("_Color", [1.0, 1.0, 1.0, 1.0])]
        uv_xf = main["scale"] + main["offset"] if main else list(IDENTITY_UV)
        desc = {"key": pid, "name": mat.m_Name, "shader": shader,
                "baseColor": tint, "doubleSided": cull == 0.0,
                "alphaMode": alpha_mode, "alphaCutoff": cutoff if alpha_mode == "MASK" else None,
                "metallic": METALLIC, "roughness": ROUGHNESS,
                "queue": queue, "keywords": keywords, "cull": cull,
                "main": main, "main_slot": main_name, "normal": normal, "normal_slot": normal_name,
                "uv_transform": uv_xf,
                "textures": {name: s["path"] for name, s in slots.items() if s["path"]},
                "floats": floats, "ints": ints, "colors": colors}
        desc["main_tex"] = self.texture(main["entry"]) if main else None
        desc["normal_tex"] = self.texture(normal["entry"]) if normal else None
        self.descs[pid] = desc
        return desc

    def summary(self, desc):
        """Plain record for materials.json / index.json (no ObjectReaders, no float blobs)."""
        tubes = {}
        if desc["main_tex"]:
            tubes[desc["main_slot"]] = desc["main_tex"]["path"]
        if desc["normal_tex"]:
            tubes[desc["normal_slot"]] = desc["normal_tex"]["path"]
        out = {"material": desc["name"], "shader": desc["shader"],
               "baseColor": [round(x, 6) for x in desc["baseColor"]],
               "doubleSided": desc["doubleSided"], "alphaMode": desc["alphaMode"],
               "metallic": desc["metallic"], "roughness": desc["roughness"],
               "textures": tubes}
        if desc["alphaCutoff"] is not None:
            out["alphaCutoff"] = desc["alphaCutoff"]
        out["unity"] = {"renderQueue": desc["queue"], "keywords": desc["keywords"], "cull": desc["cull"],
                        "uvTransform": desc["uv_transform"],
                        "textureSlots": desc["textures"]}
        return out

    # ---- glTF emission ---------------------------------------------------------------------
    def emit(self, ctx, desc):
        """Append (once per part) the glTF material for ``desc``; returns its index."""
        hit = ctx.mat_map.get(desc["key"])
        if hit is not None:
            return hit
        doc = {"name": desc["name"] or desc["shader"] or "bgp_material",
               "pbrMetallicRoughness": {"metallicFactor": desc["metallic"], "roughnessFactor": desc["roughness"]},
               "doubleSided": desc["doubleSided"],
               "extras": {"unityShader": desc["shader"], "unityRenderQueue": desc["queue"],
                          "unityKeywords": desc["keywords"], "unityTextureSlots": desc["textures"]}}
        if desc["baseColor"] != [1.0, 1.0, 1.0, 1.0]:
            doc["pbrMetallicRoughness"]["baseColorFactor"] = list(desc["baseColor"])
        if desc["main_tex"]:
            _img, tex = self._image_texture(ctx, desc["main_tex"])
            doc["pbrMetallicRoughness"]["baseColorTexture"] = {"index": tex}
        if desc["normal_tex"]:
            _img, tex = self._image_texture(ctx, desc["normal_tex"])
            doc["normalTexture"] = {"index": tex, "scale": desc["floats"].get("_BumpScale", 1.0)}
        if desc["alphaMode"] != "OPAQUE":
            doc["alphaMode"] = desc["alphaMode"]
            if desc["alphaMode"] == "MASK":
                doc["alphaCutoff"] = desc["alphaCutoff"]
        ctx.builder.doc["materials"].append(doc)
        idx = len(ctx.builder.doc["materials"]) - 1
        ctx.mat_map[desc["key"]] = idx
        ctx.materials.append(desc)
        return idx

    def _image_texture(self, ctx, rec):
        uri = rec["uri"]
        img = ctx.images.get(uri)
        if img is None:
            ctx.builder.doc["images"].append({"uri": uri, "name": rec["sha16"]})
            img = len(ctx.builder.doc["images"]) - 1
            ctx.images[uri] = img
        key = (rec["wrapS"], rec["wrapT"])
        sampler = ctx.samplers.get(key)
        if sampler is None:
            ctx.builder.doc["samplers"].append({"wrapS": rec["wrapS"], "wrapT": rec["wrapT"],
                                                "magFilter": 9729, "minFilter": 9729})
            sampler = len(ctx.builder.doc["samplers"]) - 1
            ctx.samplers[key] = sampler
        tex = ctx.textures.get(uri)
        if tex is None:
            ctx.builder.doc["textures"].append({"source": img, "sampler": sampler})
            tex = len(ctx.builder.doc["textures"]) - 1
            ctx.textures[uri] = tex
        return img, tex


class PartCtx:
    """Per-part glTF bookkeeping (material/image/texture indices are per builder)."""

    def __init__(self, builder):
        self.builder = builder
        self.mat_map = {}
        self.materials = []
        self.images = {}
        self.textures = {}
        self.samplers = {}
        self.uv_acc = {}


def add_mesh(ctx, lib, mesh_obj, world, mats, primitive_list, mesh_cache):
    """Append one primitive per sub-mesh with the sub-mesh's material and baked UV transform."""
    builder = ctx.builder
    hit = mesh_cache.get(mesh_obj.path_id)
    if hit is None:
        hit = meshmod.decode_mesh(mesh_obj.read())
        mesh_cache[mesh_obj.path_id] = hit
    dm = hit
    if dm.vertex_count == 0 or not dm.position:
        return 0
    pos = [convert.xform_point(world, dm.position[i * 3:i * 3 + 3]) for i in range(dm.vertex_count)]
    flat_pos = [c for p in pos for c in convert.point(p)]
    nrm = dm.normal if dm.normal else [0.0, 1.0, 0.0] * dm.vertex_count
    inv = convert.mat4_inv(world)
    nx, ny, nz = [], [], []
    for i in range(dm.vertex_count):
        n = nrm[i * 3:i * 3 + 3]
        t = [inv[0] * n[0] + inv[4] * n[1] + inv[8] * n[2],
             inv[1] * n[0] + inv[5] * n[1] + inv[9] * n[2],
             inv[2] * n[0] + inv[6] * n[1] + inv[10] * n[2]]
        n2 = convert.vector(t)
        ln = (n2[0] ** 2 + n2[1] ** 2 + n2[2] ** 2) ** 0.5 or 1.0
        nx.append(n2[0] / ln)
        ny.append(n2[1] / ln)
        nz.append(n2[2] / ln)
    flat_nrm = [c for i in range(dm.vertex_count) for c in (nx[i], ny[i], nz[i])]

    made = 0
    for si, sub in enumerate(dm.submeshes):
        if len(sub) < 3:
            continue
        desc = mats[si] if si < len(mats) else None
        xf = tuple(desc["uv_transform"]) if desc else IDENTITY_UV
        uv0 = dm.uv[0] if dm.uv else [0.0] * (dm.vertex_count * 2)
        akey = (mesh_obj.path_id, xf)
        uv_acc = ctx.uv_acc.get(akey)
        if uv_acc is None:
            su, sv, ou, ov = xf
            flat_uv = []
            for i in range(dm.vertex_count):
                flat_uv.extend((uv0[i * 2] * su + ou, 1.0 - (uv0[i * 2 + 1] * sv + ov)))
            uv_acc = builder.accessor_float(flat_uv, 2)
            ctx.uv_acc[akey] = uv_acc
        prim = {"attributes": {"POSITION": builder.accessor_float(flat_pos, 3),
                               "NORMAL": builder.accessor_float(flat_nrm, 3),
                               "TEXCOORD_0": uv_acc},
                "indices": builder.accessor_indices(convert.triangles(sub)),
                "mode": 4}
        if desc is not None:
            prim["material"] = lib.emit(ctx, desc)
        primitive_list.append(prim)
        made += 1
    return made


def resolve_mats(renderer, lib):
    """MeshRenderer -> list of descriptors (one per material slot); None for unresolved slots."""
    out = []
    for mp in renderer.read().m_Materials or []:
        obj = unity.deref(mp)
        out.append(lib.desc(obj) if obj is not None else None)
    return out


def check_glb(path, lib):
    """Structural check: GLB header, JSON, non-empty mesh, material texture/image references,
    and every referenced PNG existing on disk."""
    problems = []
    with open(path, "rb") as f:
        raw = f.read()
    if raw[:4] != b"glTF":
        return ["bad magic"]
    version, total = struct.unpack("<II", raw[4:12])
    if version != 2:
        problems.append("version %d" % version)
    if total != len(raw):
        problems.append("header length %d != file size %d" % (total, len(raw)))
    js = None
    off = 12
    while off + 8 <= len(raw):
        clen, ctype = struct.unpack("<II", raw[off:off + 8])
        if ctype == 0x4E4F534A:
            js = json.loads(raw[off + 8:off + 8 + clen].decode("utf-8"))
        off += 8 + clen
    if js is None:
        return problems + ["no JSON chunk"]
    meshes = js.get("meshes", [])
    if not meshes or not any(m.get("primitives") for m in meshes):
        problems.append("meshes missing or empty")
    images = js.get("images", [])
    textures = js.get("textures", [])
    materials = js.get("materials", [])
    for mi, mesh in enumerate(meshes):
        for pi, prim in enumerate(mesh.get("primitives", [])):
            if "material" in prim and prim["material"] >= len(materials):
                problems.append("mesh %d prim %d material index out of range" % (mi, pi))
    for i, mat in enumerate(materials):
        pbr = mat.get("pbrMetallicRoughness", {})
        for slot in ("baseColorTexture", "normalTexture"):
            if slot in mat:
                if mat[slot]["index"] >= len(textures):
                    problems.append("material %d %s texture index out of range" % (i, slot))
            elif slot in pbr:
                if pbr[slot]["index"] >= len(textures):
                    problems.append("material %d %s texture index out of range" % (i, slot))
    for ti, tex in enumerate(textures):
        if tex.get("source", -1) >= len(images):
            problems.append("texture %d source out of range" % ti)
    base = os.path.dirname(path)
    for ii, img in enumerate(images):
        uri = img.get("uri")
        if not uri or "bufferView" in img:
            problems.append("image %d is not an external uri" % ii)
            continue
        if not os.path.exists(os.path.join(base, uri)):
            problems.append("image %d missing on disk: %s" % (ii, uri))
    if not materials:
        problems.append("no materials")
    return problems


def main():
    global OUT, TEX_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--max-parts", type=int, default=0)
    ap.add_argument("--out", help="Optional isolated directory for a validation export")
    ap.add_argument("--legacy-layout", action="store_true", help="Print v1 primitive selections and exit")
    args = ap.parse_args()
    if args.out:
        OUT = os.path.abspath(args.out)
        TEX_DIR = os.path.join(OUT, "textures")

    parts = [p for p in rows("BGPartsAsset") if p.get("_key")]
    resources = {r["_key"]: r for r in rows("BGPartsModelResourceAsset")}
    cells = {c["_key"]: c for c in rows("BGPartsCellAsset")}

    env = unity.load_bundle(unity.MAP)
    prefabs = prefab_roots(env)
    if args.legacy_layout:
        print(json.dumps(legacy_layout(parts, resources, prefabs)))
        return
    print("bundle prefabs under Map/Parts:", len(prefabs))

    lib = MaterialLib()
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(TEX_DIR, exist_ok=True)
    index = []
    mesh_cache = {}
    total_bytes = 0
    unresolved = 0
    reasons = defaultdict(int)
    part_materials = {}
    coverage = {"textured": 0, "colourOnly": 0, "none": 0, "texturedPrims": 0, "plainPrims": 0}
    structural_failures = []
    for n, part in enumerate(parts):
        if args.max_parts and n >= args.max_parts:
            break
        models = [m for m in (part.get("_SubModels") or []) if m]
        files = [resources[m]["_FileName"] for m in models if m in resources and resources[m].get("_FileName")]
        usable = [f for f in files if f in prefabs]
        if not usable:
            unresolved += 1
            reasons["noPrefab"] += 1
            continue
        builder = gltf.GLTFBuilder("dqb-port art pipeline / bgp v2")
        ctx = PartCtx(builder)
        prims = []
        root_nodes = []
        renderers = 0
        for f, (world, mesh_obj, renderer, renderer_path), keep in static_renderers(part, resources, prefabs):
            if not keep:
                continue
            renderers += 1
            mats = resolve_mats(renderer, lib)
            first = len(prims)
            add_mesh(ctx, lib, mesh_obj, world, mats, prims, mesh_cache)
            for prim in prims[first:]:
                prim["extras"] = {"source": {"renderer": renderer_path}}
            root_nodes.append(builder.node("source:" + f))
        if not prims:
            unresolved += 1
            reasons["noMesh"] += 1
            continue
        mesh_index = builder.mesh("bgp:" + str(part["_key"]), prims)
        root = builder.node("bgp_%d" % part["_key"], children=root_nodes, mesh=mesh_index)
        builder.set_roots([root])
        path = os.path.join(OUT, "%d.glb" % part["_key"])
        size = builder.write(path)
        total_bytes += size

        material_descs = ctx.materials
        textured = any(d["main_tex"] for d in material_descs)
        prim_mats = [p for p in prims if p.get("material") is not None]
        texture_shas = {t["sha16"] for d in material_descs for t in (d["main_tex"], d["normal_tex"]) if t}
        tex_bytes = sum(lib.files[s]["bytes"] for s in texture_shas)
        if textured:
            coverage["textured"] += 1
        elif material_descs:
            coverage["colourOnly"] += 1
            reasons["noTexture"] += 1
        else:
            coverage["none"] += 1
            reasons["noMaterial"] += 1
        coverage["texturedPrims"] += sum(1 for p in prims
                                         if p.get("material") is not None
                                         and any(d["main_tex"] for d in material_descs
                                                 if ctx.mat_map.get(d["key"]) == p.get("material")))
        coverage["plainPrims"] += len(prims) - len(prim_mats)

        problems = check_glb(path, lib)
        if problems:
            structural_failures.append({"glb": "art/bgp/%d.glb" % part["_key"], "problems": problems[:5]})

        cell = cells.get(part.get("_Cell"))
        entry = {
            "key": part["_key"],
            "name": part.get("_jlabel", ""),
            "cell": cell.get("Size") if cell else None,
            "roomObject": part.get("_RoomObject", 0),
            "isRoom": int(part.get("_IsRoom") or 0),
            "isLight": bool(part.get("_IsLightSwitch") or part.get("_PointLightRadius")),
            "lightRadius": float(part.get("_PointLightRadius") or 0),
            "subModels": models,
            "glb": "art/bgp/%d.glb" % part["_key"],
            "bytes": size,
            "vertices": 0,
            "renderers": renderers,
            "primitives": len(prims),
            "materials": len(material_descs),
            "textured": textured,
            "textureBytes": tex_bytes,
        }
        index.append(entry)
        part_materials[str(part["_key"])] = [lib.summary(d) for d in material_descs]

    unity.write_json(os.path.join(OUT, "index.json"), {
        "schema": "art/bgp/1",
        "conventions": "GLB: right-handed, Unity Z mirrored, winding reversed, UV v flipped, metres. "
                       "Textures are external PNGs referenced by relative URI (see materials.json).",
        "count": len(index),
        "unresolvedParts": unresolved,
        "unresolvedReasons": dict(reasons),
        "totalBytes": total_bytes,
        "textureDir": "art/bgp/textures",
        "textureFiles": len(lib.files),
        "textureBytes": lib.total_bytes,
        "materialsJson": "art/bgp/materials.json",
        "parts": index,
    })
    unity.write_json(os.path.join(OUT, "materials.json"), {
        "schema": "art/bgp/materials/1",
        "conventions": "baseColor is Unity _Color clamped to [0,1]; glTF baseColorFactor. "
                       "Textures are shared PNGs under art/bgp/textures/, uri relative to the part GLB. "
                       "GLB materials also carry extras.unityShader / unityTextureSlots.",
        "metallicFactor": METALLIC, "roughnessFactor": ROUGHNESS,
        "textures": {sha: {"path": rec["path"], "uri": rec["uri"], "bytes": rec["bytes"],
                           "source": rec["source"], "width": rec["width"], "height": rec["height"],
                           "format": rec["format"], "wrapS": rec["wrapS"], "wrapT": rec["wrapT"]}
                     for sha, rec in lib.files.items()},
        "parts": part_materials,
    })
    print("exported %d parts, unresolved %d, geometry %.1f MB" % (len(index), unresolved, total_bytes / 1048576))
    print("coverage: textured=%d colourOnly=%d none=%d (reasons %s)" % (
        coverage["textured"], coverage["colourOnly"], coverage["none"], dict(reasons)))
    print("primitives: %d with material, %d without" % (coverage["texturedPrims"], coverage["plainPrims"]))
    print("textures: %d files, %.1f MB (shared external PNGs)" % (len(lib.files), lib.total_bytes / 1048576))
    print("total output: %.1f MB (glb %.1f + textures %.1f)" % (
        (total_bytes + lib.total_bytes) / 1048576, total_bytes / 1048576, lib.total_bytes / 1048576))
    print("structural check: %d passed, %d failed" % (len(index) - len(structural_failures), len(structural_failures)))
    for f in structural_failures[:10]:
        print("  FAIL", f["glb"], f["problems"])
    print("lights:", sum(1 for e in index if e["isLight"]),
          "roomObjects:", sum(1 for e in index if e["roomObject"]))


if __name__ == "__main__":
    main()
