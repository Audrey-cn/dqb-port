#!/usr/bin/env python3
"""Read-only probe: decode every clip in the character bundle and cross-check the decoders.

Checks performed per clip:
  * streamed  : every curve index gets >=1 key, key times monotonic, key min/max == m_ValueArrayDelta
  * dense     : sample count == frameCount * curveCount; min/max == m_ValueArrayDelta
  * constant  : value == m_ValueArrayDelta start == stop
usage: python3 -I pipeline/art/probe_stream.py [--sample N]
"""
import os
import struct
import sys
import zlib
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

CHARA_BUNDLE = "f3e97caac1e232650f16b40d7277e901.bundle"
NEG_INF = -3.4028234663852886e38
POS_INF = 3.4028234663852886e38


def binding_values(b):
    tid = b.typeID if b.typeID is not None else b.classID
    if tid == 4:
        return {0: 10, 1: 3, 2: 4, 3: 3}.get(b.attribute, 0)
    return 1


def f32(u):
    return struct.unpack("<f", struct.pack("<I", u & 0xFFFFFFFF))[0]


def decode_stream(data):
    """-> list of frames: (time, [(value, index, inSlope, outSlope, extra), ...])"""
    frames = []
    i = 0
    n = len(data)
    while i + 1 < n:
        t = f32(data[i])
        nk = data[i + 1]
        i += 2
        keys = []
        for _ in range(nk):
            if i + 4 >= n:
                raise ValueError("truncated stream at %d (need 5 words, have %d)" % (i, n - i))
            # key = [index: i32][inSlope: f32][outSlope: f32][weight: f32][value: f32]
            keys.append((struct.unpack("<i", struct.pack("<I", data[i]))[0], f32(data[i + 1]), f32(data[i + 2]), f32(data[i + 3]), f32(data[i + 4])))
            i += 5
        frames.append((t, keys))
    if i != n:
        raise ValueError("trailing words: consumed %d of %d" % (i, n))
    return frames


