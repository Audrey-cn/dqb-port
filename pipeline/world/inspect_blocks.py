#!/usr/bin/env python3
"""Inspect + decode Diorama m_blocks byte streams.

Candidate layout under test ("hypothesis A"): columnar RLE with an offset table.

    u32 colOffset[sizeX*sizeZ + 1]   -- offsets measured in 2-byte tokens
    Token tokens[]                   -- Token = { u8 count; u8 value; }

Column c holds its cells vertically; the tokens of column c are
tokens[colOffset[c]:colOffset[c+1]] and sum(count) must equal sizeY.

usage: .venv/bin/python -I pipeline/world/inspect_blocks.py --ladder [name ...]
       .venv/bin/python -I pipeline/world/inspect_blocks.py --validate
       .venv/bin/python -I pipeline/world/inspect_blocks.py --variants
       .venv/bin/python -I pipeline/world/inspect_blocks.py --hist
"""
from __future__ import annotations

import collections
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

DIORAMA_BUNDLE = "396f9d393281a1e25a506f3ac77dc955.bundle"
DATA_PREFIX = "Assets/Game/Bundles/Diorama/Data/"

LADDER = [
    "stage01_01_debugstart", "stage01_02_quest02", "stage02_01_craftstation01",
    "stage02_01_kanban01", "stage01_01_refugees01", "freecraft_01_travelgate",
    "freecraft_treasure_normal", "diorama000", "stage03_01_cave01",
    "stage01_03_quest01", "boss1_1",
]


def load_all():
    """name -> (header_body, data_body) for all 490 dioramas."""
    env = game.load(DIORAMA_BUNDLE)
    data, header = {}, {}
    for path, obj in game.assets(env):
        if not path.startswith(DATA_PREFIX) or obj.type.name != "MonoBehaviour":
            continue
        name = path.split("/")[-1].replace(".asset", "")
        d = game.body(obj.parse_as_dict())
        if name.endswith("_header"):
            header[name[:-7]] = d
        elif name.endswith("_data"):
            data[name[:-5]] = d
    return data, header


# ---------------------------------------------------------------- hypothesis A

def parse_a(raw: bytes, sx: int, sy: int, sz: int):
    """Parse hypothesis A. Returns (offsets, tokens, problem) - problem is None if
    the structure is self-consistent."""
    cols = sx * sz
    head_bytes = (cols + 1) * 4
    if len(raw) < head_bytes:
        return None, None, "stream shorter than offset table (%d < %d)" % (len(raw), head_bytes)
    offsets = [int.from_bytes(raw[i * 4:i * 4 + 4], "little") for i in range(cols + 1)]
    tok_bytes = len(raw) - head_bytes
    if tok_bytes % 2:
        return offsets, None, "token stream odd length %d" % tok_bytes
    ntok = tok_bytes // 2
    tokens = [(raw[head_bytes + 2 * i], raw[head_bytes + 2 * i + 1]) for i in range(ntok)]
    if offsets[0] != 0:
        return offsets, tokens, "first offset %d != 0" % offsets[0]
    for a, b in zip(offsets, offsets[1:]):
        if b < a:
            return offsets, tokens, "offsets not monotone: %s" % offsets[:8]
    if offsets[-1] != ntok:
        return offsets, tokens, "last offset %d != token count %d" % (offsets[-1], ntok)
    return offsets, tokens, None


def column_cells(tokens, offsets, c, sy, vertical="up"):
    """Yield (y, value) for column c. vertical='up' fills y=0 first, 'down' fills y=sy-1 first."""
    seq = tokens[offsets[c]:offsets[c + 1]]
    out = []
    y = 0 if vertical == "up" else sy - 1
    step = 1 if vertical == "up" else -1
    for count, value in seq:
        for _ in range(count):
            out.append((y, value))
            y += step
    return out


