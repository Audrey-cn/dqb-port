#!/usr/bin/env python3
"""Stage 4B — 极致资产压缩管线（GLB 内嵌 PNG → WebP / glb.gz / 大 PNG → WebP）。

目标：把 `engine/dist/` 的 437 MiB（du）/ 345 MiB（apparent）压到 ≤190 MiB。
重点吃掉 170.2 MiB 的 GLB 肥肉：`human_c001_e001_e001.glb` 等 73.8% 体积是原始
`image/png` 且无 `EXT_texture_webp`。

写域（强约束）：本脚本**只读** `engine/public/assets/real/`（原版素材），只写
`pipeline/out/web-opt/`（优化缓存）。**绝不覆盖 `pipeline/out/` 任何原始产物**，
不改 `engine/src/`、`engine/dist/`、`engine/public/assets/real/manifest.json`。

压缩策略（§2.9 原数据对齐：本脚本只做容器/编码层变换，不动几何/动画/表数据）：
  * GLB 内嵌 `image/png` → WebP；RGBA 用 lossy q90 + `alpha_quality=100`
    （alpha 通道无损），无 alpha 用 lossy q90。写入标准 `EXT_texture_webp`：
    texture 只留 `extensions.EXT_texture_webp.source`，**不留 core `source` 回退**，
    并把 `EXT_texture_webp` 同时写进 `extensionsUsed` + `extensionsRequired`。
    依据：Khronos `EXT_texture_webp/README.md` —— 无回退时该扩展必须进
    `extensionsRequired`；glTF 2.0 core `texture.schema.json` 的 `source` 非必填。
    three.js r187 `GLTFTextureWebPExtension` 直接用 `extension.source`，
    `decodeModel()`（`engine/src/assets/loaders/model.ts:17`）已支持 1f 8b gzip 魔数。
  * 已是 `.glb.gz` 的条目重打包为同名 gzip（mtime=0，可复现）。
  * 独立大 PNG（title-bg.png 等）→ `.webp`，**改名输出**（`.png` 路径被
    `styles.css` / `ui.json` / manifest 引用，脚本无权改），补丁说明交主会话落盘。

用法（必须用仓内 venv，Pillow 13 内置；`-I -B` 隔离站点包并禁写 .pyc）：
  .venv/bin/python -I -B pipeline/tools/compress_web_assets.py --analyze
  .venv/bin/python -I -B pipeline/tools/compress_web_assets.py --sample
  .venv/bin/python -I -B pipeline/tools/compress_web_assets.py            # 批量
  .venv/bin/python -I -B pipeline/tools/compress_web_assets.py --standalone-png
  .venv/bin/python -I -B pipeline/tools/compress_web_assets.py --audio-profiles

证据等级：本脚本产出的体积/PSNR 为 `A 原数据`（对原件字节实测）；WebP 视觉等价
为 `B 适配`（q90 有损，非原版无损编码）；加载耗时为 `C 未验证`（估）。
"""

from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import os
import shutil
import struct
import sys
import time
from pathlib import Path

# --- 路径（绝对，避免 cwd 依赖）-------------------------------------------------
REPO = Path(__file__).resolve().parents[2]
SRC_REAL = REPO / "engine" / "public" / "assets" / "real"
OUT_ROOT = REPO / "pipeline" / "out" / "web-opt"
OUT_REAL = OUT_ROOT / "real"
OUT_SAMPLES = OUT_ROOT / "samples"
MANIFEST = SRC_REAL / "manifest.json"

# 小样门禁的 3 个代表模型（human=主角蒙皮+多材质，monster=小型怪物，body=部件）
SAMPLE_MODELS = [
    "characters/human_c001_e001_e001.glb",
    "characters/monster_m508_e001.glb.gz",
    "equipment/body_96.glb",
]

GLB_MAGIC = 0x46546C67  # 'glTF'
CHUNK_JSON = 0x4E4F534A  # 'JSON'
CHUNK_BIN = 0x004E4942  # 'BIN\0'

DEFAULT_QUALITY = 90
DEFAULT_ALPHA_QUALITY = 100
DEFAULT_METHOD = 6  # slowest/best WebP entropy search
PSNR_ACCEPT_DB = 30.0  # 质量地板（dB）：q90 不达标自动抬 q95/q98/真无损


