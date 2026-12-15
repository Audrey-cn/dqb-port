#!/usr/bin/env python3
"""v2.2 分区像素比对：把 pre/post meshopt、噪声地板、同构建跨时对照的差异
按 UI/角色/纪念碑/世界地形分区量化，判定 meshopt 是否带来可见几何变化。
用法: .venv/bin/python -I engine/qa/v22-region-diff.py <shots_dir> <out.json>
"""
import json
import sys

from PIL import Image, ImageChops

shots = sys.argv[1]
out = sys.argv[2]

REGIONS = {
    "ui-top": (0, 0, 1280, 160),
    "ui-msg": (300, 400, 980, 460),
    "ui-bottom": (300, 520, 980, 620),
    "character": (572, 311, 710, 549),
    "landmark-well": (380, 95, 740, 185),
    "world-rest": (0, 160, 1280, 630),  # 含其余地形/建筑（扣除上面子区后的整体口径）
}

PAIRS = [
    ("pre-vs-post-meshopt", "spot-hud-1280x720.png", "spot-meshopt-village-1280x720.png"),
    ("noise-floor-3.5s", "noise-floor-a.png", "noise-floor-b.png"),
    ("post-vs-post-gap", "spot-meshopt-village-1280x720.png", "noise-floor-a.png"),
]

def region_ratio(a, b, box):
    ca, cb = a.crop(box), b.crop(box)
    diff = ImageChops.difference(ca, cb).convert("L")
    hist = diff.histogram()
    total = ca.size[0] * ca.size[1]
    changed = sum(hist[1:])
    return round(changed / total, 5)

report = {"regions": list(REGIONS), "pairs": []}
for name, fa, fb in PAIRS:
    a = Image.open(f"{shots}/{fa}").convert("RGB")
    b = Image.open(f"{shots}/{fb}").convert("RGB")
    row = {"pair": name, "before": fa, "after": fb, "ratios": {}}
    for rn, box in REGIONS.items():
        row["ratios"][rn] = region_ratio(a, b, box)
    report["pairs"].append(row)

with open(out, "w") as f:
    json.dump(report, f, indent=1)
print(json.dumps(report, indent=1))