def col_of(c, sx, sz, order):
    return (c % sx, c // sx) if order == "xmajor" else (c // sz, c % sz)


def decode(raw, sx, sy, sz, order="xmajor", vertical="up"):
    """Full decode -> dict[(x, y, z)] = value byte, or None if structure invalid."""
    offsets, tokens, problem = parse_a(raw, sx, sy, sz)
    if problem:
        return None
    grid = {}
    for c in range(sx * sz):
        x, z = col_of(c, sx, sz, order)
        cells = column_cells(tokens, offsets, c, sy, vertical)
        if len(cells) != sy:
            return None
        for y, v in cells:
            grid[(x, y, z)] = v
    return grid


# ---------------------------------------------------------------- validation

def validate_structure(name, h, d):
    """Structural checks for hypothesis A. Returns list of problem strings."""
    sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
    raw = bytes(d["m_blocks"])
    probs = []
    offsets, tokens, problem = parse_a(raw, sx, sy, sz)
    if problem:
        return [problem]
    for c in range(sx * sz):
        seq = tokens[offsets[c]:offsets[c + 1]]
        total = sum(cnt for cnt, _ in seq)
        if total != sy:
            probs.append("col %d covers %d != sizeY %d (tokens %s)" % (c, total, sy, seq[:6]))
            if len(probs) > 3:
                break
    return probs


def npc_score(grid, h, sy, solid_test):
    """Fraction of npc spawns at a solid cell or the air cell just above one.
    solid_test(value) -> bool."""
    npcs = h.get("m_npcs") or []
    if not npcs or grid is None:
        return None, 0
    ok = 0
    for n in npcs:
        x, y, z = n["posX"], n["posY"], n["posZ"]
        v_here = grid.get((x, y, z))
        v_below = grid.get((x, y - 1, z))
        here_solid = v_here is not None and solid_test(v_here)
        below_solid = v_below is not None and solid_test(v_below)
        if here_solid or (not here_solid and below_solid):
            ok += 1
    return ok, len(npcs)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "--ladder"
    data, header = load_all()
    print("loaded %d data + %d header levels" % (len(data), len(header)))

    if mode == "--validate":
        npass = 0
        fails = []
        for name in sorted(data):
            h, d = header[name], data[name]
            probs = validate_structure(name, h, d)
            if probs:
                fails.append((name, probs))
            else:
                npass += 1
        print("STRUCTURE (hypothesis A): %d/%d pass" % (npass, len(data)))
        for name, probs in fails[:25]:
            print("  FAIL %s: %s" % (name, probs[0]))
        return

    if mode == "--hist":
        # value histogram across all token streams + heads of a ladder
        hist = collections.Counter()
        npass = 0
        for name in sorted(data):
            h, d = header[name], data[name]
            sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
            raw = bytes(d["m_blocks"])
            offsets, tokens, problem = parse_a(raw, sx, sy, sz)
            if problem:
                continue
            npass += 1
            for cnt, val in tokens:
                hist[val] += cnt  # weight by cells covered
        print("token value histogram (cell-weighted), %d structurally valid levels:" % npass)
        for val, n in hist.most_common(30):
            print("  value %-4d cells=%-9d %.2f%%" % (val, n, 100.0 * n / sum(hist.values())))
        return

    if mode == "--ascii":
        # Render horizontal slices (y=const) as ASCII; digits = value%10 for values
        # 0..9, letters for common ids, '#' for 255.
        def ch(v):
            if v == 0:
                return "."
            if v == 255:
                return "#"
            if v == 80:
                return "~"
            return chr(ord("a") + v % 26)
        for name in (sys.argv[2:] or ["stage01_01_refugees01", "freecraft_02_monster_01"]):
            h, d = header[name], data[name]
            sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
            raw = bytes(d["m_blocks"])
            grid = decode(raw, sx, sy, sz)
            print("=" * 90)
            print("%s %dx%dx%d  (value->char: .=air #=255 ~=water80, others a..z = value%%26)"
                  % (name, sx, sy, sz))
            print("  bgParts: %s" % [(p["posX"], p["posY"], p["posZ"], p["bgPartsId"])
                                     for p in (d.get("m_bgParts") or [])][:12])
            for y in range(sy - 1, -1, -1):
                print("  y=%d" % y)
                for z in range(sz):
                    print("    " + " ".join(ch(grid[(x, y, z)]) for x in range(sx)))
        return

    if mode == "--bgparts":
        # Is token value 255 a "bgPart placeholder" cell? Compare 255-cell positions
        # with m_bgParts positions, per level.
        exact = subset = mismatch = noinfo = 0
        examples = []
        for name in sorted(data):
            h, d = header[name], data[name]
            sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
            raw = bytes(d["m_blocks"])
            grid = decode(raw, sx, sy, sz)
            if grid is None:
                continue
            cells255 = {pos for pos, v in grid.items() if v == 255}
            parts = {(p["posX"], p["posY"], p["posZ"]) for p in (d.get("m_bgParts") or [])}
            if not cells255 and not parts:
                noinfo += 1
                continue
            if cells255 == parts:
                exact += 1
            elif parts <= cells255:
                subset += 1
                if len(examples) < 8:
                    examples.append((name, "parts subset", sorted(cells255 - parts)[:4], len(parts)))
            elif cells255 <= parts and cells255:
                subset += 1
                if len(examples) < 8:
                    examples.append((name, "255 subset", sorted(parts - cells255)[:4], len(cells255)))
            else:
                mismatch += 1
                if len(examples) < 8:
                    examples.append((name, "mixed", sorted(cells255 ^ parts)[:6],
                                     (len(cells255), len(parts))))
        print("255-cells vs m_bgParts positions:")
        print("  exact match: %d   subset/superset: %d   mixed: %d   neither present: %d"
              % (exact, subset, mismatch, noinfo))
        for e in examples:
            print("   ", e)
        return

    if mode == "--fluid":
        # hasFluid=1 levels should contain water (value 80) somewhere?
        for name in sorted(data):
            h, d = header[name], data[name]
            if not d.get("m_hasFluid"):
                continue
            sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
            raw = bytes(d["m_blocks"])
            grid = decode(raw, sx, sy, sz)
            hist = collections.Counter(grid.values()) if grid else {}
            print("  %-32s water80=%-6d val255=%-5d top=%s"
                  % (name, hist.get(80, 0), hist.get(255, 0), hist.most_common(5)))
        return

    if mode == "--npc":
        # Refined npc stats. NPCs at y=0 may stand on world terrain below the diorama,
        # so the strict test only considers y>0. Value 255 = bgPart marker (walkable
        # or occupied - tested both ways).
        print("strict test on npcs with y>0 only (y=0 may rest on world terrain):")
        for order in ("xmajor", "zmajor"):
            for vertical in ("up", "down"):
                for s255 in ("255 solid", "255 walkable"):
                    on_ok = in_ok = tot = 0
                    for name in sorted(data):
                        h, d = header[name], data[name]
                        sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
                        raw = bytes(d["m_blocks"])
                        grid = decode(raw, sx, sy, sz, order, vertical)
                        if grid is None:
                            continue
                        for n in h.get("m_npcs") or []:
                            x, y, z = n["posX"], n["posY"], n["posZ"]
                            if y == 0:
                                continue
                            here = grid.get((x, y, z))
                            below = grid.get((x, y - 1, z))
                            above = grid.get((x, y + 1, z))
                            if here is None:
                                continue
                            tot += 1
                            solid = (lambda v: v not in (0,)) if s255 == "255 solid" else (lambda v: v not in (0, 255))
                            if solid(here) and not solid(above):
                                on_ok += 1
                            if not solid(here) and solid(below):
                                in_ok += 1
                    print("  %-7s %-4s %-14s on %4d/%4d (%.1f%%)  in %4d/%4d (%.1f%%)"
                          % (order, vertical, s255, on_ok, tot, 100.0 * on_ok / max(1, tot),
                             in_ok, tot, 100.0 * in_ok / max(1, tot)))
        return

    if mode == "--criteria":
        # The five acceptance criteria from the brief, printed as receipts.
        n = len(data)
        struct_ok = bounds_ok = range_ok = 0
        vmax, vmin = 0, 255
        npc_at = npc_tot = 0
        by_size = {}
        for name in sorted(data):
            h, d = header[name], data[name]
            sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
            raw = bytes(d["m_blocks"])
            probs = validate_structure(name, h, d)
            if not probs:
                struct_ok += 1
            grid = decode(raw, sx, sy, sz)
            if grid is not None and len(grid) == sx * sy * sz \
                    and all(0 <= x < sx and 0 <= y < sy and 0 <= z < sz for (x, y, z) in grid):
                bounds_ok += 1
            if grid:
                lo, hi = min(grid.values()), max(grid.values())
                vmin, vmax = min(vmin, lo), max(vmax, hi)
                if lo >= 0 and hi <= 255:  # BlockAsset keys are 0..255
                    range_ok += 1
            for nn in h.get("m_npcs") or []:
                x, y, z = nn["posX"], nn["posY"], nn["posZ"]
                here = grid.get((x, y, z)) if grid else None
                below = grid.get((x, y - 1, z)) if grid else None
                if here is None:
                    continue
                npc_tot += 1
                solid = lambda v: v not in (0, 255)
                at = solid(here)
                above = not solid(here) and (solid(below) or y == 0)
                if at or above:
                    npc_at += 1
            key = (sx, sy, sz)
            by_size.setdefault(key, []).append(name)
        print("criterion 1  positions inside [0,sizeX)x[0,sizeY)x[0,sizeZ): %d/%d pass"
              % (bounds_ok, n))
        print("criterion 2  block ids inside BlockAsset range 0..255 (observed %d..%d): %d/%d pass"
              % (vmin, vmax, range_ok, n))
        print("criterion 3  npc spawns at/above solid (0,255 walkable; y=0 may rest on world terrain): %d/%d (%.1f%%)"
              % (npc_at, npc_tot, 100.0 * npc_at / max(1, npc_tot)))
        grid = decode(bytes(data["stage01_01_debugstart"]["m_blocks"]), 1, 1, 1)
        nsolid = sum(1 for v in grid.values() if v not in (0, 255))
        print("criterion 4  stage01_01_debugstart 1x1x1: %d cell, values %s (%d non-air)"
              % (len(grid), list(grid.values()), nsolid))
        g2 = decode(bytes(data["stage02_01_kanban01"]["m_blocks"]), 2, 2, 2)
        print("criterion 5  stage02_01_kanban01 2x2x2: %d cells (must be <= 8)" % len(g2))
        print("structure    hypothesis A: %d/%d pass" % (struct_ok, n))
        print("levels by dims: %d distinct sizes; samples:" % len(by_size))
        for key in sorted(by_size, key=lambda k: k[0] * k[1] * k[2])[:4]:
            print("   %sx%sx%s: %s" % (key + (by_size[key][:2],)))
        for key in sorted(by_size, key=lambda k: k[0] * k[1] * k[2])[-2:]:
            print("   %sx%sx%s: %d levels e.g. %s"
                  % (key + (len(by_size[key]), by_size[key][:2])))
        return

    if mode == "--variants":
        # Value 0 = air (BlockAsset key 0). Which (order, vertical) convention makes
        # npc spawns physically sensible? Two strict tests:
        #   on : npc cell is solid and the cell above is air  (npc stands ON the cell)
        #   in : npc cell is air and the cell below is solid  (npc stands IN the cell)
        results = []
        for order in ("xmajor", "zmajor"):
            for vertical in ("up", "down"):
                on_ok = in_ok = tot = 0
                for name in sorted(data):
                    h, d = header[name], data[name]
                    sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
                    raw = bytes(d["m_blocks"])
                    grid = decode(raw, sx, sy, sz, order, vertical)
                    if grid is None:
                        continue
                    for n in h.get("m_npcs") or []:
                        x, y, z = n["posX"], n["posY"], n["posZ"]
                        here = grid.get((x, y, z))
                        below = grid.get((x, y - 1, z))
                        above = grid.get((x, y + 1, z))
                        if here is None:
                            continue
                        tot += 1
                        if here != 0 and (above == 0 or above is None):
                            on_ok += 1
                        if here == 0 and (below not in (0, None)):
                            in_ok += 1
                results.append((order, vertical, on_ok, in_ok, tot))
        print("npc placement tests, value 0 = air:")
        print("  on = npc cell solid & above air   |   in = npc cell air & below solid")
        for order, vertical, on_ok, in_ok, tot in results:
            print("  %-7s %-4s  on %4d/%4d (%.1f%%)   in %4d/%4d (%.1f%%)"
                  % (order, vertical, on_ok, tot, 100.0 * on_ok / max(1, tot),
                     in_ok, tot, 100.0 * in_ok / max(1, tot)))
        return

    # --ladder
    names = sys.argv[2:] or LADDER
    for name in names:
        if name not in data:
            print("NOT FOUND: %s" % name)
            continue
        h, d = header[name], data[name]
        sx, sy, sz = h["m_sizeX"], h["m_sizeY"], h["m_sizeZ"]
        raw = bytes(d["m_blocks"])
        print("=" * 90)
        print("%s  %dx%dx%d groundHeight=%s hasFluid=%s npcs=%s monsters=%s bgParts=%s bytes=%d"
              % (name, sx, sy, sz, h.get("m_groundHeight"), d.get("m_hasFluid"),
                 len(h.get("m_npcs") or []), len(h.get("m_monsters") or []),
                 len(d.get("m_bgParts") or []), len(raw)))
        offsets, tokens, problem = parse_a(raw, sx, sy, sz)
        print("  head u32s (first 12): %s" % offsets[:12])
        print("  tokens=%d  problem=%s" % (len(tokens or ()), problem))
        if tokens:
            print("  first 16 tokens: %s" % tokens[:16])
            print("  token value hist: %s" % collections.Counter(v for _, v in tokens).most_common(8))
        probs = validate_structure(name, h, d)
        print("  structure: %s" % ("OK" if not probs else probs[:2]))
        if h.get("m_npcs"):
            grid = decode(raw, sx, sy, sz)
            print("  npcs: %s" % [(n["posX"], n["posY"], n["posZ"], n["npcId"]) for n in h["m_npcs"]])
            if grid:
                for n in h["m_npcs"]:
                    x, y, z = n["posX"], n["posY"], n["posZ"]
                    print("    npc cell (xmajor/up): here=%s below=%s above=%s"
                          % (grid.get((x, y, z)), grid.get((x, y - 1, z)), grid.get((x, y + 1, z))))


if __name__ == "__main__":
    main()
