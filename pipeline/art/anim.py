"""Unity AnimationClip decoder: optimised clips (streamed / dense / constant) -> curves -> tracks.

Layout of this build (Unity 2021.3, verified on all 744 character clips):

* ``m_ClipBindingConstant.genericBindings`` lists every animated property in value-array order.
  A Transform binding (typeID 4) owns 3 components (attribute 1 = position), 4 (attribute 2 =
  rotation, xyzw) or 3 (attribute 3 = scale); any other binding owns 1 float.
* The value array is ``[streamed curves][dense curves][constant values]``, each binding owning a
  contiguous run of it.
* Streamed clip: frames of ``time: f32, numKeys: i32`` followed by ``numKeys`` keys of
  ``index: i32, inSlope: f32, outSlope: f32, weight: f32, value: f32`` (5 words each). The first
  frame sits at -FLT_MAX and holds one pre-infinity key per curve; the last frame sits at
  +FLT_MAX with zero keys and terminates the stream.
* ``ClipMuscleConstant.m_ValueArrayDelta`` stores the value of every curve at clip start / stop,
  which is used here as a self-check of the decode.
"""
from __future__ import annotations

import bisect
import struct
from typing import Dict, List, Optional, Sequence, Tuple

NEG_INF = -3.4028234663852886e38
POS_INF = 3.4028234663852886e38
TRANSFORM_TYPE_ID = 4
TRANSFORM_ATTRIBUTES = {0: (10, "trs"), 1: (3, "translation"), 2: (4, "rotation"), 3: (3, "scale")}


class ClipDecodeError(Exception):
    pass


class Binding:
    __slots__ = ("first", "count", "path", "attribute", "type_id", "script", "is_pptr", "custom_type", "kind")

    def __init__(self, first, count, path, attribute, type_id, script, is_pptr, custom_type, kind) -> None:
        self.first, self.count = first, count
        self.path, self.attribute, self.type_id = path, attribute, type_id
        self.script, self.is_pptr, self.custom_type = script, is_pptr, custom_type
        self.kind = kind


class Curve:
    """One scalar curve: key times and values (strictly increasing times)."""

    __slots__ = ("times", "values", "source")

    def __init__(self, times: Sequence[float], values: Sequence[float], source: str) -> None:
        self.times = list(times)
        self.values = list(values)
        self.source = source

    def at(self, t: float) -> float:
        """Linear evaluation; clamps outside the key range."""
        ts, vs = self.times, self.values
        if not ts:
            return 0.0
        if t <= ts[0]:
            return vs[0]
        if t >= ts[-1]:
            return vs[-1]
        i = bisect.bisect_right(ts, t)
        t0, t1 = ts[i - 1], ts[i]
        if t1 == t0:
            return vs[i]
        a = (t - t0) / (t1 - t0)
        return vs[i - 1] + (vs[i] - vs[i - 1]) * a