# --- GLB 读写 ------------------------------------------------------------------
class GlbError(RuntimeError):
    pass


def parse_glb(blob: bytes) -> tuple[dict, bytes]:
    """返回 (json, bin)。仅支持 glTF 2.0 单 JSON + 单 BIN 布局。"""
    if len(blob) < 12:
        raise GlbError("GLB too short")
    magic, version, length = struct.unpack_from("<III", blob, 0)
    if magic != GLB_MAGIC:
        raise GlbError(f"bad GLB magic 0x{magic:08x}")
    if version != 2:
        raise GlbError(f"unsupported GLB version {version}")
    if length != len(blob):
        raise GlbError(f"GLB length field {length} != actual {len(blob)}")
    off = 12
    js: dict | None = None
    bin_chunk = b""
    while off < len(blob):
        clen, ctype = struct.unpack_from("<II", blob, off)
        off += 8
        data = blob[off : off + clen]
        if len(data) != clen:
            raise GlbError("truncated GLB chunk")
        off += clen
        if ctype == CHUNK_JSON:
            js = json.loads(data.decode("utf-8"))
        elif ctype == CHUNK_BIN:
            bin_chunk = data
        # 其它 chunk 类型按规范忽略
    if js is None:
        raise GlbError("GLB has no JSON chunk")
    return js, bin_chunk


