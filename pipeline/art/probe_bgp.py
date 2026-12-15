#!/usr/bin/env python3
"""Probe the BGParts join chain and the item-icon mapping before writing the exporter.

usage: python3 -I pipeline/art/probe_bgp.py
"""
import json
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    path = os.path.join(GOP, name + ".json")
    if not os.path.exists(path):
        return []
    return json.load(open(path, encoding="utf-8")).get("assetList", [])


def main():
    parts = rows("BGPartsAsset")
    cells = rows("BGPartsCellAsset")
    resources = rows("BGPartsModelResourceAsset")
    room_objects = rows("RoomObjectAsset")
    print("rows: BGParts=%d cells=%d modelResource=%d roomObject=%d" % (
        len(parts), len(cells), len(resources), len(room_objects)))

    if parts:
        print("BGParts fields:", sorted(parts[1].keys()))
        print("BGParts sample:", json.dumps(parts[1], ensure_ascii=False)[:500])
    if cells:
        print("Cell fields:", sorted(cells[1].keys()))
        print("Cell sample:", json.dumps(cells[1], ensure_ascii=False)[:300])
    if resources:
        print("Resource fields:", sorted(resources[1].keys()))
        print("Resource sample:", json.dumps(resources[1], ensure_ascii=False)[:400])
    if room_objects:
        print("RoomObject fields:", sorted(room_objects[1].keys()))
        print("RoomObject sample:", json.dumps(room_objects[1], ensure_ascii=False)[:300])

    items = rows("ItemAsset")
    if items:
        print("Item fields:", sorted(items[1].keys()))
    uit = rows("UITexListAsset")
    if uit:
        print("UITexList fields:", sorted(uit[1].keys()), "rows", len(uit))
        print("UITexList sample:", json.dumps(uit[1], ensure_ascii=False)[:300])

    # Prefab paths present in the bundle containers (from the earlier manifest).
    manifest_path = os.path.join(game.OUT_DIR, "art", "manifest.json")
    if os.path.exists(manifest_path):
        m = json.load(open(manifest_path, encoding="utf-8"))
        entries = m.get("entries", m if isinstance(m, list) else [])
        paths = [e.get("source", {}).get("container", "") for e in entries if isinstance(e, dict)]
        parts_prefabs = [p for p in paths if "/Map/Parts/" in p]
        print("manifest entries=%d  Map/Parts containers=%d" % (len(paths), len(parts_prefabs)))
        print("  sample:", parts_prefabs[:3])


if __name__ == "__main__":
    main()
