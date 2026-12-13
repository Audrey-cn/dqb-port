#!/usr/bin/env python3
"""Export AnimatorControllers as JSON state machines + an index of every AnimationClip.

glTF has no AnimatorController representation, so state machines go to JSON:

  pipeline/out/art/animators/<container path below Bundles/>.controller.json
  pipeline/out/art/animations/_index.json      every clip: length, rates, bindings, encodings

Controller JSON keeps the full state machine: parameters (with defaults and CRC-checked
names), layers (binding, weight, blending, IK, sync), states (name, fullPath, speed, loop,
tag, blend trees), transitions (destination, duration, offset, exit time, fixed duration,
atomic, self, interruption source, ordered interruption, conditions) and motion refs as
``clipIndex`` into the controller's clip list (plus the resolved clip name/container).

Names come from the controller's ``m_TOS`` table (id -> string); a missing id is emitted as
its hex hash so nothing is silently lost.

usage: .venv/bin/python -I pipeline/art/export_animators.py [--bundles CHARS,UI,...]
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import anim, unity  # noqa: E402

CONTAINER_ROOT = "Assets/Game/Bundles/"
MODE_NAMES = {1: "If", 2: "IfNot", 3: "Greater", 4: "Less", 6: "Equals", 7: "NotEqual", 8: "Or", 9: "And"}
BLEND_MODES = {0: "override", 1: "additive"}
INTERRUPTION = {0: "none", 1: "source", 2: "destination", 3: "sourceThenDestination", 4: "destinationThenSource"}
TYPE_NAMES = {1: "float", 2: "int", 3: "bool", 4: "trigger"}
TYPE_IDS = {4: "Transform", 114: "MonoBehaviour", 95: "Animator", 212: "SpriteRenderer", 9: "AnimationClip"}


def safe_name(s):
    return "".join(c if c.isalnum() or c in "._-+@" else "_" for c in s) or "_"


class Exporter:
    def __init__(self, env):
        self.env = env
        self.container = unity.container_paths(env)
        self.bundle_id = unity.bundle(env.dqb_bundle)[:8]  # type: ignore[attr-defined]
        self.bundle_file = env.dqb_bundle  # type: ignore[attr-defined]

    def tos(self, table):
        return {int(k): v for k, v in (table or {})}

    def name(self, tos, node_id):
        n = tos.get(int(node_id))
        return n if n else "0x%08x" % (int(node_id) & 0xFFFFFFFF)

    def clip_ref(self, ctrl, clip_index, clip_names):
        if 0 <= clip_index < len(clip_names):
            entry = clip_names[clip_index]
            return {"clipIndex": clip_index, "name": entry["name"], "container": entry["container"]}
        return {"clipIndex": clip_index, "name": None, "container": None}

    def blend_tree(self, tos, ctrl, bt, clip_names):
        nodes = []
        for np_ in bt.m_NodeArray or []:
            N = np_.data
            kids = list(N.m_ChildIndices or [])
            nodes.append({
                "clip": self.clip_ref(ctrl, int(N.m_ClipID), clip_names) if int(N.m_ClipID) >= 0 else None,
                "clipID": int(N.m_ClipID),
                "blendEvent": self.name(tos, N.m_BlendEventID) if int(N.m_BlendEventID or 0) else None,
                "threshold": float(N.m_Threshold) if getattr(N, "m_Threshold", None) is not None else None,
                "duration": float(N.m_Duration) if N.m_Duration is not None else None,
                "cycleOffset": float(N.m_CycleOffset) if getattr(N, "m_CycleOffset", None) is not None else None,
                "children": kids,
            })
        out = {
            "blendType": getattr(bt, "m_BlendTreeType", None),
            "blendEvent": self.name(tos, bt.m_BlendEventID) if getattr(bt, "m_BlendEventID", None) else None,
            "normalizeBlendValues": bool(getattr(bt, "m_NormalizeBlendValues", False)),
            "nodes": nodes,
        }
        return out

    def transition(self, tos, ctrl, T, clip_names, dest_state_names):
        conds = []
        for c in T.m_ConditionConstantArray or []:
            C = c.data
            conds.append({
                "event": self.name(tos, C.m_EventID),
                "mode": MODE_NAMES.get(int(C.m_ConditionMode), int(C.m_ConditionMode)),
                "modeRaw": int(C.m_ConditionMode),
                "threshold": float(C.m_EventThreshold),
            })
        dest = int(T.m_DestinationState)
        return {
            "destinationState": dest_state_names.get(dest, dest if dest >= 0 else None),
            "destinationStateIndex": dest if dest >= 0 else None,
            "duration": float(T.m_TransitionDuration),
            "offset": float(T.m_TransitionOffset),
            "exitTime": float(T.m_ExitTime),
            "hasExitTime": bool(T.m_HasExitTime),
            "hasFixedDuration": bool(T.m_HasFixedDuration),
            "atomic": bool(T.m_Atomic),
            "canTransitionToSelf": bool(T.m_CanTransitionToSelf),
            "interruptionSource": INTERRUPTION.get(int(T.m_InterruptionSource), int(T.m_InterruptionSource)),
            "interruptionSourceRaw": int(T.m_InterruptionSource),
            "orderedInterruption": bool(T.m_OrderedInterruption),
            "conditions": conds,
        }

    def controller_json(self, reader):
        ctrl = reader.read()
        tos = self.tos(ctrl.m_TOS)
        paths = self.container.get(reader.path_id, [])
        clip_names = []
        for ptr in ctrl.m_AnimationClips or []:
            obj = unity.deref(ptr)
            if obj is None:
                clip_names.append({"name": None, "container": None})
                continue
            try:
                nm = obj.peek_name()
            except Exception:  # noqa: BLE001
                nm = None
            clip_names.append({"name": nm, "container": self.container.get(obj.path_id, [None])[0]})

        cc = ctrl.m_Controller
        vals = (cc.m_Values.data.m_ValueArray if cc.m_Values is not None and cc.m_Values.data is not None else []) or []
        defs = cc.m_DefaultValues.data if cc.m_DefaultValues is not None else None
        parameters = []
        for v in vals:
            typ = TYPE_NAMES.get(int(v.m_Type), int(v.m_Type))
            default = None
            if defs is not None:
                try:
                    if typ == "float":
                        default = float(defs.m_FloatValues[v.m_Index])
                    elif typ == "int":
                        default = int(defs.m_IntValues[v.m_Index])
                    elif typ in ("bool", "trigger"):
                        default = bool(defs.m_BoolValues[v.m_Index])
                except (IndexError, TypeError):
                    default = None
            parameters.append({"name": self.name(tos, v.m_ID), "id": int(v.m_ID) & 0xFFFFFFFF, "type": typ,
                               "index": int(v.m_Index), "default": default})

        # state index -> display name, for transition targets
        layers_out = []
        total = {"states": 0, "transitions": 0, "anyStateTransitions": 0, "blendTreeNodes": 0}
        for li, lp in enumerate(cc.m_LayerArray or []):
            L = lp.data
            sm = cc.m_StateMachineArray[L.m_StateMachineIndex].data
            states = []
            dest_names = {}
            for si, sp in enumerate(sm.m_StateConstantArray or []):
                dest_names[si] = self.name(tos, sp.data.m_FullPathID) or self.name(tos, sp.data.m_NameID)
            for si, sp in enumerate(sm.m_StateConstantArray or []):
                S = sp.data
                trees = []
                for btp in S.m_BlendTreeConstantArray or []:
                    trees.append(self.blend_tree(tos, ctrl, btp.data, clip_names))
                    total["blendTreeNodes"] += len(btp.data.m_NodeArray or [])
                trans = [self.transition(tos, ctrl, tp.data, clip_names, dest_names)
                         for tp in (S.m_TransitionConstantArray or [])]
                total["transitions"] += len(trans)
                states.append({
                    "index": si,
                    "name": self.name(tos, S.m_NameID),
                    "fullPath": self.name(tos, S.m_FullPathID),
                    "speed": float(S.m_Speed),
                    "speedParameterActive": bool(getattr(S, "m_SpeedParameterActive", False)),
                    "cycleOffset": float(getattr(S, "m_CycleOffset", 0.0) or 0.0),
                    "loop": bool(S.m_Loop),
                    "tag": self.name(tos, S.m_TagID),
                    "iKOnFeet": bool(getattr(S, "m_IKOnFeet", False)),
                    "writeDefaultValues": bool(getattr(S, "m_WriteDefaultValues", True)),
                    "blendTrees": trees,
                    "transitions": trans,
                })
            total["states"] += len(states)
            any_trans = [self.transition(tos, ctrl, tp.data, clip_names, dest_names)
                         for tp in (sm.m_AnyStateTransitionConstantArray or [])]
            total["anyStateTransitions"] += len(any_trans)
            layers_out.append({
                "index": li,
                "name": self.name(tos, L.m_Binding),
                "binding": int(L.m_Binding) & 0xFFFFFFFF,
                "stateMachineIndex": int(L.m_StateMachineIndex),
                "defaultWeight": float(L.m_DefaultWeight),
                "blendingMode": BLEND_MODES.get(int(L.m_LayerBlendingMode), int(L.m_LayerBlendingMode)),
                "ikPass": bool(L.m_IKPass),
                "syncedLayerIndex": int(L.m_StateMachineSynchronizedLayerIndex),
                "defaultState": int(sm.m_DefaultState),
                "defaultStateName": dest_names.get(int(sm.m_DefaultState)),
                "states": states,
                "anyStateTransitions": any_trans,
            })

        doc = {
            "schema": "art/animator/1",
            "name": ctrl.m_Name,
            "bundle": self.bundle_file,
            "bundle_id": self.bundle_id,
            "path_id": reader.path_id,
            "container": paths[0] if paths else None,
            "containers": paths,
            "parameters": parameters,
            "layers": layers_out,
            "clips": clip_names,
            "totals": total,
        }
        return doc

    def clip_entry(self, reader):
        paths = self.container.get(reader.path_id, [])
        entry = {
            "name": None,
            "bundle": self.bundle_file,
            "bundle_id": self.bundle_id,
            "path_id": reader.path_id,
            "container": paths[0] if paths else None,
        }
        try:
            clip = reader.read()
        except Exception as e:  # noqa: BLE001
            entry["error"] = "%s: %s" % (type(e).__name__, e)
            return entry
        entry["name"] = clip.m_Name
        entry["sample_rate"] = float(clip.m_SampleRate or 30.0)
        mc = clip.m_MuscleClip
        dense = mc.m_Clip.data.m_DenseClip if mc is not None and mc.m_Clip is not None else None
        entry["frame_rate"] = float(dense.m_SampleRate) if dense is not None and dense.m_SampleRate else entry["sample_rate"]
        entry["legacy"] = bool(clip.m_Legacy)
        entry["animation_type"] = int(clip.m_AnimationType) if clip.m_AnimationType is not None else None
        entry["wrap_mode"] = int(clip.m_WrapMode) if clip.m_WrapMode is not None else None
        entry["events"] = len(clip.m_Events or [])
        try:
            dc = anim.decode_clip(clip)
        except anim.ClipDecodeError as e:
            entry["decode_error"] = str(e)
            # still record the raw binding table
            gb = getattr(clip, "m_ClipBindingConstant", None)
            binds = []
            if gb is not None:
                for b in gb.genericBindings or []:
                    binds.append({"path": int(b.path) & 0xFFFFFFFF,
                                  "attribute": int(b.attribute),
                                  "type": TYPE_IDS.get(int(b.typeID if b.typeID is not None else b.classID),
                                                       int(b.typeID if b.typeID is not None else b.classID))})
            entry["bindings"] = binds
            return entry
        per_type = {}
        binds = []
        for b in dc.bindings:
            key = b.kind if b.kind != "float" else "float"
            per_type[key] = per_type.get(key, 0) + 1
            binds.append({"path": int(b.path) & 0xFFFFFFFF, "attribute": int(b.attribute), "kind": b.kind,
                          "components": int(b.count)})
        entry.update({
            "length": dc.length,
            "start_time": dc.start_time,
            "stop_time": dc.stop_time,
            "loop": dc.loop_time,
            "frame_rate": dc.sample_rate,
            "encodings": {"streamed_curves": dc.stats["streamed_curves"], "dense_curves": dc.stats["dense_curves"],
                          "constant_values": dc.stats["constant_values"], "streamed_keys": dc.stats["streamed_keys"],
                          "dense_samples": dc.stats["dense_samples"]},
            "curve_counts_per_binding_type": per_type,
            "binding_count": len(dc.bindings),
            "bound_path_hashes": sorted({int(b.path) & 0xFFFFFFFF for b in dc.bindings}),
            "bindings": binds,
            "delta_mismatches": dc.stats["delta_mismatches"],
        })
        return entry


def main():
    args = sys.argv[1:]
    only = None
    if "--bundles" in args:
        only = [x.strip().upper() for x in args[args.index("--bundles") + 1].split(",")]
    t0 = time.time()
    game.require_game()
    index_clips = []
    controllers = []
    failures = []
    n_ctrl = 0
    with unity.Staging("animators") as out:
        anim_dir = out.dir
        for prefix in unity.BUNDLE_ORDER:
            if only and prefix.upper() not in only and prefix not in only:
                continue
            env = unity.load_bundle(prefix)
            ex = Exporter(env)
            # ---- controllers
            for reader in unity.typed_objects(env, "AnimatorController"):
                n_ctrl += 1
                try:
                    doc = ex.controller_json(reader)
                except Exception as e:  # noqa: BLE001
                    failures.append({"kind": "controller", "bundle": prefix, "path_id": reader.path_id,
                                     "error": "%s: %s" % (type(e).__name__, e)})
                    continue
                container = doc["container"] or ""
                if container.startswith(CONTAINER_ROOT):
                    rel = container[len(CONTAINER_ROOT):] + ".json"
                elif container:
                    rel = "_named/" + safe_name(container) + ".json"
                else:
                    rel = "_orphan/%s/%d.json" % (prefix, reader.path_id)
                unity.write_json(os.path.join(anim_dir, rel), doc)
                controllers.append({"bundle": prefix, "path_id": reader.path_id, "container": doc["container"],
                                    "name": doc["name"], "path": "art/animators/" + rel,
                                    "layers": len(doc["layers"]), "parameters": len(doc["parameters"]),
                                    "clips": len(doc["clips"]), **doc["totals"]})
            # ---- clips
            for reader in unity.typed_objects(env, "AnimationClip"):
                try:
                    entry = ex.clip_entry(reader)
                except Exception as e:  # noqa: BLE001
                    failures.append({"kind": "clip", "bundle": prefix, "path_id": reader.path_id,
                                     "error": "%s: %s" % (type(e).__name__, e)})
                    continue
                index_clips.append(entry)
        summary = {
            "controllers": len(controllers), "controller_objects": n_ctrl,
            "clips": len(index_clips),
            "clips_decoded": sum(1 for e in index_clips if "decode_error" not in e and "error" not in e),
            "clips_decode_error": sum(1 for e in index_clips if "decode_error" in e),
            "clips_read_error": sum(1 for e in index_clips if "error" in e),
            "states": sum(c["states"] for c in controllers),
            "transitions": sum(c["transitions"] for c in controllers),
            "any_state_transitions": sum(c["anyStateTransitions"] for c in controllers),
            "blend_tree_nodes": sum(c["blendTreeNodes"] for c in controllers),
            "failures": len(failures),
        }
        unity.write_json(os.path.join(anim_dir, "_controllers.json"), {
            "schema": "art/animators-index/1", "summary": summary, "controllers": controllers,
            "failures": [f for f in failures if f["kind"] == "controller"]})
    # animations/_index.json is a single file written atomically outside the animators staging dir
    unity.write_json(os.path.join(unity.ART_DIR, "animations", "_index.json"), {
        "schema": "art/animations-index/1",
        "note": "clip length/rates in seconds; bound_path_hashes are CRC32 of the Unity transform path (root path = \"\", child = \"name\", deeper = \"parent/name\"); glTF has no AnimatorController representation, see art/animators/.",
        "summary": summary, "clips": index_clips})
    print("animators: %d controllers (%d objects), %d clips (%d decoded, %d decode errors), %d states, %d transitions, %d failures, %.1fs" % (
        summary["controllers"], summary["controller_objects"], summary["clips"], summary["clips_decoded"],
        summary["clips_decode_error"], summary["states"], summary["transitions"], summary["failures"], time.time() - t0))
    for f in failures[:10]:
        print("  FAILED", f)


if __name__ == "__main__":
    main()
