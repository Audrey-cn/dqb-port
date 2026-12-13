"""Read the original quest blueprints and actor sites. No writes to the source build.
Run from repo: .venv/bin/python -I engine/scripts/export-quest-blueprints.py
"""
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
from common import game  # noqa: E402

OUT = ROOT / "pipeline/out"
GOP = OUT / "data/gop"


def table(name):
    rows = json.loads((GOP / f"{name}Asset.json").read_text())["assetList"]
    return {r["_key"]: r for r in rows}


def extract():
    assets = game.load("bd3e6c281b8d5ef03a17c255116a182d.bundle")
    source = {path.split("/")[-1][:-6].lower(): obj for path, obj in game.assets(assets)
              if path.startswith("Assets/Game/Bundles/Blueprint/Data/") and path.endswith(".asset")}
    refs = table("Blueprint")
    plans = {}
    for quest in table("Quest").values():
        if not quest["_Stage"] or quest["_QuestType"] != 1:
            continue
        key = quest["_CompleteArgs"][0]
        bp = refs[key]
        src = source[bp["_FileName"].lower()].parse_as_dict()
        # Signed object code: blocks positive, BGParts negative, original orientation.
        cells = []
        for row in src["m_Objects"]:
            props = row["data"]
            block, part = props["m_uBlock"], props["m_uBGParts"]
            assert bool(block) != bool(part)
            cells.append([row["x"], row["y"], row["z"], block or -part, props["m_uDir"]])
        assert len(cells) == len({tuple(c[:3]) for c in cells})
        plans[key] = dict(id=key, item=bp["_Item"], cells=cells)
    assert len(plans) == 14
    sites = {}
    resources = table("DioramaResource")
    for key, d in table("Diorama").items():
        if not d["_Stage"] or not d["_Resource"]:
            continue
        name = resources[d["_Resource"]]["_FileName"]
        path = OUT / "world" / (name + ".header.json")
        if not path.exists():
            continue
        header = json.loads(path.read_text())
        for npc in header["npcs"]:
            sites.setdefault(str(d["_Stage"]) + "/" + str(npc["npcId"]), []).append(key)
    return dict(plans=plans, sites=sites)


if __name__ == "__main__":
    out = OUT / "data/runtime/quest-blueprints.json"
    result = extract()
    out.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    print("Wrote", out, len(result["plans"]), "plans", len(result["sites"]), "actor keys")
