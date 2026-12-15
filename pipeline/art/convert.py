"""Unity -> glTF coordinate conversion. Every GLB of this pipeline uses the same convention.

Unity is left-handed, Y-up, +Z forward, clockwise = front face, UV origin bottom-left.
glTF is right-handed, Y-up, -Z forward (assets face +Z), counter-clockwise = front face,
UV origin top-left.

This pipeline mirrors the Z axis (S = diag(1, 1, -1)), as prescribed in the workstream brief:

    position / normal / tangent xyz : (x, y, -z)
    tangent w (bitangent sign)      : -w
    rotation quaternion (x,y,z,w)   : (-x, -y, z, w)
    translation                     : (x, y, -z)          scale: unchanged
    matrix                          : S * M * S
    triangle (a, b, c)              : (a, c, b)           winding reversed
    UV                              : (u, 1 - v)          (PNG rows are top-first)

A Unity character that faces +Z therefore faces -Z in the GLB, i.e. towards the default glTF
camera - the same "facing the player" it had in Unity. Game logic keeps Unity coordinates; the
runtime converts positions once (z -> -z) when it places converted assets.
"""
from __future__ import annotations

import math
import random
from typing import List, Sequence, Tuple

Vec3 = Sequence[float]
IDENTITY_Q = (0.0, 0.0, 0.0, 1.0)


def point(v: Sequence[float]) -> List[float]:
    return [float(v[0]), float(v[1]), -float(v[2])]


def vector(v: Sequence[float]) -> List[float]:
    return [float(v[0]), float(v[1]), -float(v[2])]


def tangent(t: Sequence[float]) -> List[float]:
    return [float(t[0]), float(t[1]), -float(t[2]), -float(t[3])]


def quaternion(q: Sequence[float]) -> List[float]:
    return [-float(q[0]), -float(q[1]), float(q[2]), float(q[3])]


def uv(t: Sequence[float]) -> List[float]:
    return [float(t[0]), 1.0 - float(t[1])]


def matrix(m: Sequence[float]) -> List[float]:
    """Row-major 4x4 (column-vector convention): S * M * S.

    Row 2 and column 2 flip sign off their diagonal, and so does the Z translation.
    """
    out = [float(x) for x in m]
    for i in (8, 9, 2, 6, 11):
        out[i] = -out[i]
    return out


def triangles(idx: Sequence[int]) -> List[int]:
    out = list(idx)
    for i in range(0, len(out) - 2, 3):
        out[i + 1], out[i + 2] = out[i + 2], out[i + 1]
    return out


# ---- small matrix library (row-major, Unity layout: last column = translation) --------------
def quat_to_mat3(q: Sequence[float]) -> List[float]:
    x, y, z, w = q
    n = x * x + y * y + z * z + w * w
    if n < 1e-12:
        return [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    s = 2.0 / n
    xs, ys, zs = x * s, y * s, z * s
    wx, wy, wz = w * xs, w * ys, w * zs
    xx, xy, xz = x * xs, x * ys, x * zs
    yy, yz, zz = y * ys, y * zs, z * zs
    return [1.0 - (yy + zz), xy - wz, xz + wy,
            xy + wz, 1.0 - (xx + zz), yz - wx,
            xz - wy, yz + wx, 1.0 - (xx + yy)]


def mat3_to_quat(m: Sequence[float]) -> List[float]:
    """Rotation matrix (row-major 3x3) -> quaternion (x, y, z, w)."""
    t = m[0] + m[4] + m[8]
    if t > 0.0:
        s = math.sqrt(t + 1.0) * 2.0
        return [(m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, 0.25 * s]
    if m[0] > m[4] and m[0] > m[8]:
        s = math.sqrt(1.0 + m[0] - m[4] - m[8]) * 2.0
        return [0.25 * s, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s]
    if m[4] > m[8]:
        s = math.sqrt(1.0 + m[4] - m[0] - m[8]) * 2.0
        return [(m[1] + m[3]) / s, 0.25 * s, (m[5] + m[7]) / s, (m[2] - m[6]) / s]
    s = math.sqrt(1.0 + m[8] - m[0] - m[4]) * 2.0
    return [(m[2] + m[6]) / s, (m[5] + m[7]) / s, 0.25 * s, (m[3] - m[1]) / s]


def quat_mul(a: Sequence[float], b: Sequence[float]) -> List[float]:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz]


def quat_normalize(q: Sequence[float]) -> List[float]:
    n = math.sqrt(sum(v * v for v in q)) or 1.0
    return [v / n for v in q]


def trs_to_mat4(t: Sequence[float], r: Sequence[float], s: Sequence[float]) -> List[float]:
    m = quat_to_mat3(r)
    return [m[0] * s[0], m[1] * s[1], m[2] * s[2], t[0],
            m[3] * s[0], m[4] * s[1], m[5] * s[2], t[1],
            m[6] * s[0], m[7] * s[1], m[8] * s[2], t[2],
            0.0, 0.0, 0.0, 1.0]


def mat4_mul(a: Sequence[float], b: Sequence[float]) -> List[float]:
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]


