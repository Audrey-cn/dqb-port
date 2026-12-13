#!/usr/bin/env python3
"""Build the character catalog for the web runtime.

For every exported character GLB (pipeline/out/art/characters/**.glb):
  - classify full-body (skinned mesh, i.e. SkinnedMeshRenderer-derived) vs part
  - read mesh vertex count, joint count, clip names + durations from the GLB JSON
  - join to CharacterModelAsset rows by _Path so the runtime can assemble parts
Recommend one GLB each for the player and the first NPC, with evidence.

Output (atomic): pipeline/out/art/characters/catalog.json
usage: .venv/bin/python -I pipeline/art/build_char_catalog.py
"""
from __future__ import annotations

import json
import os
import struct
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

CHAR_DIR = os.path.join(game.OUT_DIR, "art/characters")


def glb_json(path: str) -> dict:
    """Parse the JSON chunk of a GLB (no external deps)."""
    with open(path, "rb") as f:
        magic, _ver, length = struct.unpack("<4sII", f.read(12))
        if magic != b"glTF":
            raise ValueError("not a GLB: %s" % path)
        while f.tell() < length:
            clen, ctype = struct.unpack("<II", f.read(8))
            data = f.read(clen)
            if ctype == 0x4E4F534A:  # JSON
                return json.loads(data.decode("utf-8"))
        raise ValueError("no JSON chunk in %s" % path)


def glb_metrics(path: str) -> dict:
    g = glb_json(path)
    acc = g.get("accessors", [])
    meshes = g.get("meshes", [])
    verts = prims = 0
    for m in meshes:
        for p in m.get("primitives", []):
            prims += 1
            pi = p.get("attributes", {}).get("POSITION")
            if pi is not None:
                verts += int(acc[pi].get("count", 0))
    joints = 0
    for s in g.get("skins", []):
        joints = max(joints, len(s.get("joints", [])))
    clips = []
    for a in g.get("animations", []):
        dur = 0.0
        for sm in a.get("samplers", []):
            ai = sm.get("input")
            if ai is None:
                continue
            mx = acc[ai].get("max")
            if mx:
                dur = max(dur, float(mx[0]))
        clips.append({"name": a.get("name", ""), "duration": round(dur, 4)})
    skinned = any("skin" in n for n in g.get("nodes", [])) and verts > 0
    return {
        "nodes": len(g.get("nodes", [])),
        "meshes": len(meshes),
        "primitives": prims,
        "vertices": verts,
        "joints": joints,
        "skins": len(g.get("skins", [])),
        "clips": clips,
        "skinned": skinned,
        "images": len(g.get("images", [])),
    }


