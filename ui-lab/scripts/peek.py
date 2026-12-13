"""Diagnostic dump of the extracted uGUI layouts + joined data tables.

Read-only. Usage:
  .venv/bin/python -I ui-lab/scripts/peek.py [slug ...]
  .venv/bin/python -I ui-lab/scripts/peek.py --recipes
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LAYOUTS = ROOT / "pipeline/out/ui/layouts"
JOINED = ROOT / "pipeline/out/data/joined"


def load(slug: str) -> dict:
    return json.loads((LAYOUTS / f"{slug}.json").read_text(encoding="utf-8"))


def walk(node: dict, depth: int, out: list, max_depth: int = 99) -> None:
    rect = node.get("rect") or {}
    sd = rect.get("sizeDelta") or [0, 0]
    ap = rect.get("anchoredPosition") or [0, 0]
    sprite = node.get("sprite")
    text = node.get("text")
    img = node.get("image")
    flags = []
    if sprite:
        flags.append(f"SPR:{sprite.get('name')}(tex={Path(str(sprite.get('texture') or '')).name}"
                     f" pngRect={sprite.get('pngRect')} border={sprite.get('border')})")
    if text:
        flags.append(f"TXT:{text.get('str')!r}@{text.get('fontSize')}")
    if img and not sprite:
        flags.append(f"IMG-color={img.get('color')} type={img.get('typeName')}")
    if node.get("canvasGroup"):
        flags.append(f"CG={node['canvasGroup'].get('alpha')}")
    if node.get("components"):
        flags.append("comp=" + ",".join(c.get("class", "?").split(".")[-1] for c in node["components"]))
    if node.get("animator"):
        flags.append("ANIM")
    if node.get("active") is False:
        flags.append("INACTIVE")
    out.append(f"{'  ' * depth}{node.get('name')} [{','.join(node.get('type') or [])}] "
               f"size=({sd[0]:.0f}x{sd[1]:.0f}) pos=({ap[0]:.0f},{ap[1]:.0f}) " + " ".join(flags))
    if depth < max_depth:
        for child in node.get("children") or []:
            walk(child, depth + 1, out, max_depth)


def main() -> None:
    args = sys.argv[1:]
    if "--scan" in args:
        for slug in ("hud", "dialog", "craft"):
            d = load(slug)
            zeros, rots = [], []

            def scan(n, path):
                r = n.get("rect") or {}
                ls = r.get("localScale")
                if ls and any(abs(v) < 1e-6 for v in ls[:2]):
                    zeros.append((path + "/" + str(n.get("name")), ls))
                q = r.get("rotation")
                if q and (abs(q[0]) > 1e-6 or abs(q[1]) > 1e-6 or abs(q[2]) > 1e-6):
                    rots.append((path + "/" + str(n.get("name")), q))
                for c in n.get("children") or []:
                    scan(c, path + "/" + str(n.get("name")))

            scan(d["root"], "")
            print(f"{slug}: zero-scale nodes={len(zeros)} rotated nodes={len(rots)}")
            for p, v in zeros[:10]:
                print("   scale0", p, v)
            for p, v in rots[:10]:
                print("   rot", p, v)
        return

    if "--node" in args:
        slug = args[args.index("--node") + 1]
        wanted = args[args.index("--node") + 2:]
        d = load(slug)

        def find(node, out):
            if node.get("name") in wanted:
                out.append(node)
            for c in node.get("children") or []:
                find(c, out)

        found: list = []
        find(d["root"], found)
        for n in found:
            keep = {k: n.get(k) for k in ("name", "path", "rect", "active", "text", "canvas", "canvasGroup", "image") if n.get(k) is not None}
            if n.get("sprite"):
                keep["sprite"] = {k: n["sprite"].get(k) for k in ("name", "texture", "textureSize", "pngRect", "rect", "border", "pivot")}
            print(json.dumps(keep, ensure_ascii=False, indent=1))
        return

    if "--icons" in args:
        idx = json.loads((ROOT / "pipeline/out/art/sprites/index.json").read_text(encoding="utf-8"))
        sprites = idx.get("sprites") or []
        entries = {}
        for s in sprites:
            name = s.get("name") or ""
            if name.startswith("ite_"):
                entries[name] = s
        for name in ["ite_001", "ite_002", "ite_003", "ite_416"]:
            s = entries.get(name)
            print(name, "->", json.dumps(s, ensure_ascii=False)[:400] if s else None)
        items = [json.loads(l) for l in (JOINED / "item.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        icons = [it["_Icon"] for it in items if it.get("_Icon")]
        print("item._Icon: n=%d min=%d max=%d distinct=%d" % (len(icons), min(icons), max(icons), len(set(icons))))
        over = [i for i in icons if i > 416]
        print("icons > 416:", len(over), sorted(set(over))[:20])
        return

    if "--recipes" in args:
        recipes = [json.loads(l) for l in (JOINED / "craft_recipe.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        items = {r["_key"]: r for r in (json.loads(l) for l in (JOINED / "item.jsonl").read_text(encoding="utf-8").splitlines() if l.strip())}
        sl = {}
        for r in recipes:
            key = tuple(r.get("_StageLevels") or [])
            sl[key] = sl.get(key, 0) + 1
        print("stage-level tuples (top 20):")
        for k, v in sorted(sl.items(), key=lambda kv: -kv[1])[:20]:
            print(" ", k, v)
        print("\nfirst 12 recipes with product != 0 and materials:")
        shown = 0
        for r in recipes:
            mats = [(m, c) for m, c in zip(r.get("_Materials") or [], r.get("_MaterialCounts") or []) if m]
            if not r.get("_Item") or not mats:
                continue
            prod = items.get(r["_Item"], {}).get("name", {}).get("ja")
            matl = [(items.get(m, {}).get("name", {}).get("ja"), c) for m, c in mats]
            print(f"  key={r['_key']} cat={r['_Category']} stageLv={r['_StageLevels']} "
                  f"item={r['_Item']}({prod}) x{r['_ItemCount']} mats={matl} jlabel={r.get('_jlabel')!r}")
            shown += 1
            if shown >= 12:
                break
        return

    slugs = [a for a in args if not a.startswith("-")] or ["dialog", "hud", "craft"]
    for slug in slugs:
        d = load(slug)
        print(f"=== {slug}: {d.get('title')}")
        print("canvasSettings:", json.dumps(d.get("canvasSettings"), ensure_ascii=False))
        print("canvases:", [(c.get("depth"), c.get("name"), (c.get("settings") or {}).get("sortingOrder")) for c in d.get("canvases") or []])
        print("counts:", d.get("counts"))
        out: list[str] = []
        walk(d["root"], 0, out)
        print("\n".join(out))
        print()


if __name__ == "__main__":
    main()