def mat4_inv(m: Sequence[float]) -> List[float]:
    a = list(m)
    inv = [1.0 if i == j else 0.0 for i in range(4) for j in range(4)]
    for col in range(4):
        piv = max(range(col, 4), key=lambda r: abs(a[r * 4 + col]))
        if abs(a[piv * 4 + col]) < 1e-20:
            raise ValueError("singular matrix")
        if piv != col:
            for k in range(4):
                a[col * 4 + k], a[piv * 4 + k] = a[piv * 4 + k], a[col * 4 + k]
                inv[col * 4 + k], inv[piv * 4 + k] = inv[piv * 4 + k], inv[col * 4 + k]
        d = a[col * 4 + col]
        for k in range(4):
            a[col * 4 + k] /= d
            inv[col * 4 + k] /= d
        for r in range(4):
            if r == col:
                continue
            f = a[r * 4 + col]
            if f:
                for k in range(4):
                    a[r * 4 + k] -= f * a[col * 4 + k]
                    inv[r * 4 + k] -= f * inv[col * 4 + k]
    return inv


def xform_point(m: Sequence[float], p: Sequence[float]) -> List[float]:
    return [m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3] for r in range(3)]


def winding_agreement(positions: Sequence[float], indices: Sequence[int], normals: Sequence[float]) -> float:
    """Fraction of triangles whose (converted) CCW face normal agrees with the (converted) vertex normals.

    Computed on converted data: if positions were mirrored and the winding reversed correctly,
    outward-facing geometry has a right-handed face normal pointing the same way as the stored
    vertex normals, i.e. the fraction is close to 1. Wrong winding gives a value close to 0.
    """
    agree = total = 0
    for i in range(0, len(indices) - 2, 3):
        ia, ib, ic = indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3
        ax, ay, az = positions[ia], positions[ia + 1], positions[ia + 2]
        bx, by, bz = positions[ib], positions[ib + 1], positions[ib + 2]
        cx, cy, cz = positions[ic], positions[ic + 1], positions[ic + 2]
        ux, uy, uz = bx - ax, by - ay, bz - az
        vx, vy, vz = cx - ax, cy - ay, cz - az
        nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
        mx = normals[ia] + normals[ib] + normals[ic]
        my = normals[ia + 1] + normals[ib + 1] + normals[ic + 1]
        mz = normals[ia + 2] + normals[ib + 2] + normals[ic + 2]
        if nx * nx + ny * ny + nz * nz < 1e-30 or mx * mx + my * my + mz * mz < 1e-30:
            continue
        total += 1
        if nx * mx + ny * my + nz * mz > 0.0:
            agree += 1
    return agree / total if total else 0.0


def self_test() -> None:
    """Prove the quaternion / matrix rules on random rotations; abort the export if they disagree."""
    rng = random.Random(20261212)
    for _ in range(200):
        q = quat_normalize([rng.uniform(-1, 1) for _ in range(4)])
        s = [rng.uniform(0.5, 2.0) for _ in range(3)]
        t = [rng.uniform(-5, 5) for _ in range(3)]
        m = trs_to_mat4(t, q, s)
        identity = [1.0 if i == j else 0.0 for i in range(4) for j in range(4)]
        if max(abs(x - y) for x, y in zip(mat4_mul(m, mat4_inv(m)), identity)) > 1e-6:
            raise AssertionError("mat4_inv is wrong")
        # quaternion rule vs. explicit matrix conversion S*R*S
        mirrored = matrix(trs_to_mat4([0.0, 0.0, 0.0], q, [1.0, 1.0, 1.0]))
        by_matrix = mirrored[0:3] + mirrored[4:7] + mirrored[8:11]
        if max(abs(x - y) for x, y in zip(quat_to_mat3(quaternion(q)), by_matrix)) > 1e-9:
            raise AssertionError("quaternion mirror rule disagrees with S*R*S")
        # mirrored rigid transform == transform of the mirrored point
        if max(abs(x - y) for x, y in zip(xform_point(matrix(m), point([0.3, -0.7, 1.1])), point(xform_point(m, [0.3, -0.7, 1.1])))) > 1e-9:
            raise AssertionError("matrix mirror rule is not equivariant")
        if max(abs(x - y) for x, y in zip(quat_to_mat3(mat3_to_quat(quat_to_mat3(q))), quat_to_mat3(q))) > 1e-9:
            raise AssertionError("matrix -> quaternion round trip failed")
    # a +90 deg yaw about Y turns Unity +Z into +X; mirrored it must turn glTF -Z into +X as well
    qy = [0.0, math.sin(math.pi / 4), 0.0, math.cos(math.pi / 4)]
    fwd = xform_point(trs_to_mat4([0, 0, 0], qy, [1, 1, 1]), [0.0, 0.0, 1.0])
    if max(abs(x - y) for x, y in zip(fwd, [1.0, 0.0, 0.0])) > 1e-9:
        raise AssertionError("Unity yaw convention unexpected")
    back = xform_point(trs_to_mat4([0, 0, 0], quaternion(qy), [1, 1, 1]), [0.0, 0.0, -1.0])
    if max(abs(x - y) for x, y in zip(back, [1.0, 0.0, 0.0])) > 1e-9:
        raise AssertionError("mirrored yaw does not map the mirrored forward vector")
