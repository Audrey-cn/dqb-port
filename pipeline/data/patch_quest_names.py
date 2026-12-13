#!/usr/bin/env python3
"""Fill missing quest display names from the raw table's `_jlabel`.

Quest titles are not present in any localized TextAsset: the game composes them
from an NPC name plus a subtitle (see contract/data/README §7 "quest names").
This patch keeps the Japanese title the source table carries so the runtime has
something to show, and records where it came from.

usage: python3 -I pipeline/data/patch_quest_names.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

JOINED = os.path.join(game.OUT_DIR, "data", "joined", "quest.jsonl")
RAW = os.path.join(game.OUT_DIR, "data", "gop", "QuestAsset.json")


def main():
    raw = {r["_key"]: r for r in json.load(open(RAW, encoding="utf-8"))["assetList"]}
    rows = [json.loads(line) for line in open(JOINED, encoding="utf-8") if line.strip()]
    filled = 0
    for row in rows:
        source = raw.get(row.get("_key"), {})
        name = row.setdefault("name", {"ja": None, "zh": None, "tw": None, "en": None})
        if not name.get("ja") and source.get("_jlabel"):
            name["ja"] = source["_jlabel"]
            filled += 1
        row.setdefault("nameSource", "_jlabel" if name.get("ja") else None)
        row.setdefault("nameTranslationNote", "no localized table: title is NPC name + subtitle composed by the UI")
    with open(JOINED, "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    ja = sum(1 for r in rows if (r.get("name") or {}).get("ja"))
    print("quest rows=%d  ja names=%d  filled now=%d" % (len(rows), ja, filled))


if __name__ == "__main__":
    main()
