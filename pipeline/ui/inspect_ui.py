#!/usr/bin/env python3
"""Inventory the uGUI hierarchies of the UI bundles.

For each Canvas found in the two UI bundles this prints, per container path, the
Canvas -> child RectTransform tree depth, then a summary table (canvas name,
#children, #sprites referenced, #text, #animators) and a screen-candidate list
(prefabs that host the known BOX.BUI.* screen controllers).

Full machine-readable output: pipeline/out/ui/inventory.json (input for
export_layout.py's screen picking; kept deterministic so re-runs can be diffed).

usage: .venv/bin/python -I pipeline/ui/inspect_ui.py
"""
from __future__ import annotations

import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ui import unity_ui as U  # noqa: E402
from ui.unity_ui import game  # noqa: E402

# Controllers that mark the high-value screens (first chapter + always-on HUD).
SCREEN_MARKERS = (
    "BOX.BUI.HUDBase",
    "BOX.BUI.HUDUIRoot",
    "BOX.BUI.DialogController",
    "BOX.BUI.ActionWindowController",
    "BOX.BUI.ActionWindowControllerCanvas",
    "BOX.BUI.ActionWindowControllerBalloon",
    "BOX.BUI.BalloonController",
    "BOX.BUI.InventoryController",
    "BOX.BUI.InventoryItemList",
    "BOX.BUI.Craft.CraftWindowController",
    "BOX.BUI.MapTime.MapTimeController",
    "BOX.BUI.MapTime.BirdViewIconController",
    "BOX.BUI.TitleMenuController",
    "BOX.BUI.TitleLogoController",
    "BOX.BUI.TitleBgController",
    "BOX.BUI.MainMenu.MainMenuTopController",
    "BOX.BUI.MainMenu.NewMainMenuItemController",
    "BOX.BUI.CraftLevelUpController",
)


def canvas_nodes(bundle: U.Bundle):
    """All Canvas component readers."""
    return U.unity.typed_objects(bundle.env, "Canvas")


def root_of(bundle: U.Bundle, rect: dict) -> tuple[object | None, dict]:
    """Topmost Transform/RectTransform of the chain and its parsed dict."""
    obj, cur = None, rect
    seen = set()
    while True:
        father = bundle.obj(cur.get("m_Father"))
        if father is None or father.path_id in seen:
            break
        seen.add(father.path_id)
        obj, cur = father, father.parse_as_dict()
    return obj, cur


def container_of(bundle: U.Bundle, rect: dict) -> tuple[str, str]:
    """(addressable container path of this node's prefab root, root GameObject name).

    Roots without a container entry are non-addressable template graphs (e.g. the
    BS_* prefabs controllers instantiate at runtime); their path is reported as '?'
    and the root name identifies the template.
    """
    cur = rect
    root_name = "?"
    seen = set()
    while True:
        go = bundle.obj(cur.get("m_GameObject"))
        if go is not None:
            go_d = go.parse_as_dict()
            root_name = go_d.get("m_Name", "?") or "?"
            paths = bundle.containers.get(go.path_id)
            if paths:
                return paths[0], root_name
        father = bundle.obj(cur.get("m_Father"))
        if father is None or father.path_id in seen:
            return "?", root_name
        seen.add(father.path_id)
        cur = father.parse_as_dict()


def subtree_stats(bundle: U.Bundle, rect_obj) -> dict:
    """Walk a canvas subtree, stopping at nested canvases (they get their own row)."""
    stats = {
        "depth": 0, "nodes": 0, "sprites": 0, "spritesDistinct": set(),
        "texts": 0, "animators": 0, "images": 0, "classes": Counter(),
        "nestedCanvases": 0,
    }

    def visit(obj, depth: int):
        rect = obj.parse_as_dict()
        go = bundle.obj(rect.get("m_GameObject"))
        go_d = go.parse_as_dict() if go is not None else {}
        stats["nodes"] += 1
        stats["depth"] = max(stats["depth"], depth)
        is_nested_canvas = False
        for tname, comp, cls in bundle.components(go_d):
            if tname == "Canvas":
                is_nested_canvas = True
                continue
            if tname == "Animator":
                stats["animators"] += 1
                continue
            if tname != "MonoBehaviour":
                continue
            stats["classes"][cls] += 1
            if cls in U.IMAGE_CLASSES:
                body = comp.parse_as_dict()
                stats["images"] += 1
                spid = U.ref_pid(body.get("m_Sprite"))
                if spid:
                    stats["sprites"] += 1
                    stats["spritesDistinct"].add(spid)
            elif cls in U.TEXT_CLASSES:
                stats["texts"] += 1
        if is_nested_canvas and depth > 0:
            # the canvas node itself is already counted at depth 0 of its own row
            stats["nestedCanvases"] += 1
            return
        for child_ref in rect.get("m_Children", []) or []:
            child = bundle.obj(child_ref)
            if child is not None:
                visit(child, depth + 1)

    visit(rect_obj, 0)
    stats["spritesDistinct"] = len(stats["spritesDistinct"])
    return stats


