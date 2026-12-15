#!/usr/bin/env python3
"""Read-only: sample Texture2D names + numeric formats to pin down the format histogram.

usage: python3 -I texsample.py <bundle-dir>
"""
import os
import sys

import UnityPy

FMT = {
    1: "Alpha8", 2: "ARGB4444", 3: "RGB24", 4: "RGBA32", 5: "ARGB32", 6: "RGB565",
    7: "R16", 8: "DXT1", 9: "DXT5", 10: "RGBA4444", 11: "BGRA32", 12: "RHalf",
    13: "RGHalf", 14: "RGBAHalf", 15: "RFloat", 16: "RGFloat", 17: "RGBAFloat",
    20: "BC4", 21: "BC5", 22: "BC6H", 23: "BC7", 24: "DXT1Crunched", 25: "DXT5Crunched",
    29: "PVRTC_RGBA4", 30: "ETC_RGB4", 45: "ETC2_RGB", 47: "ETC2_RGBA8",
    48: "ASTC_4x4", 50: "ASTC_6x6", 51: "ASTC_8x8",
}


def main():
    d = sys.argv[1]
    seen = {}
    for name in sorted(os.listdir(d)):
        p = os.path.join(d, name)
        if not os.path.isfile(p):
            continue
        with open(p, "rb") as f:
            if f.read(7) != b"UnityFS":
                continue
        env = UnityPy.load(p)
        for path, ptr in env.container.items():
            try:
                obj = ptr.deref()
            except Exception:
                continue
            if obj.type.name != "Texture2D":
                continue
            x = obj.read()
            fmt = int(x.m_TextureFormat)
            key = (fmt, x.m_Width * x.m_Height > 500000)
            if key in seen and len([k for k in seen if k[0] == fmt]) >= 3:
                continue
            seen[key] = True
            print("%-3d %-14s %5dx%-5d %s" % (fmt, FMT.get(fmt, "?"), x.m_Width, x.m_Height, path))


if __name__ == "__main__":
    main()
