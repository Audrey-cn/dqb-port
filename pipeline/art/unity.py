"""Shared helpers for the ART pipeline scripts (a thin, read-only layer over ``common.game``).

Nothing here writes outside ``pipeline/out/art/``.
"""
from __future__ import annotations

import json
import os
import shutil
import zlib
from typing import Any, Iterator

from common import game

# First 8 hex chars of every UnityFS bundle. Always resolve through bundle(): a mistyped full
# hash makes UnityPy.load() return an *empty* Environment instead of raising.
CHARS = "f3e97caa"
MAP = "bd3e6c28"
UI = "cc0fabb3"
FONT = "5a74043f"
TUTORIAL = "781774b2"
GOP = "9b84eaa0"
SHADERS = "dc9ae84d"
SCENES = "cba6cd7a"
DIORAMA = "396f9d39"
BUNDLE_ORDER = (CHARS, MAP, UI, FONT, TUTORIAL, GOP, SHADERS, SCENES, DIORAMA)

ART_DIR = os.path.join(game.OUT_DIR, "art")
STAGING_DIR = os.path.join(ART_DIR, ".staging")


def bundle(prefix: str) -> str:
    """Full file name of the bundle whose name starts with ``prefix``."""
    hits = [n for n in game.unity_bundles() if n.startswith(prefix)]
    if len(hits) != 1:
        raise SystemExit("bundle prefix %r matches %d bundles" % (prefix, len(hits)))
    return hits[0]


def load_bundle(prefix: str):
    """Load one bundle and refuse to continue if it yielded no objects."""
    name = bundle(prefix)
    env = game.load(name)
    first = next(iter(env.objects), None)
    if first is None:
        raise SystemExit("bundle %s loaded with zero objects" % name)
    env.dqb_bundle = name  # type: ignore[attr-defined]
    return env


def typed_objects(env, type_name: str, key=None) -> list:
    """All ObjectReaders of one class in an environment, in a stable order.

    The default key is the path_id. Bundles that hold several serialized files (scenes) reuse
    path_ids across files, so pass ``key=lambda o: (o.assets_file.name, o.path_id)`` there.
    """
    return sorted((o for o in env.objects if o.type.name == type_name), key=key or (lambda o: o.path_id))


def container_paths(env) -> dict[int, list[str]]:
    """path_id -> sorted list of addressable container paths that point at that object."""
    out: dict[int, list[str]] = {}
    for path, ptr in env.container.items():
        try:
            obj = ptr.deref()
        except Exception:  # noqa: BLE001 - folder / placeholder entries carry a null pointer
            continue
        out.setdefault(obj.path_id, []).append(path)
    return {pid: sorted(paths) for pid, paths in out.items()}


def deref(ptr):
    """ObjectReader behind a PPtr, or None for null / unresolvable pointers."""
    if ptr is None or getattr(ptr, "m_PathID", 0) == 0:
        return None
    try:
        return ptr.deref()
    except Exception:  # noqa: BLE001 - dangling references across bundles are common
        return None


def read(ptr):
    """Typed object behind a PPtr (``obj.read()``), or None."""
    obj = deref(ptr)
    if obj is None:
        return None
    try:
        return obj.read()
    except Exception:  # noqa: BLE001
        return None


def crc32(text: str) -> int:
    """Unity's string hash for animation paths, parameter names and string tables."""
    return zlib.crc32(text.encode("utf-8")) & 0xFFFFFFFF


def rel_out(path: str) -> str:
    """Path relative to pipeline/out/ (the ``path`` used in the manifest)."""
    return os.path.relpath(path, game.OUT_DIR).replace(os.sep, "/")


def write_bytes(path: str, data: bytes) -> None:
    """Write a file atomically (temp file + rename) so a crash never leaves a torn file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def write_json(path: str, data: Any, indent: int = 1) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=indent, separators=(",", ": "), allow_nan=False)
        f.write("\n")
    os.replace(tmp, path)


def read_json(path: str) -> Any:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


class Staging:
    """Build a whole output directory in ``art/.staging/<name>`` and swap it in when done.

    Guarantees that ``pipeline/out/art/<name>`` is either the previous complete export or the
    new complete export - never a half-written one.
    """

    def __init__(self, name: str) -> None:
        self.name = name
        self.final = os.path.join(ART_DIR, name)
        self.dir = os.path.join(STAGING_DIR, name)

    def __enter__(self) -> "Staging":
        if os.path.isdir(self.dir):
            shutil.rmtree(self.dir)
        os.makedirs(self.dir)
        return self

    def path(self, rel: str) -> str:
        return os.path.join(self.dir, rel)

    def __exit__(self, exc_type, exc, tb) -> None:
        if exc_type is not None:
            shutil.rmtree(self.dir, ignore_errors=True)
            return
        os.makedirs(os.path.dirname(self.final), exist_ok=True)
        old = self.final + ".old"
        if os.path.isdir(old):
            shutil.rmtree(old)
        if os.path.isdir(self.final):
            os.rename(self.final, old)
        os.rename(self.dir, self.final)
        if os.path.isdir(old):
            shutil.rmtree(old)


def tree_files(root: str) -> Iterator[str]:
    for base, _dirs, files in os.walk(root):
        for f in files:
            yield os.path.join(base, f)