def scaler_info(bundle: U.Bundle, canvas_rect: dict) -> dict | None:
    """CanvasScaler settings from the canvas node or its ancestors."""
    obj, cur = None, canvas_rect
    seen = set()
    while True:
        go = bundle.obj(cur.get("m_GameObject"))
        if go is not None:
            for tname, comp, cls in bundle.components(go.parse_as_dict()):
                if cls == "UnityEngine.UI.CanvasScaler":
                    d = comp.parse_as_dict()
                    res = d.get("m_ReferenceResolution") or {}
                    return {
                        "uiScaleMode": d.get("m_UiScaleMode"),
                        "referenceResolution": [float(res.get("x", 0)), float(res.get("y", 0))],
                        "screenMatchMode": d.get("m_ScreenMatchMode"),
                        "matchWidthOrHeight": d.get("m_MatchWidthOrHeight"),
                        "referencePixelsPerUnit": d.get("m_ReferencePixelsPerUnit"),
                        "scaleFactor": d.get("m_ScaleFactor"),
                    }
        father = bundle.obj(cur.get("m_Father"))
        if father is None or father.path_id in seen:
            return None
        seen.add(father.path_id)
        cur = father.parse_as_dict()


def inspect_bundle(bundle: U.Bundle) -> dict:
    canvases = canvas_nodes(bundle)
    rows = []
    for c in canvases:
        cd = c.parse_as_dict()
        go = bundle.obj(cd.get("m_GameObject"))
        go_d = go.parse_as_dict() if go is not None else {}
        rect_obj = None
        for tname, comp, _cls in bundle.components(go_d):
            if tname in ("RectTransform", "Transform"):
                rect_obj = comp
                break
        if rect_obj is None:
            continue
        stats = subtree_stats(bundle, rect_obj)
        scaler = scaler_info(bundle, rect_obj.parse_as_dict())
        container, root_name = container_of(bundle, rect_obj.parse_as_dict())
        rows.append({
            "canvasName": go_d.get("m_Name", "?"),
            "canvasPathId": c.path_id,
            "container": container,
            "rootName": root_name,
            "renderMode": cd.get("m_RenderMode"),
            "sortingOrder": cd.get("m_SortingOrder"),
            "depth": stats["depth"],
            "nodes": stats["nodes"],
            "children": stats["nodes"] - 1,
            "images": stats["images"],
            "sprites": stats["sprites"],
            "spritesDistinct": stats["spritesDistinct"],
            "texts": stats["texts"],
            "animators": stats["animators"],
            "nestedCanvases": stats["nestedCanvases"],
            "scaler": scaler,
            "markerClasses": sorted(c for c in stats["classes"] if c in SCREEN_MARKERS),
        })
    rows.sort(key=lambda r: (-r["nodes"], r["container"], r["canvasName"], r["canvasPathId"]))

    # screen candidates: prefabs hosting the marker controllers
    candidates = []
    seen_cls_container = set()
    root_stats_cache: dict[int, dict] = {}

    def stats_from_root(rect: dict, rect_obj) -> dict:
        root_obj = root_of(bundle, rect)[0] or rect_obj
        if root_obj.path_id not in root_stats_cache:
            root_stats_cache[root_obj.path_id] = subtree_stats(bundle, root_obj)
        return root_stats_cache[root_obj.path_id]

    for o in U.unity.typed_objects(bundle.env, "MonoBehaviour"):
        cls = bundle.class_of(o)
        if cls not in SCREEN_MARKERS:
            continue
        head = o.parse_monobehaviour_head()
        go = bundle.obj(getattr(head, "m_GameObject", None))
        if go is None:
            continue
        go_d = go.parse_as_dict()
        rect_obj = None
        for tname, comp, _c in bundle.components(go_d):
            if tname in ("RectTransform", "Transform"):
                rect_obj = comp
                break
        if rect_obj is None:
            continue
        rect = rect_obj.parse_as_dict()
        container, root_name = container_of(bundle, rect)
        key = (cls, container, root_name)
        if key in seen_cls_container:
            continue
        seen_cls_container.add(key)
        stats = stats_from_root(rect, rect_obj)
        candidates.append({
            "class": cls,
            "container": container,
            "rootName": root_name,
            "node": go_d.get("m_Name", "?"),
            "nodesFromRoot": stats["nodes"],
            "depth": stats["depth"],
            "sprites": stats["sprites"],
            "texts": stats["texts"],
            "animators": stats["animators"],
        })
    candidates.sort(key=lambda r: (r["class"], r["container"]))
    return {"rows": rows, "candidates": candidates}


