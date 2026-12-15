#!/usr/bin/env python3
"""Denormalized join tables for the runtime: entity rows with ja/zh/tw/en labels resolved.

Ten entities are assembled -- item, block, craft_recipe, craft_station, blueprint,
monster, quest, room, town_npc, stage. Each output row is the raw GOP row verbatim
plus resolved labels:

  name         {ja, zh, tw, en} display name; null where the build holds none
  nameSource   how name was resolved (label table and fields, or the _jlabel fallback)
  description  {ja, zh, tw, en} item descriptions / room help text
  actorName    {ja, zh, tw, en} grammar-aware actor names (monster, town_npc)
  kindName     {ja, zh, tw, en} room-type names (room, from RoomNameAsset)

Label tables are joined by ``_key``: every localized variant holds the same keys as
its default table (measured in _schema.json _meta.variantAlignment: byKey = 1.0 for
211/211 variant tables). Language keys: ja = default table, zh = CH (simplified
Chinese), tw = TW (traditional Chinese), en = EN. The other language codes
(KR DE FR ES IT LE PB) live in the same variant tables and resolve with the same
recipe. Untranslated rows keep their Japanese text; that is the build's data.

Output is JSONL (one compact UTF-8 JSON object per line) under
pipeline/out/data/joined/, plus a _index.json describing every table. JSONL keeps
the payload small (a single pretty-printed JSON of the same rows is ~3x larger) and
streams line by line in the runtime.

usage: python3 -I pipeline/data/joined.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/data/
from common import game  # noqa: E402
import gop_tables  # noqa: E402

# Language output key -> localized table suffix ("" = the default table).
LANGS = (("ja", ""), ("zh", "CH"), ("tw", "TW"), ("en", "EN"))
# Which field of a label table carries the string, per output language.
LABEL_FIELDS = {
    "ItemNameAsset": {"ja": "_Name", "zh": "_Name", "tw": "_Name", "en": "_Name"},
    "ItemDescriptionTextAsset": {"ja": "_Text", "zh": "_Text", "tw": "_Text", "en": "_Text"},
    "TextAsset": {"ja": "_Text", "zh": "_Text", "tw": "_Text", "en": "_Text"},
    "ActorNameAsset": {"ja": "_JaText", "zh": "_Sgl", "tw": "_Sgl", "en": "_Sgl"},
    "RoomNameAsset": {"ja": "_jlabel", "zh": "_Sgl", "tw": "_Sgl", "en": "_Sgl"},
}
OUT_DIR = "data/joined"


class Ctx:
    """Every table the joins need, kept by key for the whole run."""

    def __init__(self, gop):
        self.gop = gop
        self._tables = {}
        self._text_by_string = None

    def table(self, name):
        if name not in self._tables:
            self._tables[name] = {r["_key"]: r for r in self.gop.rows(name)}
        return self._tables[name]

    def labels(self, base, key):
        """{ja, zh, tw, en} from one row of a label table; null where absent or empty."""
        fields = LABEL_FIELDS[base]
        out = {}
        for lang, suffix in LANGS:
            name = base + suffix
            val = None
            if name in self.gop.index:
                row = self.table(name).get(key)
                if row is not None:
                    v = row.get(fields[lang])
                    if not (isinstance(v, str) and v) and lang == "ja":
                        v = row.get("_Sgl")  # ActorName: _JaText can be empty while _Sgl holds the name
                    if isinstance(v, str) and v:
                        val = v
            out[lang] = val
        return out

    def text_by_string(self):
        """{_Text: [keys]} over TextAsset, for the stage-name exact match."""
        if self._text_by_string is None:
            idx = {}
            for r in self.table("TextAsset").values():
                if isinstance(r.get("_Text"), str) and r["_Text"]:
                    idx.setdefault(r["_Text"], []).append(r["_key"])
            self._text_by_string = idx
        return self._text_by_string


def filled(labels):
    return any(v for v in labels.values())


def name_record(labels, source, row, ctx):
    """Apply the _jlabel fallback: a row without resolvable text still has a design label."""
    if filled(labels):
        return labels, source
    lab = row.get("_jlabel")
    if isinstance(lab, str) and lab:
        return {"ja": lab, "zh": None, "tw": None, "en": None}, "_jlabel"
    return labels, source


# -- entity assemblers -------------------------------------------------------

def assemble_item(rows, ctx):
    out = []
    for r in rows:
        name = ctx.labels("ItemNameAsset", r["_ItemName"]) if r.get("_ItemName") else None
        if name is None:
            name = {lang: None for lang, _ in LANGS}
        name, src = name_record(name, "ItemNameAsset[_ItemName]._Name", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        if r.get("_Description"):
            row["description"] = ctx.labels("ItemDescriptionTextAsset", r["_Description"])
        out.append(row)
    return out, ["name", "description"], ["ItemNameAsset[_ItemName]", "ItemDescriptionTextAsset[_Description]"]


def assemble_block(rows, ctx):
    out = []
    for r in rows:
        name = {lang: None for lang, _ in LANGS}
        src = "none"
        param = ctx.table("BlockParamAsset").get(r["_Param"]) if r.get("_Param") else None
        if param is not None and param.get("_Item"):
            name = ctx.labels("ItemNameAsset", ctx.table("ItemAsset").get(param["_Item"], {}).get("_ItemName", 0))
            src = "BlockParamAsset[_Param]._Item -> ItemNameAsset._Name"
        name, src = name_record(name, src, r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["BlockParamAsset[_Param]._Item -> ItemNameAsset"]


def assemble_craft_recipe(rows, ctx):
    out = []
    for r in rows:
        name = {lang: None for lang, _ in LANGS}
        src = "none"
        item = ctx.table("ItemAsset").get(r["_Item"]) if r.get("_Item") else None
        if item is not None and item.get("_ItemName"):
            name = ctx.labels("ItemNameAsset", item["_ItemName"])
            src = "ItemAsset[_Item]._ItemName -> ItemNameAsset._Name"
        name, src = name_record(name, src, r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["ItemAsset[_Item] -> ItemNameAsset"]


def assemble_craft_station(rows, ctx):
    out = []
    for r in rows:
        name = {lang: None for lang, _ in LANGS}
        src = "none"
        item = ctx.table("ItemAsset").get(r["_ItemId"]) if r.get("_ItemId") else None
        if item is not None and item.get("_ItemName"):
            name = ctx.labels("ItemNameAsset", item["_ItemName"])
            src = "ItemAsset[_ItemId]._ItemName -> ItemNameAsset._Name"
        name, src = name_record(name, src, r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["ItemAsset[_ItemId] -> ItemNameAsset"]


def assemble_blueprint(rows, ctx):
    out = []
    for r in rows:
        name = ctx.labels("TextAsset", r["_Name"]) if r.get("_Name") else {lang: None for lang, _ in LANGS}
        name, src = name_record(name, "TextAsset[_Name]._Text", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["TextAsset[_Name]"]


def assemble_monster(rows, ctx):
    out = []
    for r in rows:
        name = ctx.labels("TextAsset", r["_Name"]) if r.get("_Name") else {lang: None for lang, _ in LANGS}
        name, src = name_record(name, "TextAsset[_Name]._Text", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        if r.get("_ActorName"):
            row["actorName"] = ctx.labels("ActorNameAsset", r["_ActorName"])
        out.append(row)
    return out, ["name", "actorName"], ["TextAsset[_Name]", "ActorNameAsset[_ActorName]"]


def assemble_quest(rows, ctx):
    out = []
    for r in rows:
        # No declared name reference: the design label is the only name the tables carry.
        name, src = name_record({lang: None for lang, _ in LANGS}, "none", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["_jlabel only (no name FK in QuestAsset)"]


def assemble_room(rows, ctx):
    out = []
    for r in rows:
        name = ctx.labels("TextAsset", r["_Name"]) if r.get("_Name") else {lang: None for lang, _ in LANGS}
        name, src = name_record(name, "TextAsset[_Name]._Text", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        if r.get("_RoomName"):
            row["kindName"] = ctx.labels("RoomNameAsset", r["_RoomName"])
        if r.get("_Help"):
            row["description"] = ctx.labels("TextAsset", r["_Help"])
        out.append(row)
    return out, ["name", "kindName", "description"], ["TextAsset[_Name]", "RoomNameAsset[_RoomName]", "TextAsset[_Help]"]


def assemble_town_npc(rows, ctx):
    out = []
    for r in rows:
        name = ctx.labels("TextAsset", r["_Name"]) if r.get("_Name") else {lang: None for lang, _ in LANGS}
        name, src = name_record(name, "TextAsset[_Name]._Text", r, ctx)
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        if r.get("_ActorName"):
            row["actorName"] = ctx.labels("ActorNameAsset", r["_ActorName"])
        out.append(row)
    return out, ["name", "actorName"], ["TextAsset[_Name]", "ActorNameAsset[_ActorName]"]


def assemble_stage(rows, ctx):
    out = []
    for r in rows:
        name, src = name_record({lang: None for lang, _ in LANGS}, "none", r, ctx)
        # The chapter stages name themselves exactly like one TextAsset row;
        # pull its translations when the match is unique (rows 1-4 -> TextAsset 402-405).
        lab = r.get("_jlabel")
        if isinstance(lab, str) and lab:
            keys = ctx.text_by_string().get(lab, [])
            if len(keys) == 1:
                for lang, val in ctx.labels("TextAsset", keys[0]).items():
                    if val:
                        name[lang] = val
                src = "_jlabel + TextAsset exact match"
        row = dict(r)
        row["name"] = name
        row["nameSource"] = src
        out.append(row)
    return out, ["name"], ["_jlabel (+ TextAsset exact match for chapter names)"]


ENTITIES = (
    ("item", "ItemAsset", assemble_item),
    ("block", "BlockAsset", assemble_block),
    ("craft_recipe", "CraftRecipeAsset", assemble_craft_recipe),
    ("craft_station", "CraftStationAsset", assemble_craft_station),
    ("blueprint", "BlueprintAsset", assemble_blueprint),
    ("monster", "MonsterAsset", assemble_monster),
    ("quest", "QuestAsset", assemble_quest),
    ("room", "RoomAsset", assemble_room),
    ("town_npc", "TownNpcAsset", assemble_town_npc),
    ("stage", "StageAsset", assemble_stage),
)


def coverage(rows, label_field):
    """Rows whose label dict holds a non-empty string, per language."""
    return {lang: sum(1 for r in rows if r.get(label_field, {}).get(lang)) for lang, _ in LANGS}


def main():
    game.require_game()
    gop = gop_tables.Gop()
    ctx = Ctx(gop)
    out_dir = os.path.join(game.OUT_DIR, OUT_DIR)
    os.makedirs(out_dir, exist_ok=True)

    index = {
        "_meta": {
            "source": "pipeline/out/data/gop (export_gop.py)",
            "joinKey": "_key (== _SelfId); localized variants align on _key (211/211 tables, see _schema.json)",
            "languages": {
                "ja": "the default (unsuffixed) table",
                "zh": "variant CH - simplified Chinese",
                "tw": "variant TW - traditional Chinese",
                "en": "variant EN",
            },
            "fallback": "rows without resolvable label text keep the raw _jlabel design label in name.ja (nameSource = '_jlabel')",
            "untranslated": "variant rows that were never translated keep their Japanese text (the build's data, not a bug)",
            "otherLanguages": "KR DE FR ES IT LE PB resolve with the same recipe on their variant tables",
        },
        "tables": {},
    }
    print("%-13s %6s %6s %6s %6s %6s %6s  %-52s %s" % (
        "table", "rows", "ja", "zh", "tw", "en", "ja+zh+en", "FK-resolved label columns", "bytes"))
    for name, table, assemble in ENTITIES:
        rows = gop.rows(table)
        joined, label_fields, fk_cols = assemble(rows, ctx)
        path = os.path.join(out_dir, "%s.jsonl" % name)
        with open(path, "w", encoding="utf-8") as f:
            for row in joined:
                f.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
        bytes_ = os.path.getsize(path)
        cov = coverage(joined, "name")
        all3 = sum(1 for r in joined if all(r.get("name", {}).get(l) for l in ("ja", "zh", "en")))
        index["tables"][name] = {
            "file": "%s.jsonl" % name,
            "source": table,
            "class": gop.index[table]["class"],
            "rows": len(joined),
            "addedFields": label_fields,
            "fkResolvedColumns": fk_cols,
            "nameCoverage": cov,
            "nameJaZhEnRows": all3,
            "bytes": bytes_,
        }
        print("%-13s %6d %6d %6d %6d %6d %9d  %-52s %d" % (
            name, len(joined), cov["ja"], cov["zh"], cov["tw"], cov["en"], all3, "; ".join(fk_cols), bytes_))
    game.dump_json("data/joined/_index.json", index)
    total = sum(t["bytes"] for t in index["tables"].values())
    print("total joined payload: %d bytes over %d tables" % (total, len(ENTITIES)))
    print("wrote %s (+ _index.json)" % out_dir)


if __name__ == "__main__":
    main()
