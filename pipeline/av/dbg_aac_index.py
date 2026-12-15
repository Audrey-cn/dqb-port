#!/usr/bin/env python3
"""Inspect audio/_index.json structure for the AAC fallback builder."""
import json
import pathlib
import sys

idx_path = pathlib.Path("pipeline/out/av/audio/_index.json")
data = json.loads(idx_path.read_text(encoding="utf-8"))
print("top keys:", list(data.keys()))
for k, v in data.items():
    if isinstance(v, list):
        print(f"  {k}: list len={len(v)}")
        if v:
            print(f"    sample[0] keys={list(v[0].keys()) if isinstance(v[0], dict) else type(v[0])}")
    elif isinstance(v, dict):
        print(f"  {k}: dict keys={list(v.keys())[:8]}")
    else:
        print("  %s: %s = %r" % (k, type(v).__name__, v))
print("streams[0]:", json.dumps(data["streams"][0], indent=1)[:900])
print("assets[0]?")
for key in data:
    if isinstance(data[key], list) and data[key] and isinstance(data[key][0], dict) and "id" in data[key][0]:
        print("first asset:", json.dumps(data[key][0], indent=1)[:600])
        break
print("errors:", data.get("errors"))
print("totals:", data.get("totals"))