class Tee:
    """Mirror stdout into pipeline/out/ui/inventory.txt (the human-readable receipt)."""

    def __init__(self, *streams):
        self.streams = streams

    def write(self, s):
        for st in self.streams:
            st.write(s)

    def flush(self):
        for st in self.streams:
            st.flush()


def main():
    game.require_game()
    os.makedirs(U.UI_OUT, exist_ok=True)
    log = open(os.path.join(U.UI_OUT, "inventory.txt"), "w", encoding="utf-8")
    sys.stdout = Tee(sys.stdout, log)
    bundles = {}
    for prefix in (U.UI, U.TUTORIAL):
        bundle = U.Bundle(prefix)
        print("=" * 100)
        print("bundle %s: objects=%d container_paths=%d canvases=%d" % (
            bundle.env.dqb_bundle, len(bundle.by_pid), sum(len(v) for v in bundle.containers.values()),
            len(canvas_nodes(bundle))))
        print("externals: %s" % bundle.externals)
        data = inspect_bundle(bundle)
        bundles[prefix] = {
            "file": bundle.env.dqb_bundle,
            "objects": len(bundle.by_pid),
            "containerPaths": sum(len(v) for v in bundle.containers.values()),
            "externals": bundle.externals,
            "canvases": data["rows"],
            "candidates": data["candidates"],
        }

        by_container = Counter(r["container"] for r in data["rows"])
        print("\n---- per container path: canvas -> RectTransform tree depth ----")
        cur = None
        for r in data["rows"]:
            if r["container"] != cur:
                cur = r["container"]
                print("[%s]  (%d canvas(es))" % (cur, by_container[cur]))
            print("    Canvas '%s'  depth=%d nodes=%d children=%d sprites=%d(%d distinct) texts=%d animators=%d sorting=%s scaler=%s" % (
                r["canvasName"], r["depth"], r["nodes"], r["children"], r["sprites"], r["spritesDistinct"],
                r["texts"], r["animators"], r["sortingOrder"],
                ("%dx%d match=%.2f" % tuple(r["scaler"]["referenceResolution"] + [r["scaler"]["matchWidthOrHeight"]]))
                if r["scaler"] else "none"))

        print("\n---- summary table (%d canvases; sorted by nodes desc) ----" % len(data["rows"]))
        print("%-4s %-28s %-58s %5s %6s %6s %7s %5s %6s" % (
            "#", "canvas", "container", "depth", "children", "sprites", "spritesD", "text", "anim"))
        for i, r in enumerate(data["rows"], 1):
            cont = r["container"]
            if cont == "?":
                cont = "?(template root: %s)" % r["rootName"]
            if len(cont) > 58:
                cont = "..." + cont[-55:]
            print("%-4d %-28s %-58s %5d %6d %6d %7d %5d %6d" % (
                i, r["canvasName"][:28], cont, r["depth"], r["children"], r["sprites"],
                r["spritesDistinct"], r["texts"], r["animators"]))

        print("\n---- screen candidates (marker controllers) ----")
        for r in data["candidates"]:
            cont = r["container"] if r["container"] != "?" else "?(template root: %s)" % r["rootName"]
            print("%-52s %-64s node=%-22s nodes=%-5d sprites=%-4d texts=%-3d anims=%d" % (
                r["class"], cont[-64:], r["node"][:22], r["nodesFromRoot"],
                r["sprites"], r["texts"], r["animators"]))

    out = os.path.join(U.UI_OUT, "inventory.json")
    U.unity.write_json(out, {"schema": "ui/inventory/1", "bundles": bundles})
    print("\nwrote %s" % out)


if __name__ == "__main__":
    main()
