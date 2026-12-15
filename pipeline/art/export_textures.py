#!/usr/bin/env python3
"""Export every Texture2D of the 9 UnityFS bundles to PNG, plus an index.

Output (staged, then swapped in atomically):
  pipeline/out/art/textures/<container path without Assets/Game/Bundles/>.png   addressable textures
  pipeline/out/art/textures/_orphan/<bundle8>/<pathid>.png                      textures without container path
  pipeline/out/art/textures/_index.json

Unity UVs have their origin bottom-left; the PNGs are written top-row-first (UnityPy flips on
decode), so glTF UV = (u, 1 - v). Alpha8 and RHalf textures are written as 8-bit grayscale PNGs.

usage: python3 -I pipeline/art/export_textures.py [--bundles f3e97caa,...] [--only <container substring>]
"""
import io
import os
import struct
import sys
import time
from collections import Counter

import texture2ddecoder
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

try:
    from UnityPy.enums import TextureFormat
except Exception:  # noqa: BLE001 - pragma: no cover
    TextureFormat = None

CONTAINER_ROOTS = ("Assets/Game/Bundles/", "Assets/")
CRUNCH = {"DXT1Crunched", "DXT5Crunched", "ETC_RGB4Crunched", "ETC2_RGBA8Crunched", "ASTC_RGB_4x4Crunched", "ASTC_RGBA_4x4Crunched"}
FILTER_MODES = {0: "Point", 1: "Bilinear", 2: "Trilinear"}
WRAP_MODES = {0: "Repeat", 1: "Clamp", 2: "Mirror", 3: "MirrorOnce"}
COLOR_SPACES = {0: "Linear", 1: "Gamma"}  # serialized m_ColorSpace: 1 = sRGB, 0 = linear (checked: UI/diffuse = 1, normal/mask = 0)


def format_name(fmt_id: int) -> str:
    if TextureFormat is not None:
        try:
            return TextureFormat(fmt_id).name
        except ValueError:
            pass
    return "Unknown(%d)" % fmt_id


