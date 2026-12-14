#!/usr/bin/env python3
"""v2.2 Meshopt 前后同机位像素比对（A 实测）。
用法: .venv/bin/python -I engine/qa/v22-pixel-diff.py <before.png> <after.png> [out.json]
输出 changed-pixel ratio + 通道最大差 + 差异图（同目录 <after>-diff.png）。
"""
import json
import sys

from PIL import Image, ImageChops

before_path, after_path = sys.argv[1], sys.argv[2]
out_path = sys.argv[3] if len(sys.argv) > 3 else None

a = Image.open(before_path).convert("RGB")
b = Image.open(after_path).convert("RGB")
if a.size != b.size:
    print(json.dumps({"error": f"size mismatch {a.size} vs {b.size}"}))
    sys.exit(1)

diff = ImageChops.difference(a, b)
bbox = diff.getbbox()
hist = diff.convert("L").histogram()
total = a.size[0] * a.size[1]
changed = sum(hist[1:])  # pixels with any channel delta >= 1
max_delta = max(i for i, n in enumerate(hist) if n > 0)
# per-channel max
chans = diff.split()
ch_max = [max(i for i, n in enumerate(c.histogram()) if n > 0) for c in chans]
if out_path:
    diff.save(out_path)
print(json.dumps({
    "before": before_path, "after": after_path,
    "size": list(a.size), "changed_pixels": changed, "total_pixels": total,
    "changed_ratio": round(changed / total, 6),
    "luma_max_delta": max_delta, "channel_max_delta": ch_max,
    "diff_bbox": bbox,
}))
