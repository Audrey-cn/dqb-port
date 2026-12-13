"""Unity Mesh decoder (VertexData layout of Unity 2019+) -> plain Python lists.

Covers everything this game ships: uncompressed vertex streams in the object or in ``.resS``,
16/32-bit indices, triangle / quad sub-meshes. Compressed meshes (``m_CompressedMesh``) and
LZ4/LZMA mesh compression are not present in any bundle here and fail loudly instead of
producing wrong geometry.
"""
from __future__ import annotations

import struct
from typing import Dict, List, Optional, Sequence, Tuple

from UnityPy.helpers.ResourceReader import get_resource_data

# Shader channel (2018+) -> glTF attribute. Channels 8..11 are TEXCOORD_4..7 and are ignored.
CHANNELS = {0: "POSITION", 1: "NORMAL", 2: "TANGENT", 3: "COLOR_0", 4: "TEXCOORD_0", 5: "TEXCOORD_1",
            6: "TEXCOORD_2", 7: "TEXCOORD_3", 12: "WEIGHTS", 13: "JOINTS"}
# VertexFormat (2019+): struct code. 10 = UInt32 is what this build uses for bone indices.
VERTEX_FORMAT = {0: "f", 1: "e", 2: "B", 3: "b", 4: "H", 5: "h", 6: "B", 7: "b", 8: "H", 9: "h", 10: "I", 11: "i"}
NORMALIZED_FORMATS = {2, 3, 4, 5}  # UNorm8, SNorm8, UNorm16, SNorm16
TOPOLOGY_TRIANGLES, TOPOLOGY_LINES, TOPOLOGY_QUADS = 0, 1, 2


class MeshDecodeError(Exception):
    pass


class Stream:
    __slots__ = ("offset", "stride")


