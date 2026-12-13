"""Build the ui-lab asset payloads from the extracted uGUI layouts.

Reads (read-only):
  pipeline/out/ui/layouts/*.json                    real RectTransform trees (5 screens)
  pipeline/out/ui/sprites/*.png                     texture atlases referenced by layouts
  pipeline/out/data/joined/craft_recipe.jsonl       774 recipes
  pipeline/out/data/joined/item.jsonl               1074 items
  pipeline/out/art/icons/{index.json,*.png}         real item icons (item -> icon id -> png)
  pipeline/out/data/runtime/{stages,quests_all}.json region names + quest names (map_time)

Writes (deterministic):
  ui-lab/assets/ui.json                             trimmed node trees + sprite table + hotbar names
  ui-lab/assets/sprites/*.png                       one cropped PNG per referenced sprite
  ui-lab/assets/icons/*.png                         item icons used by the inventory screen
  ui-lab/assets/recipes.json                        8 stage-1 recipes (ja names + materials)
  ui-lab/assets/items.json                          24 real items for the inventory grid/wheel
  ui-lab/assets/maptime.json                        region + quest beacon names for map_time

Run:  .venv/bin/python -I ui-lab/scripts/ingest.py
"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parents[1] / "assets"
LAYOUTS = ROOT / "pipeline/out/ui/layouts"
TEXTURES = ROOT / "pipeline/out/ui/sprites"
JOINED = ROOT / "pipeline/out/data/joined"
ART_ICONS = ROOT / "pipeline/out/art/icons"
RUNTIME = ROOT / "pipeline/out/data/runtime"

SCREENS = ("hud", "dialog", "craft", "inventory", "map_time")
HOTBAR_SLOTS = 9
RECIPES_WANTED = 8
ITEMS_WANTED = 24


# ---------------------------------------------------------------- helpers

def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_jsonl(path: Path) -> list:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def sanitize(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-") or "sprite"


def texture_file_map() -> dict:
    """basename -> ui/sprites/<hash8>_<basename>.png (the cropped-source atlases)."""
    out: dict = {}
    for p in sorted(TEXTURES.glob("*.png")):
        m = re.match(r"[0-9a-f]{8}_(.+)\.png$", p.name)
        base = m.group(1) + ".png" if m else p.name
        out.setdefault(base, []).append(p)
    return out


# ---------------------------------------------------------------- trimming

def node_has_visual(node: dict) -> bool:
    return bool(node.get("sprite") or node.get("text"))


def trim(node: dict, stats: dict, sprites: dict, texmap: dict, is_root: bool = False) -> dict | None:
    """Keep nodes with a sprite/text plus their ancestor chains (needed for layout)."""
    kids = []
    for child in node.get("children") or []:
        kept = trim(child, stats, sprites, texmap)
        if kept is not None:
            kids.append(kept)

    visual = node_has_visual(node)
    stats["nodesTotal"] += 1
    if not visual and not kids and not is_root:
        # leaf without sprite/text: drop (color-only fills, empties, particle holders)
        if node.get("image") and not node.get("sprite"):
            stats["droppedColorOnly"] += 1
        stats["droppedNoVisual"] += 1
        return None
    if visual:
        stats["nodesVisual"] += 1
    else:
        stats["nodesContainer"] += 1

    out: dict = {
        "name": node.get("name"),
        "path": node.get("path"),
        "type": node.get("type"),
        "active": bool(node.get("active", True)),
    }
    r = node.get("rect")
    if r and r.get("anchorMin") is not None:
        out["rect"] = {k: r.get(k) for k in (
            "anchorMin", "anchorMax", "pivot", "sizeDelta", "anchoredPosition",
            "localPosition", "localScale", "rotation")}
    else:
        # plain Transform wrapper: pass-through container at localPosition (see README)
        out["transformOnly"] = True
        out["localPosition"] = (r or {}).get("localPosition") or [0.0, 0.0, 0.0]

    if node.get("sprite"):
        sp = node["sprite"]
        key = register_sprite(sp, stats, sprites, texmap)
        out["sprite"] = {
            "file": key,
            "name": sp.get("name"),
            "border": sp.get("border"),
            "pivot": sp.get("pivot"),
            "pngRect": sp.get("pngRect"),
        }
    if node.get("image"):
        im = node["image"]
        out["image"] = {
            "color": im.get("color"),
            "typeName": im.get("typeName"),
            "fillCenter": im.get("fillCenter"),
            "preserveAspect": im.get("preserveAspect"),
            "raycastTarget": im.get("raycastTarget"),
        }
        col = im.get("color") or [1, 1, 1, 1]
        if node.get("sprite") and any(abs((col[i] if i < len(col) else 1) - 1.0) > 1e-3 for i in range(3)):
            if im.get("typeName") == "Sliced":
                stats["tintSkippedSliced"] += 1
            else:
                stats["tintedSimple"] += 1
    if node.get("text"):
        t = node["text"]
        out["text"] = {
            "str": t.get("str"),
            "fontSize": t.get("fontSize"),
            "autoSizing": t.get("autoSizing"),
            "fontSizeMin": t.get("fontSizeMin"),
            "fontSizeMax": t.get("fontSizeMax"),
            "fontStyle": t.get("fontStyle"),
            "fontWeight": t.get("fontWeight"),
            "alignment": t.get("alignment"),
            "color": t.get("color"),
            "wordWrapping": t.get("wordWrapping"),
            "overflowName": t.get("overflowName"),
        }
        out["textSource"] = node.get("textSource") if isinstance(node.get("textSource"), dict) else "literal"
    if node.get("canvasGroup"):
        out["canvasGroup"] = {"alpha": node["canvasGroup"].get("alpha", 1.0)}
    if node.get("canvas"):
        c = node["canvas"]
        out["canvas"] = {
            "sortingOrder": c.get("sortingOrder"),
            "overrideSorting": c.get("overrideSorting"),
        }
    if kids:
        out["children"] = kids
    return out


# ---------------------------------------------------------------- sprites

def register_sprite(sp: dict, stats: dict, sprites: dict, texmap: dict) -> str:
    tex_base = Path(sp.get("texture") or sp.get("textureName") or "").name
    matches = texmap.get(tex_base) or []
    if len(matches) != 1:
        raise SystemExit(f"sprite {sp.get('name')!r}: texture {tex_base!r} matches {len(matches)} files in {TEXTURES}")
    src = matches[0]
    pr = sp.get("pngRect") or {}
    ident = (sp.get("name"), src.name, pr.get("x"), pr.get("y"), pr.get("w"), pr.get("h"))
    if ident in sprites:
        stats["spriteRefs"] += 1
        return sprites[ident]["file"]

    file = f"{sanitize(sp.get('name') or 'sprite')}__{src.stem}.png"
    taken = {s["file"] for k, s in sprites.items() if k != ident}
    if file in taken:  # same name+texture but different rect -> disambiguate
        file = f"{sanitize(sp.get('name'))}__{src.stem}__{int(pr.get('x', 0))}_{int(pr.get('y', 0))}.png"
    sprites[ident] = {
        "file": file,
        "name": sp.get("name"),
        "texture": src.name,
        "pngRect": pr,
        "border": sp.get("border"),
        "pivot": sp.get("pivot"),
        "_src": src,
    }
    stats["spriteRefs"] += 1
    stats["spritesDistinct"] += 1
    return file


def crop_sprites(sprites: dict) -> int:
    out_dir = OUT / "sprites"
    out_dir.mkdir(parents=True, exist_ok=True)
    total = 0
    for ident in sorted(sprites, key=lambda i: sprites[i]["file"]):
        rec = sprites[ident]
        pr = rec["pngRect"]
        box = (int(pr["x"]), int(pr["y"]), int(pr["x"]) + int(pr["w"]), int(pr["y"]) + int(pr["h"]))
        with Image.open(rec["_src"]) as im:
            if box[2] > im.width or box[3] > im.height:
                raise SystemExit(f"sprite {rec['name']!r}: pngRect {box} outside {rec['texture']} {im.size}")
            cropped = im.convert("RGBA").crop(box)
            dest = out_dir / rec["file"]
            cropped.save(dest, format="PNG", optimize=True)
        rec["w"], rec["h"] = int(pr["w"]), int(pr["h"])
        del rec["_src"]
        total += dest.stat().st_size
    return total


# ---------------------------------------------------------------- data tables

def build_recipes() -> dict:
    recipes = load_jsonl(JOINED / "craft_recipe.jsonl")
    items = {it["_key"]: it for it in load_jsonl(JOINED / "item.jsonl")}

    def ja_of(item_id: int) -> str | None:
        it = items.get(item_id) or {}
        return (it.get("name") or {}).get("ja") or None

    def desc_of(item_id: int) -> str | None:
        it = items.get(item_id) or {}
        return (it.get("description") or {}).get("ja") or None

    picked = []
    skipped_named = 0
    for r in sorted(recipes, key=lambda r: r["_key"]):
        if len(picked) >= RECIPES_WANTED:
            break
        levels = r.get("_StageLevels") or []
        if not levels or not (levels[0] < 99):
            continue  # not available in stage 1 (index 0 = メルキド編)
        if not r.get("_Item") or not (r.get("_ItemCount") or 0):
            continue
        product_ja = ja_of(r["_Item"])
        mats = []
        ok = product_ja is not None
        for mid, cnt in zip(r.get("_Materials") or [], r.get("_MaterialCounts") or []):
            if not mid or not cnt:
                continue
            ja = ja_of(mid)
            if ja is None:
                ok = False
                break
            mats.append({"id": mid, "ja": ja, "count": cnt})
        if not ok or not mats:
            skipped_named += 1
            continue
        picked.append({
            "key": r["_key"],
            "jlabel": r.get("_jlabel"),
            "category": r.get("_Category"),
            "stageLevels": levels,
            "product": {"id": r["_Item"], "ja": product_ja, "count": r["_ItemCount"],
                        "description": desc_of(r["_Item"])},
            "materials": mats,
        })
    if len(picked) < RECIPES_WANTED:
        raise SystemExit(f"only {len(picked)} eligible stage-1 recipes found")
    return {
        "schema": "ui-lab/recipes/1",
        "generated_by": "ui-lab/scripts/ingest.py",
        "source": {
            "recipes": "pipeline/out/data/joined/craft_recipe.jsonl",
            "items": "pipeline/out/data/joined/item.jsonl",
        },
        "selection": (
            "first 8 craft_recipe rows by _key with _StageLevels[0] < 99 "
            "(stage-1 slot 0 = メルキド編), product name.ja non-null, >=1 material with name.ja"
        ),
        "skippedForMissingJaName": skipped_named,
        "stage1": {"index": 0, "name": "メルキド編"},
        "recipes": picked,
    }


def build_hotbar() -> dict:
    items = load_jsonl(JOINED / "item.jsonl")
    picked = []
    for it in sorted(items, key=lambda i: i["_key"]):
        if it["_key"] <= 0:
            continue
        ja = (it.get("name") or {}).get("ja")
        if not ja:
            continue
        picked.append({"id": it["_key"], "ja": ja})
        if len(picked) >= HOTBAR_SLOTS:
            break
    return {
        "slotCount": HOTBAR_SLOTS,
        "selection": f"first {HOTBAR_SLOTS} item rows by _key with name.ja non-null",
        "items": picked,
    }


def build_items() -> dict:
    """24 real items (ja name + real icon png) for the inventory screen."""
    items = load_jsonl(JOINED / "item.jsonl")
    icon_index = load_json(ART_ICONS / "index.json")
    icon_by_item = {}
    for row in icon_index.get("items") or []:
        if isinstance(row.get("item"), int) and isinstance(row.get("icon"), int):
            icon_by_item[row["item"]] = row

    icon_out = OUT / "icons"
    icon_out.mkdir(parents=True, exist_ok=True)
    picked = []
    copied: dict[str, int] = {}
    for it in sorted(items, key=lambda i: i["_key"]):
        if len(picked) >= ITEMS_WANTED:
            break
        if it["_key"] <= 0:
            continue
        ja = (it.get("name") or {}).get("ja")
        icon_row = icon_by_item.get(it["_key"])
        if not ja or icon_row is None:
            continue
        icon_id = icon_row["icon"]
        src = ART_ICONS / f"{icon_id}.png"
        if not src.is_file():
            continue
        dest_name = f"{icon_id}.png"
        if dest_name not in copied:
            shutil.copyfile(src, icon_out / dest_name)
            copied[dest_name] = src.stat().st_size
        picked.append({
            "id": it["_key"],
            "ja": ja,
            "icon": f"icons/{dest_name}",
            # Stand-in stack counts (no inventory state exists in the tables).
            "count": ((it["_key"] * 7) % 9) + 1,
            "description": (it.get("description") or {}).get("ja"),
        })
    if len(picked) < ITEMS_WANTED:
        raise SystemExit(f"only {len(picked)} items with ja name + icon found")
    return {
        "schema": "ui-lab/items/1",
        "generated_by": "ui-lab/scripts/ingest.py",
        "source": {
            "items": "pipeline/out/data/joined/item.jsonl",
            "icons": "pipeline/out/art/icons/index.json",
        },
        "selection": (
            f"first {ITEMS_WANTED} item rows by _key with name.ja non-null and a "
            "resolvable art/icons/<icon>.png; counts are deterministic stand-ins"
        ),
        "iconFiles": len(copied),
        "iconBytes": sum(copied.values()),
        "items": picked,
    }


def build_maptime() -> dict:
    """Region + quest beacon names for the map/time screen (real ja strings)."""
    stages = load_json(RUNTIME / "stages.json").get("stages") or []
    quests = load_json(RUNTIME / "quests_all.json").get("quests") or []

    stage_rows = []
    for st in sorted(stages, key=lambda s: s.get("id", 0)):
        name = (st.get("name") or {}).get("ja")
        if name:
            stage_rows.append({"id": st.get("id"), "ja": name})

    quest_rows = []
    for q in sorted(quests, key=lambda q: q.get("id", 0)):
        if len(quest_rows) >= 4:
            break
        if q.get("stage") != 1:
            continue
        name = (q.get("name") or {}).get("ja") or q.get("editorLabel")
        if not name:
            continue
        quest_rows.append({"id": q.get("id"), "ja": name})

    region = stage_rows[1] if len(stage_rows) > 1 else (stage_rows[0] if stage_rows else {"id": 1, "ja": "?"})
    return {
        "schema": "ui-lab/maptime/1",
        "generated_by": "ui-lab/scripts/ingest.py",
        "source": {
            "stages": "pipeline/out/data/runtime/stages.json",
            "quests": "pipeline/out/data/runtime/quests_all.json",
        },
        "note": (
            "the map_time layout has 0 text nodes: day/time readout, region label and "
            "the quest beacon legend are lab placeholders (marked in the render)"
        ),
        "region": region,
        "stages": stage_rows,
        "quests": quest_rows,
    }


# ---------------------------------------------------------------- main

def collect_sprite_files(node: dict, out: set) -> None:
    if node.get("sprite"):
        out.add(node["sprite"]["file"])
    for child in node.get("children") or []:
        collect_sprite_files(child, out)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    texmap = texture_file_map()
    stats = {
        "nodesTotal": 0, "nodesVisual": 0, "nodesContainer": 0,
        "droppedNoVisual": 0, "droppedColorOnly": 0,
        "spriteRefs": 0, "spritesDistinct": 0,
        "tintedSimple": 0, "tintSkippedSliced": 0,
    }
    screens: dict = {}
    all_sprites: dict = {}
    screen_files: dict = {}

    for slug in SCREENS:
        layout = load_json(LAYOUTS / f"{slug}.json")
        cs = layout.get("canvasSettings") or {}
        root = trim(layout["root"], stats, all_sprites, texmap, is_root=True)
        ref = cs.get("referenceResolution")
        if ref is None:
            # WorldSpace canvases. dialog is rendered on a 1920x1080 sheet at 2
            # px/unit; inventory/map_time are composed at unit scale on a
            # bounds-fitted sheet (ui.js computes the bounds at runtime).
            ref = [1920.0, 1080.0]
            if slug in ("inventory", "map_time"):
                scaler = {"kind": "fit"}
            else:
                scaler = {"kind": "worldspace", "pixelsPerUnit": 2.0}
        elif cs.get("screenMatchMode") == 1:
            scaler = {"kind": "expand"}
        else:
            scaler = {"kind": "match", "match": cs.get("matchWidthOrHeight", 0.0)}
        screens[slug] = {
            "slug": slug,
            "title": layout.get("title"),
            "canvasSettings": cs,
            "referenceResolution": ref,
            "scaler": scaler,
            "root": root,
        }
        files: set = set()
        collect_sprite_files(root, files)
        screen_files[slug] = files

    sprite_bytes = crop_sprites(all_sprites)
    sprite_table = {rec["file"]: {k: v for k, v in rec.items() if k != "file"}
                    for _, rec in sorted(all_sprites.items(), key=lambda kv: kv[1]["file"])}

    ui = {
        "schema": "ui-lab/ui/1",
        "generated_by": "ui-lab/scripts/ingest.py",
        "screens": screens,
        "sprites": sprite_table,
        "hotbar": build_hotbar(),
        "stats": stats,
    }
    recipes = build_recipes()
    items = build_items()
    maptime = build_maptime()

    ui_path = OUT / "ui.json"
    rec_path = OUT / "recipes.json"
    items_path = OUT / "items.json"
    maptime_path = OUT / "maptime.json"
    ui_path.write_text(json.dumps(ui, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    rec_path.write_text(json.dumps(recipes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    items_path.write_text(json.dumps(items, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    maptime_path.write_text(json.dumps(maptime, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    # per-screen sprite attribution (files may be shared across screens)
    file_bytes = {f: (OUT / "sprites" / f).stat().st_size for f in sprite_table}
    new_slugs = ("inventory", "map_time")
    new_files = set().union(*(screen_files.get(s, set()) for s in new_slugs))
    old_files = set().union(*(screen_files.get(s, set()) for s in ("hud", "dialog", "craft")))
    delta_files = new_files - old_files
    delta_bytes = sum(file_bytes[f] for f in delta_files)
    new_total = sum(file_bytes[f] for f in new_files)

    print("== ui-lab ingest ==")
    for slug in SCREENS:
        s = screens[slug]
        print(f"  screen {slug}: {s['title']} ({s['scaler']['kind']} sheet)")
    print(f"  nodes: total={stats['nodesTotal']} visual={stats['nodesVisual']} "
          f"containers={stats['nodesContainer']} dropped={stats['droppedNoVisual']} "
          f"(color-only images: {stats['droppedColorOnly']})")
    print(f"  tinted sprites: simple(mask)={stats['tintedSimple']} sliced(rgb ignored)={stats['tintSkippedSliced']}")
    print(f"  sprites: refs={stats['spriteRefs']} distinct={stats['spritesDistinct']} "
          f"files={len(sprite_table)} bytes={sprite_bytes} ({sprite_bytes/1e6:.2f} MB)")
    print(f"  sprite delta for {','.join(new_slugs)}: "
          f"{len(new_files)} files referenced ({len(delta_files)} new, {delta_bytes} bytes), "
          f"attributed total {new_total} bytes")
    print(f"  hotbar items: {len(ui['hotbar']['items'])} -> {[i['ja'] for i in ui['hotbar']['items']]}")
    print(f"  recipes: {len(recipes['recipes'])} (skipped for missing ja name: {recipes['skippedForMissingJaName']})")
    for r in recipes["recipes"]:
        mats = ", ".join(f"{m['ja']}x{m['count']}" for m in r["materials"])
        print(f"    key={r['key']} {r['product']['ja']} x{r['product']['count']} <- {mats}")
    print(f"  inventory items: {len(items['items'])} ({items['iconFiles']} icon png, {items['iconBytes']} bytes)")
    for it in items["items"]:
        print(f"    item {it['id']} {it['ja']} count~{it['count']} {it['icon']}")
    print(f"  maptime: region={maptime['region']['ja']} quests={[q['ja'] for q in maptime['quests']]}")
    payload_bytes = 0
    for p in (ui_path, rec_path, items_path, maptime_path):
        payload_bytes += p.stat().st_size
        print(f"  payload: {p.name}={p.stat().st_size} bytes")
    icon_bytes = items["iconBytes"]
    print(f"  payload: assets/icons/{items['iconFiles']} png={icon_bytes} bytes")
    total = payload_bytes + sprite_bytes + icon_bytes
    print(f"  total: {total} bytes ({total/1e6:.2f} MB, cap 10 MB)")
    if total > 10 * 1024 * 1024:
        raise SystemExit("ui-lab payload exceeds the 10 MB cap")


if __name__ == "__main__":
    main()
