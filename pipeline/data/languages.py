#!/usr/bin/env python3
"""Language codes of the localized table variants: what CH, TW, LE and PB are.

The suffix of a variant table (ItemNameAssetCH, ...) is a member of the compiled
game's own enum ``BOX.Const+Language`` (JP, KR, TW, CH, EN, DE, FR, ES, IT, PB, LE).
What each code means is established from the data, not from the letters:

* script profile: characters that only exist in simplified or in traditional
  Chinese, hangul, kana, counted over every string of every variant table;
* side-by-side samples of the same item in every language;
* how many strings LE and PB share with ES (Spanish) and with each other.

Writes pipeline/out/data/_languages.json.

usage: python3 -I pipeline/data/languages.py
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # pipeline/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # pipeline/data/
from common import game  # noqa: E402
import gop_tables  # noqa: E402

GAME_ENUM = "BOX.Const+Language"
SAMPLE_TABLE, SAMPLE_FIELD = "ItemNameAsset", "_Name"
TEXT_TABLE, TEXT_FIELD = "TextAsset", "_Text"
# Characters that are written differently in simplified and traditional Chinese.
SIMPLIFIED_ONLY = "药疗伤护这们时说对开关击龙马鸟鱼么样园书车门问闻间阴阳队难云电灵响头颜飞馆饮"
TRADITIONAL_ONLY = "藥療傷護這們時說對開關擊龍馬鳥魚麼樣園書車門問聞間陰陽隊難雲電靈響頭顏飛館飲"


def strings_of(gop, table, fields):
    """The localized strings of a table: only fields that differ between the language variants."""
    for r in gop.rows(table):
        for k in fields:
            if isinstance(r.get(k), str):
                yield r[k]


def script_profile(gop, table, fields):
    out = {"simplifiedOnly": 0, "traditionalOnly": 0, "hangul": 0, "kana": 0, "latinWords": 0, "strings": 0}
    for s in strings_of(gop, table, fields):
        out["strings"] += 1
        out["simplifiedOnly"] += sum(s.count(c) for c in SIMPLIFIED_ONLY)
        out["traditionalOnly"] += sum(s.count(c) for c in TRADITIONAL_ONLY)
        out["hangul"] += sum(1 for c in s if 0xAC00 <= ord(c) <= 0xD7A3 or 0x1100 <= ord(c) <= 0x11FF)
        out["kana"] += sum(1 for c in s if 0x3040 <= ord(c) <= 0x30FF)
        out["latinWords"] += len(re.findall(r"[A-Za-zÀ-ÿ]{2,}", s))
    return out


def verdict(profile):
    """What script a language is written in, by the dominant marker (untranslated rows stay Japanese)."""
    s, t = profile["simplifiedOnly"], profile["traditionalOnly"]
    han, kana, latin = s + t, profile["kana"], profile["latinWords"]
    if profile["hangul"] > han + kana:
        return "Korean (hangul)"
    if han > kana and han > 0:
        if s > t:
            return "Chinese, simplified script"
        return "Chinese, traditional script"
    if kana > latin:
        return "Japanese (kana)"
    return "Latin script" + (" (%d rows keep Japanese text)" % kana if kana else "")


def main():
    game.require_game()
    gop = gop_tables.Gop()
    enums = gop.enums()
    game_enum = enums.get(GAME_ENUM, {}).get("members", {})

    alignment = gop.variant_alignment()  # base table -> language -> {table, localizedFields, ...}
    suffixes = sorted({lang for per in alignment.values() for lang in per})
    profiles = {}
    for lang in suffixes:
        total = None  # one profile over the localized fields of every variant table of the language
        for base, per in sorted(alignment.items()):
            if lang not in per:
                continue
            one = script_profile(gop, per[lang]["table"], per[lang]["localizedFields"])
            if total is None:
                total = one
            else:
                for k in one:
                    total[k] += one[k]
        profiles[lang] = {"profile": total, "verdict": verdict(total),
                          "tables": sum(1 for per in alignment.values() if lang in per),
                          "enumValue": game_enum.get(lang)}
    total = None  # the default tables carry the Japanese text in the fields that other languages replace
    for base, per in sorted(alignment.items()):
        fields = sorted({f for v in per.values() for f in v["localizedFields"]})
        if not fields:
            continue
        one = script_profile(gop, base, fields)
        if total is None:
            total = one
        else:
            for k in one:
                total[k] += one[k]
    profiles["ja"] = {"profile": total, "verdict": verdict(total) if total else None,
                      "tables": len(alignment), "enumValue": game_enum.get("JP")}

    # Samples: the same item in every language.
    keys = sorted(r["_key"] for r in gop.rows(SAMPLE_TABLE))
    tables = {"ja": gop.rows(SAMPLE_TABLE)}
    for lang in sorted(gop.variants[SAMPLE_TABLE]):
        tables[lang] = gop.rows("%s%s" % (SAMPLE_TABLE, lang))
    by_key = {lang: {r["_key"]: r for r in rows} for lang, rows in tables.items()}
    order = [l for l in ("ja", "CH", "TW", "KR", "EN", "DE", "FR", "ES", "LE", "IT", "PB") if l in by_key]
    complete = [k for k in keys if all(by_key[l][k][SAMPLE_FIELD] for l in order)]
    step = max(1, len(complete) // 5)
    sample_keys = [complete[i] for i in range(0, len(complete), step)][:5]
    samples = [{"key": k, **{lang: by_key[lang][k][SAMPLE_FIELD] for lang in order}} for k in sample_keys]

    # LE against ES, PB against ES: same language or not?
    def compare(a, b, table, field):
        ra, rb = gop.by_key(table + a), gop.by_key(table + b)
        same = sum(1 for k, r in ra.items() if k in rb and r[field] == rb[k][field])
        diff = [(k, r[field], rb[k][field]) for k, r in sorted(ra.items())
                if k in rb and r[field] != rb[k][field] and r[field] and rb[k][field]]
        return {"rows": len(ra), "identical": same, "different": len(diff),
                "examples": [{"key": k, "a": x, "b": y} for k, x, y in diff[:4]]}

    comparisons = {"LE_vs_ES_%s" % SAMPLE_TABLE[:-5]: compare("LE", "ES", SAMPLE_TABLE, SAMPLE_FIELD),
                   "LE_vs_ES_%s" % TEXT_TABLE[:-5]: compare("LE", "ES", TEXT_TABLE, TEXT_FIELD),
                   "PB_vs_ES_%s" % SAMPLE_TABLE[:-5]: compare("PB", "ES", SAMPLE_TABLE, SAMPLE_FIELD),
                   "PB_vs_LE_%s" % SAMPLE_TABLE[:-5]: compare("PB", "LE", SAMPLE_TABLE, SAMPLE_FIELD)}

    # Non-empty rates of the localized field, per language.
    fill = {}
    for base in sorted(gop.variants):
        per = gop.variants[base]
        if not per:
            continue
        row = {"ja": sum(1 for r in gop.rows(base) if any(isinstance(v, str) and v for k, v in r.items() if k not in ("_jlabel",)))}
        for lang, name in sorted(per.items()):
            row[lang] = sum(1 for r in gop.rows(name) if any(isinstance(v, str) and v for k, v in r.items() if k != "_jlabel"))
        fill[base] = row

    simplified = profiles.get("CH", {}).get("verdict") == "Chinese, simplified script"
    result = {
        "_meta": {"source": "pipeline/out/data/gop + BOX.Const+Language from pipeline/out/types/enums.json",
                  "defaultTable": "the table without a suffix is Japanese",
                  "joinKey": "_key (see _schema.json _meta.variantAlignment)",
                  "simplifiedChineseInThisBuild": simplified},
        "gameEnum": {"name": GAME_ENUM, "members": game_enum},
        "codes": profiles,
        "samples": {"table": SAMPLE_TABLE, "field": SAMPLE_FIELD, "rows": samples},
        "comparisons": comparisons,
        "tablesWithVariants": {base: dict(sorted(per.items())) for base, per in sorted(gop.variants.items()) if per},
        "rowsWithAnyLocalizedString": fill,
    }
    game.dump_json("data/_languages.json", result)

    print("game enum %s: %s" % (GAME_ENUM, game_enum))
    print("variant suffixes found: %s" % ", ".join(suffixes))
    print("script profile over all variant tables of each language (and the default = ja):")
    for lang in sorted(profiles):
        p = profiles[lang]
        print("  %-3s enum=%-4s tables=%-3d simplified-only=%-5d traditional-only=%-5d hangul=%-7d kana=%-5d strings=%-6d -> %s" % (
            lang, p["enumValue"], p["tables"], p["profile"]["simplifiedOnly"], p["profile"]["traditionalOnly"],
            p["profile"]["hangul"], p["profile"]["kana"], p["profile"]["strings"], p["verdict"] or ""))
    for lang in ("CH", "TW"):
        p = profiles[lang]["profile"]
        print("  %s: %d simplified-only characters, %d traditional-only characters" % (lang, p["simplifiedOnly"], p["traditionalOnly"]))
    left = [(base, r["_key"]) for base, per in alignment.items() if "CH" in per
            for r in gop.rows(per["CH"]["table"]) if r.get("_Text") and any(c in TRADITIONAL_ONLY for c in r["_Text"])]
    print("  (the traditional characters in CH occur only inside Japanese design / item names left untranslated in dialogue, e.g. %s)" % (left[:3] or "none"))
    print("Simplified Chinese in this build: %s (variant CH)" % simplified)
    print()
    print("Samples from %s.%s, same item in every language:" % (SAMPLE_TABLE, SAMPLE_FIELD))
    print("%-6s %-22s %-16s %-16s %-22s %-22s %s" % ("key", "ja (default)", "CH", "TW", "LE", "PB", "ES"))
    for s in samples:
        print("%-6d %-22s %-16s %-16s %-22s %-22s %s" % (s["key"], s["ja"][:22], s["CH"][:16], s["TW"][:16], s["LE"][:22], s["PB"][:22], s["ES"][:22]))
    print()
    for name, c in comparisons.items():
        print("%-28s rows=%-5d identical=%-5d different=%-4d e.g. %s" % (
            name, c["rows"], c["identical"], c["different"], "; ".join("%r vs %r" % (e["a"][:22], e["b"][:22]) for e in c["examples"][:2])))
    print("wrote %s" % os.path.join(game.OUT_DIR, "data", "_languages.json"))


if __name__ == "__main__":
    main()