class DecodedMesh:
    """Decoded mesh: flat per-attribute lists + per-sub-mesh index lists (Unity coordinates, untouched)."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.vertex_count = 0
        self.position: List[float] = []
        self.normal: List[float] = []
        self.tangent: List[float] = []
        self.color: List[float] = []
        self.uv: List[List[float]] = []  # TEXCOORD_0..n, two floats per vertex each
        self.weights: List[float] = []
        self.joints: List[int] = []
        self.submeshes: List[List[int]] = []
        self.attributes: Dict[str, int] = {}  # glTF attribute -> component count
        self.bind_pose: List[Tuple[float, ...]] = []  # row-major 4x4 per bone
        self.bone_name_hashes: List[int] = []
        self.local_aabb = None
        self.blend_shapes: List[dict] = []


def _decode_vertex_bytes(data: bytes, mesh) -> DecodedMesh:
    vd = mesh.m_VertexData
    out = DecodedMesh(mesh.m_Name)
    n = int(vd.m_VertexCount)
    out.vertex_count = n
    if n == 0:
        return out
    if int(mesh.m_MeshCompression or 0) != 0:
        raise MeshDecodeError("mesh %r uses mesh compression %s (not supported, not present in this build)" % (mesh.m_Name, mesh.m_MeshCompression))
    cm = mesh.m_CompressedMesh
    if cm is not None and any(getattr(cm, f, None) is not None and getattr(cm, f).m_NumItems > 0 for f in
                              ("m_Vertices", "m_UV", "m_Normals", "m_Tangents", "m_Weights", "m_Triangles")):
        raise MeshDecodeError("mesh %r uses a compressed mesh (not supported, not present in this build)" % mesh.m_Name)

    channels = [(ci, ch) for ci, ch in enumerate(vd.m_Channels or []) if ch.dimension > 0]
    # Stream layout (same rule UnityPy applies): per stream, stride = sum of channel sizes,
    # stream offsets are padded to 16 bytes.
    stream_count = 1 + max(ch.stream for _ci, ch in channels)
    streams: List[Stream] = []
    offset = 0
    for s in range(stream_count):
        stride = 0
        for _ci, ch in channels:
            if ch.stream == s:
                stride += (ch.dimension & 0xF) * struct.Struct(VERTEX_FORMAT[int(ch.format)]).size
        streams.append(Stream())
        streams[s].offset, streams[s].stride = offset, stride
        offset = (offset + n * stride + 15) & ~15
    if offset > len(data) + 15:
        raise MeshDecodeError("mesh %r: vertex data is %d bytes but the stream layout needs %d" % (mesh.m_Name, len(data), offset))

    slots = {0: out.position, 1: out.normal, 2: out.tangent, 3: out.color, 12: out.weights, 13: out.joints}
    for ci, ch in channels:
        code = VERTEX_FORMAT[int(ch.format)]
        size = struct.Struct(code).size
        ncomp = ch.dimension & 0xF
        st = streams[ch.stream]
        base = st.offset + ch.offset
        row = struct.Struct("<" + code * ncomp)
        if base + (n - 1) * st.stride + ncomp * size > len(data):
            raise MeshDecodeError("mesh %r: channel %d runs past the vertex buffer" % (mesh.m_Name, ci))
        # VertexData is stored per stream; when a channel sits in its own stream its offset is
        # relative to that stream (handled above through st.offset).
        values: List = []
        pos = base
        unpack = row.unpack_from
        if code in ("B", "H") and ch.format in NORMALIZED_FORMATS:
            scale = 255.0 if size == 1 else 65535.0
            for _ in range(n):
                values.extend(v / scale for v in unpack(data, pos))
                pos += st.stride
        elif code in ("b", "h") and ch.format in NORMALIZED_FORMATS:
            scale = 127.0 if size == 1 else 32767.0
            for _ in range(n):
                values.extend(max(-1.0, v / scale) for v in unpack(data, pos))
                pos += st.stride
        else:
            for _ in range(n):
                values.extend(unpack(data, pos))
                pos += st.stride

        if ci in (4, 5, 6, 7):
            uv_index = ci - 4
            while len(out.uv) <= uv_index:
                out.uv.append([])
            out.uv[uv_index] = values
            out.attributes["TEXCOORD_%d" % uv_index] = 2
        else:
            slot = slots[ci]
            slot.extend(values)
            out.attributes[{0: "POSITION", 1: "NORMAL", 2: "TANGENT", 3: "COLOR_0", 12: "WEIGHTS", 13: "JOINTS"}[ci]] = ncomp

    # Legacy per-vertex skin (BoneInfluence list) - not present in this build but cheap to support.
    if not out.joints and mesh.m_Skin:
        for sk in mesh.m_Skin:
            out.weights.extend((sk.weight_0_, sk.weight_1_, sk.weight_2_, sk.weight_3_))
            out.joints.extend((sk.boneIndex_0_, sk.boneIndex_1_, sk.boneIndex_2_, sk.boneIndex_3_))
        out.attributes["WEIGHTS"] = 4
        out.attributes["JOINTS"] = 4

    # Fixed-size component padding so every attribute has the glTF component count.
    def widen(src: List, comps: int, pad) -> List:
        """Resample a flat per-vertex attribute to exactly ``comps`` components (truncate or pad)."""
        if not src:
            return [pad] * (n * comps) if pad is not None else []
        have = len(src) // n
        if have == comps:
            return src
        outv: List = []
        for i in range(n):
            rowv = src[i * have:(i + 1) * have]
            outv.extend(rowv[:comps])
            outv.extend([pad] * (comps - min(have, comps)))
        return outv

    out.position = widen(out.position, 3, 0.0)
    out.normal = widen(out.normal, 3, 0.0)
    out.tangent = widen(out.tangent, 4, 0.0)
    out.color = widen(out.color, 4, 1.0)
    out.weights = widen(out.weights, 4, 0.0)
    out.joints = widen(out.joints, 4, 0)
    for i in range(len(out.uv)):
        out.uv[i] = widen(out.uv[i], 2, 0.0)
    return out


def decode_mesh(mesh) -> DecodedMesh:
    """Decode a UnityPy Mesh object. Coordinates and winding are left exactly as stored (Unity, left-handed)."""
    vd = mesh.m_VertexData
    if vd is None:
        raise MeshDecodeError("mesh %r has no VertexData" % mesh.m_Name)
    data = bytes(vd.m_DataSize or b"")
    sd = mesh.m_StreamData
    if sd is not None and sd.path:
        data = get_resource_data(sd.path, mesh.object_reader.assets_file, sd.offset, sd.size)
    out = _decode_vertex_bytes(data, mesh)
    n = out.vertex_count

    index_bytes = bytes(mesh.m_IndexBuffer or b"")
    if mesh.m_IndexFormat is not None:
        wide = int(mesh.m_IndexFormat) != 0
    else:
        wide = mesh.m_Use16BitIndices is not None and not bool(mesh.m_Use16BitIndices)
    code, size = ("I", 4) if wide else ("H", 2)
    flat = struct.unpack("<%d%s" % (len(index_bytes) // size, code), index_bytes[: (len(index_bytes) // size) * size])
    for sm in mesh.m_SubMeshes:
        topology = int(sm.topology or 0)
        start = sm.firstByte // size
        count = int(sm.indexCount)
        idx = list(flat[start:start + count])
        if any(i >= n for i in idx):
            raise MeshDecodeError("mesh %r: sub-mesh index out of range" % mesh.m_Name)
        if topology == TOPOLOGY_TRIANGLES:
            out.submeshes.append(idx)
        elif topology == TOPOLOGY_QUADS:
            tris: List[int] = []
            for i in range(0, count - 3, 4):
                a, b, c, d = idx[i:i + 4]
                tris.extend((a, b, c, a, c, d))
            out.submeshes.append(tris)
        elif topology == TOPOLOGY_LINES:
            out.submeshes.append(idx)  # kept for the index only; not exported as triangles
        else:
            raise MeshDecodeError("mesh %r: unsupported sub-mesh topology %d" % (mesh.m_Name, topology))
        if sm.localAABB is not None:
            out.local_aabb = (sm.localAABB.m_Center.x, sm.localAABB.m_Center.y, sm.localAABB.m_Center.z,
                              sm.localAABB.m_Extent.x, sm.localAABB.m_Extent.y, sm.localAABB.m_Extent.z)

    out.bind_pose = [tuple(getattr(m, "e%d%d" % (r, c)) for r in range(4) for c in range(4)) for m in (mesh.m_BindPose or [])]
    out.bone_name_hashes = list(mesh.m_BoneNameHashes or [])
    shapes = mesh.m_Shapes
    if shapes is not None and getattr(shapes, "channels", None):
        for ch in shapes.channels:
            out.blend_shapes.append({
                "name": ch.name,
                "name_hash": ch.nameHash,
                "frame_index": ch.frameIndex,
                "frame_count": ch.frameCount,
            })
    return out
