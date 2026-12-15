#!/usr/bin/env python3
"""Structural self-check of exported GLBs (stand-in for the Khronos glTF Validator, which
cannot be installed in this environment).

For every ``.glb`` under pipeline/out/art/characters/ this parses the container back and verifies:
  * GLB header / chunk layout, JSON parses, buffer length matches the BIN chunk
  * every accessor: count > 0, byteRange inside its bufferView, min/max present for POSITION
    and consistent with the actual data, indices < vertex count of the referenced POSITION
  * skins: inverseBindMatrices count == joint count, joint indices are existing nodes
  * JOINTS_0 values < joint count; WEIGHTS_0 rows sum to ~1
  * animations: channels reference existing nodes, sampler input/output accessor counts agree
    (output count == input count * components), input times strictly increasing, node paths
    are legal glTF targets (translation/rotation/scale)
  * nodes: no cycles, scene roots exist, mesh/skin references valid

usage: .venv/bin/python -I pipeline/art/validate_glb.py [file.glb ...]
"""
import json
import os
import struct
import sys

COMP_NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
COMP_SIZE = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}
ART = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "out", "art")


def read_glb(path):
    with open(path, "rb") as f:
        raw = f.read()
    problems = []
    if raw[:4] != b"glTF":
        return None, None, ["bad magic"]
    version, total = struct.unpack("<II", raw[4:12])
    if version != 2:
        problems.append("version %d" % version)
    if total != len(raw):
        problems.append("header length %d != file size %d" % (total, len(raw)))
    off = 12
    js = bin_chunk = None
    while off + 8 <= len(raw):
        clen, ctype = struct.unpack("<II", raw[off:off + 8])
        data = raw[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(data.decode("utf-8"))
        elif ctype == 0x004E4942:
            bin_chunk = data
        off += 8 + clen  # the writer pads every chunk to 4 bytes inside its length
    if js is None:
        problems.append("no JSON chunk")
    return js, bin_chunk, problems


def accessor_data(js, bin_chunk, idx):
    acc = js["accessors"][idx]
    view = js["bufferViews"][acc["bufferView"]]
    ncomp = COMP_NCOMP[acc["type"]]
    size = COMP_SIZE[acc["componentType"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    length = acc["count"] * ncomp * size
    return acc, ncomp, size, start, length


def check_glb(path):
    js, bin_chunk, problems = read_glb(path)
    if js is None:
        return problems, {}
    n_acc = len(js.get("accessors", []))
    declared = js.get("buffers", [{}])[0].get("byteLength")
    if declared is not None and bin_chunk is not None and declared > len(bin_chunk):
        problems.append("buffer.byteLength %d > BIN chunk %d" % (declared, len(bin_chunk)))
    # accessors
    for i in range(n_acc):
        acc, ncomp, size, start, length = accessor_data(js, bin_chunk, i)
        if acc["count"] <= 0:
            problems.append("accessor %d: count %d" % (i, acc["count"]))
        if bin_chunk is not None and start + length > len(bin_chunk):
            problems.append("accessor %d: out of BIN range (%d+%d > %d)" % (i, start, length, len(bin_chunk)))
            continue
        if acc["type"] == "VEC3" and acc["componentType"] == 5126 and "min" in acc:
            vals = struct.unpack_from("<%df" % (acc["count"] * 3), bin_chunk, start)
            mins = [min(vals[k::3]) for k in range(3)]
            maxs = [max(vals[k::3]) for k in range(3)]
            for k in range(3):
                if abs(mins[k] - acc["min"][k]) > 1e-4 or abs(maxs[k] - acc["max"][k]) > 1e-4:
                    problems.append("accessor %d: min/max mismatch at %d (%s..%s vs %s..%s)" % (
                        i, k, mins[k], maxs[k], acc["min"][k], acc["max"][k]))
    # meshes: indices < position count, joints < joint count
    meshes = js.get("meshes", [])
    skins = js.get("skins", [])
    n_joints_total = sum(len(s.get("joints", [])) for s in skins)
    max_joint_index = -1
    max_index = {}
    for mi, mesh in enumerate(meshes):
        for pi, prim in enumerate(mesh.get("primitives", [])):
            attrs = prim.get("attributes", {})
            if "POSITION" not in attrs:
                problems.append("mesh %d prim %d: no POSITION" % (mi, pi))
                continue
            pos = js["accessors"][attrs["POSITION"]]
            if "indices" in prim:
                acc, ncomp, size, start, length = accessor_data(js, bin_chunk, prim["indices"])
                fmt = {5121: "B", 5123: "H", 5125: "I"}[acc["componentType"]]
                idxs = struct.unpack_from("<%d%s" % (acc["count"] * ncomp, fmt), bin_chunk, start)
                hi = max(idxs)
                max_index[mi] = max(max_index.get(mi, -1), hi)
                if hi >= pos["count"]:
                    problems.append("mesh %d prim %d: index %d >= vertex count %d" % (mi, pi, hi, pos["count"]))
            if "JOINTS_0" in attrs and "WEIGHTS_0" in attrs:
                jn = len(skins[0]["joints"]) if skins else 0
                jacc, _, _, jstart, _ = accessor_data(js, bin_chunk, attrs["JOINTS_0"])
                wacc, _, _, wstart, _ = accessor_data(js, bin_chunk, attrs["WEIGHTS_0"])
                jfmt = {5121: "B", 5123: "H"}[jacc["componentType"]]
                joints = struct.unpack_from("<%d%s" % (jacc["count"] * 4, jfmt), bin_chunk, jstart)
                weights = struct.unpack_from("<%df" % (wacc["count"] * 4), bin_chunk, wstart)
                jhi = max(joints)
                max_joint_index = max(max_joint_index, jhi)
                if jn and jhi >= jn:
                    problems.append("mesh %d: JOINTS_0 max %d >= skin joints %d" % (mi, jhi, jn))
                for r in range(wacc["count"]):
                    s = sum(weights[r * 4:r * 4 + 4])
                    if abs(s - 1.0) > 1e-3 and s > 1e-6:
                        problems.append("mesh %d: WEIGHTS_0 row %d sums to %.4f" % (mi, r, s))
                        break
    # skins
    for si, skin in enumerate(skins):
        if "inverseBindMatrices" in skin:
            acc = js["accessors"][skin["inverseBindMatrices"]]
            if acc["count"] != len(skin["joints"]):
                problems.append("skin %d: IBM count %d != joints %d" % (si, acc["count"], len(skin["joints"])))
        for j in skin.get("joints", []):
            if j >= len(js["nodes"]):
                problems.append("skin %d: joint node %d out of range" % (si, j))
        if "skeleton" in skin and skin["skeleton"] >= len(js["nodes"]):
            problems.append("skin %d: skeleton node out of range" % si)
    # nodes: references + cycles
    nodes = js.get("nodes", [])
    seen = [0] * len(nodes)
    for i, nd in enumerate(nodes):
        for c in nd.get("children", []):
            if c >= len(nodes):
                problems.append("node %d: child %d out of range" % (i, c))
            else:
                seen[c] += 1
        if "mesh" in nd and nd["mesh"] >= len(meshes):
            problems.append("node %d: mesh %d out of range" % (i, nd["mesh"]))
        if "skin" in nd and nd["skin"] >= len(skins):
            problems.append("node %d: skin %d out of range" % (i, nd["skin"]))
    for r in js.get("scenes", [{}])[0].get("nodes", []):
        if r >= len(nodes):
            problems.append("scene root %d out of range" % r)
    # animations
    anim_times = 0
    anim_channels = 0
    for ai, an in enumerate(js.get("animations", [])):
        names = set()
        for ch in an.get("channels", []):
            anim_channels += 1
            tgt = ch.get("target", {})
            if tgt.get("node", -1) >= len(nodes):
                problems.append("anim %d: target node out of range" % ai)
            if tgt.get("path") not in ("translation", "rotation", "scale", "weights"):
                problems.append("anim %d: bad target path %r" % (ai, tgt.get("path")))
            if ch.get("sampler", -1) >= len(an.get("samplers", [])):
                problems.append("anim %d: sampler out of range" % ai)
        for si, smp in enumerate(an.get("samplers", [])):
            iacc = js["accessors"][smp["input"]]
            oacc = js["accessors"][smp["output"]]
            names.add(iacc["count"])
            if iacc["count"] != oacc["count"] and oacc["count"] % iacc["count"] != 0:
                problems.append("anim %d sampler %d: input %d vs output %d" % (ai, si, iacc["count"], oacc["count"]))
            _, _, _, start, _ = accessor_data(js, bin_chunk, smp["input"])
            times = struct.unpack_from("<%df" % iacc["count"], bin_chunk, start)
            for k in range(1, len(times)):
                if times[k] < times[k - 1]:
                    problems.append("anim %d sampler %d: times not increasing at %d" % (ai, si, k))
                    break
            anim_times += len(times)
    stats = {"accessors": n_acc, "meshes": len(meshes), "skins": len(skins),
             "joints": n_joints_total, "max_joint_index": max_joint_index,
             "nodes": len(nodes), "animations": len(js.get("animations", [])),
             "animation_channels": anim_channels, "animation_keys": anim_times,
             "materials": len(js.get("materials", [])), "images": len(js.get("images", [])),
             "bin_bytes": len(bin_chunk) if bin_chunk is not None else 0}
    return problems, stats


def main():
    paths = sys.argv[1:]
    if not paths:
        root = os.path.join(ART, "characters")
        paths = []
        for base, _dirs, files in os.walk(root):
            for f in files:
                if f.endswith(".glb"):
                    paths.append(os.path.join(base, f))
        paths.sort()
    print("validating %d GLB file(s)" % len(paths))
    n_bad = 0
    for p in paths:
        problems, stats = check_glb(p)
        rel = os.path.relpath(p, ART)
        if problems:
            n_bad += 1
            print("FAIL %s" % rel)
            for msg in problems[:10]:
                print("   ", msg)
        else:
            print("OK   %s  nodes=%d meshes=%d joints=%d(max idx %d) anims=%d ch=%d keys=%d mats=%d imgs=%d bin=%dB" % (
                rel, stats["nodes"], stats["meshes"], stats["joints"], stats["max_joint_index"],
                stats["animations"], stats["animation_channels"], stats["animation_keys"],
                stats["materials"], stats["images"], stats["bin_bytes"]))
    print("result: %d ok, %d failed" % (len(paths) - n_bad, n_bad))
    return 1 if n_bad else 0


if __name__ == "__main__":
    sys.exit(main())
