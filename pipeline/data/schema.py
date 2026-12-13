#!/usr/bin/env python3
"""Schema of every GOP design table: fields, JSON types, value domains and enums.

Reads the export (pipeline/out/data/gop) and, when present, the compiled game's type
map (pipeline/out/types). For each table it records the script class, the row count,
every field with its inferred JSON type and array length(s), and for integer fields
the observed value range and distinct values (up to 64). Where a field's values are
an enum, the enum is named and its members and Japanese labels are embedded.

Where the enum of a field comes from, strongest first:
  declared       the C# field is of an enum type (``BOX.GOP.ItemId`` for ``_SelfId``)
  declared-link  the C# class declares ``<F>Struct`` as a concrete ``XStruct``: the
                 values are ids in table ``XAsset``, i.e. members of ``BOX.GOP.XId``
  name+subset    the field is a plain ``uint`` but its name matches an enum of the
                 compiled game (``_QuestType`` in QuestAsset -> ``QuestTypeId``,
                 ``_Kind`` in ItemAsset -> ``ItemKindId``) and every observed value
                 is a member of that enum
Fields that are plain integers without such an enum (counts, levels, hit points)
get ``enum: null``.

Writes pipeline/out/data/_schema.json.

usage: python3 -I pipeline/data/schema.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/data/
from common import game  # noqa: E402
import gop_tables  # noqa: E402
import links  # noqa: E402

MAX_VALUES = 64          # distinct values up to this number are listed
MAX_EMBEDDED_MEMBERS = 64  # enums up to this many members are embedded, larger ones are only named
KEY_FIELDS = ("_key", "_SelfId", "_JLabel", "_jlabel")


def enum_domain(table, field, declared, link, non_zero, enums, by_short):
    """Which enum do the values of this field belong to? (dict with name + method, or None)."""
    gop_prefix = "BOX.GOP."
    if declared in enums:
        return {"name": declared, "method": "declared"}
    target = links.struct_to_table(link)
    if target is not None:
        name = gop_prefix + target[:-len("Asset")] + "Id"
        if name in enums:
            return {"name": name, "method": "declared-link"}
    if link == links.BASE_STRUCT:
        return None  # a reference into "some" table: its targets are listed in _fk.json
    bare = field.lstrip("_")
    entity = table[:-len("Asset")]
    tail = bare + "Id"

    def fits(name):
        return set(non_zero) <= {v for v in enums[name]["members"].values() if v is not None}

    def tight(name):  # the field uses a fair share of the enum: guards the looser name rules
        return len(enums[name]["members"]) <= 4 * len(set(non_zero)) + 12

    # Exact name rules: <Field>Id, or <Table><Field>Id (QuestAsset._QuestType -> QuestTypeId).
    exact = [gop_prefix + c for c in (tail, entity + tail)]
    for name in exact:
        if name in enums and fits(name):
            return {"name": name, "method": "name+subset"}
    # Looser name rules, accepted only when the enum is small relative to the values used:
    #   the table name carries an extra word: BossHellCondorSchedulerAsset._Action -> BossHellCondorActionId
    #   the enum name carries an extra word: GimmickActionAsset._Type -> GimmickActionEffectTypeId
    loose = [name for name in enums if name.startswith(gop_prefix) and name.endswith(tail)
             and name != gop_prefix + entity + "Id"
             and ((entity.startswith(name[len(gop_prefix):-len(tail)]) and name[len(gop_prefix):-len(tail)] != entity)
                  or (name[len(gop_prefix):].startswith(entity) and len(name) > len(gop_prefix) + len(entity) + len(tail)))]
    for name in loose:
        if fits(name) and tight(name):
            return {"name": name, "method": "name+subset"}
    for name in exact:  # an exactly named enum that does not hold the values is worth reporting
        if name in enums:
            members = {v for v in enums[name]["members"].values() if v is not None}
            if not set(non_zero) <= members:
                return {"name": name, "method": "name-match-but-values-outside",
                        "outside": sorted(set(non_zero) - members)[:16]}
    return None


def enum_detail(domain, enums, observed):
    """Members and Japanese labels of an enum, keyed by value, limited to small enums."""
    info = enums.get(domain["name"])
    if not info:
        return {"name": domain["name"], "method": domain["method"], "missing": True}
    out = {"name": domain["name"], "method": domain["method"], "underlying": info["underlying"],
           "memberCount": len(info["members"])}
    if domain.get("outside") is not None:
        out["outside"] = domain["outside"]
    if len(info["members"]) <= MAX_EMBEDDED_MEMBERS:
        names = {}
        for member, value in info["members"].items():
            names.setdefault(str(value), []).append(member)
        out["names"] = names
        if "labels" in info:
            out["labels"] = info["labels"]
    return out


def field_record(table, field, values, info, enums, by_short):
    typ, lengths = gop_tables.field_type(field, values)
    rec = {"type": typ}
    if lengths:
        rec["lengths"] = lengths
    if typ == "object":
        keys = set()
        for v in values:
            if isinstance(v, dict):
                keys.update(v.keys())
        rec["fields"] = {k: gop_tables.json_type([v[k] for v in values if isinstance(v, dict) and k in v]) for k in sorted(keys)}
    declared = info.get("type")
    if declared is not None:
        rec["declared"] = declared
    if info.get("link"):
        target = links.struct_to_table(info["link"])
        rec["link"] = target or "(base: depends on context)"
    ints = []
    for v in values:
        ints.extend(gop_tables.ints_of(v))
    if not ints:
        return rec
    non_zero = [v for v in ints if v]
    distinct = sorted(set(ints))
    rec.update({"min": min(ints), "max": max(ints), "distinct": len(distinct),
                "zero": len(ints) - len(non_zero)})
    if len(distinct) <= MAX_VALUES:
        rec["values"] = distinct
    if field in ("_key", "_SelfId", "_JLabel"):
        if field != "_JLabel":
            domain = enum_domain(table, field, declared, info.get("link"), non_zero, enums, by_short)
            if domain:
                rec["enum"] = enum_detail(domain, enums, distinct)
        return rec
    domain = enum_domain(table, field, declared, info.get("link"), non_zero, enums, by_short)
    if domain:
        rec["enum"] = enum_detail(domain, enums, distinct)
    return rec


def label_invariants(gop):
    """Check the two things every row promises: _key is _SelfId, and _JLabel encodes class + id."""
    raw = gop.raw("GOP_JLabelHash")
    classes = raw["m_ClassList"]
    text_of = {h: t for h, t in zip(raw["m_JLabelHashList"], raw["m_JLabelList"])}
    result = {"rows": 0, "keyIsSelfId": True, "keysUnique": True, "keysSorted": True, "labelledRows": 0,
              "labelIdFormula": "_JLabel == ((classIndex * 64) << 16) | _SelfId with classIndex = position of the"
                                " table name without 'Asset' in GOP_JLabelHash.m_ClassList",
              "labelIdMismatch": [], "labelTextMismatch": [], "tablesNotInClassList": []}
    for table in gop.base_tables:
        rows = gop.rows(table)
        keys = [r["_key"] for r in rows]
        result["rows"] += len(rows)
        result["keyIsSelfId"] &= all(r["_key"] == r["_SelfId"] for r in rows)
        result["keysUnique"] &= len(set(keys)) == len(keys)
        result["keysSorted"] &= keys == sorted(keys)
        short = table[:-len("Asset")]
        if short not in classes:
            result["tablesNotInClassList"].append(table)
        ci = classes.index(short) if short in classes else None
        for r in rows:
            if not r["_JLabel"]:
                continue
            result["labelledRows"] += 1
            if ci is None or r["_JLabel"] != ((ci * 64) << 16) | r["_SelfId"]:
                result["labelIdMismatch"].append("%s.%d" % (table, r["_key"]))
            if text_of.get(r["_JLabel"]) != r["_jlabel"]:
                result["labelTextMismatch"].append("%s.%d: %r vs %r" % (table, r["_key"], r["_jlabel"], text_of.get(r["_JLabel"])))
    return result


def main():
    game.require_game()
    gop = gop_tables.Gop()
    types = gop.types()
    enums = gop.enums()
    by_short = {name.rsplit(".", 1)[-1]: name for name in enums}
    alignment = gop.variant_alignment()

    tables = {}
    enum_methods = {}
    for table in gop.base_tables:
        rows = gop.rows(table)
        info = types.get(table, {})
        declared_fields = info.get("fields", {})
        names = set()
        for r in rows:
            names.update(r.keys())
        fields = {f: field_record(table, f, [r[f] for r in rows if f in r], declared_fields.get(f, {}), enums, by_short)
                  for f in sorted(names)}
        for f in ("_key", "_SelfId"):
            if f in fields and "enum" in fields[f]:
                enum_methods[fields[f]["enum"]["method"]] = enum_methods.get(fields[f]["enum"]["method"], 0) + 1
        for f, rec in fields.items():
            if f not in ("_key", "_SelfId") and "enum" in rec:
                enum_methods[rec["enum"]["method"]] = enum_methods.get(rec["enum"]["method"], 0) + 1
        keys = [r["_key"] for r in rows]
        rec = {"class": gop.index[table]["class"], "rows": len(rows), "variants": gop.variants[table], "fields": fields}
        if keys:
            rec["keyRange"] = [min(keys), max(keys)]
        if info:
            rec["rowClass"] = info["rowClass"]
            rec["idEnum"] = info["idEnum"]
            not_exported = [f for f in declared_fields if f not in names]
            if not_exported:
                rec["rowFieldsNotExported"] = not_exported
            if info.get("rowConstants"):
                rec["rowConstants"] = info["rowConstants"]
        tables[table] = rec

    # GOP_JLabelHash is not a row table: describe its lists as they are.
    raw = gop.raw("GOP_JLabelHash")
    tables["GOP_JLabelHash"] = {
        "class": gop.index["GOP_JLabelHash"]["class"], "envelope": "plain lists (no assetList)", "rows": None,
        "fields": {k: {"type": gop_tables.field_type(k, [v])[0], "lengths": [len(v)]} for k, v in raw.items()},
    }

    invariants = label_invariants(gop)
    all_fields = [f for t in tables.values() for f in t["fields"].values()]
    type_counts = {}
    for f in all_fields:
        base = f["type"].split("[")[0]
        type_counts[base] = type_counts.get(base, 0) + 1
    meta = {
        "source": "pipeline/out/data/gop (export_gop.py) + pipeline/out/types (pipeline/types/classes.py)",
        "typeMapAvailable": bool(types),
        "tables": len(gop.base_tables),
        "fieldCount": len(all_fields),
        "types": type_counts,
        "enumMethods": enum_methods,
        "integerFieldsWithoutEnum": sum(1 for f in all_fields if f["type"].split("[")[0] == "int" and "enum" not in f),
        "invariants": invariants,
        "variantAlignment": {base: {lang: {"table": v["table"], "rows": v["rows"], "defaultRows": v["defaultRows"],
                                            "byKey": v["byKey"], "byPosition": v["byPosition"], "byJLabel": v["byJLabel"],
                                            "keySequenceIdentical": v["keySequenceIdentical"], "localizedFields": v["localizedFields"]}
                                    for lang, v in per.items()} for base, per in alignment.items()},
        "notes": [
            "values: all distinct values of an integer field, listed when there are at most %d" % MAX_VALUES,
            "enum.method: declared | declared-link | name-match-but-values-outside | name+subset (see schema.py)",
            "link: table whose rows the game resolves this field's ids into (declared by the C# row class)",
            "variants: language code -> exported table that localizes this table; join on _key",
        ],
    }
    game.dump_json("data/_schema.json", {"_meta": meta, "tables": tables})
    print("tables: %d (+ GOP_JLabelHash); fields: %d" % (len(gop.base_tables), len(all_fields)))
    print("json types: %s" % ", ".join("%s=%d" % kv for kv in sorted(type_counts.items(), key=lambda kv: -kv[1])))
    print("type map available: %s" % bool(types))
    print("enum of integer fields by method: %s" % enum_methods)
    print("integer fields with no enum (counts, levels, parameters): %d" % meta["integerFieldsWithoutEnum"])
    inv = invariants
    print("rows: %d; _key == _SelfId: %s; keys unique: %s; keys sorted: %s" % (inv["rows"], inv["keyIsSelfId"], inv["keysUnique"], inv["keysSorted"]))
    print("rows with a label: %d; _JLabel id formula violations: %d; label text mismatches: %d; tables missing from m_ClassList: %d" % (
        inv["labelledRows"], len(inv["labelIdMismatch"]), len(inv["labelTextMismatch"]), len(inv["tablesNotInClassList"])))
    for line in (inv["labelIdMismatch"] + inv["labelTextMismatch"])[:10]:
        print("  LABEL MISMATCH %s" % line)
    for table, rec in tables.items():
        for field, f in rec["fields"].items():
            if "enum" in f and f["enum"]["method"] == "name-match-but-values-outside":
                print("  ENUM ANOMALY %s.%s -> %s, values not in the enum: %s" % (table, field, f["enum"]["name"], f["enum"].get("outside")))
    print("wrote %s" % os.path.join(game.OUT_DIR, "data", "_schema.json"))


if __name__ == "__main__":
    main()