def run():
    # inventory
    index = json.load(open(os.path.join(CHAR_DIR, "_index.json")))
    idx_by_glb = {c["glb"]: c for c in index["characters"]}

    # CharacterModelAsset join: _Path (below Chara/) -> rows
    cma = json.load(open(os.path.join(game.OUT_DIR, "data/gop/CharacterModelAsset.json")))
    by_path = defaultdict(list)
    for row in cma["assetList"]:
        p = (row.get("_Path") or "").strip()
        if p:
            by_path[p].append({"key": row["_key"], "label": row.get("_jlabel") or "",
                               "vfxScale": row.get("_VfxScale")})

    entries = []
    family = defaultdict(lambda: {"glbs": 0, "fullBody": 0, "parts": 0, "clips": 0})
    n_full = n_part = n_clips = 0

    for root, _dirs, files in os.walk(CHAR_DIR):
        for fn in sorted(files):
            if not fn.endswith(".glb"):
                continue
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, game.OUT_DIR).replace(os.sep, "/")
            m = glb_metrics(full)
            cls = "full-body" if m["skinned"] else "part"
            key = rel[len("art/characters/"):-len(".glb")]  # below Chara/
            seg = key.split("/")
            if len(seg) >= 4 and seg[0] == "gra" and seg[1] == "chara":
                fam = "weapon" if seg[2] == "weapon" else seg[3]
            else:
                fam = "root"
            part_type = os.path.basename(key)[0] if os.path.basename(key) else "?"
            idx = idx_by_glb.get(rel, {})
            e = {
                "glb": rel,
                "class": cls,
                "family": fam,
                "partType": part_type,
                "bytes": os.path.getsize(full),
                "vertices": m["vertices"],
                "joints": m["joints"],
                "primitives": m["primitives"],
                "nodes": m["nodes"],
                "skinned": m["skinned"],
                "clips": m["clips"],
                "clipCount": len(m["clips"]),
                "models": by_path.get(key, []),
                "prefab": idx.get("prefab", ""),
                "checks": {k: idx.get(k) for k in
                           ("vertex_count_ok", "bone_count_ok", "rest_equals_bind_pose", "winding_agreement")},
            }
            entries.append(e)
            n_full += cls == "full-body"
            n_part += cls == "part"
            n_clips += len(m["clips"])
            f = family[fam]
            f["glbs"] += 1
            f["fullBody"] += cls == "full-body"
            f["parts"] += cls == "part"
            f["clips"] += len(m["clips"])

    entries.sort(key=lambda e: e["glb"])

    def find(rel):
        return next(e for e in entries if e["glb"] == rel)

    player = find("art/characters/gra/chara/human/c001/e001/e001.glb")
    npc = find("art/characters/gra/chara/human/c003/e001/e001.glb")

    doc = {
        "schema": "art/character-catalog/1",
        "conventions": index.get("conventions", ""),
        "assembly": {
            "note": "Characters are assembled from part models: body (eNNN), hair (hNNN), face (fNNN); "
                    "Player.prefab is an empty root stub. Join CharacterModelAsset._Path -> "
                    "art/characters/<_Path>.glb. town_npc._HairModel/_FaceModel/_BodyEquips and "
                    "monster._Model/_AnimationSet carry the part FKs (see contract/data).",
            "characterModelAssetRows": len(by_path),
        },
        "summary": {
            "glbs": len(entries),
            "fullBody": n_full,
            "parts": n_part,
            "clips": n_clips,
            "vertices": sum(e["vertices"] for e in entries),
            "jointsMax": max(e["joints"] for e in entries),
        },
        "families": {k: dict(v) for k, v in sorted(family.items())},
        "recommendations": {
            "player": {
                "glb": player["glb"],
                "label": player["models"][0]["label"] if player["models"] else "",
                "why": "Player.prefab is an empty assembly stub (art/characters/Player.glb, 0 meshes); "
                       "the protagonist family is c001 (髪：主男：主人公男) and its default outfit body "
                       "c001/e001 (体：主男：たびびとのふく) carries the full 35-joint skeleton and 12 "
                       "clips (walk/run/idle/attack). Single-GLB player = this body.",
                "vertices": player["vertices"], "joints": player["joints"],
                "clipCount": player["clipCount"],
            },
            "firstNpc": {
                "glb": npc["glb"],
                "label": npc["models"][0]["label"] if npc["models"] else "",
                "why": "c003 is the first NPC family (体：N男); e001 = 町人男1 is the generic first "
                       "townsman body used by the first town_npc row (key 10000 町人：始端).",
                "vertices": npc["vertices"], "joints": npc["joints"],
                "clipCount": npc["clipCount"],
            },
            "firstMonster": {
                "glb": "art/characters/gra/chara/monster/m001/e001/e001.glb",
                "label": "モン：スライム",
                "why": "first monster family m001 = slime (monster.jsonl row 0 references model 142 "
                       "which is m001/e001).",
            },
        },
        "characters": entries,
    }
    # W9-FIX1 additive sections (survive rebuilds): TownNpc->body resolution and
    # model stand-ins for rows whose prefab is absent from the Chara bundle.
    from art.w9fix_bodies import compute_sections
    doc["townNpcBodies"], doc["modelStandIns"], _fix = compute_sections(
        {e["glb"] for e in entries})
    out = os.path.join(CHAR_DIR, "catalog.json")
    unity.write_json(out, doc)

    # ---- receipts ----
    print("glbs=%d full-body=%d parts=%d clips=%d" % (len(entries), n_full, n_part, n_clips))
    print("vertices total=%d joints max=%d" % (doc["summary"]["vertices"], doc["summary"]["jointsMax"]))
    print("\nper family:")
    for k, v in sorted(family.items()):
        print("  %-8s glbs=%-3d full=%-3d parts=%-3d clips=%d" % (k, v["glbs"], v["fullBody"], v["parts"], v["clips"]))
    print("\nplayer  -> %s (%s) verts=%d joints=%d clips=%d" % (
        player["glb"], doc["recommendations"]["player"]["label"], player["vertices"], player["joints"], player["clipCount"]))
    print("firstNpc-> %s (%s) verts=%d joints=%d clips=%d" % (
        npc["glb"], doc["recommendations"]["firstNpc"]["label"], npc["vertices"], npc["joints"], npc["clipCount"]))
    print("\nclip duration range: %.3f..%.3f s" % (
        min(c["duration"] for e in entries for c in e["clips"]),
        max(c["duration"] for e in entries for c in e["clips"])))
    print("bytes catalog.json: %d" % os.path.getsize(out))
    # stub check
    stubs = [e["glb"] for e in entries if e["vertices"] == 0]
    print("empty stubs (%d): %s" % (len(stubs), stubs))
    statics = [e["glb"] for e in entries if not e["skinned"] and e["vertices"] > 0]
    print("static-mesh parts (%d): %s" % (len(statics), statics[:8]), "..." if len(statics) > 8 else "")


if __name__ == "__main__":
    run()
