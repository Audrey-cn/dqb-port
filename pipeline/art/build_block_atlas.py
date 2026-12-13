#!/usr/bin/env python3
"""Build the web-runtime block atlas from the proven chip-id mapping.

Mapping (proven, see contract/art/README.md §方块图集):
  BlockAsset per-face variation ids are "chip ids" into a 32x32 grid on the
  material's diffuse page: chipId = y*32 + x (row-major, y from the PNG top),
  tile px = page_size/32.  Page per _MaterialId:
    0 NORMAL   -> original_block_a001_d  (2048px, 64px tiles)   [proven]
    1 METARLIC -> original_block_b001_d  (2048px, 64px tiles)   [proven]
    2 COLOR    -> block_c001_d palette   (16px, id -> pixel (id%16, id//16))
    3 SNOW     -> original_block_a001_d  (same shared id space) [proven]
    4 LAVA     -> lava_d                 (1024px, 32px tiles)   [heuristic]
                 (stored ids point at green grass tiles on a001, shared with
                  block 82; the game renders lava faces with GetLavaChipUv*
                  dynamic UVs, so the page mapping is not directly provable)

Outputs (atomic writes):
  pipeline/out/art/block_atlas.png        RGBA, 16 tiles/row, 64x64 px each
  pipeline/out/art/block_atlas.json       per-block face tile indices + tile sources
  pipeline/out/art/block_atlas_preview.png  x2 nearest-neighbour preview

usage: .venv/bin/python -I pipeline/art/build_block_atlas.py
"""
from __future__ import annotations

import json
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

FACES = ("top", "bottom", "left", "right", "front", "back")
FACE_KEYS = {"top": "_TopFaceVariations", "bottom": "_BottomFaceVariations",
             "left": "_LeftFaceVariations", "right": "_RightFaceVariations",
             "front": "_FrontFaceVariations", "back": "_BackFaceVariations"}
# Unity face order in BlockModelResource: TOP=0 BOTTOM=1 LEFT=2 RIGHT=3 BACK=4 FRONT=5
# (our JSON keeps data order; the engine maps by name)

TILE = 64
COLS = 16
GRID = 32  # chip grid on the page

PAGES = {
    "a001": {"path_id": -698923798770415817, "name": "original_block_a001_d", "tile_px": 64,
             "png": "art/textures/_orphan/bd3e6c28/-698923798770415817.png", "confidence": "proven"},
    "b001": {"path_id": -6688504964656208415, "name": "original_block_b001_d", "tile_px": 64,
             "png": "art/textures/_orphan/bd3e6c28/-6688504964656208415.png", "confidence": "proven"},
    "c001": {"path_id": -9133968566779209119, "name": "block_c001_d", "tile_px": None,
             "png": "art/textures/_orphan/bd3e6c28/-9133968566779209119.png", "confidence": "proven"},
    "lava": {"path_id": 7964276726420640810, "name": "lava_d", "tile_px": 32,
             "png": "art/textures/_orphan/bd3e6c28/7964276726420640810.png", "confidence": "heuristic"},
}
MAT_PAGE = {0: "a001", 1: "b001", 2: "c001", 3: "a001", 4: "lava"}


def load_page(key: str) -> Image.Image:
    return Image.open(os.path.join(game.OUT_DIR, PAGES[key]["png"])).convert("RGBA")


