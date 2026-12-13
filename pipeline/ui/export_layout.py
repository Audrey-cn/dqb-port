#!/usr/bin/env python3
"""Export the six highest-value uGUI screens as layout JSON trees.

Output: pipeline/out/ui/layouts/<slug>.json, one file per screen:
  {schema, slug, title, why, source, canvasSettings, canvases, notes, root}

Each node:
  {name, path, pathId, type[], rect{anchorMin,anchorMax,pivot,sizeDelta,
   anchoredPosition,localScale,rotation}, active, sprite{...}|null,
   image{...}|null, text{...}|null, textSource|"literal", children[]}

Sprites are linked into pipeline/out/art/sprites/index.json (index + texture
container path + PNG path) so the web UI fetches the same atlas. Animator
controller references are recorded but states/clips are NOT exported.

usage: .venv/bin/python -I pipeline/ui/export_layout.py [--peek <slug>|--peek all]
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ui import unity_ui as U  # noqa: E402
from ui.unity_ui import game  # noqa: E402

UI_BUNDLE = U.UI

RENDER_MODES = {0: "ScreenSpaceOverlay", 1: "ScreenSpaceCamera", 2: "WorldSpace"}
IMAGE_TYPES = {0: "Simple", 1: "Sliced", 2: "Tiled", 3: "Filled"}
ALIGN_H = {1: "Left", 2: "Center", 4: "Right", 8: "Justified", 16: "Flush", 32: "GeoAligned"}
ALIGN_V = {256: "Top", 512: "Middle", 1024: "Bottom", 2048: "Baseline"}
OVERFLOW = {0: "Overflow", 1: "Ellipsis", 2: "Masking", 3: "Truncate", 4: "ScrollRect",
            5: "Page", 6: "Linked", 7: "TextAutoSizingMask", 8: "Justify"}

# Engine UI classes are shortened for readability; BOX.* game classes stay fully qualified.
def short_type(cls: str) -> str:
    if cls.startswith("UnityEngine.UI.") or cls.startswith("TMPro.") or cls.startswith("UnityEngine."):
        return cls.split(".")[-1]
    return cls


# The six screens. selector: container = addressable prefab; rootName = non-addressable
# template graph (the BS_*/Select_* roots controllers instantiate at runtime).
SCREENS = [
    {
        "slug": "hud",
        "title": "HUD root (always-on gameplay HUD)",
        "selector": {"container": "Assets/Game/Bundles/UI/HUD/HUD.prefab"},
        "why": "Used every second of chapter 1: HP/status, joystick, buttons, notices, "
               "fade/cover layers, and the runtime parent canvases for popups.",
    },
    {
        "slug": "dialog",
        "title": "Dialog / ActionWindow (interaction window + dialogue balloons)",
        "selector": {"rootName": "ActionWindowMain"},
        "why": "The ActionWindowController + ActionWindowControllerBalloon template graph "
               "(NormalType buttons, IconType, ActionWinBase, popups). Dialogue text boxes "
               "(TextBox*.prefab) and balloons (UIBalloon*) are sibling prefabs - see notes.",
    },
    {
        "slug": "inventory",
        "title": "Inventory (item icon grid)",
        "selector": {"rootName": "Select_Icon"},
        "why": "Richest screen in the bundle (1103 nodes / 809 sprite refs): hosts "
               "BOX.BUI.InventoryController + InventoryItemList; core to chapter 1 resource loops.",
    },
    {
        "slug": "craft",
        "title": "Craft window",
        "selector": {"rootName": "BS_Craft"},
        "why": "The crafting loop is the core of DQB; template graph holds the full window "
               "(CreateWindow, Materials, MonController, ListWindow, Title, buttons).",
    },
    {
        "slug": "map_time",
        "title": "Map / Time HUD",
        "selector": {"container": "Assets/Game/Bundles/UI/HUD/Map_Time/HUDMapTime.prefab"},
        "why": "MapTimeController screen (145 nodes, 32 animators); always visible while "
               "navigating chapter 1. BirdViewIcons.prefab is its companion (see notes).",
    },
    {
        "slug": "main_menu",
        "title": "Main menu (in-game hub)",
        "selector": {"rootName": "BS_HUDMainMenu"},
        "why": "MainMenuTopController hub (166+ nodes, 1920x1080 scaler): item/equip/craft/"
               "save entry points. Title/chapter-select (BS_ChapterTitle) is the close second.",
    },
]

NOTES_COMMON = [
    "Animator/AnimationClip states are NOT exported; animator nodes carry the controller "
    "path only. Expect runtime-driven position/alpha/sprite swaps (HUDButtonAnim, "
    "HUDButtonSwitcher, LanguageImageSelector).",
    "9-slice borders are taken from the sprite index 'border' field [l,b,r,t]; no extra "
    "slicing rules are inferred.",
    "Layout groups (HorizontalLayoutGroup etc.) and ContentSizeFitter run at runtime; "
    "their pre-layout rects are exported as authored.",
    "CanvasRenderer is implied on every drawable node and is omitted from 'type'.",
]


_root_by_name_cache: dict = {}


def roots_by_name(bundle: U.Bundle) -> dict:
    """Top-level (m_Father == null) GameObject name -> [GameObject objects]."""
    if not _root_by_name_cache:
        out = {}
        for tname in ("RectTransform", "Transform"):
            for t in U.unity.typed_objects(bundle.env, tname):
                d = t.parse_as_dict()
                if U.ref_pid(d.get("m_Father")):
                    continue
                go = bundle.obj(d.get("m_GameObject"))
                if go is None:
                    continue
                name = go.parse_as_dict().get("m_Name")
                out.setdefault(name, []).append(go)
        _root_by_name_cache.update(out)
    return _root_by_name_cache


def resolve_root(bundle: U.Bundle, selector: dict):
    """Root GameObject of a screen, by container path or by top-level template name."""
    if "container" in selector:
        for pid, paths in bundle.containers.items():
            if selector["container"] in paths:
                obj = bundle.by_pid.get(pid)
                if obj is not None and obj.type.name == "GameObject":
                    return obj
        raise SystemExit("container not found: %s" % selector["container"])
    name = selector["rootName"]
    hits = roots_by_name(bundle).get(name, [])
    if len(hits) != 1:
        raise SystemExit("rootName %r matched %d root GameObjects" % (name, len(hits)))
    return hits[0]


def transform_of(bundle: U.Bundle, go_d: dict):
    for entry in go_d.get("m_Component", []) or []:
        comp = bundle.obj(entry.get("component") if isinstance(entry, dict) else entry)
        if comp is not None and comp.type.name in ("RectTransform", "Transform"):
            return comp
    return None


def button_info(body: dict, bundle: U.Bundle) -> dict:
    calls = []
    on_click = (body.get("m_OnClick") or {}).get("m_PersistentCalls", {}) or {}
    for call in on_click.get("m_Calls", []) or []:
        target = bundle.obj(call.get("m_Target"))
        tname = None
        if target is not None:
            try:
                tgo = bundle.obj(target.parse_as_dict().get("m_GameObject"))
                tname = tgo.parse_as_dict().get("m_Name") if tgo is not None else None
            except Exception:  # noqa: BLE001
                tname = None
        calls.append({"targetPathId": U.ref_pid(call.get("m_Target")),
                      "targetName": tname,
                      "method": call.get("m_MethodName")})
    colors = body.get("m_Colors") or {}
    return {
        "interactable": bool(body.get("m_Interactable", 1)),
        "transition": body.get("m_Transition"),
        "targetGraphicPathId": U.ref_pid(body.get("m_TargetGraphic")),
        "colors": {k: U.color(v) for k, v in colors.items() if isinstance(v, dict)},
        "colorMultiplier": colors.get("m_ColorMultiplier"),
        "onClick": calls,
    }


def text_info(body: dict) -> dict:
    h = body.get("m_HorizontalAlignment")
    v = body.get("m_VerticalAlignment")
    font = body.get("m_fontAsset")
    return {
        "str": body.get("m_text"),
        "fontSize": body.get("m_fontSize"),
        "fontSizeBase": body.get("m_fontSizeBase"),
        "autoSizing": bool(body.get("m_enableAutoSizing", 0)),
        "fontSizeMin": body.get("m_fontSizeMin"),
        "fontSizeMax": body.get("m_fontSizeMax"),
        "fontStyle": body.get("m_fontStyle"),
        "fontWeight": body.get("m_fontWeight"),
        "alignment": {
            "horizontal": h,
            "horizontalName": ALIGN_H.get(h & 0xFF if isinstance(h, int) else h),
            "vertical": v,
            "verticalName": ALIGN_V.get(v if isinstance(v, int) else v),
            "raw": body.get("m_textAlignment"),
        },
        "color": U.color(body.get("m_fontColor") or body.get("m_Color")),
        "wordWrapping": bool(body.get("m_enableWordWrapping", 1)),
        "overflowMode": body.get("m_overflowMode"),
        "overflowName": OVERFLOW.get(body.get("m_overflowMode")),
        "characterSpacing": body.get("m_characterSpacing"),
        "lineSpacing": body.get("m_lineSpacing"),
        "margin": U.v4(body.get("m_margin")) if isinstance(body.get("m_margin"), dict) else None,
        "font": {
            "fileId": U.ref_file(font),
            "pathId": U.ref_pid(font),
        } if U.ref_pid(font) else None,
    }


def build_node(bundle: U.Bundle, rect_obj, path: str) -> dict:
    rect = rect_obj.parse_as_dict()
    go = bundle.obj(rect.get("m_GameObject"))
    go_d = go.parse_as_dict() if go is not None else {}
    name = go_d.get("m_Name", "?") or "?"
    node_path = "%s/%s" % (path, name) if path else name

    types = ["RectTransform" if rect_obj.type.name == "RectTransform" else "Transform"]
    node = {
        "name": name,
        "path": node_path,
        "pathId": rect_obj.path_id,
        "type": types,
        "rect": {
            "anchorMin": U.v2(rect.get("m_AnchorMin")),
            "anchorMax": U.v2(rect.get("m_AnchorMax")),
            "pivot": U.v2(rect.get("m_Pivot")),
            "sizeDelta": U.v2(rect.get("m_SizeDelta")),
            "anchoredPosition": U.v2(rect.get("m_AnchoredPosition")),
            "localPosition": U.v3(rect.get("m_LocalPosition")),
            "localScale": U.v3(rect.get("m_LocalScale")),
            "rotation": U.quat(rect.get("m_LocalRotation")),
        },
        "active": bool(go_d.get("m_IsActive", 1)),
        "sprite": None,
        "image": None,
        "text": None,
        "textSource": None,
        "children": [],
    }

    canvas_depth_holder = {}
    for tname, comp, cls in bundle.components(go_d):
        if tname in ("RectTransform", "Transform", "CanvasRenderer"):
            continue
        label = short_type(cls) if tname == "MonoBehaviour" else tname
        try:
            body = comp.parse_as_dict() if tname == "MonoBehaviour" or tname in (
                "Canvas", "CanvasGroup", "Animator") else {}
        except Exception:  # noqa: BLE001
            body = {}
        if label not in types:
            types.append(label)

        if cls in U.IMAGE_CLASSES:
            sprite = U.sprite_ref(bundle.prefix, body.get("m_Sprite"))
            if sprite is None and U.ref_pid(body.get("m_Sprite")):
                sprite = {"unresolved": True, "pathId": U.ref_pid(body.get("m_Sprite")),
                          "fileId": U.ref_file(body.get("m_Sprite"))}
            node["sprite"] = sprite
            node["image"] = {
                "class": cls,
                "color": U.color(body.get("m_Color")),
                "type": body.get("m_Type"),
                "typeName": IMAGE_TYPES.get(body.get("m_Type")),
                "fillCenter": bool(body.get("m_FillCenter", 1)),
                "preserveAspect": bool(body.get("m_PreserveAspect", 0)),
                "fillMethod": body.get("m_FillMethod"),
                "fillAmount": body.get("m_FillAmount"),
                "fillClockwise": bool(body.get("m_FillClockwise", 1)),
                "fillOrigin": body.get("m_FillOrigin"),
                "raycastTarget": bool(body.get("m_RaycastTarget", 1)),
                "pixelsPerUnitMultiplier": body.get("m_PixelsPerUnitMultiplier"),
                "uvRect": U.rect4(body.get("m_UVRect")) if cls.endswith("RawImage") else None,
                "texture": (U.texture_ref(bundle.prefix, body.get("m_Texture"))
                            if cls.endswith("RawImage") else None),
            }
        elif cls in U.TEXT_CLASSES:
            node["text"] = text_info(body)
        elif cls in U.LOC_TEXT_CLASSES:
            node["textSource"] = {
                "kind": "LanguageTextSelector",
                "textId": body.get("m_TextId"),
                "preText": body.get("m_PreText"),
                "postText": body.get("m_PostText"),
            }
        elif cls in U.LOC_IMAGE_CLASSES:
            node["locImage"] = {
                "kind": "LanguageImageSelector",
                "attachHUDButtonSwitcher": bool(body.get("m_AttachHUDButtonSwitcher", 0)),
            }
        elif cls == "UnityEngine.UI.Button":
            node["button"] = button_info(body, bundle)
        elif tname == "CanvasGroup":
            node["canvasGroup"] = {
                "alpha": body.get("m_Alpha"),
                "interactable": bool(body.get("m_Interactable", 1)),
                "blocksRaycasts": bool(body.get("m_BlocksRaycasts", 1)),
            }
        elif tname == "Canvas":
            node["canvas"] = {
                "renderMode": body.get("m_RenderMode"),
                "renderModeName": RENDER_MODES.get(body.get("m_RenderMode")),
                "sortingOrder": body.get("m_SortingOrder"),
                "overrideSorting": bool(body.get("m_OverrideSorting", 0)),
                "pixelPerfect": bool(body.get("m_PixelPerfect", 0)),
                "planeDistance": body.get("m_PlaneDistance"),
            }
            canvas_depth_holder["hit"] = node
        elif cls == "UnityEngine.UI.CanvasScaler":
            res = body.get("m_ReferenceResolution") or {}
            node["canvasScaler"] = {
                "uiScaleMode": body.get("m_UiScaleMode"),
                "referenceResolution": [float(res.get("x", 0)), float(res.get("y", 0))],
                "screenMatchMode": body.get("m_ScreenMatchMode"),
                "matchWidthOrHeight": body.get("m_MatchWidthOrHeight"),
                "referencePixelsPerUnit": body.get("m_ReferencePixelsPerUnit"),
                "scaleFactor": body.get("m_ScaleFactor"),
            }
        elif tname == "Animator":
            ctrl = body.get("m_Controller")
            ctrl_pid = U.ref_pid(ctrl)
            ctrl_path = None
            if ctrl_pid:
                cobj = bundle.obj(ctrl)
                if cobj is not None:
                    paths = bundle.containers.get(cobj.path_id)
                    ctrl_path = paths[0] if paths else None
            node["animator"] = {
                "controllerPathId": ctrl_pid,
                "controller": ctrl_path,
                "statesExported": False,
            }
        elif tname == "MonoBehaviour":
            node.setdefault("components", []).append({
                "class": cls,
                "enabled": bool(body.get("m_Enabled", 1)),
            })

    if node["text"] is not None and node["textSource"] is None:
        node["textSource"] = "literal"
    # nodes without a text component keep textSource null unless a
    # LanguageTextSelector hook is present (font-material driven text)

    for child_ref in rect.get("m_Children", []) or []:
        child = bundle.obj(child_ref)
        if child is not None:
            node["children"].append(build_node(bundle, child, node_path))
    return node


def walk_canvases(node: dict, depth: int, out: list):
    if any(t == "Canvas" for t in node["type"]):
        out.append({"depth": depth, "name": node["name"], "path": node["path"],
                    "settings": node.get("canvas") or {}, "scaler": node.get("canvasScaler")})
    for child in node["children"]:
        walk_canvases(child, depth + 1, out)


def count_nodes(node: dict, acc: dict):
    acc["nodes"] += 1
    if node.get("sprite") is not None:
        acc["sprites"] += 1
        if node["sprite"].get("index") is not None:
            acc["spriteIndexes"].add(node["sprite"]["index"])
        if node["sprite"].get("texture"):
            acc["textures"].add(node["sprite"]["texture"])
    if node.get("image") is not None:
        acc["images"] += 1
        tex = (node["image"].get("texture") or {}).get("png")
        if tex:
            acc["textures"].add(tex)
    if node.get("text") is not None:
        acc["texts"] += 1
    if node.get("animator") is not None:
        acc["animators"] += 1
    if node.get("textSource") not in (None, "literal"):
        acc["locHooks"] += 1
    for child in node["children"]:
        count_nodes(child, acc)


def peek(node: dict, depth: int, max_depth: int):
    pad = "  " * depth
    extra = []
    if node.get("image") is not None:
        extra.append("img:%s" % ((node.get("sprite") or {}).get("name") or "-"))
    if node.get("text") is not None:
        extra.append("text:%r" % (node["text"].get("str") or "")[:24])
    if node.get("textSource") not in (None, "literal"):
        extra.append("loc:%s" % node["textSource"].get("textId"))
    if any(t == "Canvas" for t in node["type"]):
        extra.append("canvas")
    size = node["rect"]["sizeDelta"]
    print("%s%s  [%s]  size=%s  %s" % (
        pad, node["name"], ", ".join(node["type"][:4]), size, " ".join(extra)))
    if depth + 1 >= max_depth:
        return
    for child in node["children"]:
        peek(child, depth + 1, max_depth)


def main():
    game.require_game()
    args = sys.argv[1:]
    peek_slug = None
    if "--peek" in args:
        peek_slug = args[args.index("--peek") + 1] if len(args) > args.index("--peek") + 1 else "all"

    bundle = U.Bundle(UI_BUNDLE)
    print("bundle %s: objects=%d" % (bundle.env.dqb_bundle, len(bundle.by_pid)))
    summary = []
    for screen in SCREENS:
        root_go = resolve_root(bundle, screen["selector"])
        tr = transform_of(bundle, root_go.parse_as_dict())
        if tr is None:
            raise SystemExit("screen %s: root has no transform" % screen["slug"])
        root_node = build_node(bundle, tr, "")

        canvases = []
        walk_canvases(root_node, 0, canvases)
        primary = canvases[0] if canvases else None
        canvas_settings = None
        if primary is not None:
            sc = primary.get("scaler") or {}
            canvas_settings = dict(primary["settings"])
            canvas_settings.update({
                "referenceResolution": sc.get("referenceResolution"),
                "matchWidthOrHeight": sc.get("matchWidthOrHeight"),
                "screenMatchMode": sc.get("screenMatchMode"),
                "uiScaleMode": sc.get("uiScaleMode"),
                "referencePixelsPerUnit": sc.get("referencePixelsPerUnit"),
                "scaleFactor": sc.get("scaleFactor"),
                "primaryCanvasPath": primary["path"],
            })

        acc = {"nodes": 0, "sprites": 0, "images": 0, "texts": 0, "animators": 0,
               "locHooks": 0, "spriteIndexes": set(), "textures": set()}
        count_nodes(root_node, acc)

        doc = {
            "schema": "ui/layout/1",
            "slug": screen["slug"],
            "title": screen["title"],
            "why": screen["why"],
            "source": {
                "bundle": bundle.env.dqb_bundle,
                "bundleId": bundle.prefix,
                "selector": screen["selector"],
                "rootName": root_node["name"],
                "rootPathId": root_node["pathId"],
                "externals": bundle.externals,
            },
            "canvasSettings": canvas_settings,
            "canvases": canvases,
            "counts": {
                "nodes": acc["nodes"],
                "sprites": acc["sprites"],
                "distinctSpriteIndexes": len(acc["spriteIndexes"]),
                "images": acc["images"],
                "texts": acc["texts"],
                "animators": acc["animators"],
                "locHooks": acc["locHooks"],
                "distinctTextures": len(acc["textures"]),
            },
            "notes": NOTES_COMMON,
            "root": root_node,
        }
        out = os.path.join(U.UI_OUT, "layouts", "%s.json" % screen["slug"])
        U.unity.write_json(out, doc)
        summary.append((screen["slug"], acc, len(canvases), out))
        print("%-10s nodes=%-6d sprites=%-6d texts=%-5d animators=%-5d canvases=%-3d locHooks=%-4d textures=%-4d -> %s" % (
            screen["slug"], acc["nodes"], acc["sprites"], acc["texts"], acc["animators"],
            len(canvases), acc["locHooks"], len(acc["textures"]), out))

    if peek_slug:
        for screen in SCREENS:
            if peek_slug not in ("all", screen["slug"]):
                continue
            path = os.path.join(U.UI_OUT, "layouts", "%s.json" % screen["slug"])
            import json as _json
            with open(path, encoding="utf-8") as f:
                doc = _json.load(f)
            print("\n---- peek %s (first 3 levels) ----" % screen["slug"])
            peek(doc["root"], 0, 3)


if __name__ == "__main__":
    main()
