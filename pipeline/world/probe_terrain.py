#!/usr/bin/env python3
"""Probe Biomemap/stage1..5.bytes: is the island terrain stored here?

Layout guess: 2 bytes (96, 96) then 96*96 little-endian u16 cells.
Test: low byte = terrain/biome type, high byte = flags.

usage: .venv/bin/python -I pipeline/world/probe_terrain.py [--ascii] [--png]
"""
from __future__ import annotations

import collections
import os
import struct
import sys
import zlib

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

BIOMEPATH = "Assets/Game/Bundles/Biomemap/"
OUT = os.path.join(game.OUT_DIR, "world")


def load_biomemaps():
    env = game.load("396f9d393281a1e25a506f3ac77dc955.bundle")
    maps = {}
    for path, obj in game.assets(env):
        if not path.startswith(BIOMEPATH):
            continue
        if obj.type.name != "TextAsset":
            continue
        name = path.split("/")[-1].replace(".bytes", "")
        raw = obj.read()
        data = raw.m_Script.encode("utf-8", "surrogateescape") if isinstance(raw.m_Script, str) else raw.m_Script
        maps[name] = bytes(data)
    return maps


def write_png(path, rows_rgb, w, h):
    """Minimal PNG writer (RGB8). rows_rgb: list of rows, each row = list of (r,g,b)."""
    def chunk(tag, payload):
        c = struct.pack(">I", len(payload)) + tag + payload
        return c + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
    raw = bytearray()
    for y in range(h):
        raw += b"\x00"
        for x in range(w):
            raw += bytes(rows_rgb[y][x])
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def main():
    args = sys.argv[1:]
    maps = load_biomemaps()
    print("loaded %d biomemaps: %s" % (len(maps), sorted(maps)))
    palette = {}
    import colorsys
    for name in sorted(maps):
        raw = maps[name]
        w, h = raw[0], raw[1]
        cells = [int.from_bytes(raw[2 + 2 * i:4 + 2 * i], "little") for i in range(w * h)]
        lows = collections.Counter(v & 0xFF for v in cells)
        highs = collections.Counter(v >> 8 for v in cells)
        print("=" * 90)
        print("%s  %d bytes  %dx%d  distinct=%d" % (name, len(raw), w, h, len(set(cells))))
        print("  raw distinct u16 (top 15): %s" % collections.Counter(cells).most_common(15))
        print("  low byte (top 15): %s" % lows.most_common(15))
        print("  high byte: %s" % highs.most_common(15))
        # low-byte ASCII art
        if "--ascii" in args:
            keys = {v: chr(ord("a") + i) if i < 26 else chr(ord("A") + i - 26)
                    for i, v in enumerate(sorted(lows))}
            print("  legend: %s" % {keys[v]: v for v in sorted(keys)})
            for y in range(h):
                print("   " + "".join(keys[cells[x + y * w] & 0xFF] for x in range(w)))
        if "--png" in args:
            os.makedirs(OUT, exist_ok=True)
            # colour by low byte; brightness by high byte
            for i, v in enumerate(sorted(lows)):
                if v not in palette:
                    hue = (i * 0.6180339887) % 1.0
                    r, g, b = colorsys.hsv_to_rgb(hue, 0.75, 0.9)
                    palette[v] = (int(r * 255), int(g * 255), int(b * 255))
            rows = []
            for y in range(h):
                row = []
                for x in range(w):
                    v = cells[x + y * w]
                    r, g, b = palette[v & 0xFF]
                    f = 0.5 + 0.5 * min(1.0, (v >> 8) / 8.0)
                    row.append((int(r * f), int(g * f), int(b * f)))
                rows.append(row)
            write_png(os.path.join(OUT, "biomemap_%s.png" % name), rows, w, h)
            print("  wrote biomemap_%s.png" % name)


if __name__ == "__main__":
    main()
