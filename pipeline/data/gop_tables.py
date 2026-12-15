"""Access to the exported GOP design tables and to the compiled game's type map.

Source of truth is ``pipeline/out/data/gop/*.json`` (written by export_gop.py) plus
``pipeline/out/types/{gop_types,enums}.json`` (written by pipeline/types/classes.py).
The two type files are optional: without them the tables still load, only the
``declared`` type of each field is unknown.

Tables are read one at a time and only the last two are kept in memory: the whole
export is 67 MB of JSON and most passes need one table at a time.
"""
from __future__ import annotations

import json
import os
import re

from common import game

# Suffix of a localized variant table. The default table (Japanese) has no suffix.
LANGS = ("CH", "DE", "EN", "ES", "FR", "IT", "KR", "TW", "LE", "PB", "JP")
TABLE_DIR = "data/gop"
TYPES = "types/gop_types.json"
ENUMS = "types/enums.json"

_SUFFIX = re.compile(r"^(.*?)(%s)$" % "|".join(LANGS))


def split_name(name: str, known=None):
    """('ItemNameAsset', 'CH') for a localized variant, ('ItemAsset', '') for a default table."""
    m = _SUFFIX.match(name)
    if m and (known is None or m.group(1) in known):
        return m.group(1), m.group(2)
    return name, ""


class Gop:
    def __init__(self):
        with open(os.path.join(game.OUT_DIR, TABLE_DIR, "_index.json"), encoding="utf-8") as f:
            self.index = json.load(f)
        self._cache = {}
        self.variants = {}
        for name in sorted(self.index):
            if name.startswith("_"):
                continue
            base, lang = split_name(name, self.index)
            if lang:
                self.variants.setdefault(base, {})[lang] = name
            else:
                self.variants.setdefault(name, {})
        self.base_tables = sorted(n for n in self.index if not n.startswith("_") and n in self.variants and n.endswith("Asset"))
        self._keys = None
        self._types = None
        self._enums = None
        self._labels = None

    # -- tables ------------------------------------------------------------
    def rows(self, name: str) -> list:
        """The rows of one table (base or variant). Only the last two tables stay in memory."""
        if name not in self._cache:
            if len(self._cache) >= 2:
                self._cache.pop(next(iter(self._cache)))
            with open(os.path.join(game.OUT_DIR, TABLE_DIR, "%s.json" % name), encoding="utf-8") as f:
                self._cache[name] = json.load(f)["assetList"]
        return self._cache[name]

    def raw(self, name: str) -> dict:
        """The whole exported object of a table (the rows plus the envelope fields)."""
        with open(os.path.join(game.OUT_DIR, TABLE_DIR, "%s.json" % name), encoding="utf-8") as f:
            return json.load(f)

    def key_sets(self) -> dict:
        """{base table: set of _key}; computed once by streaming every table."""
        if self._keys is None:
            self._keys = {n: frozenset(r["_key"] for r in self.rows(n)) for n in self.base_tables}
        return self._keys

    def by_key(self, name: str) -> dict:
        return {r["_key"]: r for r in self.rows(name)}

    # -- compiled types ----------------------------------------------------
    def types(self) -> dict:
        """{table: {class, rowClass, idEnum, fields: {name: {type, link?, linkIsArray?}}}}."""
        if self._types is None:
            path = os.path.join(game.OUT_DIR, TYPES)
            self._types = json.load(open(path, encoding="utf-8"))["tables"] if os.path.isfile(path) else {}
        return self._types

    def enums(self) -> dict:
        """{enum full name: {members: {name: value}, labels: {value: label}?}}."""
        if self._enums is None:
            path = os.path.join(game.OUT_DIR, ENUMS)
            self._enums = json.load(open(path, encoding="utf-8")) if os.path.isfile(path) else {}
        return self._enums

    def labels(self) -> dict:
        """GOP_JLabelHash as {class name: {value: Japanese label}}, keyed by m_ClassList name."""
        if self._labels is None:
            self._labels = {}
            path = os.path.join(game.OUT_DIR, TABLE_DIR, "GOP_JLabelHash.json")
            if os.path.isfile(path):
                h = self.raw("GOP_JLabelHash")
                pos = {v: i for i, v in enumerate(h["m_JLabelHashList"])}
                for ci, cls in enumerate(h["m_ClassList"]):
                    if cls:
                        self._labels[cls] = {}
                for value, i in pos.items():
                    cls = h["m_ClassList"][value >> 22]  # _JLabel = (class index << 22) | label id
                    self._labels[cls][value & 0x3FFFFF] = h["m_JLabelList"][i]
        return self._labels


    # -- localized variants ------------------------------------------------
    def variant_alignment(self) -> dict:
        """How each localized variant maps onto its default table.

        Three hypotheses are tested on every variant: same ``_key``, same row
        position, same ``_JLabel``. ``byKey`` / ``byPosition`` / ``byJLabel`` are the
        shares of variant rows that land on the default row carrying the same key.
        ``localizedFields`` are the fields whose value differs from the default row.
        """
        out = {}
        for base in sorted(self.variants):
            langs = self.variants[base]
            if not langs:
                continue
            default = self.rows(base)
            d_keys = {r["_key"] for r in default}
            d_pos = [r["_key"] for r in default]
            d_by_key = {r["_key"]: r for r in default}
            d_by_label = {r["_JLabel"]: r["_key"] for r in default}
            per = {}
            for lang, name in sorted(langs.items()):
                v_rows = self.rows(name)
                default = self.rows(base)
                d_by_key = {r["_key"]: r for r in default}
                by_key = [r for r in v_rows if r["_key"] in d_by_key]
                changed = set()
                for r in by_key:
                    o = d_by_key[r["_key"]]
                    changed.update(k for k in r if k in o and r[k] != o[k])
                per[lang] = {
                    "table": name, "rows": len(v_rows), "defaultRows": len(default),
                    "byKey": round(len(by_key) / float(len(v_rows)), 4) if v_rows else None,
                    "byPosition": round(sum(1 for a, b in zip(v_rows, d_pos) if a["_key"] == b) / float(len(v_rows)), 4) if v_rows else None,
                    "byJLabel": round(sum(1 for r in v_rows if d_by_label.get(r["_JLabel"]) == r["_key"]) / float(len(v_rows)), 4) if v_rows else None,
                    "keySequenceIdentical": [r["_key"] for r in v_rows] == d_pos,
                    "localizedFields": sorted(changed),
                }
            out[base] = per
        return out


