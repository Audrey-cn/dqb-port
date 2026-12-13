#!/usr/bin/env python3
"""Probe the Material data behind BGParts prefabs (read-only, writes nothing).

Reports: shader names, material property slots, texture-pointer resolution through the global
texture index (bundle_id, path_id), base-colour sources, cull/alpha flags, and the PNG byte total
of the distinct textures that would be embedded.

usage: .venv/bin/python -I pipeline/art/probe_bgpmat.py
"""
import json
import os
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")
OUT = os.path.join(game.OUT_DIR, "art", "bgp")
PREFAB_DIR = "Assets/Game/Bundles/Map/Parts/"
USED_SLOTS = ("_MainTex", "_MainTex2", "_NormalMap1", "_BumpMap1", "_MaskTex", "_DistortionNormTex")


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


def shader_name(mat):
    shader = unity.read(mat.m_Shader)
    if shader is None:
        return None
    parsed = getattr(shader, "m_ParsedForm", None)
    if parsed is not None and getattr(parsed, "m_Name", None):
        return parsed.m_Name
    return getattr(shader, "m_Name", None) or None


def main():
    parts = [p for p in rows("BGPartsAsset") if p.get("_key")]
    resources = {r["_key"]: r for r in rows("BGPartsModelResourceAsset")}
    tex = {}
    for e in unity.read_json(os.path.join(unity.ART_DIR, "textures", "_index.json"))["textures"]:
        if e["status"] == "ok":
            tex[(e["bundle_id"], e["path_id"])] = e

    env = unity.load_bundle(unity.MAP)
    prefabs = {}
    for path, ptr in env.container.items():
        if not path.startswith(PREFAB_DIR) or not path.endswith(".prefab"):
            continue
        try:
            prefabs[path[len(PREFAB_DIR):-7]] = ptr.deref()
        except Exception:  # noqa: BLE001
            pass
    print("parts=%d resources=%d prefabs=%d texture entries=%d" % (len(parts), len(resources), len(prefabs), len(tex)))

    renderers = 0
    mats_direct = 0
    mats_deref = 0
    mat_ids = set()
    shaders = Counter()
    slots = Counter()
    culls = Counter()
    keywords = Counter()
    queues = Counter()
    missing_tex = Counter()
    missing_examples = defaultdict(list)
    mat_count_per_renderer = Counter()
    used_tex = Counter()
    color_vals = Counter()
    blend_vals = Counter()
    slot_bytes = Counter()
    uv_xf = Counter()
    color_keys = Counter()
    float_keys = Counter()
    no_mat = 0

    def walk_go(g, seen):
        nonlocal renderers, no_mat, mats_direct, mats_deref
        comps = {c.type.name: c for c in g.m_Components}
        filt = comps.get("MeshFilter")
        rend = comps.get("MeshRenderer")
        if rend is not None and filt is not None:
            renderers += 1
            mr = rend.deref()
            if mr is None:
                no_mat += 1
            else:
                raw = list(mr.read().m_Materials or [])
                mat_count_per_renderer[len(raw)] += 1
                if not raw:
                    no_mat += 1
                for mp in raw:
                    obj = unity.deref(mp)
                    if obj is None:
                        mats_deref += 1
                        continue
                    mats_direct += 1
                    mat_ids.add(obj.path_id)
                    mat = obj.read()
                    sh = shader_name(mat)
                    shaders[sh] += 1
                    props = mat.m_SavedProperties
                    for name, _v in props.m_Colors:
                        color_keys[name] += 1
                        if name == "_Color":
                            col = (round(float(_v.r), 3), round(float(_v.g), 3), round(float(_v.b), 3), round(float(_v.a), 3))
                            color_vals[col] += 1
                    for name, _v in props.m_Floats:
                        float_keys[name] += 1
                        if name in ("_SrcBlend", "_DstBlend", "_ZWrite", "_Mode", "_Cutoff", "_Metallic", "_Glossiness"):
                            blend_vals[(name, round(float(_v), 2))] += 1
                    floats = {n: float(v) for n, v in props.m_Floats}
                    culls[floats.get("_Cull", 2.0)] += 1
                    queues[int(mat.m_CustomRenderQueue if mat.m_CustomRenderQueue is not None else -1)] += 1
                    kw = mat.m_ShaderKeywords
                    ks = list(kw) if isinstance(kw, (list, tuple)) else ([] if kw is None else [kw])
                    for k in ks:
                        keywords[k] += 1
                    for name, envv in props.m_TexEnvs:
                        slots[name] += 1
                        t = unity.deref(envv.m_Texture)
                        if envv.m_Texture is not None and envv.m_Texture.m_PathID:
                            if t is None:
                                missing_tex[name] += 1
                                continue
                            e = tex.get((unity.MAP, t.path_id))
                            if e is None:
                                missing_tex[name] += 1
                                if len(missing_examples[name]) < 5:
                                    missing_examples[name].append(t.path_id)
                            elif name in USED_SLOTS:
                                used_tex[(e["path"], e["bytes"])] += 1
                                slot_bytes[name] += e["bytes"]
                            if name == "_MainTex":
                                uv_xf[(round(float(envv.m_Scale.x), 3), round(float(envv.m_Scale.y), 3),
                                       round(float(envv.m_Offset.x), 3), round(float(envv.m_Offset.y), 3))] += 1
        for c in g.m_Components:
            if c.type.name == "Transform":
                for ch in c.deref().read().m_Children:
                    g2 = ch.deref().read().m_GameObject.deref().read()
                    if g2.m_Name not in seen:
                        seen.add(g2.m_Name)

    for name, root in prefabs.items():
        go = root.read()
        tr = next((c for c in go.m_Components if c.type.name == "Transform"), None)
        if tr is None:
            continue

        def walk(tr2):
            g = tr2.m_GameObject.deref().read()
            walk_go(g, set())
            for ch in tr2.m_Children:
                walk(ch.deref().read())

        walk(tr.deref().read())

    print("renderers=%d no_material=%d mats_direct=%d mats_unresolved=%d distinct_materials=%d" % (
        renderers, no_mat, mats_direct, mats_deref, len(mat_ids)))
    print("materials per renderer:", sorted(mat_count_per_renderer.items()))
    print("shaders:", shaders.most_common(20))
    print("cull:", culls.most_common())
    print("render queues:", queues.most_common(10))
    print("keywords:", keywords.most_common(10))
    print("tex slots:", slots.most_common(20))
    print("color props:", color_keys.most_common(10))
    print("float props:", float_keys.most_common(10))
    print("missing textures by slot:", missing_tex.most_common(10))
    for k, v in missing_examples.items():
        print("  %s examples:" % k, v[:3])

    # distinct valid textures used by BGParts materials (+ PNG bytes)
    total = sum(p[1] for p in used_tex)
    print("distinct textures in USED_SLOTS=%d, PNG bytes=%.1f MB" % (len(used_tex), total / 1e6))
    print("per-slot PNG bytes:", [(k, "%.1fMB" % (v / 1e6)) for k, v in slot_bytes.items()])
    print("_Color values (top):", color_vals.most_common(8))
    print("_MainTex uv transforms (top):", uv_xf.most_common(6))
    print("blend/material floats (top):", blend_vals.most_common(20))
    big = sorted(used_tex.items(), key=lambda kv: -kv[0][1])[:12]
    for (path, nbytes), uses in big:
        print("  %6.1f KB  uses=%d  %s" % (nbytes / 1000, uses, path))


if __name__ == "__main__":
    main()
