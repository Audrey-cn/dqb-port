#!/usr/bin/env python3
"""Export the cave-route parameters used by BiomeMap.MakeCave (W16-WORLDGEN).

The game reads `StageLevelAreaAsset._BiomeCave` (a BiomeCaveAsset key) for each
stage level area, then `BiomeCaveStruct` supplies:

    _EntranceNumMin/Max  (+0x54/+0x55)  entrance count range
    _RouteLengthMin/Max  (+0x56/+0x57)  route length range
    _RouteBranchRate     (+0x58)        % chance to keep branching
    _RewardRate          (+0x59)        % chance a route cell is a reward room

Evidence: pipeline/out/spec/worldgen/rva_657480_BOX.BiomeMap$$MakeCave.c
(this reads +0x54/+0x55 for the entrance count and +0x56/+0x57/+0x58 in the
recursive MakeCave), rva_6579A0, and
pipeline/out/spec/worldgen-w16/rva_657480... plus the exported GOP tables
`BiomeCaveAsset.json` / `StageLevelAreaAsset.json`.

Mapping stage level index -> row:
  * stages 1-4: StageLevelAreaAsset labels `ステージNレベルM` (M = 1..)
  * stage 5: the island biomap is the free-craft map, labels
    `フリークラフト...`; rows are used in key order with `フリークラフト
    ウェーブ` appended as index 18. Flags 19 has no row and falls back to the
    common cave row (36), reported as `fallback`.

Output: pipeline/out/world/cave_routes.json (schema world/cave-routes/1).

usage: .venv/bin/python -I pipeline/world/export_cave_routes.py
"""
from __future__ import annotations

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

GOP = os.path.join(game.OUT_DIR, "data", "gop")
OUT = os.path.join(game.OUT_DIR, "world")
SCHEMA = "world/cave-routes/1"
STAGE_LABEL = re.compile(r"^ステージ(\d+)レベル(\d+)$")


def load_rows(name: str) -> list[dict]:
    path = os.path.join(GOP, name)
    with open(path, encoding="utf-8") as f:
        doc = json.load(f)
    rows = doc.get("assetList", doc if isinstance(doc, list) else [])
    return [row for row in rows if isinstance(row, dict)]


def cave_params(row: dict) -> dict:
    return {
        "entranceMin": int(row.get("_EntranceNumMin", 0)),
        "entranceMax": int(row.get("_EntranceNumMax", 0)),
        "routeMin": int(row.get("_RouteLengthMin", 0)),
        "routeMax": int(row.get("_RouteLengthMax", 0)),
        "branchRate": int(row.get("_RouteBranchRate", 0)),
        "rewardRate": int(row.get("_RewardRate", 0)),
        "caveId": int(row.get("_key", 0)),
    }


def main() -> None:
    stage_rows = load_rows("StageLevelAreaAsset.json")
    cave_rows = load_rows("BiomeCaveAsset.json")
    caves = {int(row["_key"]): row for row in cave_rows}

    stages: dict[str, dict[str, dict]] = {str(stage): {} for stage in range(1, 6)}
    unresolved: list[str] = []
    for row in stage_rows:
        label = str(row.get("_jlabel") or "")
        match = STAGE_LABEL.match(label)
        if match is None:
            continue
        stage, level = int(match.group(1)), int(match.group(2))
        if stage not in range(1, 5):
            continue
        cave_id = int(row.get("_BiomeCave", 0))
        if cave_id == 0:
            # Boss levels are plain dioramas: no cave route row.
            stages[str(stage)][str(level)] = {**cave_params({}), "caveId": 0,
                                               "source": "StageLevelAreaAsset has _BiomeCave 0"}
            continue
        cave = caves.get(cave_id)
        if cave is None:
            unresolved.append("stage%d level%d -> missing BiomeCaveAsset %d" % (stage, level, cave_id))
            continue
        stages[str(stage)][str(level)] = cave_params(cave)

    # Stage 5 (free craft island): flags 1..17 are the ordered フリークラフト
    # rows, 18 is フリークラフトウェーブ, 19 falls back to the common row 36.
    freecraft = [row for row in stage_rows if str(row.get("_jlabel") or "").startswith("フリークラフト")]
    freecraft.sort(key=lambda row: int(row["_key"]))
    for index, row in enumerate(freecraft, start=1):
        if index > 18:
            break
        cave_id = int(row.get("_BiomeCave", 0))
        cave = caves.get(cave_id)
        if cave is None:
            unresolved.append("stage5 freecraft index %d -> missing BiomeCaveAsset %d" % (index, cave_id))
            continue
        stages["5"][str(index)] = cave_params(cave)
    common = caves.get(36)
    if common is not None:
        stages["5"]["19"] = {**cave_params(common), "fallback": True}

    if unresolved:
        for line in unresolved:
            print("unresolved: " + line)
    if not stages["1"]:
        raise SystemExit("stage 1 has no cave rows; StageLevelAreaAsset labels changed?")

    doc = {
        "schema": SCHEMA,
        "source": "pipeline/out/data/gop/{StageLevelAreaAsset,BiomeCaveAsset}.json",
        "evidence": [
            "pipeline/out/spec/worldgen/rva_657480_BOX.BiomeMap$$MakeCave.c",
            "pipeline/out/spec/worldgen/rva_6579A0_BOX.BiomeMap$$MakeCave.c",
        ],
        "note": (
            "Per stage, the level-area index (biomap high byte) -> BiomeCaveStruct "
            "parameters read by MakeCave: entrance count, route length, branch rate, "
            "reward rate (fields +0x54..+0x59). Stages 1-4 come from labels "
            "'ステージNレベルM'; stage 5 free-craft rows are ordered by key."
        ),
        "stages": stages,
        "unresolved": unresolved,
    }
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "cave_routes.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("wrote %s" % os.path.relpath(path, game.REPO))
    for stage, levels in stages.items():
        print("  stage %s: %d level rows" % (stage, len(levels)))


if __name__ == "__main__":
    main()
