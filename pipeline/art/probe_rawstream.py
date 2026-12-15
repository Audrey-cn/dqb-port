#!/usr/bin/env python3
"""Read-only probe: raw uint32 words of a streamed clip, annotated with both float/int readings.

usage: python3 -I pipeline/art/probe_rawstream.py <clip name> [start] [count]
"""
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

CHARA_BUNDLE = "f3e97caac1e232650f16b40d7277e901.bundle"


def main():
    name = sys.argv[1]
    start = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 200
    env = game.load(CHARA_BUNDLE)
    for obj in env.objects:
        if obj.type.name != "AnimationClip":
            continue
        if obj.peek_name() != name:
            continue
        clip = obj.read()
        data = clip.m_MuscleClip.m_Clip.data.m_StreamedClip.data
        print("clip %r stream curveCount=%d words=%d" % (name, clip.m_MuscleClip.m_Clip.data.m_StreamedClip.curveCount, len(data)))
        for i in range(start, min(len(data), start + count), 5):
            cells = []
            for j in range(i, min(i + 5, len(data))):
                u = data[j]
                iv = u - (1 << 32) if u >= (1 << 31) else u
                fv = struct.unpack("<f", struct.pack("<I", u))[0]
                cells.append("%4d %-9g | i %-12d" % (j, fv, iv))
            print("  ".join(cells))
        break


if __name__ == "__main__":
    main()
