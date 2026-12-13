#!/usr/bin/env python3
"""Index every Sprite of the bundles (no files per sprite - atlases stay as they are).

Output: pipeline/out/art/sprites/index.json. Sprites reference the PNGs written by
export_textures.py (run that first), so the UI can be rebuilt from atlasses + this index.

Coordinates are Unity's: origin bottom-left, pixels. ``png_rect`` is the same rectangle in the
exported top-row-first PNG. For atlas-packed sprites ``atlas_rect`` is the rectangle inside the
atlas texture and ``packing`` tells how the sprite was rotated there.

usage: python3 -I pipeline/art/export_sprites.py
"""
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

from UnityPy.enums import SpriteMeshType, SpritePackingMode, SpritePackingRotation  # noqa: E402

TEXTURE_INDEX = os.path.join(unity.ART_DIR, "textures", "_index.json")
PACKING = {0: "Rectangle", 1: "Tight"}  # settingsRaw bit 1, SpritePackingMode
MESH_TYPE = {0: "FullRect", 1: "Tight"}  # settingsRaw bit 6, SpriteMeshType


def v2(v):
    return [float(v.x), float(v.y)] if v is not None else None


def v4(v):
    return [float(v.x), float(v.y), float(v.z), float(v.w)] if v is not None else None


def texture_ref(ptr, tex_lookup, this_bundle):
    """Description of a texture pointer, including the PNG path from the texture index."""
    obj = unity.deref(ptr)
    if obj is None:
        return None
    info = tex_lookup.get((this_bundle, obj.path_id))
    if info is None:
        return {"path_id": obj.path_id, "png": None}
    return {"path_id": obj.path_id, "name": info["name"], "png": info["path"], "width": info["width"], "height": info["height"],
            "container": info["container"]}


def png_rect(rect, tex):
    """Unity bottom-left rect -> top-left rect inside the exported PNG."""
    if tex is None or not tex.get("height"):
        return None
    return {"x": rect.x, "y": tex["height"] - (rect.y + rect.height), "w": rect.width, "h": rect.height}


