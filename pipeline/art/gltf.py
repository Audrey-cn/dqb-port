"""Minimal glTF 2.0 binary (GLB) writer - exactly what the ART pipeline needs, no dependencies.

Values handed to the builder must already be in glTF conventions (right-handed, metres, seconds,
UV origin top-left); the Unity -> glTF conversion lives in ``convert.py``.
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

GL_UNSIGNED_BYTE, GL_UNSIGNED_SHORT, GL_UNSIGNED_INT, GL_FLOAT = 5121, 5123, 5125, 5126
ARRAY_BUFFER, ELEMENT_ARRAY_BUFFER = 34962, 34963
TYPES = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}
SIZEOF = {GL_UNSIGNED_BYTE: 1, GL_UNSIGNED_SHORT: 2, GL_UNSIGNED_INT: 4, GL_FLOAT: 4}


class GLTFBuilder:
    def __init__(self, generator: str = "dqb-port art pipeline") -> None:
        self.doc: Dict = {
            "asset": {"version": "2.0", "generator": generator},
            "scene": 0,
            "scenes": [{"nodes": [], "name": "Scene"}],
            "nodes": [],
            "accessors": [],
            "bufferViews": [],
            "materials": [],
            "skins": [],
            "animations": [],
            "samplers": [],
            "images": [],
            "textures": [],
        }
        self.meshes: List = []
        self.bin = bytearray()
        self._view_cache: Dict[Tuple[str, Optional[int]], int] = {}
        self._image_cache: Dict[str, int] = {}
        self._accessor_cache: Dict[Tuple[int, int], int] = {}

    # ---- buffer plumbing -------------------------------------------------------------------
    def _view(self, data: bytes, target: Optional[int]) -> int:
        key = (hashlib.blake2b(data, digest_size=16).hexdigest(), target)
        hit = self._view_cache.get(key)
        if hit is not None:
            return hit
        self.bin.extend(b"\x00" * ((-len(self.bin)) % 4))
        view = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        self.doc["bufferViews"].append(view)
        self.bin.extend(data)
        idx = len(self.doc["bufferViews"]) - 1
        self._view_cache[key] = idx
        return idx

    def _accessor(self, data: bytes, component_type: int, ncomp: int, count: int, target: Optional[int],
                  mins: Optional[Sequence[float]] = None, maxs: Optional[Sequence[float]] = None) -> int:
        acc = {"bufferView": self._view(data, target), "componentType": component_type,
               "count": count, "type": TYPES[ncomp]}
        if mins is not None:
            # exact values - the validator compares them against the buffer contents
            acc["min"] = [float(v) for v in mins]
            acc["max"] = [float(v) for v in maxs]
        self.doc["accessors"].append(acc)
        return len(self.doc["accessors"]) - 1

    def accessor_float(self, flat: Sequence[float], ncomp: int, target: Optional[int] = None,
                       minmax: bool = True) -> int:
        """Float accessor from a flat list; length must be a multiple of ncomp."""
        if len(flat) % ncomp:
            raise ValueError("float accessor of %d values is not a multiple of %d" % (len(flat), ncomp))
        count = len(flat) // ncomp
        data = struct.pack("<%df" % len(flat), *flat)
        mins = maxs = None
        if minmax and count:
            mins = [min(flat[k::ncomp]) for k in range(ncomp)]
            maxs = [max(flat[k::ncomp]) for k in range(ncomp)]
        return self._accessor(data, GL_FLOAT, ncomp, count, target, mins, maxs)

    def accessor_indices(self, indices: Sequence[int], ncomp: int = 1) -> int:
        """Index / unsigned integer accessor using the smallest sufficient type."""
        hi = max(indices) if indices else 0
        if hi < 256:
            data, ctype = bytes(indices), GL_UNSIGNED_BYTE
        elif hi < 65536:
            data, ctype = struct.pack("<%dH" % len(indices), *indices), GL_UNSIGNED_SHORT
        else:
            data, ctype = struct.pack("<%dI" % len(indices), *indices), GL_UNSIGNED_INT
        return self._accessor(data, ctype, ncomp, len(indices) // ncomp, ELEMENT_ARRAY_BUFFER if ncomp == 1 else ARRAY_BUFFER)

    # ---- images / materials ----------------------------------------------------------------
    def image(self, png: bytes, mime: str = "image/png") -> int:
        key = hashlib.sha1(png).hexdigest()
        if key in self._image_cache:
            return self._image_cache[key]
        self.doc["images"].append({"bufferView": self._view(png, None), "mimeType": mime})
        self._image_cache[key] = len(self.doc["images"]) - 1
        return self._image_cache[key]

    def texture(self, image: int, sampler: Optional[int] = None) -> int:
        entry = {"source": image}
        if sampler is not None:
            entry["sampler"] = sampler
        self.doc["textures"].append(entry)
        return len(self.doc["textures"]) - 1

    def sampler(self, mag_filter: Optional[int] = None, min_filter: Optional[int] = None,
                wrap_s: int = 10497, wrap_t: int = 10497) -> int:
        entry = {"wrapS": wrap_s, "wrapT": wrap_t}
        if mag_filter is not None:
            entry["magFilter"] = mag_filter
        if min_filter is not None:
            entry["minFilter"] = min_filter
        self.doc["samplers"].append(entry)
        return len(self.doc["samplers"]) - 1

    # ---- scene -----------------------------------------------------------------------------
    def node(self, name: str, translation=None, rotation=None, scale=None, children: Sequence[int] = (),
             mesh: Optional[int] = None, skin: Optional[int] = None, extras: Optional[Dict] = None) -> int:
        entry: Dict = {"name": name}
        if translation is not None and any(translation):
            entry["translation"] = [float(v) for v in translation]
        if rotation is not None and list(rotation) != [0.0, 0.0, 0.0, 1.0]:
            entry["rotation"] = [float(v) for v in rotation]
        if scale is not None and list(scale) != [1.0, 1.0, 1.0]:
            entry["scale"] = [float(v) for v in scale]
        if children:
            entry["children"] = list(children)
        if mesh is not None:
            entry["mesh"] = mesh
        if skin is not None:
            entry["skin"] = skin
        if extras:
            entry["extras"] = extras
        self.doc["nodes"].append(entry)
        return len(self.doc["nodes"]) - 1

    def attach(self, node: int, mesh: Optional[int] = None, skin: Optional[int] = None) -> None:
        """Put a mesh (and its skin) on an existing node."""
        if mesh is not None:
            self.doc["nodes"][node]["mesh"] = mesh
        if skin is not None:
            self.doc["nodes"][node]["skin"] = skin

    def set_roots(self, nodes: Sequence[int]) -> None:
        self.doc["scenes"][0]["nodes"] = list(nodes)

    def mesh(self, name: str, primitives: Iterable[dict]) -> int:
        """``primitives``: dicts with ``attributes`` (name -> accessor), ``indices`` (accessor), ``material``."""
        self.meshes.append({"name": name, "primitives": list(primitives)})
        return len(self.meshes) - 1

    def skin(self, name: str, joints: Sequence[int], inverse_bind_matrices: int, skeleton: Optional[int] = None) -> int:
        entry = {"name": name, "joints": list(joints), "inverseBindMatrices": inverse_bind_matrices}
        if skeleton is not None:
            entry["skeleton"] = skeleton
        self.doc["skins"].append(entry)
        return len(self.doc["skins"]) - 1

    def animation(self, name: str, channels: Sequence[dict], extras: Optional[Dict] = None) -> int:
        """``channels``: dicts with ``node``, ``path`` (translation|rotation|scale), ``times``, ``values``, ``ncomp``."""
        anim_channels, samplers = [], []
        for ch in channels:
            sampler = {"input": self.accessor_float(ch["times"], 1), "output": self.accessor_float(ch["values"], ch["ncomp"]),
                       "interpolation": ch.get("interpolation", "LINEAR")}
            samplers.append(sampler)
            anim_channels.append({"sampler": len(samplers) - 1, "target": {"node": ch["node"], "path": ch["path"]}})
        entry = {"name": name, "channels": anim_channels, "samplers": samplers}
        if extras:
            entry["extras"] = extras
        self.doc["animations"].append(entry)
        return len(self.doc["animations"]) - 1

    # ---- output -----------------------------------------------------------------------------
    def write(self, path: str) -> int:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        doc = dict(self.doc)
        doc["meshes"] = self.meshes
        for key in ("materials", "skins", "animations", "samplers", "images", "textures", "meshes"):
            if not doc[key]:
                del doc[key]
        while not self.bin or len(self.bin) % 4:
            self.bin.append(0)
        doc["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        js += b" " * ((-len(js)) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total))
            f.write(struct.pack("<II", len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942))
            f.write(self.bin)
        return total
