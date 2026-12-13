#!/usr/bin/env python3
"""Foreign keys between the GOP design tables: what each integer field points at.

Evidence and its order of strength are described in links.py. In short: the compiled
game's own row classes declare the target of most references; those are accepted and
then re-checked against the data. Fields without a declaration are NOT resolved by
the bare "95 % of values are keys of U" rule, because on these tables that rule is
not specific (it matches unrelated tables for the same field); they are reported
with their candidates instead.

Writes pipeline/out/data/_fk.json:
  "<Table>.<field>": {table, column, coverage, hits, values, method, declared, link,
                      candidates, hint?}        for every field holding integers
  "_meta":  how the file was produced and the counts per method
  "_graph": declared references between tables

usage: python3 -I pipeline/data/fk.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/data/
from common import game  # noqa: E402
import gop_tables  # noqa: E402
import links  # noqa: E402

# (meaning, table, field): references the data contract has to vouch for, by name.
VALIDATIONS = (
    ("recipe product", "CraftRecipeAsset", "_Item"),
    ("recipe materials", "CraftRecipeAsset", "_Materials"),
    ("recipe category", "CraftRecipeAsset", "_Category"),
    ("recipe craft animation", "CraftRecipeAsset", "_CraftEventType"),
    ("station is this item", "CraftStationAsset", "_ItemId"),
    ("station unlocked by recipe", "CraftStationAsset", "_RecipeId"),
    ("station recipe list", "CraftStationAsset", "_Recipes"),
    ("station extra recipes", "CraftStationAsset", "_RecipeExs"),
    ("block -> parameters", "BlockAsset", "_Param"),
    ("block -> room object", "BlockAsset", "_RoomObject"),
    ("block parameters -> item", "BlockParamAsset", "_Item"),
    ("block parameters -> drop items", "BlockParamAsset", "_DropItems"),
    ("block parameters -> level-condition drop", "BlockParamAsset", "_LevelConditionDropItem"),
    ("block parameters -> gimmick", "BlockParamAsset", "_Gimmick"),
    ("item -> name", "ItemAsset", "_ItemName"),
    ("item -> description", "ItemAsset", "_Description"),
    ("item -> use parameters", "ItemAsset", "_ItemUse"),
    ("item -> weapon parameters", "ItemAsset", "_ItemWeapon"),
    ("item -> armor parameters", "ItemAsset", "_ItemArmor"),
    ("item -> category", "ItemAsset", "_Category"),
    ("monster -> actor name", "MonsterAsset", "_ActorName"),
    ("monster -> action table", "MonsterAsset", "_ActionTable"),
    ("monster -> drop group", "MonsterAsset", "_DropGroup"),
    ("monster -> drop items", "MonsterAsset", "_DropItems"),
    ("monster -> gambit", "MonsterAsset", "_InitGambit"),
    ("monster group -> members", "MonsterGroupAsset", "_Monsters"),
    ("quest -> owner npc", "QuestAsset", "_Owner"),
    ("quest -> reward item", "QuestAsset", "_RewardItem"),
    ("quest -> prerequisite quests", "QuestAsset", "_ConditionQuests"),
    ("quest -> required items", "QuestAsset", "_ConditionItems"),
    ("quest -> marker dioramas", "QuestAsset", "_MarkerDioramas"),
    ("quest -> start wave", "QuestAsset", "_StartWave"),
    ("room -> name", "RoomAsset", "_RoomName"),
    ("room -> required objects", "RoomAsset", "_Objects"),
    ("room -> bonus table", "RoomAsset", "_BonusParams"),
    ("room -> help text", "RoomAsset", "_Help"),
    ("npc -> name text", "TownNpcAsset", "_Name"),
    ("npc -> actor name", "TownNpcAsset", "_ActorName"),
    ("npc -> job", "TownNpcAsset", "_Job"),
    ("npc -> talk table", "TownNpcAsset", "_TalkScene"),
    ("npc -> stage", "TownNpcAsset", "_Stage"),
    ("stage -> start diorama", "StageAsset", "_StartDiorama"),
    ("stage -> town diorama", "StageAsset", "_Town"),
    ("stage -> starting items", "StageAsset", "_Items"),
    ("diorama -> biome", "DioramaAsset", "_Biome"),
    ("diorama -> level area", "DioramaAsset", "_LevelArea"),
    ("blueprint -> item", "BlueprintAsset", "_Item"),
    ("blueprint -> name text", "BlueprintAsset", "_Name"),
    ("wave -> phases", "WaveAsset", "_Phase"),
    ("wave phase -> monsters", "WavePhaseAsset", "_Monsters"),
)
# Tables whose incoming references and name matches are printed in full.
TARGETS = ("ItemAsset", "BlockAsset", "BlockParamAsset", "MonsterAsset", "CraftStationAsset", "BlueprintAsset",
           "QuestAsset", "RoomAsset", "TownNpcAsset")
WORDS = (("Item", "ItemAsset"), ("Block", None), ("Monster", "MonsterAsset"), ("CraftStation", "CraftStationAsset"),
         ("Blueprint", "BlueprintAsset"), ("Quest", "QuestAsset"), ("Room", "RoomAsset"), ("Npc", "TownNpcAsset"))


def short(name):
    """ItemAsset -> Item, for compact printing."""
    return name[:-len("Asset")] if name and name.endswith("Asset") else (name or "-")


def print_table(title, lines):
    print()
    print(title)
    for line in lines:
        print(line)


def main():
    game.require_game()
    gop = gop_tables.Gop()
    refs = links.infer(gop, gop_tables.ints_of)
    flat = {}
    counts = {}
    reasons = {}
    pairs = single = 0
    for table, fields in refs.items():
        for field, rec in fields.items():
            counts[rec["method"]] = counts.get(rec["method"], 0) + 1
            if rec["reason"]:
                reasons[rec["reason"]] = reasons.get(rec["reason"], 0) + 1
            out = {k: rec[k] for k in ("table", "column", "coverage", "hits", "values", "method", "declared", "link",
                                        "candidates", "candidateCount", "reason")}
            if "hint" in rec:
                out["hint"] = rec["hint"]
            if "labelAgreement" in rec:
                out["labelAgreement"] = rec["labelAgreement"]
            if rec["method"].startswith("declared") and rec["table"] and rec["coverage"] < links.THRESHOLD:
                out["warning"] = "declared by the game but only %.1f %% of the values resolve" % (100 * rec["coverage"])
            flat["%s.%s" % (table, field)] = out
            pairs += rec["candidateCount"]
            single += 1 if rec["candidateCount"] == 1 else 0
    declared = {k: v for k, v in flat.items() if v["table"]}
    low = {k: v for k, v in declared.items() if v["coverage"] < links.THRESHOLD}
    graph = {}
    for name, rec in declared.items():
        src = name.split(".")[0]
        graph.setdefault(rec["table"], {}).setdefault("referencedBy", []).append(name)
        graph.setdefault(src, {}).setdefault("references", []).append("%s -> %s" % (name.split(".", 1)[1], short(rec["table"])))
    meta = {
        "source": "pipeline/out/data/gop (export_gop.py) + pipeline/out/types/gop_types.json (pipeline/types/classes.py)",
        "threshold": links.THRESHOLD,
        "typeMapAvailable": bool(gop.types()),
        "methods": {
            "declared-link": "the C# row class declares a companion field <F>Struct typed as a concrete XStruct -> table XAsset; re-checked on the data",
            "declared-type": "the field's declared C# type is a BOX.GOP.XId enum -> table XAsset",
            "declared-link-base": "companion field typed as the abstract GOP_Struct: the concrete table depends on context (see candidates)",
            "unresolved": "no declaration; table is null, candidates are the tables holding >= 95 % of the values",
        },
        "counts": counts,
        "unresolvedReasons": reasons,
        "declaredReferences": len(declared),
        "declaredBelowThreshold": len(low),
        "bareRule": {"fieldTablePairsPassing95": pairs, "fieldsWithExactlyOnePassingTable": single},
    }
    game.dump_json("data/_fk.json", {"_meta": meta, "_graph": graph, **flat})
    print("fields holding integers: %d" % len(flat))
    for method in sorted(counts, key=lambda m: -counts[m]):
        print("  %-18s %4d  %s" % (method, counts[method], meta["methods"][method]))
    for reason in sorted(reasons, key=lambda r: -reasons[r]):
        print("    unresolved: %-58s %4d" % (reason, reasons[reason]))
    print("declared references: %d, of which below %.0f %% coverage: %d" % (len(declared), 100 * links.THRESHOLD, len(low)))
    print("bare 95%% rule alone: %d field/table pairs pass, %d fields have exactly one passing table" % (pairs, single))
    print("wrote %s" % os.path.join(game.OUT_DIR, "data", "_fk.json"))

    lines = ["%-30s %-34s %-22s %6s %6s  %-7s %-6s %s" % (
        "meaning", "table.field", "declared target", "values", "hits", "cover", "label", "other tables holding >= 95 %")]
    for meaning, table, field in VALIDATIONS:
        rec = refs.get(table, {}).get(field)
        if rec is None or not rec["table"]:
            lines.append("%-30s %-34s NOT RESOLVED (%s)" % (meaning, "%s.%s" % (table, field), rec and rec["reason"]))
            continue
        others = [short(c["table"]) for c in rec["candidates"] if c["table"] != rec["table"]][:5]
        lines.append("%-30s %-34s %-22s %6d %6d  %-7s %-6s %s" % (
            meaning, "%s.%s" % (table, field), short(rec["table"]), rec["values"], rec["hits"],
            "%.4f" % rec["coverage"], rec.get("labelAgreement"), ",".join(others)))
    print_table("Explicit validations: coverage = share of non-zero values that are keys of the target table; label = share of rows whose Japanese label contains the referenced row's label", lines)

    for target in TARGETS:
        lines = []
        for table in gop.base_tables:
            for field, rec in refs.get(table, {}).items():
                if rec["table"] == target:
                    lines.append("  <- %-40s coverage %.4f  values %-5d label %s" % (
                        "%s.%s" % (table, field), rec["coverage"], rec["values"], rec.get("labelAgreement")))
        print_table("References INTO %s (%d declared):" % (target, len(lines)), lines)
    for word, target in WORDS:
        lines = []
        for table in gop.base_tables:
            for field, rec in refs.get(table, {}).items():
                if word.lower() in field.lower():
                    why = "-> %s" % short(rec["table"]) if rec["table"] else "(%s)" % (rec["reason"] or rec["method"])[:44]
                    lines.append("  %-46s %-16s %s" % ("%s.%s" % (table, field), (rec["declared"] or "?")[:16], why))
        print_table("Fields named *%s* (%d):" % (word, len(lines)), lines[:28] + (["  ..."] if len(lines) > 28 else []))


if __name__ == "__main__":
    main()
