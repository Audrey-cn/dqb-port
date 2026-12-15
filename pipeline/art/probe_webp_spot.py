"""W8-TEX spot probe: decode converted WebPs and re-check alpha + MAE against PNG.

Prints, for the first N converted files per set (deterministic order):
  alpha extrema of PNG vs WebP decode, RGBA MAE, chosen mode/quality.
Exits non-zero if any file loses alpha or exceeds the MAE budget.

Run:  .venv/bin/python -I pipeline/art/probe_webp_spot.py [N]
"""
from __future__ import annotations

import sys
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

SCRIPT = Path(__file__).resolve()
ART = SCRIPT.parent.parent / "out" / "art"
MAE_LIMIT = 2.0


def check(png: Path, webp: Path) -> dict:
    with Image.open(png) as raw:
        src = raw.convert("RGBA")
    with Image.open(webp) as raw:
        out = raw.convert("RGBA")
    if out.size != src.size:
        return {"ok": False, "why": f"size {src.size} vs {out.size}"}
    diff = ImageChops.difference(src, out)
    a = src.getchannel("A")
    rgb_mae = 0.0 if a.getextrema()[1] == 0 else sum(ImageStat.Stat(diff, a).mean) / 3.0
    a_mae = ImageStat.Stat(diff.getchannel("A")).mean[0]
    s_alpha = a.getextrema()
    o_alpha = out.getchannel("A").getextrema()
    ok = rgb_mae <= MAE_LIMIT and a_mae <= MAE_LIMIT and (s_alpha == (255, 255) or o_alpha[0] < 255)
    return {"ok": ok, "rgb": round(rgb_mae, 4), "a": round(a_mae, 4),
            "srcAlpha": s_alpha, "webpAlpha": o_alpha}


def main() -> None:
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 8
    sets = [
        ("bgp", ART / "bgp" / "textures", ART / "bgp" / "textures-webp"),
        ("icons", ART / "icons", ART / "icons-webp"),
        ("atlas", ART, ART / "textures-webp"),
    ]
    worst = 0.0
    bad = 0
    for label, src_dir, out_dir in sets:
        webps = sorted(out_dir.glob("*.webp"), key=lambda p: p.name)[:n]
        print(f"== {label}: {len(webps)} checked (of {len(list(out_dir.glob('*.webp')))})")
        for wp in webps:
            stem = "block_atlas" if label == "atlas" else wp.stem
            png = src_dir / f"{stem}.png"
            if not png.is_file():
                print(f"  {wp.name}: SKIP (no source png)")
                continue
            rec = check(png, wp)
            worst = max(worst, rec.get("rgb", 255), rec.get("a", 255))
            if not rec["ok"]:
                bad += 1
            print(f"  {wp.name}: {'OK ' if rec['ok'] else 'FAIL'} mae rgb={rec.get('rgb')} "
                  f"a={rec.get('a')} alpha {rec.get('srcAlpha')} -> {rec.get('webpAlpha')}"
                  + (f"  {rec.get('why', '')}" if not rec["ok"] else ""))
    print(f"\nworst MAE seen: {worst} (limit {MAE_LIMIT})  failures: {bad}")
    if bad:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