def build_glb(js: dict, bin_chunk: bytes) -> bytes:
    """按 glTF 2.0 §4.4 组装：JSON 用 0x20 补齐 4 字节，BIN 用 0x00 补齐。"""
    js_bytes = json.dumps(js, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    js_pad = (-len(js_bytes)) % 4
    js_bytes += b"\x20" * js_pad
    bin_pad = (-len(bin_chunk)) % 4
    bin_bytes = bin_chunk + b"\x00" * bin_pad
    total = 12 + 8 + len(js_bytes) + (8 + len(bin_bytes) if bin_bytes else 0)
    out = bytearray()
    out += struct.pack("<III", GLB_MAGIC, 2, total)
    out += struct.pack("<II", len(js_bytes), CHUNK_JSON)
    out += js_bytes
    if bin_bytes:
        out += struct.pack("<II", len(bin_bytes), CHUNK_BIN)
        out += bin_bytes
    return bytes(out)


# --- WebP 编码 -----------------------------------------------------------------
def webp_encode(
    png_bytes: bytes,
    quality: int,
    alpha_quality: int,
    method: int,
    lossless: bool = False,
):
    """PNG → WebP。返回 (webp_bytes, metrics)。

    ⚠ Pillow 13.0.0 防呆门（§7.4）：**WebP 编码必须始终传 `exact=True`**。
    不传 `exact=True` 时 Pillow 的 WebP 编码器会静默产出**全透明坏文件**
    （512×1024 RGBA 只剩 6.5 KiB，解码 97.7% 像素为 0,0,0,0）——lossless 与
    lossy 两条路径都会中招。本函数强制 `exact=True` 并在解码回读时断言
    alpha 通道逐字节一致，任何不一致直接抛错，防止把坏贴图批量灌进产物。
    """
    from PIL import Image  # Pillow 13（.venv 内置）

    Image.MAX_IMAGE_PIXELS = None
    with Image.open(io.BytesIO(png_bytes)) as im:
        im.load()
        has_alpha = (
            im.mode in ("RGBA", "LA", "PA")
            or (im.mode == "P" and "transparency" in im.info)
        )
        src_mode = im.mode
        src_size = im.size
        if im.mode == "P":
            im = im.convert("RGBA" if has_alpha else "RGB")
        elif im.mode not in ("RGB", "RGBA"):
            im = im.convert("RGBA" if has_alpha else "RGB")
        buf = io.BytesIO()
        if lossless:
            if not has_alpha:
                im.save(buf, "WEBP", lossless=True, method=method, exact=True)
            else:
                im.save(buf, "WEBP", lossless=True, method=method, exact=True)
        elif has_alpha:
            im.save(
                buf,
                "WEBP",
                quality=quality,
                alpha_quality=alpha_quality,
                method=method,
                exact=True,
            )
        else:
            im.save(buf, "WEBP", quality=quality, method=method, exact=True)
        webp = buf.getvalue()

        # PSNR：C 速度（ImageChops.difference + ImageStat），不再逐像素 Python 循环
        from PIL import ImageChops, ImageStat  # noqa: F401

        with Image.open(io.BytesIO(webp)) as rec:
            rec.load()
            rec = rec.convert(im.mode)
            a_im = im.convert("RGBA")
            b_im = rec.convert("RGBA")
            # alpha 必须逐字节一致（exact=True 的语义）—— Pillow 13 WebP 编码器
            # 不传 exact=True 会静默产出全透明坏文件，这里做硬门禁
            alpha_exact = (
                ImageChops.difference(
                    a_im.getchannel("A"), b_im.getchannel("A")
                ).getbbox()
                is None
            )
            if not alpha_exact:
                raise GlbError("WebP alpha channel mutated — Pillow encoded a bad texture")
            # RGB 误差只算 alpha > 0 的可见像素，避免透明区主导 PSNR
            rgb_diff = ImageChops.difference(a_im.convert("RGB"), b_im.convert("RGB"))
            mask = a_im.getchannel("A").point(lambda v: 255 if v > 0 else 0)
            stat = ImageStat.Stat(rgb_diff, mask)
            mse_rgb = sum(v * v for v in stat.rms) / 3.0
            psnr = 99.0 if mse_rgb <= 1e-9 else 10.0 * math.log10(255.0 * 255.0 / mse_rgb)

    metrics = {
        "src_mode": src_mode,
        "width": src_size[0],
        "height": src_size[1],
        "has_alpha": has_alpha,
        "png_bytes": len(png_bytes),
        "webp_bytes": len(webp),
        "psnr_db": round(psnr, 2),
        "alpha_exact": alpha_exact,
        "mode": "lossless" if lossless else f"q{quality}+aq{alpha_quality}",
        "chosen_quality": 100 if lossless else quality,
    }
    return webp, metrics


# --- GLB 内嵌贴图重写 ----------------------------------------------------------
QUALITY_LADDER = (90, 95, 98)  # 依次抬高，直到 PSNR 达标；仍不达标则用真无损


def webp_encode_adaptive(png_bytes, quality, alpha_quality, method, lossless, psnr_target):
    """带质量地板的 WebP 编码：q90 不达标就抬到 q95/q98，最后退真无损。

    返回 (webp_bytes, metrics)。`chosen_quality` 100 表示真无损。
    """
    # 阶梯：q90 → q95 → q98 → 真无损（None）。q98 仍不达标的贴图（如
    # c001_h001/c002_h001 头发噪声图，q98 只有 19.5 dB）必须退真无损，
    # 否则等于把糊图发出去 —— 这是质量地板的意义。
    ladder = [None] if lossless else [q for q in QUALITY_LADDER if q >= quality] + [None]
    smallest = None   # 体积最小（用于统计）
    best_psnr = None  # PSNR 最高（阶梯全不达标时兜底，别把最糊的一版发出去）
    for q in ladder:
        webp, metrics = webp_encode(png_bytes, q if q is not None else quality,
                                    alpha_quality, method, lossless=(q is None))
        if smallest is None or metrics["webp_bytes"] < smallest[1]["webp_bytes"]:
            smallest = (webp, metrics)
        if best_psnr is None or metrics["psnr_db"] > best_psnr[1]["psnr_db"]:
            best_psnr = (webp, metrics)
        if metrics["psnr_db"] >= psnr_target:
            return webp, metrics
    assert best_psnr is not None
    best_psnr[1]["below_psnr_target"] = True
    return best_psnr


def compress_glb(
    glb_in: bytes,
    quality: int = DEFAULT_QUALITY,
    alpha_quality: int = DEFAULT_ALPHA_QUALITY,
    method: int = DEFAULT_METHOD,
    lossless: bool = False,
    args_psnr_target: float = PSNR_ACCEPT_DB,
) -> tuple[bytes, dict]:
    """把 GLB 内嵌 PNG 换成 WebP（EXT_texture_webp），重建 BIN 块。"""
    js, bin_chunk = parse_glb(glb_in)
    images = js.get("images") or []
    buffer_views = js.get("bufferViews") or []
    buffers = js.get("buffers") or []

    # 只处理 bufferView 引用的 image/png；外部 uri / 非 PNG 保持不动
    repl: dict[int, bytes] = {}  # bufferView index -> new bytes
    per_image: list[dict] = []
    for idx, img in enumerate(images):
        mime = (img.get("mimeType") or "").lower()
        bv_index = img.get("bufferView")
        if bv_index is None:
            per_image.append({"index": idx, "skipped": "no-bufferView (uri image)"})
            continue
        if mime not in ("image/png", ""):
            per_image.append({"index": idx, "skipped": f"mimeType {mime or '(none)'}"})
            continue
        bv = buffer_views[bv_index]
        off = bv.get("byteOffset", 0)
        raw = bin_chunk[off : off + bv["byteLength"]]
        if raw[:8] != b"\x89PNG\r\n\x1a\n":
            per_image.append({"index": idx, "skipped": "not a PNG signature"})
            continue
        webp, metrics = webp_encode_adaptive(
            raw, quality, alpha_quality, method, lossless, args_psnr_target
        )
        repl[bv_index] = webp
        per_image.append({"index": idx, "bufferView": bv_index, **metrics})

    if not repl:
        return glb_in, {"changed": False, "images": per_image}

    # 重建 BIN：按 bufferView 原顺序重排，4 字节对齐；只有被替换的 view 换内容
    new_bin = bytearray()
    new_views: list[dict] = []
    for i, bv in enumerate(buffer_views):
        pad = (-len(new_bin)) % 4
        new_bin += b"\x00" * pad
        if i in repl:
            data = repl[i]
        else:
            off = bv.get("byteOffset", 0)
            data = bin_chunk[off : off + bv["byteLength"]]
        new_bv = dict(bv)
        new_bv["byteOffset"] = len(new_bin)
        new_bv["byteLength"] = len(data)
        new_bin += data
        new_views.append(new_bv)
    # 末尾再对齐一次
    new_bin += b"\x00" * ((-len(new_bin)) % 4)

    js["bufferViews"] = new_views
    if buffers:
        buffers[0] = dict(buffers[0], byteLength=len(new_bin))
        js["buffers"] = buffers

    # 图片索引不变，只换 mimeType；贴图改走 EXT_texture_webp（不设 core source 回退）
    for idx, img in enumerate(images):
        if idx in {m["index"] for m in per_image if m.get("webp_bytes")}:
            img["mimeType"] = "image/webp"
    textures = js.get("textures") or []
    for tex in textures:
        src = tex.get("source")
        if src is None:
            continue
        if any(m["index"] == src and m.get("webp_bytes") for m in per_image):
            ext = dict(tex.get("extensions") or {})
            ext["EXT_texture_webp"] = {"source": src}
            tex["extensions"] = ext
            # 回退图已删除：按扩展规范，core source 不再指向 PNG
            tex.pop("source", None)

    used = set(js.get("extensionsUsed") or [])
    required = set(js.get("extensionsRequired") or [])
    if textures and any("extensions" in t and "EXT_texture_webp" in (t.get("extensions") or {}) for t in textures):
        used.add("EXT_texture_webp")
        required.add("EXT_texture_webp")
    if used:
        js["extensionsUsed"] = sorted(used)
    if required:
        js["extensionsRequired"] = sorted(required)

    out = build_glb(js, bytes(new_bin))
    before_png = sum(m.get("png_bytes", 0) for m in per_image)
    after_webp = sum(m.get("webp_bytes", 0) for m in per_image)
    return out, {
        "changed": True,
        "images": per_image,
        "in_bytes": len(glb_in),
        "out_bytes": len(out),
        "png_bytes_total": before_png,
        "webp_bytes_total": after_webp,
        "min_psnr_db": min((m["psnr_db"] for m in per_image if "psnr_db" in m), default=None),
    }


# --- 批量 / 小样 ---------------------------------------------------------------
def iter_model_files() -> list[Path]:
    """manifest 里 kind=model 的实体文件（`.glb` / `.glb.gz`），按路径排序。"""
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    out: list[Path] = []
    for e in manifest:
        if e.get("kind") != "model":
            continue
        p = SRC_REAL / Path(e["path"]).relative_to("real")
        if p.is_file():
            out.append(p)
    return sorted(out)


def load_glb(path: Path) -> bytes:
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    return raw


def write_out(src: Path, payload: bytes, gzipped: bool) -> Path:
    rel = src.relative_to(SRC_REAL)
    dst = OUT_REAL / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    if gzipped:
        # mtime=0 → 可复现；level 9：WebP 后收益小但仍是 gzip 语义
        payload = gzip.compress(payload, compresslevel=9, mtime=0)
    dst.write_bytes(payload)
    return dst


def process_file(path: Path, args) -> dict:
    glb = load_glb(path)
    out, info = compress_glb(glb, args.quality, args.alpha_quality, args.method, args.lossless, args.psnr_target)
    gzipped = path.suffix == ".gz"
    if info["changed"]:
        dst = write_out(path, out, gzipped)
    else:
        # 无内嵌 PNG：仍重打包，保证 web-opt 目录可整树替换
        dst = write_out(path, out, gzipped)
    info.update(
        {
            "src": str(path.relative_to(REPO)),
            "dst": str(dst.relative_to(REPO)),
            "gzipped": gzipped,
            "src_file_bytes": path.stat().st_size,
            "dst_file_bytes": dst.stat().st_size,
        }
    )
    return info


def cmd_analyze(args) -> int:
    files = iter_model_files()
    rows = []
    agg = {"png": 0, "webp": 0, "in": 0, "out": 0, "files": 0}
    for p in files:
        glb = load_glb(p)
        try:
            js, bin_chunk = parse_glb(glb)
        except GlbError as exc:
            rows.append({"src": str(p.relative_to(REPO)), "error": str(exc)})
            continue
        png_total = 0
        n_img = 0
        for img in js.get("images") or []:
            bv_i = img.get("bufferView")
            if bv_i is None:
                continue
            bv = js["bufferViews"][bv_i]
            raw = bin_chunk[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
            if raw[:8] == b"\x89PNG\r\n\x1a\n":
                png_total += len(raw)
                n_img += 1
        row = {
            "src": str(p.relative_to(REPO)),
            "file_bytes": p.stat().st_size,
            "gltf_bytes": len(glb),
            "embedded_png_bytes": png_total,
            "png_images": n_img,
            "png_ratio": round(png_total / max(len(glb), 1), 4),
        }
        rows.append(row)
        agg["png"] += png_total
        agg["in"] += len(glb)
        agg["files"] += 1
    rows.sort(key=lambda r: -r.get("embedded_png_bytes", 0))
    print(json.dumps({"aggregate": agg, "top": rows[:40]}, ensure_ascii=False, indent=2))
    print(
        f"\n# {agg['files']} models, glTF bytes {agg['in']/1024/1024:.2f} MiB, "
        f"embedded PNG {agg['png']/1024/1024:.2f} MiB "
        f"({agg['png']/max(agg['in'],1)*100:.1f}%)",
        file=sys.stderr,
    )
    return 0


def cmd_sample(args) -> int:
    OUT_SAMPLES.mkdir(parents=True, exist_ok=True)
    results = []
    ok = True
    for rel in SAMPLE_MODELS:
        src = SRC_REAL / rel
        if not src.is_file():
            results.append({"src": rel, "error": "missing"})
            ok = False
            continue
        t0 = time.time()
        info = process_file(src, args)
        info["elapsed_s"] = round(time.time() - t0, 3)
        results.append(info)
        if info.get("min_psnr_db") is not None and info["min_psnr_db"] < PSNR_ACCEPT_DB:
            ok = False
        # 小样另存一份到 samples/（同文件名，harness 直接喂 GLTFLoader）
        s_dst = OUT_SAMPLES / Path(info["dst"]).name
        s_dst.write_bytes((REPO / info["dst"]).read_bytes())
        info["sample_path"] = str(s_dst.relative_to(REPO))
    receipt = {
        "run": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "tool": "pipeline/tools/compress_web_assets.py --sample",
        "quality": args.quality,
        "alpha_quality": args.alpha_quality,
        "method": args.method,
        "lossless": args.lossless,
        "psnr_target": args.psnr_target,
        "psnr_accept_db": PSNR_ACCEPT_DB,
        "samples": results,
        "structural_gate": "PENDING_BROWSER_GATE",
    }
    (OUT_SAMPLES / "gate-python.json").write_text(
        json.dumps(receipt, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(receipt, ensure_ascii=False, indent=2))
    return 0 if ok else 2


def cmd_batch(args) -> int:
    # 小样门禁必须先过
    gate = OUT_SAMPLES / "gate-python.json"
    browser = OUT_SAMPLES / "gate-browser.json"
    if not gate.is_file():
        print("BLOCKED: 先跑 --sample（pipeline/out/web-opt/samples/gate-python.json 缺失）", file=sys.stderr)
        return 3
    if not browser.is_file():
        print("BLOCKED: 先跑 pipeline/tools/webopt_gate.mjs（gate-browser.json 缺失）", file=sys.stderr)
        return 3
    bj = json.loads(browser.read_text(encoding="utf-8"))
    if not bj.get("passed"):
        print("BLOCKED: 浏览器小样门禁未通过，禁止批量", file=sys.stderr)
        return 3

    files = iter_model_files()
    t0 = time.time()
    rows = []
    for i, p in enumerate(files, 1):
        rows.append(process_file(p, args))
        if i % 50 == 0:
            print(f"  ... {i}/{len(files)}", file=sys.stderr)
    elapsed = round(time.time() - t0, 1)
    src_total = sum(r["src_file_bytes"] for r in rows)
    dst_total = sum(r["dst_file_bytes"] for r in rows)
    summary = {
        "run": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "tool": "pipeline/tools/compress_web_assets.py",
        "quality": args.quality,
        "alpha_quality": args.alpha_quality,
        "method": args.method,
        "elapsed_s": elapsed,
        "files": len(rows),
        "src_bytes": src_total,
        "dst_bytes": dst_total,
        "saved_bytes": src_total - dst_total,
        "saved_pct": round((src_total - dst_total) / max(src_total, 1) * 100, 2),
        "rows": rows,
    }
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    (OUT_ROOT / "batch-report.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        f"batch: {len(rows)} files  {src_total/1024/1024:.2f} → {dst_total/1024/1024:.2f} MiB "
        f"(-{summary['saved_pct']}%)  in {elapsed}s"
    )
    print(f"report: {OUT_ROOT / 'batch-report.json'}")
    return 0


def cmd_standalone_png(args) -> int:
    """独立大 PNG → WebP（改名输出，路径补丁交主会话）。"""
    # 只处理 manifest 列出的 PNG：public/assets/real/ 里还有 289 张 bgp/textures/*.png
    # 等**未出包遗留件**（vite.config.ts 的 ship-only-curated-real-assets 会按 manifest
    # 修剪 dist），扫全目录会把收益算大。
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    manifest_png = {
        (SRC_REAL / Path(e["path"]).relative_to("real"))
        for e in manifest
        if e.get("kind") == "texture" and e["path"].endswith(".png")
    }
    # 防呆门（§2.9 原数据对齐）：跳过「已由上游产出 lossless WebP」的 PNG 源。
    # 例：`block_atlas` 的 manifest 条目是 `real/blocks/atlas.webp`（W16 lossless，
    # meta.lossless=true, mae:0），源 `blocks/atlas.png` 不在 manifest 里；
    # 若把它的 q90 有损重编码件 rsync 上去，会**静默破坏 mae:0 不变量**（方块贴图接缝）。
    protected_webp = {
        Path((e.get("meta") or {}).get("enginePath", "")).name
        for e in manifest
        if (e.get("meta") or {}).get("lossless") is True
    }
    protected_webp.discard("")
    rows = []
    skipped_protected = []
    for p in sorted(manifest_png):
        if not p.is_file():
            continue
        if p.name in protected_webp or p.with_suffix(".webp").name in protected_webp:
            skipped_protected.append(str(p.relative_to(REPO)))
            continue
        size = p.stat().st_size
        if size < 16 * 1024:  # <16 KiB 的小图不值得动，避免 UI 精灵补丁爆炸
            continue
        webp, metrics = webp_encode_adaptive(p.read_bytes(), args.quality, args.alpha_quality, args.method, args.lossless, args.psnr_target)
        rel = p.relative_to(SRC_REAL)
        dst = OUT_REAL / rel.with_suffix(".webp")
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(webp)
        rows.append(
            {
                "src": str(p.relative_to(REPO)),
                "src_bytes": size,
                "dst": str(dst.relative_to(REPO)),
                "dst_bytes": len(webp),
                **metrics,
            }
        )
    rows.sort(key=lambda r: -r["src_bytes"])
    report = {
        "run": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "tool": "compress_web_assets.py --standalone-png",
        "min_size_bytes": 16 * 1024,
        "scope": "manifest 内 kind=texture 的 .png（已排除 public/assets/real 遗留件）",
        "skipped_protected_lossless_sources": skipped_protected,
        "files": rows,
        "src_total": sum(r["src_bytes"] for r in rows),
        "dst_total": sum(r["dst_bytes"] for r in rows),
        "note": "输出为 .webp（同名换扩展名），引用处需主会话改；未改 manifest / styles.css / ui.json",
    }
    (OUT_ROOT / "standalone-png-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps({k: v for k, v in report.items() if k != "files"}, ensure_ascii=False, indent=2))
    for r in rows[:12]:
        print(f"  {r['src_bytes']/1024:8.1f} KiB → {r['dst_bytes']/1024:7.1f} KiB  psnr {r['psnr_db']:5.1f}dB  {r['src']}")
    return 0


def cmd_audio_profiles(args) -> int:
    """双轨音频（.opus 主 + .m4a 镜像）体积测算：opus-only / dual。不重编 HCA/音频。"""
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    opus = [e for e in manifest if e.get("kind") == "audio" and e["path"].endswith(".opus")]
    m4a = [e for e in manifest if e.get("kind") == "audio" and e["path"].endswith(".m4a")]
    opus_b = sum(e["bytes"] for e in opus)
    m4a_b = sum(e["bytes"] for e in m4a)
    report = {
        "run": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "tool": "compress_web_assets.py --audio-profiles",
        "constraint": "严禁重编码 HCA / 音频；只做构建参数口径（DQB_AUDIO_PROFILE）",
        "entries": {"opus": len(opus), "m4a": len(m4a)},
        "bytes": {"opus": opus_b, "m4a": m4a_b, "dual": opus_b + m4a_b},
        "profiles": {
            "dual": {
                "desc": "默认兼容全量：.opus + .m4a 镜像都出包",
                "dist_bytes": opus_b + m4a_b,
                "saved_bytes_vs_dual": 0,
            },
            "opus-only": {
                "desc": "桌面/安卓现代浏览器（Edge 159 / Chrome / Firefox / Safari 17+）原生支持 Opus in Ogg；只出 .opus",
                "dist_bytes": opus_b,
                "saved_bytes_vs_dual": m4a_b,
                "saved_pct_vs_dual": round(m4a_b / max(opus_b + m4a_b, 1) * 100, 2),
            },
        },
        "note": (
            "切换点：engine/scripts/sync-real-assets.mjs 与 manifest 生成处按 DQB_AUDIO_PROFILE "
            "过滤 `meta.mirror === true` 的 m4a 条目；本脚本不改这些文件，补丁说明见 docs/13。"
        ),
    }
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    (OUT_ROOT / "audio-profiles.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--analyze", action="store_true", help="只盘点 GLB 内嵌 PNG 占比，不写文件")
    ap.add_argument("--sample", action="store_true", help="3 个代表模型小样门禁（写 samples/）")
    ap.add_argument("--standalone-png", action="store_true", help="独立大 PNG → WebP")
    ap.add_argument("--audio-profiles", action="store_true", help="音频 dual/opus-only 体积测算")
    ap.add_argument("--quality", type=int, default=DEFAULT_QUALITY)
    ap.add_argument("--alpha-quality", type=int, default=DEFAULT_ALPHA_QUALITY)
    ap.add_argument("--method", type=int, default=DEFAULT_METHOD)
    ap.add_argument("--psnr-target", type=float, default=PSNR_ACCEPT_DB,
                    help="质量地板（dB）：q90 不达标自动抬 q95/q98/无损，默认 %.1f" % PSNR_ACCEPT_DB)
    ap.add_argument("--lossless", action="store_true",
                    help="RGBA 用真无损 WebP（lossless+exact），体积只省约 25%%；默认 q90+aq100 省约 80%%")
    args = ap.parse_args()

    if not SRC_REAL.is_dir():
        print(f"missing source {SRC_REAL}", file=sys.stderr)
        return 1
    if args.analyze:
        return cmd_analyze(args)
    if args.sample:
        return cmd_sample(args)
    if args.standalone_png:
        return cmd_standalone_png(args)
    if args.audio_profiles:
        return cmd_audio_profiles(args)
    return cmd_batch(args)


if __name__ == "__main__":
    raise SystemExit(main())
