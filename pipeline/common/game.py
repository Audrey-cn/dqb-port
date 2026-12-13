"""Locate the original build and read its asset bundles.

The bundles ship with embedded typetrees, so custom MonoBehaviour / ScriptableObject
data decodes without any IL2CPP tooling: ``obj.parse_as_dict()`` is enough.
"""
from __future__ import annotations

import json
import os
from typing import Iterator

import UnityPy

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GAME_DIR = os.environ.get("DQB_GAME_DIR") or os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS")
BUNDLE_DIR = os.path.join(GAME_DIR, "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
OUT_DIR = os.path.join(REPO, "pipeline", "out")
UNITY_VERSION = "2021.3.4f1"

# Every MonoBehaviour starts with these four fields; everything after them belongs to the script.
HEADER_FIELDS = ("m_GameObject", "m_Enabled", "m_Script", "m_Name")


def require_game() -> str:
    """Return GAME_DIR or stop with a clear message when the build is not where we expect."""
    if not os.path.isfile(os.path.join(GAME_DIR, "GameAssembly.dll")):
        raise SystemExit("original build not found at %r - set DQB_GAME_DIR" % GAME_DIR)
    return GAME_DIR


def unity_bundles() -> list[str]:
    """Names of the UnityFS bundles. CRIWARE archives also end in '.bundle' and are skipped."""
    names = []
    for n in sorted(os.listdir(BUNDLE_DIR)):
        with open(os.path.join(BUNDLE_DIR, n), "rb") as f:
            if f.read(7) == b"UnityFS":
                names.append(n)
    return names


def load(bundle: str):
    """Load one bundle by file name, or by any absolute path."""
    path = bundle if os.path.isabs(bundle) else os.path.join(BUNDLE_DIR, bundle)
    return UnityPy.load(path)


def assets(env) -> Iterator[tuple[str, object]]:
    """Yield (container_path, ObjectReader) for every addressable asset in an environment."""
    for path, ptr in env.container.items():
        try:
            yield path, ptr.deref()
        except Exception:
            continue  # folder / placeholder entries carry a null pointer


def script_of(obj):
    """The MonoScript an object references, or None when it has no resolvable script."""
    if obj.type.name != "MonoBehaviour":
        return None
    head = obj.parse_monobehaviour_head()
    try:
        return head.m_Script.deref_parse_as_object()
    except Exception:
        return None


def mono_behaviours(env, script_class: str | None = None) -> Iterator[tuple[str, dict, object]]:
    """Yield (container_path, full_dict, script) for MonoBehaviours, optionally filtered by class."""
    for path, obj in assets(env):
        if obj.type.name != "MonoBehaviour":
            continue
        script = script_of(obj)
        if script_class and getattr(script, "m_ClassName", "") != script_class:
            continue
        yield path, obj.parse_as_dict(), script


def body(data: dict) -> dict:
    """Strip the four engine header fields from a parsed MonoBehaviour."""
    return {k: v for k, v in data.items() if k not in HEADER_FIELDS}


def dump_json(rel_path: str, data) -> str:
    """Write JSON under pipeline/out/. Output is deterministic so re-runs can be diffed."""
    out = os.path.join(OUT_DIR, rel_path)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1, separators=(",", ": "))
        f.write("\n")
    return out
