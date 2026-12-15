#!/usr/bin/env python3
"""Probe the item icon mapping: ItemAsset._Icon -> which texture table/sprite?"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    path = os.path.join(GOP, name + ".json")
    if not os.path.exists(path):
        return []
    return json.load(open(path, encoding="utf-8")).get("assetList", [])


items = rows("ItemAsset")
print("items:", len(items))
for it in items[1:8]:
    print("  key=%s icon=%s name=%s kind=%s cat=%s" % (it["_key"], it.get("_Icon"), it.get("_jlabel"), it.get("_Kind"), it.get("_Category")))

icons = [it.get("_Icon") for it in items if it.get("_Icon")]
print("distinct _Icon values:", len(set(icons)), "range:", min(icons), max(icons))

uit = rows("UITexListAsset")
print("UITexList rows:", len(uit), "key range:", min(x["_key"] for x in uit), max(x["_key"] for x in uit))
paths = {x["_key"]: x.get("_Path", "") for x in uit}
candidates = [p for p in paths.values() if "ite_" in p.lower() or "/item" in p.lower()]
print("UITexList paths mentioning item/ite_:", len(candidates), candidates[:6])

# Try: icon id as UITexList key?
hit = sum(1 for i in icons if i in paths)
print("_Icon resolves as UITexList key:", hit, "/", len(icons))

# What does the UI bundle actually contain? (ite_* sprites)
env = game.load("cc0fabb36d56e07e5c6ed348e8dab1ea.bundle")
itepaths = []
for path, _ in game.assets(env):
    if "/ite_" in path or "ite_" in path.split("/")[-1]:
        itepaths.append(path)
print("UI bundle ite_* assets:", len(itepaths))
print("  sample:", itepaths[:5])

# Any table whose _Path contains ite_?
other = [n for n in os.listdir(GOP) if n.endswith(".json")]
for name in other:
    try:
        data = rows(name[:-5])
    except Exception:
        continue
    blob = json.dumps(data, ensure_ascii=False)
    if "ite_" in blob:
        print("table mentioning ite_:", name, "rows", len(data))
        break