def padded(w: int, h: int, bw: int, bh: int):
    return ((w + bw - 1) // bw) * bw, ((h + bh - 1) // bh) * bh


def half_to_8bit(data: bytes, w: int, h: int, comps: int) -> Image.Image:
    """Independent decoder for half-float textures (fallback for UnityPy's RHalf/RGHalf/... path)."""
    vals = struct.unpack("<%de" % (w * h * comps), data[: w * h * comps * 2])
    if comps == 1:
        return Image.frombytes("L", (w, h), bytes(max(0, min(255, int(v * 256))) for v in vals))
    chans = [bytes(max(0, min(255, int(vals[i + c] * 256))) for i in range(0, len(vals), comps)) for c in range(comps)]
    mode = {2: "LA", 3: "RGB", 4: "RGBA"}[comps]
    return Image.merge(mode, [Image.frombytes("L", (w, h), c) for c in chans])


def fallback_decode(tex, fmt: str, w: int, h: int):
    """Second decoder chain, used only when UnityPy's own decode fails: raw data -> crunch unpack -> block decoder."""
    data = bytes(tex.get_image_data())
    if "Crunched" in fmt:
        try:
            data = texture2ddecoder.unpack_unity_crunch(data)
        except Exception:  # noqa: BLE001 - older crunch container
            data = texture2ddecoder.unpack_crunch(data)
    if fmt in ("DXT1", "DXT1Crunched"):
        pw, ph = padded(w, h, 4, 4)
        return Image.frombytes("RGBA", (w, h), texture2ddecoder.decode_bc1(data, pw, ph)[: w * h * 4], "raw", "BGRA")
    if fmt in ("DXT5", "DXT5Crunched"):
        pw, ph = padded(w, h, 4, 4)
        return Image.frombytes("RGBA", (w, h), texture2ddecoder.decode_bc3(data, pw, ph)[: w * h * 4], "raw", "BGRA")
    if fmt == "PVRTC_RGBA4":
        pw, ph = padded(w, h, 4, 4)
        return Image.frombytes("RGBA", (w, h), texture2ddecoder.decode_pvrtc(data, pw, ph, False), "raw", "BGRA")
    if fmt == "PVRTC_RGBA2":
        pw, ph = padded(w, h, 8, 4)
        return Image.frombytes("RGBA", (w, h), texture2ddecoder.decode_pvrtc(data, pw, ph, True), "raw", "BGRA")
    if fmt in ("Alpha8", "R8", "R16", "RHalf"):
        return half_to_8bit(data, w, h, 1) if fmt == "RHalf" else Image.frombytes("L", (w, h), data[: w * h])
    if fmt == "RGBA32":
        return Image.frombytes("RGBA", (w, h), data[: w * h * 4])
    if fmt == "RGB24":
        return Image.frombytes("RGB", (w, h), data[: w * h * 3])
    if fmt == "RGBA4444":
        px = struct.unpack("<%dH" % (w * h), data[: w * h * 2])
        rgb = bytearray(w * h * 4)
        for i, p in enumerate(px):
            rgb[i * 4] = (p & 15) * 17
            rgb[i * 4 + 1] = ((p >> 4) & 15) * 17
            rgb[i * 4 + 2] = ((p >> 8) & 15) * 17
            rgb[i * 4 + 3] = ((p >> 12) & 15) * 17
        return Image.frombytes("RGBA", (w, h), bytes(rgb))
    raise ValueError("no fallback decoder for %s" % fmt)


def decode(tex, fmt: str):
    """-> (PIL image ready for PNG, decoder name)."""
    try:
        return tex.image, "unitypy"
    except Exception:  # noqa: BLE001 - fall through to the second chain, reason is re-raised there
        pass
    img = fallback_decode(tex, fmt, int(tex.m_Width), int(tex.m_Height))
    if img.mode == "A":  # Alpha8: Pillow cannot write mode A; keep the channel as 8-bit gray
        img = img.convert("L")
    return img.transpose(Image.Transpose.FLIP_TOP_BOTTOM), "fallback"


def png_bytes(img: Image.Image):
    buf = io.BytesIO()
    img.save(buf, format="PNG", compress_level=6)
    return buf.getvalue()


def main():
    args = sys.argv[1:]
    only = args[args.index("--only") + 1] if "--only" in args else None
    wanted = args[args.index("--bundles") + 1].split(",") if "--bundles" in args else list(unity.BUNDLE_ORDER)
    t0 = time.time()
    game.require_game()
    index = []
    per_format = {}
    decoders = Counter()
    bundles = []
    with unity.Staging("textures") as out:
        for prefix in wanted:
            env = unity.load_bundle(prefix)
            name = env.dqb_bundle
            paths = unity.container_paths(env)
            objs = unity.typed_objects(env, "Texture2D", key=lambda o: (o.assets_file.name, o.path_id))
            if only:
                objs = [o for o in objs if any(only in p for p in paths.get(o.path_id, []))]
            used = {}
            bundles.append({"id": prefix, "file": name, "textures": len(objs)})
            for obj in objs:
                tex = obj.read()
                fmt_id = int(tex.m_TextureFormat)
                fmt = format_name(fmt_id)
                stat = per_format.setdefault(fmt, {"format_id": fmt_id, "ok": 0, "empty": 0, "failed": 0})
                w, h = int(tex.m_Width), int(tex.m_Height)
                conts = paths.get(obj.path_id, [])
                cont = conts[0] if conts else None
                if cont:
                    rel = cont
                    for root in CONTAINER_ROOTS:
                        if rel.startswith(root):
                            rel = rel[len(root):]
                            break
                    rel = os.path.splitext(rel)[0] + ".png"
                    rel = rel.replace("\\", "/")
                    n = used.get(rel, 0) + 1
                    used[rel] = n
                    if n > 1:  # two container paths that differ only by extension
                        rel = os.path.splitext(rel)[0] + "~%d.png" % n
                elif len(env.assets) == 1:
                    rel = "_orphan/%s/%d.png" % (prefix, obj.path_id)
                else:
                    # Several serialized files share one bundle, so a path_id alone is ambiguous.
                    rel = "_orphan/%s/%s/%d.png" % (prefix, obj.assets_file.name, obj.path_id)
                settings = tex.m_TextureSettings
                entry = {
                    "path": "art/textures/" + rel,
                    "container": cont,
                    "bundle": name,
                    "bundle_id": prefix,
                    "serialized_file": obj.assets_file.name,
                    "path_id": obj.path_id,
                    "name": tex.m_Name,
                    "width": w,
                    "height": h,
                    "format": fmt,
                    "format_id": fmt_id,
                    "mip_count": tex.m_MipCount,
                    "color_space": COLOR_SPACES.get(tex.m_ColorSpace, str(tex.m_ColorSpace)) if tex.m_ColorSpace is not None else None,
                    "filter_mode": FILTER_MODES.get(settings.m_FilterMode, str(settings.m_FilterMode)),
                    "aniso": settings.m_Aniso,
                    "wrap_u": WRAP_MODES.get(settings.m_WrapU, str(settings.m_WrapU)) if settings.m_WrapU is not None else WRAP_MODES.get(settings.m_WrapMode, str(settings.m_WrapMode)),
                    "wrap_v": WRAP_MODES.get(settings.m_WrapV, str(settings.m_WrapV)) if settings.m_WrapV is not None else WRAP_MODES.get(settings.m_WrapMode, str(settings.m_WrapMode)),
                    "source_bytes": int(tex.m_CompleteImageSize),
                    "status": "ok",
                }
                if w == 0 or h == 0:
                    # Dynamic font atlases: 0x0 placeholders that the game fills at runtime from a .ttf.
                    # There is no pixel data in the build, so this is "nothing to export", not a decode failure.
                    entry.update({"status": "empty", "reason": "zero extent (%dx%d), %d source bytes - runtime-generated font atlas" % (w, h, int(tex.m_CompleteImageSize))})
                    stat["empty"] += 1
                    index.append(entry)
                    continue
                try:
                    img, dec = decode(tex, fmt)
                    if fmt == "Alpha8":
                        # UnityPy yields an RGBA image with the single channel in A and black RGB.
                        # Keep the channel as 8-bit gray: 1/4 of the bytes, same data for SDF/mask use.
                        img = img.getchannel("A") if img.mode in ("RGBA", "LA") else img
                    if img.mode == "A":  # Pillow cannot write mode A
                        img = img.convert("L")
                    data = png_bytes(img)
                    unity.write_bytes(out.path(rel), data)
                    entry.update({"status": "ok", "decoder": dec, "png_mode": img.mode, "bytes": len(data)})
                    stat["ok"] += 1
                    decoders[dec] += 1
                except Exception as e:  # noqa: BLE001 - every failure is recorded, never skipped silently
                    entry.update({"status": "failed", "error": "%s: %s" % (type(e).__name__, str(e)[:300])})
                    stat["failed"] += 1
                index.append(entry)
            print("  %s %s: %d textures" % (prefix, name, len(objs)), flush=True)
        by_name = {}
        for e in index:
            by_name.setdefault(e["name"], []).append(e["path"])
        summary = {
            "total": len(index),
            "ok": sum(1 for e in index if e["status"] == "ok"),
            "empty": sum(1 for e in index if e["status"] == "empty"),
            "failed": sum(1 for e in index if e["status"] == "failed"),
            "orphan": sum(1 for e in index if e["container"] is None),
            "bytes": sum(e.get("bytes", 0) for e in index),
        }
        paths_seen = Counter(e["path"] for e in index if e["status"] == "ok")
        dup = [p for p, n in paths_seen.items() if n > 1]
        if dup:
            raise SystemExit("output path collision (bug): %s" % dup[:5])
        unity.write_json(out.path("_index.json"), {
            "schema": "art/textures-index/1",
            "coordinate_note": "Unity UV origin is bottom-left; PNGs are top-row-first, so glTF UV = (u, 1 - v). Alpha8 and RHalf textures are 8-bit grayscale PNGs.",
            "summary": summary,
            "per_format": {k: per_format[k] for k in sorted(per_format)},
            "decoders": {k: decoders[k] for k in sorted(decoders)},
            "bundles": bundles,
            "textures": index,
            "by_name": {k: by_name[k] for k in sorted(by_name)},
        })
    print("textures: %d total, %d ok, %d empty, %d failed, %d orphan, %.1f MB, %.1fs" % (
        summary["total"], summary["ok"], summary["empty"], summary["failed"], summary["orphan"], summary["bytes"] / 1e6, time.time() - t0))
    for fmt in sorted(per_format):
        print("  %-16s id=%-3d ok=%-5d empty=%-3d failed=%d" % (fmt, per_format[fmt]["format_id"], per_format[fmt]["ok"], per_format[fmt]["empty"], per_format[fmt]["failed"]))
    for e in index:
        if e["status"] != "ok":
            print("  %-6s %s %r %s: %s" % (e["status"].upper(), e["bundle_id"], e["name"], e["container"], e.get("error") or e.get("reason")))


if __name__ == "__main__":
    main()