def json_type(values) -> str:
    """Inferred JSON type shared by every observed value, e.g. 'int', 'number', 'list-of-object'.

    Arrays are handled by the caller (lengths differ per field); this names one element.
    """
    kinds = set()
    for v in values:
        if v is None:
            kinds.add("null")
        elif isinstance(v, bool):
            kinds.add("bool")
        elif isinstance(v, int):
            kinds.add("int")
        elif isinstance(v, float):
            kinds.add("number")
        elif isinstance(v, str):
            kinds.add("string")
        elif isinstance(v, dict):
            kinds.add("object")
        elif isinstance(v, list):
            kinds.add("list")
    if len(kinds) != 1:
        return "mixed(%s)" % ",".join(sorted(kinds))
    k = kinds.pop()
    if k == "number":
        return "number"
    return k


def ints_of(value):
    """Flatten a scalar or (nested) array of integers to a list; anything else gives []."""
    if isinstance(value, bool):
        return []
    if isinstance(value, int):
        return [value]
    if isinstance(value, list):
        out = []
        for v in value:
            out.extend(ints_of(v))
        return out
    return []


def field_type(field: str, values: list):
    """(type name, array lengths) of one table field from every observed value."""
    t = json_type(values)
    if t != "list":
        return t, []
    lengths = sorted({len(v) for v in values})
    if lengths == [0]:
        return "list-of-unknown", lengths  # never filled in this build: element type not observable
    inner = json_type([x for v in values for x in v]) or "null"
    if inner == "object":
        return "list-of-object", lengths
    if inner.startswith("mixed") or inner == "null":
        return "list-of-mixed", lengths
    return "%s[%s]" % (inner, ",".join(str(n) for n in lengths)) if len(lengths) <= 4 else "list-of-%s" % inner, lengths
