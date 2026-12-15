#!/usr/bin/env python3
"""Self-test of the Unity -> glTF conversion rules and the stream decoder invariants.

usage: python3 -I pipeline/art/selftest.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import anim, convert, gltf, mesh  # noqa: E402,F401


def main():
    convert.self_test()
    # winding check itself: a quad facing +Z (Unity) must agree after conversion, and disagree if
    # the winding is not reversed.
    pos = convert.point([-1.0, -1.0, 0.0]) + convert.point([1.0, -1.0, 0.0]) + convert.point([1.0, 1.0, 0.0]) + convert.point([-1.0, 1.0, 0.0])
    nrm = convert.vector([0.0, 0.0, 1.0]) * 4
    # Unity front faces are clockwise seen from the side the normal points to. Seen from +Z
    # (looking toward -Z) the order bottom-right(0) -> bottom-left(1) -> top-left(2) is clockwise.
    unity_tris = [0, 1, 2, 0, 2, 3]
    good = convert.winding_agreement(pos, convert.triangles(unity_tris), nrm)
    bad = convert.winding_agreement(pos, unity_tris, nrm)
    assert good == 1.0, good
    assert bad == 0.0, bad
    # decoder: a synthetic streamed clip
    import struct
    clip = anim.DecodedClip("t")
    curves = [anim.Curve([], [], "none") for _ in range(2)]
    words = [struct.unpack("<I", struct.pack("<f", anim.NEG_INF))[0], 2]
    for idx, val in ((0, 0.25), (1, -1.0)):
        words += [idx, 0, 0, 0, struct.unpack("<I", struct.pack("<f", val))[0]]
    words += [struct.unpack("<I", struct.pack("<f", 0.5))[0], 1, 0, 0, 0, 0, struct.unpack("<I", struct.pack("<f", 0.75))[0]]
    words += [struct.unpack("<I", struct.pack("<f", anim.POS_INF))[0], 0]
    stats = {"streamed_keys": 0}
    anim._read_stream(words, curves, stats, 0.0, 2, 2)
    assert [c.times for c in curves] == [[0.5], [0.0]], [c.times for c in curves]
    assert [c.values for c in curves] == [[0.75], [-1.0]]
    assert stats["streamed_keys"] == 1
    # GLB round trip: write, read the JSON chunk back
    b = gltf.GLTFBuilder()
    n = b.node("root", translation=(0.0, 1.0, 0.0), extras={"a": 1})
    a = b.accessor_float([0.0, 0.0, 0.0, 1.0, 0.0, 0.0], 3)
    b.mesh("m", [{"attributes": {"POSITION": a}, "indices": b.accessor_indices([0, 1])}])
    b.animation("idle", [{"node": n, "path": "translation", "times": [0.0, 1.0], "values": [0.0, 0.0, 0.0, 0.0, 1.0, 0.0], "ncomp": 3}])
    tmp = os.path.join(gltf.os.path.dirname(os.path.abspath(__file__)), ".selftest.glb")
    try:
        size = b.write(tmp)
        import json
        with open(tmp, "rb") as f:
            raw = f.read()
        assert len(raw) == size and raw[:4] == b"glTF"
        json_len = struct.unpack("<I", raw[12:16])[0]
        doc = json.loads(raw[20:20 + json_len].decode("utf-8"))
        assert struct.unpack("<I", raw[20 + json_len:24 + json_len])[0] == len(b.bin)
        assert doc["nodes"][0]["name"] == "root" and doc["animations"][0]["channels"][0]["target"]["node"] == n
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    print("selftest OK: conversion rules, winding check, stream decoder, GLB writer")


if __name__ == "__main__":
    main()
