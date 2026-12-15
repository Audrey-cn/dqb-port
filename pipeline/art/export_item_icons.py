#!/usr/bin/env python3
"""Export item/parts icons by cropping the original UI sprite atlases.

Chain: ItemAsset._Icon -> UIIconListAsset._key -> ._Path (sprite name) -> sprites/index.json
(name -> atlas PNG + png_rect) -> PNG crop under pipeline/out/art/icons/.

usage: python3 -I pipeline/art/export_item_icons.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")
ART = os.path.join(game.OUT_DIR, "art")
OUT = os.path.join(ART, "icons")


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


def main():
    from PIL import Image

    items = rows("ItemAsset")
    icon_list = {r["_key"]: r for r in rows("UIIconListAsset")}
    sprites = json.load(open(os.path.join(ART, "sprites", "index.json"), encoding="utf-8"))
    entries = sprites.get("sprites", sprites if isinstance(sprites, list) else [])
    by_name = {}
    for e in entries:
        if e.get("name"):
            by_name.setdefault(e["name"], e)

    os.makedirs(OUT, exist_ok=True)
    index = []
    missing = []
    cache = {}
    for item in items:
        if not item.get("_key"):
            continue
        icon_key = item.get("_Icon") or 0
        row = icon_list.get(icon_key)
        if not row or not row.get("_Path"):
            missing.append({"item": item["_key"], "icon": icon_key, "why": "no UIIconList row"})
            continue
        sprite = by_name.get(row["_Path"])
        if not sprite:
            missing.append({"item": item["_key"], "icon": icon_key,
                            "why": "sprite %r not in index" % row["_Path"]})
            continue
        png_rel = (sprite.get("texture") or {}).get("png")
        if not png_rel:
            missing.append({"item": item["_key"], "icon": icon_key, "why": "sprite has no atlas png"})
            continue
        atlas_path = os.path.join(game.OUT_DIR, png_rel)
        rect = sprite.get("png_rect") or sprite.get("rect") or {}
        out_rel = "art/icons/%d.png" % icon_key
        out_path = os.path.join(OUT, "%d.png" % icon_key)
        if not os.path.exists(out_path):
            atlas = cache.get(atlas_path)
            if atlas is None:
                atlas = Image.open(atlas_path).convert("RGBA")
                cache[atlas_path] = atlas
            x, y, w, h = int(rect["x"]), int(rect["y"]), int(rect["w"]), int(rect["h"])
            if w <= 0 or h <= 0:
                missing.append({"item": item["_key"], "icon": icon_key, "why": "empty sprite rect"})
                continue
            atlas.crop((x, y, x + w, y + h)).save(out_path)
        index.append({
            "item": item["_key"],
            "name": item.get("_jlabel", ""),
            "icon": icon_key,
            "sprite": row["_Path"],
            "png": out_rel,
            "bytes": os.path.getsize(out_path),
        })

    unity_index = {
        "schema": "art/icons/1",
        "items": index,
        "missing": missing,
        "count": len(index),
        "missingCount": len(missing),
    }
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "index.json"), "w", encoding="utf-8") as f:
        json.dump(unity_index, f, ensure_ascii=False, indent=1)
        f.write("\n")
    total = sum(e["bytes"] for e in index)
    print("items with icon: %d / %d (missing %d), %.2f MB, %d unique icons"
          % (len(index), len([i for i in items if i.get('_key')]), len(missing),
             total / 1048576, len({e['icon'] for e in index})))
    print("sample:", json.dumps(index[:3], ensure_ascii=False)[:300])


if __name__ == "__main__":
    main()
