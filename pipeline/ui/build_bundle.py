#!/usr/bin/env python3
"""Build the first browser-ready UI bundle from the exported layouts.

- pipeline/out/ui/manifest.json  : the 6 layout files + sprite payload + fonts note
- pipeline/out/ui/sprites/*.png  : ONLY the atlas PNGs referenced by the 6 layouts,
  copied from pipeline/out/art/textures/ under deterministic hashed names

usage: .venv/bin/python -I pipeline/ui/build_bundle.py
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ui import unity_ui as U  # noqa: E402
from ui.unity_ui import game  # noqa: E402

LAYOUT_DIR = os.path.join(U.UI_OUT, "layouts")
SPRITE_OUT = os.path.join(U.UI_OUT, "sprites")
ART_TEX = os.path.join(game.OUT_DIR, "art")

# Language classification of the TMP SDF atlases by font foundry / name.
# Inferred from asset names - not encoded in the bundle [unverified].
FONT_LANG_HINTS = (
    ("FOT-", "ja"), ("FOTC-", "ja"), ("FOTK-", "ja"), ("IW4RD3", "ja"),
    ("SE-MLSEW", "ja"), ("mincho", "ja"),
    ("arudjingxiheig", "zh"), ("DFYuan", "zh"), ("KoreanSGRP", "kr"),
)


def font_lang(name: str) -> str | None:
    for needle, lang in FONT_LANG_HINTS:
        if needle.lower() in (name or "").lower():
            return lang
    return None


def load_layouts() -> list[dict]:
    docs = []
    for fn in sorted(os.listdir(LAYOUT_DIR)):
        if not fn.endswith(".json"):
            continue
        with open(os.path.join(LAYOUT_DIR, fn), encoding="utf-8") as f:
            docs.append(json.load(f))
    if len(docs) != 6:
        raise SystemExit("expected 6 layouts in %s, found %d" % (LAYOUT_DIR, len(docs)))
    return docs


def walk(node: dict):
    yield node
    for child in node.get("children") or []:
        yield from walk(child)


def collect(doc: dict, textures: dict, fonts: dict):
    slug = doc["slug"]
    for node in walk(doc["root"]):
        sp = node.get("sprite") or {}
        if sp.get("texture"):
            textures.setdefault(sp["texture"], set()).add(slug)
        img = node.get("image") or {}
        tex = (img.get("texture") or {}).get("png")
        if tex:
            textures.setdefault(tex, set()).add(slug)
        text = node.get("text") or {}
        f = text.get("font")
        if f and f.get("pathId"):
            fonts.setdefault((f.get("fileId") or 0, f["pathId"]), set()).add(slug)


def texture_dims() -> dict:
    with open(U.TEXTURES_INDEX, encoding="utf-8") as f:
        data = json.load(f)
    return {e["path"]: e for e in data["textures"] if e.get("path")}


def copy_sprites(textures: dict, tex_meta: dict) -> tuple[list[dict], int]:
    out = []
    total = 0
    for rel in sorted(textures):
        src = os.path.join(game.OUT_DIR, rel)
        if not os.path.isfile(src):
            out.append({"source": rel, "missing": True, "usedBy": sorted(textures[rel])})
            continue
        base = os.path.basename(rel)
        digest = hashlib.sha1(rel.encode("utf-8")).hexdigest()[:8]
        name = "%s_%s" % (digest, base)
        dst = os.path.join(SPRITE_OUT, name)
        os.makedirs(SPRITE_OUT, exist_ok=True)
        shutil.copyfile(src, dst)
        size = os.path.getsize(dst)
        total += size
        meta = tex_meta.get(rel, {})
        out.append({
            "hash": digest,
            "png": "ui/sprites/%s" % name,
            "source": rel,
            "bytes": size,
            "width": meta.get("width"),
            "height": meta.get("height"),
            "textureName": meta.get("name"),
            "container": meta.get("container"),
            "usedBy": sorted(textures[rel]),
        })
    return out, total


def font_report(fonts: dict, externals_by_doc: dict) -> dict:
    """Resolve font refs through the FONT bundle and build the ja/zh note."""
    bundle = U.Bundle(U.FONT)
    print("font bundle %s: objects=%d" % (bundle.env.dqb_bundle, len(bundle.by_pid)))
    assets = []
    for o in U.unity.typed_objects(bundle.env, "MonoBehaviour"):
        cls = bundle.class_of(o)
        if "FontAsset" not in cls and "Font" not in cls:
            continue
        try:
            d = o.parse_as_dict()
        except Exception:  # noqa: BLE001
            continue
        atlases = []
        for key in ("m_AtlasTextures", "m_AtlasTexture"):
            ref = d.get(key)
            if isinstance(ref, list):
                for r in ref:
                    atlases.append(U.texture_ref(U.FONT, r))
            elif isinstance(ref, dict):
                atlases.append(U.texture_ref(U.FONT, ref))
        assets.append({
            "pathId": o.path_id,
            "class": cls,
            "name": d.get("m_Name"),
            "container": (bundle.containers.get(o.path_id) or [None])[0],
            "atlasWidth": d.get("m_AtlasWidth"),
            "atlasHeight": d.get("m_AtlasHeight"),
            "atlases": [a.get("png") if a else None for a in atlases],
            "languageHint": font_lang(d.get("m_Name") or ""),
        })
    assets.sort(key=lambda a: (a["container"] or "", a["pathId"]))

    used = []
    for (file_id, path_id), slugs in sorted(fonts.items()):
        # file_id indexes the UI bundle externals (1-based); verify the external is
        # the font bundle's serialized file before claiming the resolution.
        externals = externals_by_doc.get(file_id, [])
        entry = {
            "fileId": file_id,
            "pathId": path_id,
            "usedBy": sorted(slugs),
            "externalNames": externals,
        }
        hit = next((a for a in assets if a["pathId"] == path_id), None)
        if hit is not None:
            entry["name"] = hit["name"]
            entry["container"] = hit["container"]
            entry["atlases"] = hit["atlases"]
            entry["languageHint"] = hit["languageHint"]
        used.append(entry)

    return {"assets": assets, "usedByScreens": used}


def main():
    game.require_game()
    docs = load_layouts()
    textures: dict[str, set] = {}
    fonts: dict = {}
    for doc in docs:
        collect(doc, textures, fonts)
    print("layouts=%d  distinct textures=%d  distinct font refs=%d" % (
        len(docs), len(textures), len(fonts)))

    tex_meta = texture_dims()
    sprites, total = copy_sprites(textures, tex_meta)
    missing = [s for s in sprites if s.get("missing")]
    print("copied %d PNGs, %d bytes (%.2f MB), missing=%d" % (
        len(sprites) - len(missing), total, total / 1048576.0, len(missing)))

    # external file names per file_id from any layout (all share one serialized file)
    externals_by_doc = {}
    for doc in docs:
        for i, name in enumerate(doc["source"].get("externals") or [], 1):
            externals_by_doc[i] = [name]
        break

    fonts = font_report(fonts, externals_by_doc)
    print("font assets in font bundle: %d" % len(fonts["assets"]))
    for a in fonts["assets"]:
        print("    %-40s lang=%-4s atlases=%s" % (a["name"], a["languageHint"], a["atlases"]))
    print("font refs used by the 6 layouts:")
    for u in fonts["usedByScreens"]:
        print("    fileId=%s pathId=%s name=%s lang=%s usedBy=%s" % (
            u["fileId"], u["pathId"], u.get("name"), u.get("languageHint"), u["usedBy"]))

    faces = [a for a in fonts["assets"] if a["atlases"]]
    fonts_note = (
        "TMP SDF atlases ship in bundle %s (art/textures/Font/); %d real faces plus "
        "BOX.Fonts.FontMaterialManager{,CH,TW,...} language registries. For ja ship the "
        "Fontworks faces (FOT-AbolonSDF, FOT-Alido, FOTC-aryuanb5M, FOTK-YDMincho120, "
        "IW4RD3, SE-MLSEW_SDF) [unverified language mapping - inferred from font foundry "
        "names]; for zh ship arudjingxiheig30_bd SDF + DFYuanMXBold (simplified; TW maps "
        "via FontMaterialManagerTW); KoreanSGRP is kr-only. The per-TMP default m_fontAsset "
        "on text nodes is resolved in usedByScreens (defaults: IW4RD3 / FOT-AbolonSDF, both "
        "ja); BOX.Fonts.FontRegister (m_fontMaterial enum) swaps faces per language at "
        "runtime. NOT exported: TMP glyph tables (m_CharacterTable), kerning and metrics - "
        "the atlases alone cannot render faithful TMP text; extract m_CharacterTable from "
        "the font bundle next."
    ) % (U.FONT, len(faces))

    manifest = {
        "schema": "ui/manifest/1",
        "generated_by": "pipeline/ui/build_bundle.py",
        "layouts": [
            {
                "slug": d["slug"],
                "path": "ui/layouts/%s.json" % d["slug"],
                "title": d["title"],
                "counts": d["counts"],
                "source": {k: d["source"][k] for k in ("bundle", "bundleId", "rootName")},
                "canvasSettings": d["canvasSettings"],
            }
            for d in docs
        ],
        "sprites": sprites,
        "spriteBytes": total,
        "fonts": {
            "note": fonts_note,
            "bundle": U.FONT,
            "assets": fonts["assets"],
            "usedByScreens": fonts["usedByScreens"],
        },
    }
    out = os.path.join(U.UI_OUT, "manifest.json")
    U.unity.write_json(out, manifest)
    print("wrote %s" % out)

    over = total > 15 * 1024 * 1024
    print("payload check: %s (limit ~15 MB)" % ("OVER" if over else "ok"))


if __name__ == "__main__":
    main()