def main():
    env = game.load(CHARA_BUNDLE)
    total = Counter()
    bad = []
    shapes = Counter()
    sample = 6
    shown = 0
    extra_nonzero = Counter()
    stats = Counter()
    idx_flags = Counter()
    time_shapes = Counter()
    first_t = Counter()
    for obj in env.objects:
        if obj.type.name != "AnimationClip":
            continue
        clip = obj.read()
        total["clips"] += 1
        if clip.m_Legacy or clip.m_MuscleClip is None:
            total["legacy_or_nomuscle"] += 1
            continue
        mc = clip.m_MuscleClip
        c = mc.m_Clip.data
        gb = clip.m_ClipBindingConstant.genericBindings
        d, s, k = c.m_DenseClip, c.m_StreamedClip, c.m_ConstantClip
        S, D, C = s.curveCount, d.m_CurveCount, len(k.data)
        N = S + D + C
        expect = sum(binding_values(b) for b in gb)
        delta = mc.m_ValueArrayDelta
        shapes[(S > 0, D > 0, C > 0)] += 1
        problems = []
        if expect != N:
            problems.append("count %d != %d" % (expect, N))
        if len(delta) != N:
            problems.append("delta len %d != %d" % (len(delta), N))
        # bindings -> (path, attribute, value index range)
        spans = []
        off = 0
        for b in gb:
            tid = b.typeID if b.typeID is not None else b.classID
            nv = binding_values(b)
            spans.append((off, off + nv, b.path, b.attribute, tid))
            off += nv
        # streamed
        curves = defaultdict(list)
        times = []
        if S:
            try:
                frames = decode_stream(s.data)
            except Exception as e:  # noqa: BLE001
                problems.append("stream: %s" % e)
                frames = []
            first_t["neg_inf" if frames and frames[0][0] <= NEG_INF else ("zero" if frames and frames[0][0] == 0 else "other")] += 1
            prev_t = None
            for t, keys in frames:
                if prev_t is not None and not (t > prev_t):
                    problems.append("time not increasing %.5f -> %.5f" % (prev_t, t))
                prev_t = t
                times.append(t)
                for idx, si, so, extra, v in keys:
                    idx_flags[idx >> 22 if idx >= 0 else -1] += 1
                    if idx < 0 or idx >= S:
                        problems.append("stream index %d out of [0,%d)" % (idx, S))
                        continue
                    curves[idx].append((t, v, si, so))
                    if extra != 0.0:
                        extra_nonzero["extra!=0"] += 1
                    if si != 0.0:
                        extra_nonzero["inSlope!=0"] += 1
            missing = [i for i in range(S) if not curves[i]]
            if missing:
                problems.append("stream curves without keys: %s" % missing[:8])
            for i in range(S):
                if not curves[i]:
                    continue
                real = [kk for kk in curves[i] if NEG_INF < kk[0] < POS_INF] or curves[i]
                first_v, last_v = real[0][1], real[-1][1]
                dl = delta[i]
                tol = 1e-5 + 1e-5 * abs(first_v)
                if abs(first_v - dl.m_Start) > tol or abs(last_v - dl.m_Stop) > tol:
                    problems.append("stream curve %d first/last [%g,%g] != delta start/stop [%g,%g]" % (i, first_v, last_v, dl.m_Start, dl.m_Stop))
                if real[0][0] > NEG_INF:
                    pre = [kk[1] for kk in curves[i] if kk[0] <= NEG_INF]
                    post = [kk[1] for kk in curves[i] if kk[0] >= POS_INF]
                    stats["curves_with_pre"] += bool(pre)
                    stats["curves_with_post"] += bool(post)
                    stats["curves_with_both"] += bool(pre and post)
                    stats["curves_with_neither"] += (not pre and not post)
                    if pre:
                        stats["preinf_differs_from_first_real"] += int(abs(pre[0] - first_v) > 1e-5)
                    if post:
                        stats["postinf_differs_from_last_real"] += int(abs(post[0] - last_v) > 1e-5)
                nonconst = (abs(dl.m_Start - dl.m_Stop) > 1e-6) or (max(kk[1] for kk in curves[i]) - min(kk[1] for kk in curves[i]) > 1e-6)
                stats["stream_curves"] += 1
                stats["stream_curves_varying" if nonconst else "stream_curves_flat"] += 1
            for i in range(S, N):
                dl = delta[i]
                if abs(dl.m_Start - dl.m_Stop) > 1e-6:
                    problems.append("non-stream value %d not constant in delta [%g,%g]" % (i, dl.m_Start, dl.m_Stop))
            if frames:
                real = [t for t in times if NEG_INF < t < POS_INF]
                stats["frames_at_neg_inf"] += sum(1 for t in times if t <= NEG_INF)
                stats["frames_at_pos_inf"] += sum(1 for t in times if t >= POS_INF)
                stats["keys_at_neg_inf"] += sum(len(k) for t, k in frames if t <= NEG_INF)
                stats["keys_at_pos_inf"] += sum(len(k) for t, k in frames if t >= POS_INF)
                if real:
                    if abs(min(real) - mc.m_StartTime) > 1e-4:
                        problems.append("first key time %.5f != start %.5f" % (min(real), mc.m_StartTime))
                    if abs(max(real) - mc.m_StopTime) > 1e-3:
                        problems.append("last key time %.5f != stop %.5f" % (max(real), mc.m_StopTime))
                    stats["last_key_before_stop"] += int(max(real) < mc.m_StopTime - 1e-3)
        if D:
            want = d.m_FrameCount * d.m_CurveCount
            if len(d.m_SampleArray) != want:
                problems.append("dense samples %d != %d" % (len(d.m_SampleArray), want))
            else:
                arr = d.m_SampleArray
                for i in range(D):
                    vs = [arr[f * D + i] for f in range(d.m_FrameCount)]
                    dl = delta[S + i]
                    tol = 1e-4 + 1e-4 * abs(vs[0])
                    if abs(vs[0] - dl.m_Start) > tol or abs(vs[-1] - dl.m_Stop) > tol:
                        problems.append("dense curve %d first/last != delta start/stop" % i)
        if C:
            for i in range(C):
                dl = delta[S + D + i]
                tol = 1e-5 + 1e-5 * abs(k.data[i])
                if abs(k.data[i] - dl.m_Start) > tol:
                    problems.append("const %d value %g != delta %g" % (i, k.data[i], dl.m_Start))
                    break
        total["decoded"] += 1
        if problems:
            total["with_problems"] += 1
            bad.append((obj.path_id, clip.m_Name, obj.container, problems[:4]))
        if shown < sample:
            shown += 1
            print("clip %r %s" % (clip.m_Name, obj.container))
            print("   stream=%d dense=%d const=%d frames=%d bindKinds=%s" % (S, D, C, len(times), dict(Counter((sp[4], sp[3]) for sp in spans))))
            print("   frame times: %s%s" % ([round(t, 4) for t in times[:12]], " ..."))
            if frames:
                t0, keys0 = frames[1] if len(frames) > 1 else frames[0]
                print("   frame[1] t=%.4f nkeys=%d first keys (idx,in,out,w,val)=%s" % (t0, len(keys0), [(a, round(b, 4), round(cc, 4), round(dd, 4), round(e, 5)) for a, b, cc, dd, e in keys0[:8]]))
                dup = [t for t in sorted(set(times)) if times.count(t) > 1]
                print("   duplicate frame times: %d e.g. %s" % (len(dup), [round(x, 4) for x in dup[:6]]))
    print("TOTAL", dict(total))
    print("STATS", dict(sorted(stats.items())))
    print("shapes (hasStream, hasDense, hasConst):", dict(shapes))
    print("first frame time class:", dict(first_t))
    print("index>>22 histogram:", dict(idx_flags))
    print("nonzero counters:", dict(extra_nonzero))
    print("problem clips: %d" % len(bad))
    for pid, name, cont, probs in bad[:25]:
        print("   %s (%s) %s" % (name, cont, probs))


if __name__ == "__main__":
    main()
