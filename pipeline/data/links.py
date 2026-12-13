"""What do the integer fields of the design tables point at?

Three kinds of evidence, strongest first:

1. ``declared-link``: the C# row class has a companion field ``<F>Struct`` whose
   declared type is a concrete ``BOX.GOP.XStruct`` (or an array of it). The game
   resolves the id in ``F`` into that struct, so the field references table
   ``XAsset``. The compiled game states this; it is not guessed from a name.
2. ``declared-type``: the field's own declared type is a ``BOX.GOP.XId`` enum.
3. ``declared-link-base``: the companion field is typed as the abstract
   ``GOP_Struct``: a reference to "some row" whose concrete table depends on
   context (a scene id lives in EventScene1..4 depending on the stage). No single
   target; the data shows how the values spread over tables.

Everything else is ``unresolved``. The bare rule "95 % of the non-zero values are
keys of table U" was tested and is not specific enough on these tables: a counter
from 1 to 20 passes for every table keyed 0..20, and even sparse key sets coincide
by accident (block face variation ids fit 97 % of the text table). So for fields
without a declaration the candidates are reported, never a target.

Every declared reference is re-checked against the data: ``coverage`` is the share
of non-zero values that are keys of the target table, ``labelAgreement`` the share
of referencing rows whose Japanese label contains the label of the referenced row
(a supporting signal only -- many true references never mention their target).
"""
from __future__ import annotations

import math

THRESHOLD = 0.95
# Coverage-only candidates are listed when this unlikely under a uniform null hypothesis.
EVIDENCE_LIMIT = math.log(0.05 / 200)
BASE_STRUCT = "BOX.GOP.GOP_Struct"
KEY_FIELDS = ("_key", "_SelfId", "_JLabel")


def struct_to_table(struct: str):
    """BOX.GOP.ItemStruct -> ItemAsset (None for the abstract base or anything else)."""
    if struct and struct.startswith("BOX.GOP.") and struct.endswith("Struct") and struct != BASE_STRUCT:
        return struct[len("BOX.GOP."):-len("Struct")] + "Asset"
    return None


def enum_to_table(type_name: str):
    """BOX.GOP.ItemId -> ItemAsset."""
    if type_name and type_name.startswith("BOX.GOP.") and type_name.endswith("Id"):
        return type_name[len("BOX.GOP."):-len("Id")] + "Asset"
    return None


def table_evidence(keys, non_zero, distinct):
    """(coverage 0..1, evidence) of one table's key set against a field's values.

    coverage is the share of all non-zero values that are keys of the table.
    evidence is the log-likelihood ratio of "these values are keys of this table"
    against "these values are uniform in their range"; it is 0 for a table whose
    keys fill the whole range, which is no evidence at all.
    """
    if not non_zero:
        return 0.0, 0.0
    hits = sum(1 for v in non_zero if v in keys)
    lo, hi = distinct[0], distinct[-1]
    in_range = sum(1 for v in keys if lo <= v <= hi)
    if not in_range:
        return 0.0, 0.0
    density = in_range / float(hi - lo + 1)
    return hits / float(len(non_zero)), (len(distinct) * math.log(density) if density < 1 else 0.0)


def label_agreement(rows, field, ints_of, target_labels):
    """Share of referencing rows whose Japanese label contains the label of the referenced row."""
    used = shown = 0
    for r in rows:
        own = r.get("_jlabel", "")
        for v in ints_of(r.get(field)):
            if v and target_labels.get(v):
                used += 1
                shown += 1 if target_labels[v] in own else 0
    return round(shown / float(used), 3) if used else None


def infer(gop, ints_of) -> dict:
    """{table: {field: record}} for every field of every base table that holds integers."""
    types = gop.types()
    key_sets = gop.key_sets()
    tables = gop.base_tables
    declared_targets = set()
    for t in tables:
        for info in types.get(t, {}).get("fields", {}).values():
            u = struct_to_table(info.get("link")) or enum_to_table(info.get("type"))
            if u in key_sets:
                declared_targets.add(u)
    target_labels = {u: {r["_key"]: r.get("_jlabel", "") for r in gop.rows(u)} for u in sorted(declared_targets)}
    out = {}
    for t in tables:
        rows = gop.rows(t)
        fields = set()
        for r in rows:
            fields.update(r.keys())
        recs = {}
        for f in sorted(fields):
            if f in KEY_FIELDS:
                continue
            values = []
            for r in rows:
                values.extend(ints_of(r.get(f)))
            if not values:
                continue
            info = types.get(t, {}).get("fields", {}).get(f, {})
            non_zero = [v for v in values if v]
            distinct = sorted(set(non_zero))
            rec = {"declared": info.get("type"), "link": info.get("link"), "values": len(non_zero),
                   "distinct": len(distinct), "min": min(values), "max": max(values),
                   "table": None, "column": None, "coverage": None, "hits": None, "method": "unresolved",
                   "reason": None, "candidates": [], "candidateCount": 0}
            recs[f] = rec
            if not non_zero:
                rec["reason"] = "all-zero"
                continue
            scores = []
            for u in tables:
                if u == t:
                    continue
                coverage, evidence = table_evidence(key_sets[u], non_zero, distinct)
                if coverage >= THRESHOLD:
                    scores.append((u, coverage, evidence))
            scores.sort(key=lambda s: (-s[1], s[2], s[0]))
            rec["candidates"] = [{"table": u, "coverage": round(c, 4), "evidence": round(e, 1), "informative": e < 0}
                                 for u, c, e in scores[:12]]
            rec["candidateCount"] = len(scores)
            link = info.get("link")
            declared = (rec["declared"] or "")[:-2] if (rec["declared"] or "").endswith("[]") else (rec["declared"] or "")
            target = struct_to_table(link) or enum_to_table(declared)
            if target is not None and target in key_sets:
                coverage, _e = table_evidence(key_sets[target], non_zero, distinct)
                rec.update({"table": target, "column": "_key", "method": "declared-link" if link else "declared-type",
                            "coverage": round(coverage, 4), "hits": int(round(coverage * len(non_zero))),
                            "labelAgreement": label_agreement(rows, f, ints_of, target_labels[target])})
            elif link == BASE_STRUCT:
                spread = sorted(((u, sum(1 for v in distinct if v in key_sets[u]) / float(len(distinct))) for u in tables if u != t),
                                key=lambda s: -s[1])
                union = set()
                for u, _s in spread:
                    union |= key_sets[u]
                rec.update({"method": "declared-link-base", "reason": "the concrete target depends on context",
                            "coverage": round(sum(1 for v in non_zero if v in union) / float(len(non_zero)), 4),
                            "candidates": [{"table": u, "coverage": round(c, 4)} for u, c in spread if c >= 0.01][:12]})
            elif scores and scores[0][2] == 0:
                rec["reason"] = "dense: the values lie in a key range shared by many tables"
            elif scores:
                rec["reason"] = "ambiguous: several sparse tables hold the values"
                strong = [s for s in scores if s[2] <= EVIDENCE_LIMIT]
                if len(strong) == 1 and strong[0][1] >= 1.0:
                    rec["hint"] = {"table": strong[0][0], "note": "the only table whose keys hold every value; unverified"}
            else:
                rec["reason"] = "none: no table holds 95 % of the values"
        out[t] = recs
    return out