class DecodedClip:
    """Decoded clip in Unity coordinates / quaternion order (x, y, z, w)."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.start_time = 0.0
        self.stop_time = 0.0
        self.sample_rate = 30.0
        self.wrap_mode = 0
        self.loop_time = False
        self.legacy = False
        self.bindings: List[Binding] = []
        self.curves: List[Curve] = []
        self.events: List[dict] = []
        self.stats = {"streamed_curves": 0, "dense_curves": 0, "constant_values": 0, "streamed_keys": 0,
                      "dense_samples": 0, "transform_bindings": 0, "other_bindings": 0, "delta_mismatches": 0}

    @property
    def length(self) -> float:
        return max(0.0, self.stop_time - self.start_time)

    def track(self, binding: Binding) -> Optional[Tuple[List[float], List[float]]]:
        """Key times (relative to clip start) and flat values for one binding.

        Components of one binding may have different key sets (Unity moves constant components
        into the constant clip), so the union of the component times is used and every component
        is linearly evaluated on it - inserting points on a linear segment does not change it.
        """
        comps = self.curves[binding.first:binding.first + binding.count]
        if not comps or any(not c.times for c in comps):
            return None
        times = sorted(set(t for c in comps for t in c.times))
        base = self.start_time
        out_times = [t - base for t in times]
        values: List[float] = []
        for t in times:
            for c in comps:
                values.append(c.at(t))
        return out_times, values

    def is_constant_equal_to(self, binding: Binding, rest: Sequence[float]) -> bool:
        """True when every component of the binding is a constant equal to ``rest``."""
        if binding.count != len(rest):
            return False
        for k in range(binding.count):
            c = self.curves[binding.first + k]
            if c.source != "constant" or float(c.values[0]) != float(rest[k]):
                return False
        return True


def _read_stream(data, curves: List[Curve], stats: dict, start_time: float, total_curves: int, streamed_count: int) -> None:
    """Parse a StreamedClip into per-curve key lists."""
    if not data:
        return
    buf = struct.pack("<%dI" % len(data), *[int(u) & 0xFFFFFFFF for u in data])
    ints = memoryview(buf).cast("I")
    floats = memoryview(buf).cast("f")
    signed = memoryview(buf).cast("i")
    n = len(ints)
    i = 0
    keys: List[List[Tuple[float, float]]] = [[] for _ in range(streamed_count)]
    pre: Dict[int, float] = {}
    while i + 1 < n:
        t = floats[i]
        num = ints[i + 1]
        i += 2
        if i + num * 5 > n:
            raise ClipDecodeError("streamed clip is truncated (%d words, need %d)" % (n, i + num * 5))
        if t <= NEG_INF:
            for _ in range(num):
                idx = signed[i]
                if 0 <= idx < streamed_count:
                    pre[idx] = floats[i + 4]
                i += 5
            continue
        if t >= POS_INF:
            i += num * 5
            continue
        for _ in range(num):
            idx = signed[i]
            if not 0 <= idx < streamed_count:
                raise ClipDecodeError("streamed key for curve %d outside [0, %d)" % (idx, streamed_count))
            keys[idx].append((t, floats[i + 4]))
            i += 5
    if i != n:
        raise ClipDecodeError("streamed clip has %d trailing words" % (n - i))
    for idx, ks in enumerate(keys):
        stats["streamed_keys"] += len(ks)
        if ks:
            # -inf pre-key duplicates the first real key on every clip of this build; drop it.
            curves[idx] = Curve([k[0] for k in ks], [k[1] for k in ks], "streamed")
        elif idx in pre:
            curves[idx] = Curve([start_time], [pre[idx]], "streamed")
        else:
            raise ClipDecodeError("streamed curve %d has no keys" % idx)


def decode_clip(clip) -> DecodedClip:
    """Decode an optimised AnimationClip. Raises ClipDecodeError when the data does not add up."""
    out = DecodedClip(clip.m_Name)
    out.legacy = bool(clip.m_Legacy)
    out.wrap_mode = int(clip.m_WrapMode)
    out.sample_rate = float(clip.m_SampleRate or 30.0)
    mc = clip.m_MuscleClip
    if mc is None or mc.m_Clip is None or mc.m_Clip.data is None or clip.m_ClipBindingConstant is None:
        raise ClipDecodeError("clip has no optimised data (legacy clip)")
    c = mc.m_Clip.data
    out.start_time, out.stop_time = float(mc.m_StartTime), float(mc.m_StopTime)
    out.loop_time = bool(mc.m_LoopTime)
    for ev in clip.m_Events or []:
        out.events.append({"time": float(ev.time), "function": ev.functionName, "data": ev.data,
                           "float": float(ev.floatParameter), "int": int(ev.intParameter)})

    streamed, dense, const = c.m_StreamedClip, c.m_DenseClip, c.m_ConstantClip
    s_count, d_count = int(streamed.curveCount), int(dense.m_CurveCount)
    c_count = len(const.data) if const is not None else 0
    total = s_count + d_count + c_count
    delta = list(mc.m_ValueArrayDelta or [])

    first = 0
    for b in clip.m_ClipBindingConstant.genericBindings:
        type_id = int(b.typeID) if b.typeID is not None else int(b.classID)
        if type_id == TRANSFORM_TYPE_ID and int(b.attribute) in TRANSFORM_ATTRIBUTES:
            count, kind = TRANSFORM_ATTRIBUTES[int(b.attribute)]
            out.stats["transform_bindings"] += 1
        else:
            count, kind = 1, "float"
            out.stats["other_bindings"] += 1
        out.bindings.append(Binding(first, count, int(b.path), int(b.attribute), type_id,
                                    int(b.script.m_PathID) if b.script is not None else 0,
                                    int(b.isPPtrCurve or 0), int(b.customType or 0), kind))
        first += count
    if first != total:
        raise ClipDecodeError("bindings need %d values but the clip has %d (streamed %d, dense %d, constant %d)" % (
            first, total, s_count, d_count, c_count))
    if len(delta) != total:
        raise ClipDecodeError("value delta array has %d entries, expected %d" % (len(delta), total))

    out.curves = [Curve([], [], "none") for _ in range(total)]
    _read_stream(streamed.data, out.curves, out.stats, out.start_time, total, s_count)
    out.stats["streamed_curves"] = s_count
    if d_count:
        frames, rate, begin = int(dense.m_FrameCount), float(dense.m_SampleRate), float(dense.m_BeginTime)
        samples = dense.m_SampleArray
        if len(samples) != frames * d_count:
            raise ClipDecodeError("dense clip has %d samples, expected %d frames x %d curves" % (len(samples), frames, d_count))
        out.stats["dense_samples"] = len(samples)
        for ci in range(d_count):
            out.curves[s_count + ci] = Curve([begin + f / rate for f in range(frames)],
                                             [float(samples[f * d_count + ci]) for f in range(frames)], "dense")
    out.stats["dense_curves"] = d_count
    if c_count:
        for ci in range(c_count):
            out.curves[s_count + d_count + ci] = Curve([out.start_time], [float(const.data[ci])], "constant")
    out.stats["constant_values"] = c_count

    # Self-check against the stored start/stop values of every curve.
    for i, curve in enumerate(out.curves):
        if not curve.times:
            raise ClipDecodeError("curve %d has no keys" % i)
        d = delta[i]
        tol = 1e-4 + 1e-4 * abs(d.m_Start)
        if abs(curve.values[0] - d.m_Start) > tol or abs(curve.values[-1] - d.m_Stop) > tol:
            out.stats["delta_mismatches"] += 1
    return out
