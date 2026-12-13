#!/usr/bin/env python3
"""Second probe: how BGParts rows reference model resources, and which prefabs exist.

usage: python3 -I pipeline/art/probe_bgp2.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")


def rows(name):
    return json.load(open(os.path.join(GOP, name + ".json"), encoding="utf-8")).get("assetList", [])


parts = rows("BGPartsAsset")
resources = rows("BGPartsModelResourceAsset")
cells = rows("BGPartsCellAsset")

print("parts with _SubModels non-empty:",
      sum(1 for p in parts if p.get("_SubModels")), "/", len(parts))
for p in parts[1:4]:
    print(json.dumps({k: p[k] for k in ("_key", "_jlabel", "_SubModels", "_SubModelType",
                                        "_AttachSubModelId", "_Cell", "_RoomObject",
                                        "_IsLightSwitch", "_PointLightRadius", "_Param")},
                     ensure_ascii=False))

res_by_key = {r["_key"]: r for r in resources}
res_by_file = {r["_FileName"]: r for r in resources}
print("resources:", len(resources), "file names sample:", [r["_FileName"] for r in resources[1:6]])

sub_refs = [m for p in parts for m in (p.get("_SubModels") or [])]
hit = sum(1 for m in sub_refs if m in res_by_key)
print("submodel refs: %d, resolve to resource key: %d" % (len(sub_refs), hit))
if sub_refs:
    print("  first refs:", sub_refs[:8])

# Which prefabs exist in the Map/Parts bundle?
env = game.load("bd3e6c281b8d5ef03a17c255116a182d.bundle")
prefab_paths = set()
for path, _ in ((p, o) for p, o in game.assets(env)):
    if path.endswith(".prefab"):
        prefab_paths.add(path.split("/")[-1][:-7])
print("prefabs in Map/Parts bundle:", len(prefab_paths))
resolved = [f for f in res_by_file if f in prefab_paths]
print("resource FileName matches a prefab: %d/%d" % (len(resolved), len(res_by_file)))
print("  sample resolved:", sorted(resolved)[:6])
print("  sample unresolved:", sorted(set(res_by_file) - prefab_paths)[:6])

# Cells used by parts
cell_ids = {p.get("_Cell") for p in parts}
cell_sizes = {c["_key"]: c.get("Size") for c in cells}
print("distinct _Cell ids:", len(cell_ids), "resolved:", sum(1 for c in cell_ids if c in cell_sizes))

# Lights
lights = [p for p in parts if p.get("_IsLightSwitch") or p.get("_PointLightRadius")]
print("parts with light fields:", len(lights),
      [(p["_key"], p["_jlabel"], p.get("_PointLightRadius")) for p in lights[:6]])
