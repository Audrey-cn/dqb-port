"""Summarize current pipeline/out/art state (read-only). Re-runnable."""
import json
import os
from collections import Counter

ROOT = os.path.join(os.path.dirname(__file__), "..", "out", "art")
ROOT = os.path.abspath(ROOT)


def jload(p):
    with open(p, "r", encoding="utf-8") as f:
        return json.load(f)


def walk_counts(base):
    n_files = 0
    n_png = 0
    for dirpath, _dirs, files in os.walk(base):
        for f in files:
            n_files += 1
            if f.endswith(".png"):
                n_png += 1
    return n_files, n_png


print("== textures ==")
tex_dir = os.path.join(ROOT, "textures")
n_files, n_png = walk_counts(tex_dir)
print("png files:", n_png, "total files:", n_files)
idx_p = os.path.join(tex_dir, "_index.json")
if os.path.exists(idx_p):
    d = jload(idx_p)
    if isinstance(d, dict):
        print("index type=dict keys:", list(d.keys())[:15])
        for k, v in d.items():
            if isinstance(v, list):
                print(" ", k, "len", len(v))
                if v:
                    print("   sample:", json.dumps(v[0], ensure_ascii=False)[:400])
            elif isinstance(v, dict):
                print(" ", k, "dict keys sample:", list(v.keys())[:8])
            else:
                print(" ", k, "=", json.dumps(v, ensure_ascii=False)[:200])
    elif isinstance(d, list):
        print("index type=list len", len(d))
        if d:
            print("  sample:", json.dumps(d[0], ensure_ascii=False)[:400])
            fmt = Counter(x.get("format") for x in d if isinstance(x, dict))
            ok = Counter(bool(x.get("error")) for x in d if isinstance(x, dict))
            print("  format counts:", dict(fmt))
            print("  error-flag counts:", dict(ok))

print()
print("== sprites ==")
sp_p = os.path.join(ROOT, "sprites", "index.json")
if os.path.exists(sp_p):
    d = jload(sp_p)
    if isinstance(d, dict):
        print("index type=dict keys:", list(d.keys())[:15])
        for k, v in d.items():
            if isinstance(v, list):
                print(" ", k, "len", len(v))
                if v:
                    print("   sample:", json.dumps(v[0], ensure_ascii=False)[:400])
            else:
                print(" ", k, "=", json.dumps(v, ensure_ascii=False)[:200])
    else:
        print("index type=list len", len(d))
        if d:
            print("  sample:", json.dumps(d[0], ensure_ascii=False)[:400])

print()
print("== characters ==")
ch_dir = os.path.join(ROOT, "characters")
for dirpath, dirs, files in os.walk(ch_dir):
    for f in files:
        p = os.path.join(dirpath, f)
        print(" file:", os.path.relpath(p, ROOT), os.path.getsize(p), "bytes")
ci = os.path.join(ch_dir, "_index.json")
if os.path.exists(ci):
    d = jload(ci)
    print("characters/_index.json type:", type(d).__name__)
    if isinstance(d, dict):
        print(" keys:", list(d.keys())[:20])
        for k, v in list(d.items())[:10]:
            if isinstance(v, list):
                print(" ", k, "len", len(v))
                if v:
                    print("   sample:", json.dumps(v[0], ensure_ascii=False)[:400])
            else:
                print(" ", k, "=", json.dumps(v, ensure_ascii=False)[:200])
    elif isinstance(d, list):
        print(" len:", len(d))
        if d:
            print("  sample:", json.dumps(d[0], ensure_ascii=False)[:400])

print()
print("== other required outputs ==")
for rel in [
    "animations/_index.json",
    "animators",
    "manifest.json",
    "vfx/_index.json",
]:
    p = os.path.join(ROOT, rel)
    print(rel, "->", "EXISTS" if os.path.exists(p) else "MISSING")

print()
print("== contract/art ==")
cdir = os.path.join(os.path.dirname(__file__), "..", "..", "contract", "art")
cdir = os.path.abspath(cdir)
if os.path.isdir(cdir):
    for dirpath, _dirs, files in os.walk(cdir):
        for f in files:
            print(" ", os.path.join(dirpath, f))
else:
    print(" contract/art MISSING")
