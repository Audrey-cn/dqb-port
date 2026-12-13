"""Blender headless step of ART route (ii): import AssetStudio FBX, export GLB.

usage:
  /Applications/Blender.app/Contents/MacOS/Blender -b --python pipeline/art/tools/fbx_to_gltf.py -- <in.fbx> <out.glb> [--max-actions N]

Run from the repo root; paths may be absolute or relative to it. Prints a JSON summary line.
"""
import json
import os
import sys
import time

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
src = os.path.abspath(argv[0])
dst = os.path.abspath(argv[1])
max_actions = None
if "--max-actions" in argv:
    max_actions = int(argv[argv.index("--max-actions") + 1])

t0 = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src, ignore_leaf_bones=False, automatic_bone_orientation=False, use_custom_normals=True)
t_import = time.time() - t0

armatures = [o for o in bpy.data.objects if o.type == "ARMATURE"]
meshes = [o for o in bpy.data.objects if o.type == "MESH"]
actions = list(bpy.data.actions)
summary = {
    "blender": bpy.app.version_string,
    "src_bytes": os.path.getsize(src),
    "armatures": len(armatures),
    "mesh_objects": len(meshes),
    "bones": sum(len(a.data.bones) for a in armatures),
    "vertices": sum(len(m.data.vertices) for m in meshes),
    "polygons": sum(len(m.data.polygons) for m in meshes),
    "actions_imported": len(actions),
    "materials": len(bpy.data.materials),
    "images": len(bpy.data.images),
    "import_seconds": round(t_import, 1),
}
for a in actions[:5]:
    summary.setdefault("action_names_sample", []).append("%s (frames %.1f-%.1f, users %d)" % (a.name, a.frame_range[0], a.frame_range[1], a.users))

# Give every action a fake user so the glTF exporter (ACTIONS mode) considers them.
if max_actions is not None and len(actions) > max_actions:
    keep = set(a.name for a in sorted(actions, key=lambda a: a.name)[:max_actions])
    for a in list(bpy.data.actions):
        if a.name not in keep:
            bpy.data.actions.remove(a)
    actions = [a for a in bpy.data.actions]
    summary["actions_kept"] = len(actions)
for a in actions:
    a.use_fake_user = True
for ob in meshes + armatures:
    ob.animation_data_create()
    if actions:
        ob.animation_data.action = actions[0]
        try:
            if ob.animation_data.action_slot is None and len(actions[0].slots):
                ob.animation_data.action_slot = actions[0].slots[0]
        except Exception:  # noqa: BLE001  (older Blender without slots)
            pass

os.makedirs(os.path.dirname(dst), exist_ok=True)
print("FBX2GLTF_IMPORTED " + json.dumps(summary))
t1 = time.time()
bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format="GLB",
    use_selection=False,
    export_apply=False,
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_tangents=True,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_bake_animation=False,
    export_anim_single_armature=True,
    export_reset_pose_bones=True,
    export_current_frame=False,
    export_skins=True,
    export_def_bones=False,
    export_all_influences=False,
    export_extras=True,
)
summary["export_seconds"] = round(time.time() - t1, 1)
summary["out_bytes"] = os.path.getsize(dst)
print("FBX2GLTF " + json.dumps(summary))
