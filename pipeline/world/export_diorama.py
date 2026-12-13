#!/usr/bin/env python3
"""Export all 490 Diorama levels to pipeline/out/world/.

Per level:
  <name>.header.json   dims, groundHeight, indestructible box, actors, flags
  <name>.blocks.bin    DQBW container: header + dense block grid + actor records

Plus _index.json listing every level.

DQBW v1 layout (little-endian):
  0   4s   magic "DQBW"
  4   u16  version = 1
  6   u16  sizeX
  8   u16  sizeY
  10  u16  sizeZ
  12  u16  groundHeight
  14  u8   indestructibleMinX/Y/Z, maxX/Y/Z (6 bytes)
  20  u8   hasFluid
  21  u8   reserved (0)
  22  u16  nNpc
  24  u16  nMonster
  26  u16  nBgParts
  28  u32  nCells = sizeX*sizeY*sizeZ
  32  u8 * nCells   block ids, index = x + sizeX*(z + sizeZ*y)
  ..  8 * nNpc      u8 x, y, z, dir; u16 npcId; u16 pad
  ..  8 * nMonster  u8 x, y, z, dir; u16 monsterId; u16 pad
  ..  8 * nBgParts  u8 x, y, z, dir; u16 bgPartsId; u16 pad

usage: .venv/bin/python -I pipeline/world/export_diorama.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from world import inspect_blocks as ib  # noqa: E402

OUT = os.path.join(game.OUT_DIR, "world")
MAGIC = b"DQBW"
VERSION = 1


def pack_level(h: dict, d: dict) -> bytes:
    sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
    grid = ib.decode(bytes(d["m_blocks"]), sx, sy, sz, order="xmajor", vertical="up")
    if grid is None:
        raise ValueError("m_blocks does not decode")
    npcs = h.get("m_npcs") or []
    mons = h.get("m_monsters") or []
    parts = d.get("m_bgParts") or []
    out = bytearray()
    out += MAGIC
    out += (VERSION).to_bytes(2, "little")
    out += sx.to_bytes(2, "little")
    out += sy.to_bytes(2, "little")
    out += sz.to_bytes(2, "little")
    out += int(h.get("m_groundHeight") or 0).to_bytes(2, "little")
    for k in ("m_indestructibleMinX", "m_indestructibleMinY", "m_indestructibleMinZ",
              "m_indestructibleMaxX", "m_indestructibleMaxY", "m_indestructibleMaxZ"):
        out += int(h.get(k) or 0).to_bytes(1, "little")
    out += int(d.get("m_hasFluid") or 0).to_bytes(1, "little")
    out += b"\x00"
    out += len(npcs).to_bytes(2, "little")
    out += len(mons).to_bytes(2, "little")
    out += len(parts).to_bytes(2, "little")
    out += (sx * sy * sz).to_bytes(4, "little")
    for y in range(sy):
        for z in range(sz):
            for x in range(sx):
                out += int(grid[(x, y, z)]).to_bytes(1, "little")
    for rec, idkey in ((npcs, "npcId"), (mons, "monsterId"), (parts, "bgPartsId")):
        for r in rec:
            out += int(r["posX"]).to_bytes(1, "little")
            out += int(r["posY"]).to_bytes(1, "little")
            out += int(r["posZ"]).to_bytes(1, "little")
            out += int(r.get("dir") or 0).to_bytes(1, "little")
            out += int(r[idkey]).to_bytes(2, "little")
            out += b"\x00\x00"
    return bytes(out)


def readback(blob: bytes) -> dict:
    """Minimal round-trip check of the DQBW container."""
    assert blob[:4] == MAGIC, "bad magic"
    ver = int.from_bytes(blob[4:6], "little")
    assert ver == VERSION, "bad version %d" % ver
    sx = int.from_bytes(blob[6:8], "little")
    sy = int.from_bytes(blob[8:10], "little")
    sz = int.from_bytes(blob[10:12], "little")
    n = sx * sy * sz
    nnpc = int.from_bytes(blob[22:24], "little")
    nmon = int.from_bytes(blob[24:26], "little")
    npart = int.from_bytes(blob[26:28], "little")
    assert int.from_bytes(blob[28:32], "little") == n
    expect = 32 + n + 8 * (nnpc + nmon + npart)
    assert len(blob) == expect, "length %d != expected %d" % (len(blob), expect)
    return {"sizeX": sx, "sizeY": sy, "sizeZ": sz, "nNpc": nnpc,
            "nMonster": nmon, "nBgParts": npart}


def main():
    data, header = ib.load_all()
    os.makedirs(OUT, exist_ok=True)
    index = {}
    nok = nfail = 0
    total_cells = total_bytes = 0
    for name in sorted(data):
        h, d = header[name], data[name]
        sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
        try:
            blob = pack_level(h, d)
            info = readback(blob)
        except Exception as e:
            nfail += 1
            print("  FAIL %s: %s" % (name, e))
            continue
        with open(os.path.join(OUT, name + ".blocks.bin"), "wb") as f:
            f.write(blob)
        header_doc = {
            "name": name,
            "sizeX": sx, "sizeY": sy, "sizeZ": sz,
            "groundHeight": h.get("m_groundHeight", 0),
            "hasFluid": d.get("m_hasFluid", 0),
            "indestructible": {
                "min": [h.get("m_indestructibleMinX", 0), h.get("m_indestructibleMinY", 0),
                        h.get("m_indestructibleMinZ", 0)],
                "max": [h.get("m_indestructibleMaxX", 0), h.get("m_indestructibleMaxY", 0),
                        h.get("m_indestructibleMaxZ", 0)],
            },
            "npcs": h.get("m_npcs") or [],
            "monsters": h.get("m_monsters") or [],
            "bgParts": d.get("m_bgParts") or [],
            "m_blocks_bytes": len(d["m_blocks"]),
        }
        with open(os.path.join(OUT, name + ".header.json"), "w", encoding="utf-8") as f:
            json.dump(header_doc, f, ensure_ascii=False, indent=1)
            f.write("\n")
        index[name] = {
            "sizeX": sx, "sizeY": sy, "sizeZ": sz,
            "groundHeight": header_doc["groundHeight"],
            "hasFluid": header_doc["hasFluid"],
            "nNpc": info["nNpc"], "nMonster": info["nMonster"], "nBgParts": info["nBgParts"],
            "cells": info["sizeX"] * info["sizeY"] * info["sizeZ"],
            "binBytes": len(blob),
            "blocks": name + ".blocks.bin",
            "header": name + ".header.json",
        }
        nok += 1
        total_cells += info["sizeX"] * info["sizeY"] * info["sizeZ"]
        total_bytes += len(blob)
    with open(os.path.join(OUT, "_index.json"), "w", encoding="utf-8") as f:
        json.dump({
            "format": "DQBW v1 (see contract/world/README.md)",
            "levels": index,
        }, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    print("exported %d levels ok, %d failed -> %s" % (nok, nfail, OUT))
    print("total cells=%d  total .blocks.bin bytes=%d" % (total_cells, total_bytes))
    print("files: %d .blocks.bin + %d .header.json + _index.json"
          % (nok, nok))
    # spot check: smallest and largest
    by_cells = sorted(index.items(), key=lambda kv: kv[1]["cells"])
    for label, (name, meta) in (("smallest", by_cells[0]), ("largest", by_cells[-1])):
        print("  %-8s %s %dx%dx%d cells=%d bin=%dB npcs=%d parts=%d"
              % (label, name, meta["sizeX"], meta["sizeY"], meta["sizeZ"],
                 meta["cells"], meta["binBytes"], meta["nNpc"], meta["nBgParts"]))


if __name__ == "__main__":
    main()
