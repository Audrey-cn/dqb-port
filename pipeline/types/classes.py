#!/usr/bin/env python3
"""Type map of the compiled game: every class, field, method, enum and constant.

Reads two files of the original build (never modified, never executed):
global-metadata.dat (IL2CPP metadata v29) and GameAssembly.dll (the Il2CppType
table it indexes into). Method bodies are native code and are out of scope.

Outputs, all under pipeline/out/types/:
  classes.jsonl    one line per type of Assembly-CSharp, Artdink and
                   Assembly-CSharp-firstpass: fields with type names, methods with
                   parameter names, literal (const) values
  enums.json       every enum of those assemblies: member -> value, and for the
                   design-table enums the Japanese label of each value
  constants.json   every non-enum const of those assemblies
  gop_types.json   for every GOP design table: the C# row class, the declared type
                   of each field, and the declared link target of each id field

usage: python3 -I pipeline/types/classes.py
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/types
from common import game  # noqa: E402
import meta  # noqa: E402

ASSEMBLIES = ("Assembly-CSharp.dll", "Artdink.dll", "Assembly-CSharp-firstpass.dll")
OUT = "types"
GOP_LABELS = "data/gop/GOP_JLabelHash.json"
UNRESOLVED = re.compile(r"<type |<kind |<generic |<typedef |^\?$")


def primitive(value):
    """True for values JSON can carry as a number (NaN / inf cannot)."""
    return value is None or isinstance(value, (bool, int, str)) or (isinstance(value, float) and value == value and value not in (float("inf"), float("-inf")))


def type_record(m, index):
    t = m.typedef(index)
    full = m.full_name(index)
    ns, _, name = full.rpartition(".")
    if "+" in full:  # nested type: keep the declaring chain in the name, namespace of the outermost
        outer, _, nested = full.rpartition("+")
        ns, _, _ = outer.rpartition(".")
        name = nested
    fields = []
    for f in m.fields_of(index):
        dv = m.field_default(f["index"])
        rec = {"name": f["name"], "typeName": m.type_name(f["typeIndex"]), "typeIndex": f["typeIndex"], "token": "0x%08X" % (f["token"] & 0xFFFFFFFF)}
        if dv is not None and primitive(dv[0]) and not m.is_enum(index):
            rec["const"] = dv[0]
        fields.append(rec)
    methods = []
    for md in m.methods_of(index):
        names = [m.string(m.param(md["parameterStart"] + k)[0]) for k in range(md["parameterCount"])]
        types = [m.type_name(m.param(md["parameterStart"] + k)[2]) for k in range(md["parameterCount"])]
        methods.append({"name": md["name"], "parameterCount": md["parameterCount"], "parameterNames": names,
                        "parameterTypes": types, "returnType": m.type_name(md["returnTypeIndex"]),
                        "token": "0x%08X" % (md["token"] & 0xFFFFFFFF)})
    parent = m.type_name(t["parentIndex"]) if t["parentIndex"] >= 0 else None
    return {"assembly": m.image_of(index), "namespace": ns, "name": name, "fullName": full,
            "token": "0x%08X" % (t["token"] & 0xFFFFFFFF), "flags": "0x%08X" % t["flags"],
            "parent": parent, "isEnum": m.is_enum(index), "fields": fields, "methods": methods}


def enum_record(m, index, labels):
    members = m.enum_members(index)
    rec = {"assembly": m.image_of(index), "fullName": m.full_name(index), "typeIndex": index,
           "underlying": m.type_name(m.field(m.typedef(index)["fieldStart"])[1]),
           "members": {name: value for name, value in members}, "names": [name for name, _ in members]}
    if labels:
        rec["labels"] = {str(value): text for value, text in labels.items()}
    return rec


def enum_key(m, index, used):
    """Full name, made unique with the type index when two types share one."""
    name = m.full_name(index)
    if name in used:
        name = "%s@%d" % (name, index)
    used.add(name)
    return name


def gop_label_table(m, path):
    """{enum full name: {value: Japanese label}} from GOP_JLabelHash, when the export exists.

    A row's _JLabel is (classIndex << 22) | value (the game's own GOP_Struct.BIT_CLASS /
    BIT_LABEL / SHIFT_L2C constants), where classIndex points into m_ClassList and the
    entry name N corresponds to the C# enum BOX.GOP.<N>Id.
    """
    if not os.path.isfile(path):
        return {}, None
    with open(path, encoding="utf-8") as f:
        h = json.load(f)
    classes, labels, hashes = h["m_ClassList"], h["m_JLabelList"], h["m_JLabelHashList"]
    pos = {v: i for i, v in enumerate(hashes)}
    out = {}
    for ci, cls in enumerate(classes):
        if not cls:
            continue
        index = m.find("BOX.GOP.%sId" % cls)
        if index is None:
            continue
        table = {}
        for _name, value in m.enum_members(index):
            i = pos.get((ci << 22) | (value & LABEL_MASK))
            if i is not None and value >= 0:
                table[value] = labels[i]
        out[m.full_name(index)] = table
    return out, {"classes": len(classes), "labels": len(labels), "hashes": len(hashes), "enums": len(out)}


# GOP_Struct's own constants: _JLabel = (class index << 22) | label id.
LABEL_MASK = 0x3FFFFF


def inherited_fields(m, index):
    """{field name: declared type} of a row class and of its GOP base classes."""
    out = {}
    chain = []
    while index is not None and m.full_name(index).startswith("BOX.GOP."):
        chain.append(index)
        parent = m.type_target(m.typedef(index)["parentIndex"])
        index = parent if parent is not None and parent != index else None
    for owner in reversed(chain):
        for f in m.fields_of(owner):
            out[f["name"]] = m.type_name(f["typeIndex"])
    return out


def gop_types(m):
    """Per GOP design table: row class, declared field types and declared link targets."""
    tables = {}
    for index in range(m.n_typedefs):
        full = m.full_name(index)
        if not full.startswith("BOX.GOP.") or not full.endswith("Asset"):
            continue
        t = m.typedef(index)
        row = None
        for f in m.fields_of(index):
            if f["name"] == "assetList":
                tn = m.type_name(f["typeIndex"])
                if tn.startswith("System.Collections.Generic.List<") and tn.endswith(">"):
                    row = tn[len("System.Collections.Generic.List<"):-1]
        if row is None:
            continue
        row_index = m.find(row)
        if row_index is None:
            continue
        declared = inherited_fields(m, row_index)  # includes _key / _JLabel / _jlabel of GOP_Struct
        fields = {}
        for name, type_name in declared.items():
            link = declared.get(name + "Struct")  # the game's own convention: id field + resolved struct
            if link is None:
                fields[name] = {"type": type_name}
                continue
            fields[name] = {"type": type_name, "linkField": name + "Struct", "linkType": link,
                            "link": link[:-2] if link.endswith("[]") else link,
                            **({"linkIsArray": True} if link.endswith("[]") else {})}
        tables[full.split(".")[-1]] = {
            "class": full, "rowClass": row, "idEnum": declared.get("_SelfId"),
            "rowConstants": {f["name"]: m.field_default(f["index"])[0] for f in m.fields_of(row_index)
                             if not f["name"].startswith("_") and f["index"] in m._field_default
                             and m.field_default(f["index"])[0] is not None},
            "fields": fields,
        }
    return tables


def dump(name, data):
    path = game.dump_json("%s/%s" % (OUT, name), data)
    return path, os.path.getsize(path)


def dump_jsonl(name, records):
    path = os.path.join(game.OUT_DIR, OUT, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n")
    return path, os.path.getsize(path)


def main():
    game.require_game()
    metadata = os.path.join(game.GAME_DIR, "DQB_Data", "il2cpp_data", "Metadata", "global-metadata.dat")
    dll = os.path.join(game.GAME_DIR, "GameAssembly.dll")
    m = meta.Metadata(metadata, dll)
    print("metadata v%d: %d types, %d fields, %d methods, %d images" % (m.version, m.n_typedefs, m.n_fields, m.n_methods, len(m._images)))
    print("Il2CppType table: file offset 0x%X, %d entries, %d/%d type definitions verified (%d votes)"
          % (m.type_table_file_offset, m._type_count, m.verified_definitions, m.n_typedefs, m.type_table_votes))

    indexes = [i for i in range(m.n_typedefs) if m.image_of(i) in ASSEMBLIES]
    records = [type_record(m, i) for i in indexes]
    path, size = dump_jsonl("classes.jsonl", records)
    n_fields = sum(len(r["fields"]) for r in records)
    n_methods = sum(len(r["methods"]) for r in records)
    print("classes.jsonl: %d types, %d fields, %d methods -> %s (%d bytes)" % (len(records), n_fields, n_methods, path, size))
    for asm in ASSEMBLIES:
        rows = [r for r in records if r["assembly"] == asm]
        print("  %-30s types=%-5d fields=%-6d methods=%d" % (asm, len(rows), sum(len(r["fields"]) for r in rows), sum(len(r["methods"]) for r in rows)))
    unresolved = sum(1 for r in records for f in r["fields"] if UNRESOLVED.search(f["typeName"]))
    print("  fields whose type name could not be resolved: %d of %d" % (unresolved, n_fields))

    labels, label_info = gop_label_table(m, os.path.join(game.OUT_DIR, GOP_LABELS))
    enums = {}
    used = set()
    for i in indexes:
        if m.is_enum(i):
            enums[enum_key(m, i, used)] = enum_record(m, i, labels.get(m.full_name(i)))
    path, size = dump("enums.json", enums)
    n_members = sum(len(e["members"]) for e in enums.values())
    n_labels = sum(len(e.get("labels", {})) for e in enums.values())
    with_label_table = sum(1 for e in enums.values() if e.get("labels") is not None)
    print("enums.json: %d enums, %d members -> %s (%d bytes); %d enums are design-table enums with %d labelled values"
          % (len(enums), n_members, path, size, with_label_table, n_labels))
    if label_info:
        print("  labels read from GOP_JLabelHash: %d classes, %d labels, %d hashes -> %d enums carry labels"
          % (label_info["classes"], label_info["labels"], label_info["hashes"], label_info["enums"]))
    dup = sum(1 for r in records if sum(1 for x in records if x["fullName"] == r["fullName"]) > 1) if len(records) < 10 else \
        len(records) - len({r["fullName"] for r in records})
    print("  full names shared by more than one type: %d (nested types are spelled Outer+Nested)" % dup)

    constants = []
    for i in indexes:
        if m.is_enum(i):
            continue
        for f in m.fields_of(i):
            dv = m.field_default(f["index"])
            if dv is not None and primitive(dv[0]):
                constants.append({"type": m.full_name(i), "name": f["name"], "typeName": m.type_name(f["typeIndex"]), "value": dv[0]})
    path, size = dump("constants.json", constants)
    kinds = {}
    for c in constants:
        kinds[c["typeName"]] = kinds.get(c["typeName"], 0) + 1
    print("constants.json: %d const fields -> %s (%d bytes); by type %s" % (len(constants), path, size, dict(sorted(kinds.items(), key=lambda kv: -kv[1])[:6])))

    tables = gop_types(m)
    n_link = sum(1 for t in tables.values() for f in t["fields"].values() if f.get("link"))
    n_fields = sum(len(t["fields"]) for t in tables.values())
    path, size = dump("gop_types.json", {"tables": tables})
    print("gop_types.json: %d design tables, %d row classes, %d declared fields, %d id fields with a declared link -> %s (%d bytes)"
          % (len(tables), len({t["rowClass"] for t in tables.values()}), n_fields, n_link, path, size))


if __name__ == "__main__":
    main()
