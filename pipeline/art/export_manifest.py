#!/usr/bin/env python3
"""Build pipeline/out/art/manifest.json - the runtime asset registry.

Array of entries, shape stable for the web runtime:

  {"id": str,            # stable id, "<kind>:<bundle8>:<path_id>" or "<kind>:<container>"
   "kind": str,          # texture | sprite | character | animation | animator
   "path": str,          # relative to pipeline/out/ (art/...)
   "bytes": int,
   "source": {"bundle": str, "container": str|null},
   "meta": {...}}        # kind-specific: size/format for textures, rect/pivot for sprites, ...

Entries are collected from the per-area indexes written by export_textures.py,
export_sprites.py, export_characters.py and export_animators.py - this script only
normalises them, it never re-reads the game bundles.

usage: .venv/bin/python -I pipeline/art/export_manifest.py
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402


def size_of(path):
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def main():
    t0 = time.time()
    art = unity.ART_DIR
    entries = []

    # ---- textures
    tex = unity.read_json(os.path.join(art, "textures", "_index.json"))
    for e in tex["textures"]:
        if e.get("status") != "ok":
            continue
        entries.append({
            "id": "texture:%s:%d" % (e["bundle_id"], e["path_id"]),
            "kind": "texture",
            "path": e["path"],
            "bytes": size_of(os.path.join(game.OUT_DIR, e["path"])),
            "source": {"bundle": e["bundle"], "container": e.get("container")},
            "meta": {"name": e["name"], "width": e["width"], "height": e["height"],
                     "format": e["format"], "mips": e["mip_count"],
                     "color_space": e.get("color_space"), "filter_mode": e.get("filter_mode")},
        })

    # ---- sprites (index only, atlases stay in textures/)
    sp = unity.read_json(os.path.join(art, "sprites", "index.json"))
    for s in sp["sprites"]:
        tex_ref = s.get("texture") or {}
        entries.append({
            "id": "sprite:%s:%d" % (s["bundle_id"], s["path_id"]),
            "kind": "sprite",
            "path": tex_ref.get("png") or "",  # sprites are not exploded; path = their atlas PNG
            "bytes": 0,
            "source": {"bundle": "%s.bundle" % s["bundle_id"], "container": s.get("container")},
            "meta": {"name": s["name"], "rect": s.get("rect"), "pivot": s.get("pivot"),
                     "border": s.get("border"), "pixels_to_units": s.get("pixelsToUnits"),
                     "packed": s.get("packed"), "texture_path_id": tex_ref.get("path_id"),
                     "png_rect": s.get("png_rect"), "mesh_type": s.get("mesh_type")},
        })

    # ---- characters (GLB + sidecar)
    ch = unity.read_json(os.path.join(art, "characters", "_index.json"))
    for c in ch["characters"]:
        entries.append({
            "id": "character:%s" % c["prefab"],
            "kind": "character",
            "path": c["glb"],
            "bytes": c["bytes"],
            "source": {"bundle": "f3e97caac1e232650f16b40d7277e901.bundle", "container": c["prefab"]},
            "meta": {"sidecar": c["json"], "nodes": c["nodes"], "skinned_meshes": c["skinned_meshes"],
                     "static_meshes": c["static_meshes"], "animations": c["animations"],
                     "channels": c["channels"], "vertices": c["vertices"], "joints": c["joints"],
                     "winding_agreement": c["winding_agreement"],
                     "rest_equals_bind_pose": c["rest_equals_bind_pose"],
                     "vertex_count_ok": c["vertex_count_ok"], "bone_count_ok": c["bone_count_ok"]},
        })

    # ---- animation clips
    an = unity.read_json(os.path.join(art, "animations", "_index.json"))
    for c in an["clips"]:
        entries.append({
            "id": "animation:%s:%d" % (c["bundle_id"], c["path_id"]),
            "kind": "animation",
            "path": "art/animations/_index.json",  # clips are consumed via the GLB animations
            "bytes": 0,
            "source": {"bundle": c["bundle"], "container": c.get("container")},
            "meta": {"name": c.get("name"), "length": c.get("length"), "sample_rate": c.get("sample_rate"),
                     "frame_rate": c.get("frame_rate"), "loop": c.get("loop"),
                     "encodings": c.get("encodings"),
                     "curve_counts_per_binding_type": c.get("curve_counts_per_binding_type"),
                     "binding_count": c.get("binding_count"), "events": c.get("events")},
        })

    # ---- animator controllers
    ac = unity.read_json(os.path.join(art, "animators", "_controllers.json"))
    for c in ac["controllers"]:
        entries.append({
            "id": "animator:%s:%d" % (c["bundle"][:8], c["path_id"]),
            "kind": "animator",
            "path": c["path"],
            "bytes": size_of(os.path.join(game.OUT_DIR, c["path"])),
            "source": {"bundle": "%s.bundle" % c["bundle"][:8] if len(c["bundle"]) == 8 else c["bundle"],
                       "container": c.get("container")},
            "meta": {"name": c.get("name"), "layers": c.get("layers"), "parameters": c.get("parameters"),
                     "clips": c.get("clips"), "states": c.get("states"),
                     "transitions": c.get("transitions"),
                     "any_state_transitions": c.get("anyStateTransitions"),
                     "blend_tree_nodes": c.get("blendTreeNodes")},
        })

    by_kind = {}
    for e in entries:
        by_kind[e["kind"]] = by_kind.get(e["kind"], 0) + 1
    doc = {
        "schema": "art/manifest/1",
        "conventions": "GLB: right-handed (Unity Z mirrored), triangle winding reversed, UV v flipped, metres, seconds. paths relative to pipeline/out/.",
        "generated_by": "pipeline/art/export_manifest.py",
        "summary": {"entries": len(entries), "by_kind": by_kind,
                    "bytes": sum(e["bytes"] for e in entries)},
        "entries": entries,
    }
    unity.write_json(os.path.join(art, "manifest.json"), doc)
    print("manifest: %d entries (%s), %.1f MB, %.1fs" % (
        len(entries), ", ".join("%s=%d" % kv for kv in sorted(by_kind.items())),
        doc["summary"]["bytes"] / 1e6, time.time() - t0))


if __name__ == "__main__":
    main()
