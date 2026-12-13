#!/usr/bin/env python3
"""Shared read-only helpers for the UI layout pipeline.

Reads the original bundles and pipeline/out/art; nothing here writes. Writers live in
inspect_ui.py / export_layout.py / build_bundle.py and only touch pipeline/out/ui.

Facts these helpers rely on (verified with pipeline/ui/probe_shapes.py):
- ``obj.parse_as_dict()`` returns nested dicts; PPtr fields are ``{"m_FileID": int,
  "m_PathID": int}`` dicts (FileID 0 = same serialized file, else index into externals).
- GameObject: ``m_Component: [{"component": pptr}]``, ``m_Name``, ``m_IsActive``.
- RectTransform adds ``m_AnchorMin/Max, m_AnchoredPosition, m_SizeDelta, m_Pivot``;
  plain Transform nodes appear too (particle helpers) and have no anchor fields.
- MonoBehaviour class identity comes from the MonoScript at ``m_Script``.
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

UI = "cc0fabb3"          # main UI bundle (HUD + textures)
TUTORIAL = "781774b2"    # tutorial textures / tutorial HUD bits
FONT = "5a74043f"        # TMP SDF font assets

UI_OUT = os.path.join(game.OUT_DIR, "ui")
SPRITES_INDEX = os.path.join(game.OUT_DIR, "art", "sprites", "index.json")
TEXTURES_INDEX = os.path.join(game.OUT_DIR, "art", "textures", "_index.json")

# MonoBehaviours whose serialized body export_layout.py understands natively.
IMAGE_CLASSES = ("UnityEngine.UI.Image", "UnityEngine.UI.RawImage")
TEXT_CLASSES = ("TMPro.TextMeshProUGUI", "TMPro.TMP_Text", "UnityEngine.UI.Text")
LOC_TEXT_CLASSES = ("BOX.LanguageTextSelector",)
LOC_IMAGE_CLASSES = ("BOX.LanguageImageSelector",)


class Bundle:
    """Everything the UI scripts need to know about one bundle, parsed once."""

    def __init__(self, prefix: str):
        self.prefix = prefix
        self.env = unity.load_bundle(prefix)
        self.by_pid = {o.path_id: o for o in self.env.objects}
        self.containers = unity.container_paths(self.env)          # pid -> [paths]
        self.path_of = {pid: paths[0] for pid, paths in self.containers.items()}
        self.script_class = self._script_classes()
        self.externals = self._externals()

    def _script_classes(self) -> dict[int, str]:
        out: dict[int, str] = {}
        for o in unity.typed_objects(self.env, "MonoScript"):
            try:
                d = o.parse_as_dict()
            except Exception:  # noqa: BLE001
                continue
            ns, cls = d.get("m_Namespace", ""), d.get("m_ClassName", "?")
            out[o.path_id] = "%s.%s" % (ns, cls) if ns else cls
        return out

    def _externals(self) -> list[str]:
        """Names of referenced files; index i in this list is m_FileID == i + 1."""
        sf = next(iter(self.env.objects), None)
        if sf is None:
            return []
        names = []
        for ext in getattr(sf.assets_file, "externals", []) or []:
            names.append(getattr(ext, "name", None) or getattr(ext, "path", None) or repr(ext))
        return names

    # -- refs ----------------------------------------------------------
    def obj(self, ref) -> object | None:
        """ObjectReader behind a PPtr (dict or typed), same serialized file only."""
        pid = ref_pid(ref)
        if not pid or ref_file(ref):
            return None
        return self.by_pid.get(pid)

    def class_of(self, mb_obj) -> str:
        """'Ns.Class' of a MonoBehaviour, or '?' when its script is missing."""
        try:
            head = mb_obj.parse_monobehaviour_head()
        except Exception:  # noqa: BLE001
            return "?"
        return self.script_class.get(ref_pid(getattr(head, "m_Script", None)), "?")

    # -- hierarchy -----------------------------------------------------
    def walk(self, rect_obj, path: str = ""):
        """Depth-first (rect_obj, rect_dict, go_dict, path) from a Transform/RectTransform."""
        try:
            rect = rect_obj.parse_as_dict()
        except Exception:  # noqa: BLE001
            return
        go = self.obj(rect.get("m_GameObject"))
        go_d = go.parse_as_dict() if go is not None else {}
        name = go_d.get("m_Name", "?") or "?"
        node_path = "%s/%s" % (path, name) if path else name
        yield rect_obj, rect, go_d, node_path
        for child_ref in rect.get("m_Children", []) or []:
            child = self.obj(child_ref)
            if child is not None:
                yield from self.walk(child, node_path)

    def components(self, go_d: dict) -> list[tuple[str, object, str]]:
        """(type_name, ObjectReader, class_name) for every component of a GameObject.

        class_name is the MonoBehaviour class for MonoBehaviours, else the type name.
        """
        out = []
        for entry in go_d.get("m_Component", []) or []:
            ref = entry.get("component") if isinstance(entry, dict) else entry
            obj = self.obj(ref)
            if obj is None:
                continue
            tname = obj.type.name
            cls = self.class_of(obj) if tname == "MonoBehaviour" else tname
            out.append((tname, obj, cls))
        return out

    def node_types(self, go_d: dict) -> list[str]:
        """Display-type list for a node: component classes, RectTransform first."""
        types = ["RectTransform"]
        for tname, _obj, cls in self.components(go_d):
            if tname in ("RectTransform", "Transform"):
                continue
            label = cls if tname == "MonoBehaviour" else tname
            if label not in types:
                types.append(label)
        return types


def ref_pid(ref) -> int:
    """path_id of a PPtr dict / typed PPtr / plain int, 0 for null."""
    if ref is None:
        return 0
    if isinstance(ref, dict):
        return int(ref.get("m_PathID") or 0)
    if isinstance(ref, int):
        return ref
    return int(getattr(ref, "m_PathID", 0) or 0)


def ref_file(ref) -> int:
    if ref is None:
        return 0
    if isinstance(ref, dict):
        return int(ref.get("m_FileID") or 0)
    return int(getattr(ref, "m_FileID", 0) or 0)


def v2(v) -> list[float] | None:
    if v is None:
        return None
    if isinstance(v, dict):
        return [float(v.get("x", 0.0)), float(v.get("y", 0.0))]
    return [float(getattr(v, "x", 0.0)), float(getattr(v, "y", 0.0))]


def v3(v) -> list[float] | None:
    if v is None:
        return None
    return [float(v.get("x", 0.0)), float(v.get("y", 0.0)), float(v.get("z", 0.0))]


def v4(v) -> list[float] | None:
    if v is None:
        return None
    return [float(v.get("x", 0.0)), float(v.get("y", 0.0)), float(v.get("z", 0.0)), float(v.get("w", 0.0))]


def rect4(v) -> list[float] | None:
    """Unity Rect {x, y, width, height} -> [x, y, w, h]."""
    if v is None:
        return None
    return [float(v.get("x", 0.0)), float(v.get("y", 0.0)),
            float(v.get("width", 0.0)), float(v.get("height", 0.0))]


def quat(v) -> list[float] | None:
    if v is None:
        return None
    return [float(v.get("x", 0.0)), float(v.get("y", 0.0)), float(v.get("z", 0.0)), float(v.get("w", 1.0))]


def color(v) -> list[float] | None:
    if v is None:
        return None
    return [float(v.get("r", 0.0)), float(v.get("g", 0.0)), float(v.get("b", 0.0)), float(v.get("a", 1.0))]


# -- sprites ----------------------------------------------------------
_sprite_cache: dict | None = None


def sprite_index() -> dict:
    """pipeline/out/art/sprites/index.json as {'by_key': {(bundle_id, path_id): entry}}.

    Each entry gains ``index`` = position in the ``sprites`` array (the stable index ref).
    """
    global _sprite_cache
    if _sprite_cache is not None:
        return _sprite_cache
    with open(SPRITES_INDEX, encoding="utf-8") as f:
        data = json.load(f)
    by_key = {}
    for i, e in enumerate(data["sprites"]):
        e = dict(e)
        e["index"] = i
        by_key[(e.get("bundle_id"), e.get("path_id"))] = e
    _sprite_cache = {"raw": data, "by_key": by_key}
    return _sprite_cache


def sprite_ref(bundle_prefix: str, ref) -> dict | None:
    """Sprite-index entry for an Image.m_Sprite pointer, or None when unresolved.

    Sprites are linked by texture container path (``texture.container``) and the
    exported PNG path (``texture.png``, relative to pipeline/out/) so the web runtime
    can fetch exactly the same file.
    """
    pid = ref_pid(ref)
    if not pid:
        return None
    entry = sprite_index()["by_key"].get((bundle_prefix, pid))
    if entry is None:
        return None
    tex = entry.get("texture") or {}
    return {
        "index": entry["index"],
        "pathId": pid,
        "bundleId": entry.get("bundle_id"),
        "name": entry.get("name"),
        "container": entry.get("container") or tex.get("container"),
        "texture": tex.get("png"),
        "textureContainer": tex.get("container"),
        "textureName": tex.get("name"),
        "textureSize": [tex.get("width"), tex.get("height")],
        "rect": entry.get("rect"),
        "pngRect": entry.get("png_rect"),
        "pivot": entry.get("pivot"),
        "border": entry.get("border"),
        "pixelsToUnits": entry.get("pixels_to_units"),
        "meshType": (entry.get("mesh") or {}).get("type"),
    }


_texture_cache: dict | None = None


def texture_index() -> dict:
    global _texture_cache
    if _texture_cache is not None:
        return _texture_cache
    with open(TEXTURES_INDEX, encoding="utf-8") as f:
        data = json.load(f)
    by_key = {(e.get("bundle_id"), e.get("path_id")): e for e in data["textures"]}
    _texture_cache = {"raw": data, "by_key": by_key}
    return _texture_cache


def texture_ref(bundle_prefix: str, ref) -> dict | None:
    """Texture-index entry for a RawImage.m_Texture pointer, or a raw stub if unresolved."""
    pid = ref_pid(ref)
    if not pid:
        return None
    entry = texture_index()["by_key"].get((bundle_prefix, pid))
    if entry is None:
        return {"pathId": pid, "png": None, "unresolved": True}
    return {
        "pathId": pid,
        "name": entry.get("name"),
        "png": entry.get("path"),
        "container": entry.get("container"),
        "width": entry.get("width"),
        "height": entry.get("height"),
    }
