#!/usr/bin/env python3
"""Export the REAL island Biomemap stages (stage1..5).

Input: TextAssets `Assets/Game/Bundles/Biomemap/stage1..5.bytes` from the Diorama
bundle `396f9d393281a1e25a506f3ac77dc955.bundle`.

Layout (verified by probe_terrain.py / probe_sources.py):
  byte 0..1   u8 width, u8 height (96, 96)
  byte 2..    width*height little-endian u16 cells, index = x + z*width

  low byte  = BiomeAsset._key (7 = 海 sea), the real biome id
  high byte = land modifier / flag (NOT clipped: stages 1-5 carry 0..17)

Outputs (pipeline/out/world/):
  biomap_stageN.json  {schema, stage, width, height, cells, biome, flags, ...}
  biomap_stageN.bin   9216 u16 little-endian cells (dims live in the JSON)

The PNG-derived `engine/public/assets/real/tables/biomemap_stage1.json` is
cross-checked here (biomeCells vs the real low bytes); expect a large diff.

usage: .venv/bin/python -I pipeline/world/export_biomap.py
"""
from __future__ import annotations

import collections
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from world import probe_terrain as pt  # noqa: E402

OUT = os.path.join(game.OUT_DIR, "world")
GOP = os.path.join(game.OUT_DIR, "data", "gop")
OLD_STAGE1 = os.path.join(
    game.REPO, "engine", "public", "assets", "real", "tables", "biomemap_stage1.json"
)
SCHEMA = "world/biomap/1"
SEA_BIOME = 7


def load_labels() -> dict[int, str]:
    """BiomeAsset._key -> _jlabel ("" rows stay unnamed)."""
    path = os.path.join(GOP, "BiomeAsset.json")
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    rows = doc.get("assetList", doc if isinstance(doc, list) else [])
    return {int(row["_key"]): str(row.get("_jlabel") or "") for row in rows}


def parse_stage(raw: bytes) -> tuple[int, int, list[int]]:
    width, height = raw[0], raw[1]
    count = width * height
    if len(raw) != 2 + 2 * count:
        raise ValueError("unexpected biomap length %d for %dx%d" % (len(raw), width, height))
    cells = [int.from_bytes(raw[2 + 2 * i:4 + 2 * i], "little") for i in range(count)]
    return width, height, cells


def write_stage(stage: int, width: int, height: int, cells: list[int]) -> dict:
    doc = {
        "schema": SCHEMA,
        "stage": stage,
        "width": width,
        "height": height,
        "cells": cells,
        "biome": [cell & 0xFF for cell in cells],
        "flags": [cell >> 8 for cell in cells],
        "byteOrder": "little-endian",
        "cellIndex": "x + z*width (x fastest)",
        "source": "Assets/Game/Bundles/Biomemap/stage%d.bytes (TextAsset, %dx%d u16 LE)"
        % (stage, width, height),
        "note": "cells = (flags << 8) | biome; biome = BiomeAsset._key (7 = sea); "
                "flags = land modifier (real, not clipped to 0..8).",
    }
    json_path = os.path.join(OUT, "biomap_stage%d.json" % stage)
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, sort_keys=False)
        f.write("\n")
    bin_path = os.path.join(OUT, "biomap_stage%d.bin" % stage)
    with open(bin_path, "wb") as f:
        f.write(b"".join(int(cell).to_bytes(2, "little") for cell in cells))
    return {"json": json_path, "bin": bin_path, "bytes": os.path.getsize(json_path)}


