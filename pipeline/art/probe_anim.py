#!/usr/bin/env python3
"""Read-only probe: dump AnimatorController structure and its clips' encodings.

usage: python3 -I pipeline/art/probe_anim.py [<container substring> | <prefab>.prefab] [--deep]
       (a .prefab argument follows that prefab's Animator to its controller)
"""
import os
import struct
import sys
import zlib
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

CHARA_BUNDLE = "f3e97caac1e232650f16b40d7277e901.bundle"

ATTRS = ["m_LocalPosition.x", "m_LocalPosition.y", "m_LocalPosition.z",
         "m_LocalRotation.x", "m_LocalRotation.y", "m_LocalRotation.z", "m_LocalRotation.w",
         "m_LocalScale.x", "m_LocalScale.y", "m_LocalScale.z",
         "m_LocalEulerAnglesRaw.x", "m_LocalEulerAnglesRaw.y", "m_LocalEulerAnglesRaw.z"]


def crc(s):
    return zlib.crc32(s.encode("utf-8")) & 0xFFFFFFFF


def attr_name(h):
    return ",".join(a for a in ATTRS if crc(a) == h)


def binding_values(b):
    """Number of value-array slots a generic binding occupies."""
    tid = b.typeID if b.typeID is not None else b.classID
    if tid == 4:
        return {0: 10, 1: 3, 2: 4, 3: 3}.get(b.attribute, 0)
    return 1


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    deep = "--deep" in sys.argv
    needle = args[0] if args else "chara/human/c001/e004/e004.prefab"
    env = game.load(CHARA_BUNDLE)
    if needle.endswith(".prefab"):
        p, o = [(p, o) for p, o in game.assets(env) if needle in p][0]
        go = o.read()
        an = None
        for c in go.m_Components:
            if c.type.name == "Animator":
                an = c.deref_parse_as_object()
        cobj = an.m_Controller.deref()
        targets = [(p, cobj)]
        av = an.m_Avatar.deref_parse_as_object()
        H = av.m_Avatar.m_Human.data
        hd = av.m_HumanDescription
        print("avatar %r: TOS=%d humanBoneIndex_set=%d humanSkeletonIndexArray=%s humanDesc.human=%d rootMotionBoneIndex=%s" % (
            av.m_Name, len(av.m_TOS), sum(1 for i in H.m_HumanBoneIndex if i >= 0), av.m_Avatar.m_HumanSkeletonIndexArray,
            len(hd.m_Human), av.m_Avatar.m_RootMotionBoneIndex))
    else:
        targets = [(p, o) for p, o in game.assets(env) if needle in p]
    path, obj = targets[0]
    ctrl = obj.read()
    tos = dict(ctrl.m_TOS)
    print("controller %r type=%s path=%s TOS=%d clips=%d" % (ctrl.m_Name, obj.type.name, path, len(tos), len(ctrl.m_AnimationClips)))
    cc = ctrl.m_Controller
    vals = cc.m_Values.data.m_ValueArray
    defs = cc.m_DefaultValues.data
    print("== parameters (%d)  defaults: bool=%d int=%d float=%d" % (len(vals), len(defs.m_BoolValues), len(defs.m_IntValues), len(defs.m_FloatValues)))
    for v in vals[:40]:
        nm = tos.get(v.m_ID, "?")
        dv = {1: (defs.m_FloatValues[v.m_Index] if v.m_Index < len(defs.m_FloatValues) else None),
             2: (defs.m_IntValues[v.m_Index] if v.m_Index < len(defs.m_IntValues) else None),
             3: (defs.m_BoolValues[v.m_Index] if v.m_Index < len(defs.m_BoolValues) else None)}.get(v.m_Type)
        print("   type=%s id=%08x name=%r crc_ok=%s index=%d default=%s" % (v.m_Type, v.m_ID, nm, crc(nm) == v.m_ID, v.m_Index, dv))

    clip_names = [ptr.deref().peek_name() for ptr in ctrl.m_AnimationClips]

    def clip_desc(cid):
        if 0 <= cid < len(clip_names):
            return "clip#%d:%s" % (cid, clip_names[cid])
        return "clip#%d(out of range)" % cid

    layers = cc.m_LayerArray or []
    print("== layers: %d" % len(layers))
    total_states = total_trans = total_nodes = 0
    for li, lp in enumerate(layers):
        L = lp.data
        sm = cc.m_StateMachineArray[L.m_StateMachineIndex].data
        print(" layer[%d] name=%r binding=%08x smIndex=%d weight=%s blending=%s ikPass=%s synced=%s default=%d states=%d anyTrans=%d" % (
            li, tos.get(L.m_Binding), L.m_Binding, L.m_StateMachineIndex, L.m_DefaultWeight, L.m_LayerBlendingMode, L.m_IKPass,
            L.m_StateMachineSynchronizedLayerIndex, sm.m_DefaultState, len(sm.m_StateConstantArray), len(sm.m_AnyStateTransitionConstantArray)))
        total_states += len(sm.m_StateConstantArray)
        total_trans += len(sm.m_AnyStateTransitionConstantArray)
        for si, sp in enumerate(sm.m_StateConstantArray):
            S = sp.data
            bt_desc = []
            for bt in S.m_BlendTreeConstantArray:
                for np_ in bt.data.m_NodeArray:
                    N = np_.data
                    total_nodes += 1
                    bt_desc.append("node(clip=%s ev=%r dur=%s kids=%s)" % (
                        clip_desc(N.m_ClipID), tos.get(N.m_BlendEventID), N.m_Duration, N.m_ChildIndices))
            print("   state[%d] name=%r full=%r speed=%s loop=%s tag=%r trans=%d btIdxArray=%s" % (
                si, tos.get(S.m_NameID), tos.get(S.m_FullPathID), S.m_Speed, S.m_Loop, tos.get(S.m_TagID),
                len(S.m_TransitionConstantArray), S.m_BlendTreeConstantIndexArray))
            for b in bt_desc[:10]:
                print("        %s" % b)
            if len(bt_desc) > 10:
                print("        ... %d more nodes" % (len(bt_desc) - 10))
            for ti, tp in enumerate(S.m_TransitionConstantArray[:4]):
                T = tp.data
                conds = ["%s %s %s" % (tos.get(c.data.m_EventID), c.data.m_ConditionMode, c.data.m_EventThreshold)
                         for c in T.m_ConditionConstantArray]
                print("        trans[%d] -> %s dur=%s offset=%s exitTime=%s hasExit=%s fixed=%s atomic=%s self=%s interr=%s ordered=%s conds=%s" % (
                    ti, T.m_DestinationState, T.m_TransitionDuration, T.m_TransitionOffset, T.m_ExitTime, T.m_HasExitTime,
                    T.m_HasFixedDuration, T.m_Atomic, T.m_CanTransitionToSelf, T.m_InterruptionSource, T.m_OrderedInterruption, conds))
    print("== totals: states=%d anyStateTrans=%d blendNodes=%d" % (total_states, total_trans, total_nodes))

    print("== clip encodings")
    stats = Counter()
    mismatch = 0
    for ci, ptr in enumerate(ctrl.m_AnimationClips):
        clip = ptr.deref().read()
        mc = clip.m_MuscleClip
        c = mc.m_Clip.data
        gb = clip.m_ClipBindingConstant.genericBindings
        d, s, k = c.m_DenseClip, c.m_StreamedClip, c.m_ConstantClip
        nvals = s.curveCount + d.m_CurveCount + len(k.data)
        expect = sum(binding_values(b) for b in gb)
        ok = (expect == nvals)
        mismatch += 0 if ok else 1
        kinds = Counter((b.typeID if b.typeID is not None else b.classID, b.attribute, b.isPPtrCurve, b.script.m_PathID != 0) for b in gb)
        stats[("sr", clip.m_SampleRate)] += 1
        stats[("animType", clip.m_AnimationType, bool(clip.m_Legacy), bool(clip.m_UseHighQualityCurve))] += 1
        stats[("sets", s.curveCount > 0, d.m_CurveCount > 0, len(k.data) > 0)] += 1
        stats[("legacyLists", bool(clip.m_RotationCurves), bool(clip.m_PositionCurves), bool(clip.m_ScaleCurves), bool(clip.m_FloatCurves), bool(clip.m_PPtrCurves), bool(clip.m_CompressedRotationCurves))] += 1
        stats[("valueCountMatch", ok)] += 1
        stats[("deltaLen", len(mc.m_ValueArrayDelta) == nvals)] += 1
        if ci < 40 or not ok:
            print(" [%3d] %-30s sr=%s start=%.4f stop=%.4f stream(cc=%s n=%s) dense(cc=%s fr=%s sr=%s n=%s) const=%s total=%s expect=%d %s binds=%s delta=%d idxArr=%d events=%d ev=%s" % (
                ci, clip.m_Name, clip.m_SampleRate, mc.m_StartTime, mc.m_StopTime, s.curveCount, len(s.data),
                d.m_CurveCount, d.m_FrameCount, d.m_SampleRate, len(d.m_SampleArray), len(k.data), nvals, expect, "OK" if ok else "MISMATCH",
                dict(kinds) if ci < 6 or not ok else len(gb), len(mc.m_ValueArrayDelta), len(mc.m_IndexArray), len(clip.m_Events), clip.m_WrapMode))
    print("stats:")
    for k, v in sorted(stats.items(), key=lambda kv: str(kv[0])):
        print("   %s: %d" % (k, v))
    # distinct attribute hashes over all clips
    attrs = Counter()
    tidset = Counter()
    for ptr in ctrl.m_AnimationClips:
        clip = ptr.deref().read()
        for b in clip.m_ClipBindingConstant.genericBindings:
            tidset[b.typeID if b.typeID is not None else b.classID] += 1
            attrs[(b.typeID if b.typeID is not None else b.classID, b.attribute)] += 1
    print("binding typeIDs:", dict(tidset))
    print("binding (typeID, attribute):", dict(attrs))

    if deep:
        clip = ctrl.m_AnimationClips[0].deref().read()
        print("== deep: streamed frames of clip %r" % clip.m_Name)
        s = clip.m_MuscleClip.m_Clip.data.m_StreamedClip
        data = s.data
        print("== deep: RAW words of stream (idx uint int float)")
        s = clip.m_MuscleClip.m_Clip.data.m_StreamedClip
        data = s.data
        for i in range(0, min(len(data), 420), 10):
            row = []
            for j in range(i, min(i + 10, len(data))):
                u = data[j]
                iv = u - (1 << 32) if u >= (1 << 31) else u
                fv = struct.unpack("<f", struct.pack("<I", u))[0]
                row.append("%d:%08x/%d/%.5g" % (j, u, iv, fv))
            print("   " + "  ".join(row))
        raise SystemExit(0)
        i = 0
        nf = 0
        while i < len(data) and nf < 40:
            t = struct.unpack("<f", struct.pack("<I", data[i]))[0]
            n = data[i + 1]
            i += 2
            keys = []
            for j in range(n):
                v, idx, fin, fout = struct.unpack("<fiff", struct.pack("<IIII", data[i], data[i + 1], data[i + 2], data[i + 3]))
                keys.append((idx, round(v, 5), round(fin, 4), round(fout, 4)))
                i += 4
            print("   frame[%d] t=%.5f nkeys=%d keys=%s%s" % (nf, t, n, keys[:14], " ..." if n > 14 else ""))
            nf += 1
        print("   consumed %d of %d" % (i, len(data)))
        gb = clip.m_ClipBindingConstant.genericBindings
        print("== deep: bindings")
        for bi, b in enumerate(gb[:200]):
            print("   bind[%d] path=%08x attr=%d(%s) typeID=%s custom=%s script=%s pptr=%s" % (
                bi, b.path, b.attribute, attr_name(b.attribute), b.typeID, b.customType, b.script.m_PathID, b.isPPtrCurve))
        mc = clip.m_MuscleClip
        print("== deep: value array delta (first 60)")
        print("  ", [(round(x.m_Start, 4), round(x.m_Stop, 4)) for x in mc.m_ValueArrayDelta[:60]])
        print("== deep: constant data (first 60)")
        print("  ", [round(x, 5) for x in mc.m_Clip.data.m_ConstantClip.data[:60]])
        print("   indexArray:", mc.m_IndexArray[:60])
    print("done")


if __name__ == "__main__":
    main()
