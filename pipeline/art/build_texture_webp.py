"""W8-TEX: convert exported art textures PNG -> WebP (alpha preserved).

Inputs (read-only):
  pipeline/out/art/bgp/textures/<sha16>.png   571 bgp textures
  pipeline/out/art/icons/<id>.png             850 item icons
  pipeline/out/art/block_atlas.png            block atlas

Outputs (deterministic; never modifies the PNG sets):
  pipeline/out/art/bgp/textures-webp/<sha16>.webp + index.json
  pipeline/out/art/icons-webp/<id>.webp          + index.json
  pipeline/out/art/textures-webp/block_atlas.webp + index.json

Per-image quality rule: encode three candidates (WebP lossless, lossy q90,
lossy q80; lossy keeps alpha with alpha_quality=100 + exact=True) and pick the
SMALLEST whose decode matches the source within the perceptual budget
MAE <= 2/255 on RGB (including source alpha == 0) AND MAE <= 2/255 on
alpha (all pixels). Lossless always passes (MAE 0) and is the fallback.
Images without any alpha channel are encoded RGB (no alpha to preserve).

Conversion runs in a process pool (one file per task); each file's bytes depend
only on its own input + fixed params, and the index is assembled in sorted file
order, so output is deterministic regardless of scheduling.

Run:  .venv/bin/python -I pipeline/art/build_texture_webp.py
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from io import BytesIO
from multiprocessing import Pool
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

SCRIPT = Path(__file__).resolve()
PIPELINE = SCRIPT.parent.parent
ART = PIPELINE / "out" / "art"

BG_IN = ART / "bgp" / "textures"
BG_OUT = ART / "bgp" / "textures-webp"
ICONS_IN = ART / "icons"
ICONS_OUT = ART / "icons-webp"
ATLAS_IN = ART / "block_atlas.png"
ATLAS_OUT = ART / "textures-webp"

MAE_LIMIT = 2.0  # per-channel mean abs error budget, in 8-bit units (2/255)
WORKERS = 8

# (label, save kwargs) — candidates are compared in ascending encoded size and
# the first one inside the MAE budget wins.
CANDIDATES = [
    ("q80", dict(format="WEBP", lossless=False, quality=80, alpha_quality=100, exact=True, method=6)),
    ("q90", dict(format="WEBP", lossless=False, quality=90, alpha_quality=100, exact=True, method=6)),
    ("lossless", dict(format="WEBP", lossless=True, quality=100, exact=True, method=6)),
]


def encode(img: Image.Image, kwargs: dict) -> bytes:
    buf = BytesIO()
    # `exact` is not available on very old Pillow builds; encode without it there.
    try:
        img.save(buf, **kwargs)
    except TypeError:
        kw = {k: v for k, v in kwargs.items() if k != "exact"}
        img.save(buf, **kw)
    return buf.getvalue()


def mae_vs(src: Image.Image, webp_bytes: bytes) -> dict:
    """Mean abs error of the WebP decode against the RGBA source.

    Materials use alpha as a separate channel, e.g. gloss. Opaque shaders
    can sample RGB even when texture alpha is zero.
    """
    out = Image.open(BytesIO(webp_bytes)).convert("RGBA")
    if out.size != src.size:
        return {"rgb": 255.0, "a": 255.0}
    diff = ImageChops.difference(src, out)
    rgb_mae = sum(ImageStat.Stat(diff.convert("RGB")).mean) / 3.0
    a_mae = ImageStat.Stat(diff.getchannel("A")).mean[0]
    return {"rgb": round(rgb_mae, 4), "a": round(a_mae, 4)}


def convert_one(png_path: Path) -> dict:
    with Image.open(png_path) as raw:
        rgba = raw.convert("RGBA")
        alpha = rgba.getchannel("A")
        has_alpha = alpha.getextrema()[0] < 255
        src = rgba if has_alpha else rgba.convert("RGB")
        png_bytes = png_path.stat().st_size

        trials = []
        for label, kwargs in CANDIDATES:
            payload = encode(src, kwargs)
            trials.append((len(payload), label, payload))
        trials.sort(key=lambda t: (t[0], t[1]))

        chosen = None
        for size, label, payload in trials:
            mae = mae_vs(rgba, payload)
            if label == "lossless" and Image.open(BytesIO(payload)).convert("RGBA").tobytes() != rgba.tobytes():
                continue
            if mae["rgb"] <= MAE_LIMIT and mae["a"] <= MAE_LIMIT:
                chosen = (label, payload, mae)
                break
        if chosen is None:
            raise RuntimeError(f"{png_path} has no valid WebP variant, check codec support for exact RGB")

    mode = "lossless" if chosen[0] == "lossless" else "lossy"
    quality = {"lossless": 100, "q80": 80, "q90": 90}[chosen[0]]
    return {
        "pngBytes": png_bytes,
        "webpBytes": len(chosen[1]),
        "mode": mode,
        "quality": quality,
        "mae": chosen[2],
        "_payload": chosen[1],
    }


def convert_task(task: tuple[str, str]) -> dict:
    """Pool worker: convert one file and write its webp (bytes deterministic)."""
    png_s, out_s = task
    png = Path(png_s)
    out = Path(out_s)
    rec = convert_one(png)
    out.write_bytes(rec.pop("_payload"))
    rec["file"] = out.name
    return rec


def write_set(name: str, src_dir: Path, out_dir: Path, pattern: str, id_key: str) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    files = sorted(src_dir.glob(pattern), key=lambda p: p.name)
    tasks = [(str(p), str(out_dir / (p.stem + ".webp"))) for p in files]
    with Pool(WORKERS) as pool:
        results = pool.map(convert_task, tasks)  # order = sorted input order

    index = {}
    png_total = 0
    webp_total = 0
    modes: Counter = Counter()
    for png, rec in zip(files, results):
        rec.pop("file")
        rec[id_key] = png.stem  # bgp: sha16; icons: numeric id
        index[png.stem + ".webp"] = rec
        png_total += rec["pngBytes"]
        webp_total += rec["webpBytes"]
        modes[f'{rec["mode"]}-q{rec["quality"]}'] += 1
    (out_dir / "index.json").write_text(
        json.dumps({"schema": "art/textures-webp/1", "source": str(src_dir.name), "maeLimit": MAE_LIMIT, "rgbScope": "all",
                    "files": index}, ensure_ascii=True, indent=1, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    saving = 100.0 * (1 - webp_total / png_total) if png_total else 0.0
    print(f"== {name}: {len(files)} files")
    print(f"   PNG   {png_total:>12,} bytes")
    print(f"   WebP  {webp_total:>12,} bytes")
    print(f"   saved {saving:6.2f}%   modes: {dict(sorted(modes.items()))}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bgp-only", action="store_true", help="Only rebuild material texture variants")
    args = parser.parse_args()
    # sanity: Pillow must be able to write WebP at all
    probe = Image.new("RGBA", (4, 4), (10, 20, 30, 40))
    encode(probe, CANDIDATES[0][1])
    encode(probe, CANDIDATES[-1][1])

    write_set("bgp/textures", BG_IN, BG_OUT, "*.png", "sha")
    if args.bgp_only:
        return
    write_set("icons", ICONS_IN, ICONS_OUT, "*.png", "id")

    # block atlas (single file)
    ATLAS_OUT.mkdir(parents=True, exist_ok=True)
    rec = convert_one(ATLAS_IN)
    payload = rec.pop("_payload")
    (ATLAS_OUT / "block_atlas.webp").write_bytes(payload)
    (ATLAS_OUT / "index.json").write_text(
        json.dumps({"schema": "art/textures-webp/1", "source": "block_atlas.png", "maeLimit": MAE_LIMIT,
                    "files": {"block_atlas.webp": rec}}, ensure_ascii=True, indent=1, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    saving = 100.0 * (1 - rec["webpBytes"] / rec["pngBytes"])
    print("== block_atlas")
    print(f"   PNG   {rec['pngBytes']:>12,} bytes")
    print(f"   WebP  {rec['webpBytes']:>12,} bytes")
    print(f"   saved {saving:6.2f}%   mode: {rec['mode']}-q{rec['quality']}  mae rgb={rec['mae']['rgb']} a={rec['mae']['a']}")

    bg = json.loads((BG_OUT / "index.json").read_text())["files"]
    ic = json.loads((ICONS_OUT / "index.json").read_text())["files"]
    bg_png = sum(r["pngBytes"] for r in bg.values())
    bg_webp = sum(r["webpBytes"] for r in bg.values())
    ic_png = sum(r["pngBytes"] for r in ic.values())
    ic_webp = sum(r["webpBytes"] for r in ic.values())
    all_png = bg_png + ic_png + rec["pngBytes"]
    all_webp = bg_webp + ic_webp + rec["webpBytes"]
    print("\n== TOTAL (bgp + icons + atlas)")
    print(f"   PNG   {all_png:>12,} bytes")
    print(f"   WebP  {all_webp:>12,} bytes")
    print(f"   saved {100.0 * (1 - all_webp / all_png):6.2f}%")


if __name__ == "__main__":
    main()