def report_stage(stage: int, width: int, height: int, cells: list[int], labels: dict[int, str]) -> dict:
    total = len(cells)
    biome_counts = collections.Counter(cell & 0xFF for cell in cells)
    flags = collections.Counter(cell >> 8 for cell in cells)
    sea = biome_counts.get(SEA_BIOME, 0)
    print("=" * 96)
    print("stage%d  %dx%d cells=%d  distinct biome ids=%d  distinct u16=%d  sea=%d (%.2f%%)"
          % (stage, width, height, total, len(biome_counts), len(set(cells)), sea,
             100.0 * sea / total))
    print("  flag histogram: %s" % dict(sorted(flags.items())))
    print("  top 10 biome ids by area:")
    for biome, count in biome_counts.most_common(10):
        label = labels.get(biome, "")
        print("    id %4d  %6d cells  %6.2f%%  %s" % (biome, count, 100.0 * count / total, label))
    return {
        "stage": stage,
        "width": width,
        "height": height,
        "cells": total,
        "distinctBiomes": len(biome_counts),
        "distinctU16": len(set(cells)),
        "seaCells": sea,
        "seaFraction": sea / total,
        "flags": dict(sorted(flags.items())),
        "biomeCounts": dict(sorted(biome_counts.items())),
    }


def cross_check_old(stage1_biome: list[int], stage1_flags: list[int]) -> None:
    if not os.path.isfile(OLD_STAGE1):
        print("\ncross-check: old PNG-derived table missing at %s" % OLD_STAGE1)
        return
    with open(OLD_STAGE1, encoding="utf-8") as f:
        old = json.load(f)
    old_cells = old.get("biomeCells") or []
    old_high = old.get("high") or []
    if len(old_cells) != len(stage1_biome):
        print("\ncross-check: old table has %d cells, real has %d" % (len(old_cells), len(stage1_biome)))
        return
    diff = sum(1 for a, b in zip(old_cells, stage1_biome) if a != b)
    diff_high = sum(1 for a, b in zip(old_high, stage1_flags) if a != b) if len(old_high) == len(stage1_flags) else None
    agree = len(stage1_biome) - diff
    print("\ncross-check vs PNG-derived engine table (%s):" % OLD_STAGE1)
    print("  biomeCells vs real low byte: %d/%d differ (%.2f%%), %d agree"
          % (diff, len(stage1_biome), 100.0 * diff / len(stage1_biome), agree))
    if diff_high is None:
        print("  high[] length mismatch -> flag comparison skipped")
    else:
        print("  high[] vs real high byte: %d/%d differ (%.2f%%)"
              % (diff_high, len(stage1_flags), 100.0 * diff_high / len(stage1_flags)))
    # Which ids the approximation invented vs the real top ids.
    old_top = collections.Counter(old_cells).most_common(8)
    real_top = collections.Counter(stage1_biome).most_common(8)
    print("  old top ids:  %s" % old_top)
    print("  real top ids: %s" % real_top)


def main():
    labels = load_labels()
    maps = pt.load_biomemaps()
    if sorted(maps) != ["stage%d" % n for n in range(1, 6)]:
        raise SystemExit("expected stage1..5, got %s" % sorted(maps))
    os.makedirs(OUT, exist_ok=True)
    reports = []
    first_biome: list[int] = []
    first_flags: list[int] = []
    for stage in range(1, 6):
        width, height, cells = parse_stage(maps["stage%d" % stage])
        # Round-trip: the .bin we write must re-read to the same u16 sequence.
        written = write_stage(stage, width, height, cells)
        with open(written["bin"], "rb") as f:
            blob = f.read()
        reread = [int.from_bytes(blob[2 * i:2 * i + 2], "little") for i in range(len(cells))]
        if reread != cells:
            raise SystemExit("stage%d .bin round-trip failed" % stage)
        if stage == 1:
            first_biome = [cell & 0xFF for cell in cells]
            first_flags = [cell >> 8 for cell in cells]
        reports.append(report_stage(stage, width, height, cells, labels))
        print("  wrote %s (%d B) + %s (%d B)"
              % (os.path.relpath(written["json"], game.REPO), written["bytes"],
                 os.path.relpath(written["bin"], game.REPO), len(blob)))
    cross_check_old(first_biome, first_flags)
    with open(os.path.join(OUT, "_biomap_index.json"), "w", encoding="utf-8") as f:
        json.dump({"schema": SCHEMA, "count": len(reports), "stages": reports},
                  f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("\nwrote %d stage JSON+BIN pairs and _biomap_index.json -> %s"
          % (len(reports), os.path.relpath(OUT, game.REPO)))


if __name__ == "__main__":
    main()