def main():
    game.require_game()
    if not os.path.isfile(TEXTURE_INDEX):
        raise SystemExit("run export_textures.py first (%s missing)" % TEXTURE_INDEX)
    tex_index = unity.read_json(TEXTURE_INDEX)
    tex_lookup = {(e["bundle_id"], e["path_id"]): e for e in tex_index["textures"] if e["status"] == "ok"}
    sprites = []
    stats = Counter()
    for prefix in unity.BUNDLE_ORDER:
        env = unity.load_bundle(prefix)
        paths = unity.container_paths(env)
        objs = unity.typed_objects(env, "Sprite", key=lambda o: (o.assets_file.name, o.path_id))
        for obj in objs:
            sp = obj.read()
            stats["sprites"] += 1
            rd = sp.m_RD
            tex = texture_ref(rd.texture, tex_lookup, prefix) if rd is not None else None
            alpha = texture_ref(rd.alphaTexture, tex_lookup, prefix) if rd is not None and rd.alphaTexture else None
            if tex is None:
                stats["texture_unresolved"] += 1
            elif tex.get("png") is None:
                stats["texture_not_exported"] += 1
            raw = int(rd.settingsRaw) if rd is not None else 0
            packed = bool(raw & 1)
            stats["packed" if packed else "loose"] += 1
            mesh_type = MESH_TYPE[(raw >> 6) & 1]
            stats["mesh_" + mesh_type] += 1
            atlas = None
            if sp.m_SpriteAtlas is not None and sp.m_SpriteAtlas.m_PathID:
                a = unity.read(sp.m_SpriteAtlas)
                atlas = a.m_Name if a is not None else "?unresolved"
                stats["with_atlas_object"] += 1
            rect = sp.m_Rect
            trect = rd.textureRect if rd is not None else None
            vd = rd.m_VertexData if rd is not None else None
            entry = {
                "bundle_id": prefix,
                "serialized_file": obj.assets_file.name,
                "path_id": obj.path_id,
                "name": sp.m_Name,
                "container": paths.get(obj.path_id, [None])[0],
                "texture": tex,
                "alpha_texture": alpha,
                "rect": {"x": float(rect.x), "y": float(rect.y), "w": float(rect.width), "h": float(rect.height)},
                "png_rect": png_rect(rect, tex),
                "offset": v2(sp.m_Offset),
                "pivot": v2(sp.m_Pivot),
                "border": v4(sp.m_Border) if sp.m_Border is not None else [0.0, 0.0, 0.0, 0.0],
                "pixels_to_units": float(sp.m_PixelsToUnits),
                "extrude": int(sp.m_Extrude),
                "is_polygon": bool(sp.m_IsPolygon),
                "atlas": atlas,
                "atlas_tags": list(sp.m_AtlasTags or []),
                "packing": None if not packed else {
                    "mode": PACKING[(raw >> 1) & 1],
                    "rotation": SpritePackingRotation((raw >> 2) & 0xF).name,
                    "settings_raw": raw,
                },
                # SpriteRenderData.textureRect is NOT an atlas rectangle here: no sprite in this build is
                # atlas-packed (packed flag clear, m_SpriteAtlas null on all 6771). It is the bounding box
                # of the sprite's own mesh, inside ``rect``, shifted by textureRectOffset.
                "mesh": {
                    "type": mesh_type,
                    "vertices": int(vd.m_VertexCount) if vd is not None else 0,
                    "indices": int(sum(sm.indexCount for sm in rd.m_SubMeshes)) if rd is not None and rd.m_SubMeshes else 0,
                    "bounds": {"x": float(trect.x), "y": float(trect.y), "w": float(trect.width), "h": float(trect.height)} if trect is not None else None,
                    "bounds_offset": v2(rd.textureRectOffset) if rd is not None else None,
                    "uv_transform": v4(rd.uvTransform) if rd is not None and rd.uvTransform is not None else None,
                },
            }
            sprites.append(entry)
        print("  %s: %d sprites" % (prefix, len(objs)), flush=True)

    by_name = {}
    for s in sprites:
        by_name.setdefault(s["name"], []).append(s["path_id"])
    atlases = Counter(s["texture"]["png"] for s in sprites if s["texture"] and s["texture"].get("png"))
    os.makedirs(os.path.join(unity.ART_DIR, "sprites"), exist_ok=True)
    unity.write_json(os.path.join(unity.ART_DIR, "sprites", "index.json"), {
        "schema": "art/sprites-index/1",
        "coordinate_note": "rect/border/offset/pivot are Unity values (origin bottom-left, pixels, pivot normalised). png_rect is the same rectangle in the exported top-row-first PNG (y = height - rect.y - rect.h). Border = left, bottom, right, top. mesh.bounds is the bounding box of the sprite's own mesh inside rect (texture-space), shifted by mesh.bounds_offset.",
        "summary": {
            "sprites": stats["sprites"],
            "packed": stats["packed"],
            "loose": stats["loose"],
            "with_atlas_object": stats["with_atlas_object"],
            "mesh_Tight": stats["mesh_Tight"],
            "mesh_FullRect": stats["mesh_FullRect"],
            "texture_unresolved": stats["texture_unresolved"],
            "texture_not_exported": stats["texture_not_exported"],
            "png_rect_missing": sum(1 for s in sprites if s["png_rect"] is None),
            "distinct_textures": len(atlases),
            "bordered": sum(1 for s in sprites if any(s["border"])),
            "polygon": sum(1 for s in sprites if s["is_polygon"]),
        },
        "by_name": {k: by_name[k] for k in sorted(by_name)},
        "textures": {k: atlases[k] for k in sorted(atlases)},
        "sprites": sprites,
    })
    print("sprites: %d" % stats["sprites"])
    for k in ("packed", "loose", "with_atlas_object", "texture_unresolved", "texture_not_exported"):
        print("  %-20s %d" % (k, stats[k]))
    print("  distinct textures: %d" % len(atlases))


if __name__ == "__main__":
    main()