def chip_tile(page: str, chip: int, imgs: dict) -> Image.Image:
    """64x64 RGBA tile for one chip id on one page."""
    img = imgs[page]
    if page == "c001":
        px = img.getpixel((chip % 16, chip // 16))
        t = Image.new("RGBA", (TILE, TILE), px)
        return t
    tp = PAGES[page]["tile_px"]
    cols = img.width // tp
    x, y = chip % cols, chip // cols
    if not (0 <= x < cols and 0 <= y < img.height // tp):
        raise ValueError("chip %d out of range on %s (%dx%d grid)" % (chip, page, cols, img.height // tp))
    t = img.crop((x * tp, y * tp, x * tp + tp, y * tp + tp))
    if tp != TILE:
        t = t.resize((TILE, TILE), Image.NEAREST)  # lava page: 32px -> 64px
    return t


def run():
    rows = [json.loads(l) for l in open(os.path.join(game.OUT_DIR, "data/joined/block.jsonl"))]
    imgs = {k: load_page(k) for k in PAGES}

    registry: dict[tuple[str, int], int] = {}
    tiles_meta = []
    atlas_rows = []
    cur: list[Image.Image] = []

    def alloc(page: str, chip: int) -> int | None:
        if page != "c001" and chip == 0:
            return None  # chip 0 = empty face outside the colour palette
        key = (page, chip)
        if key in registry:
            return registry[key]
        idx = len(tiles_meta)
        registry[key] = idx
        t = chip_tile(page, chip, imgs)
        cur.append(t)
        src = PAGES[page]
        rect = None
        if page == "c001":
            rect = [chip % 16, chip // 16, 1, 1]
        else:
            tp = src["tile_px"]
            cols = imgs[page].width // tp
            rect = [(chip % cols) * tp, (chip // cols) * tp, tp, tp]
        tiles_meta.append({
            "index": idx, "page": page, "chip": chip,
            "source": src["png"], "sourceName": src["name"], "sourceRect": rect,
            "confidence": src["confidence"],
        })
        return idx

    blocks_out = []
    n_faces_proven = n_faces_heuristic = n_faces_empty = 0
    covered = 0
    spot = {}

    for r in rows:
        mat = r["_MaterialId"]
        page = MAT_PAGE[mat]
        entry = {"id": r["_key"], "name": (r.get("name") or {}).get("ja") or r.get("_jlabel") or "",
                 "materialId": mat, "page": page,
                 "tileSize": TILE, "atlasCols": COLS, "atlasRows": 0}  # rows filled at the end
        any_tile = False
        face_conf = []
        for fname in FACES:
            raw = r[FACE_KEYS[fname]]
            idxs = []
            for chip in raw:
                idxs.append(alloc(page, chip))
            entry[fname] = idxs[0]
            entry[fname + "Variations"] = idxs
            if all(i is not None for i in idxs):
                any_tile = True
                face_conf.append("proven" if PAGES[page]["confidence"] == "proven" else "heuristic")
            elif any(i is not None for i in idxs):
                any_tile = True
                face_conf.append("heuristic")  # partial: some variation ids empty
            else:
                face_conf.append("empty")
        entry["confidence"] = ("proven" if all(c == "proven" for c in face_conf) and any_tile
                               else "heuristic" if any_tile else "none")
        entry["faceConfidence"] = dict(zip(FACES, face_conf))
        if any_tile:
            covered += 1
        n_faces_proven += face_conf.count("proven")
        n_faces_heuristic += face_conf.count("heuristic")
        n_faces_empty += face_conf.count("empty")
        blocks_out.append(entry)
        if r["_key"] in (1, 2, 3, 18, 24, 82, 92, 93, 106, 111, 114):
            spot[r["_key"]] = (page, r, entry)

    # assemble atlas image
    n = len(tiles_meta)
    atlas_rows = (n + COLS - 1) // COLS
    atlas = Image.new("RGBA", (COLS * TILE, atlas_rows * TILE), (0, 0, 0, 0))
    for i, t in enumerate(cur):
        atlas.paste(t, ((i % COLS) * TILE, (i // COLS) * TILE))
    for b in blocks_out:
        b["atlasRows"] = atlas_rows

    out_png = os.path.join(game.OUT_DIR, "art/block_atlas.png")
    os.makedirs(os.path.dirname(out_png), exist_ok=True)
    atlas.save(out_png + ".tmp", format="PNG", optimize=True)
    os.replace(out_png + ".tmp", out_png)

    prev = atlas.resize((atlas.width * 2, atlas.height * 2), Image.NEAREST)
    out_prev = os.path.join(game.OUT_DIR, "art/block_atlas_preview.png")
    prev.save(out_prev + ".tmp", format="PNG", optimize=True)
    os.replace(out_prev + ".tmp", out_prev)

    doc = {
        "schema": "art/block-atlas/1",
        "mapping": {
            "formula": "chipId = y*32 + x (row-major, y counted from the PNG top); "
                       "face variation ids in joined/block.jsonl are chip ids",
            "page_per_material": {"0": "a001", "1": "b001", "2": "c001 palette id -> pixel (id%16, id//16)",
                                  "3": "a001", "4": "lava (heuristic)"},
            "unity_uv": "tile (x,y) covers u in [x/32,(x+1)/32], v in [1-(y+1)/32, 1-y/32] (Unity v up)",
            "variations": "each face lists 6 chip ids (often a cyclic rotation of one 6-run); "
                          "the engine picks one per world position via xorshift; "
                          "<face>Variations gives the 6 atlas tile indices in data order",
            "blend_priority": "_BlendPriority not understood; ignored (see contract)",
        },
        "pages": PAGES,
        "tileSize": TILE, "atlasCols": COLS, "atlasRows": atlas_rows,
        "tiles": tiles_meta,
        "blocks": blocks_out,
        "coverage": {
            "blocks_total": len(rows),
            "blocks_covered": covered,
            "tiles_unique": n,
            "faces_proven": n_faces_proven,
            "faces_heuristic": n_faces_heuristic,
            "faces_empty": n_faces_empty,
        },
    }
    unity.write_json(os.path.join(game.OUT_DIR, "art/block_atlas.json"), doc)

    # ---- receipts ----
    print("atlas: %dx%d px, tiles=%d, cols=%d rows=%d" % (atlas.width, atlas.height, n, COLS, atlas_rows))
    print("coverage: blocks %d/%d, faces proven=%d heuristic=%d empty=%d" % (
        covered, len(rows), n_faces_proven, n_faces_heuristic, n_faces_empty))
    for p in ("png", "json"):
        fp = os.path.join(game.OUT_DIR, "art/block_atlas" + ("." + p))
        print("bytes %s: %d" % (os.path.basename(fp), os.path.getsize(fp)))
    print("bytes block_atlas_preview.png: %d" % os.path.getsize(out_prev))
    print("\nspot checks:")
    for key in sorted(spot):
        page, row, e = spot[key]
        print("  block %-3d %-12s mat=%s page=%s" % (key, e["name"] or "(air)", e["materialId"], page))
        for fname in FACES:
            print("      %-6s ids=%-42s tiles=%s" % (fname, row[FACE_KEYS[fname]], e[fname + "Variations"]))
    print("\npalette check (mat2 id -> pixel):")
    pal = imgs["c001"]
    for cid in (0, 1, 2, 13, 14, 15):
        print("  id %-2d pixel(%d,%d) = %s" % (cid, cid % 16, cid // 16, pal.getpixel((cid % 16, cid // 16))))
    # side-face spot check: block 2 left variants should read as dirt
    b2 = next(b for b in blocks_out if b["id"] == 2)
    for fname in ("top", "left"):
        t = cur[b2[fname + "Variations"][0]]
        st = list(t.resize((4, 4)).getdata())
        m = tuple(round(sum(p[i] for p in st) / len(st)) for i in range(3))
        print("  block 2 %s tile mean RGB=%s" % (fname, m))


if __name__ == "__main__":
    run()
