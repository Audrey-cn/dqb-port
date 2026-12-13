#!/usr/bin/env python3
"""Read-only debug: print the ancestor chain of a canvas GameObject by name.

Answers why some canvases resolve to container '?': nested prefab roots, stripped
objects or cross-file parents.

usage: .venv/bin/python -I pipeline/ui/debug_canvas.py <canvas-name-substring>
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ui import unity_ui as U  # noqa: E402
from ui.unity_ui import game  # noqa: E402


def main():
    game.require_game()
    needle = sys.argv[1] if len(sys.argv) > 1 else "Title"
    bundle = U.Bundle(U.UI)
    hits = []
    for o in U.unity.typed_objects(bundle.env, "Canvas"):
        go = bundle.obj(o.parse_as_dict().get("m_GameObject"))
        if go is None:
            continue
        name = go.parse_as_dict().get("m_Name", "")
        if needle.lower() in name.lower():
            hits.append((name, o, go))
    print("canvases matching %r: %d" % (needle, len(hits)))
    print("\n---- container paths containing %r ----" % needle)
    for pid, paths in sorted(bundle.containers.items(), key=lambda kv: kv[1][0]):
        for p in paths:
            if needle.lower() in p.lower():
                obj = bundle.by_pid.get(pid)
                tname = obj.type.name if obj is not None else "?"
                nm = "?"
                try:
                    nm = obj.parse_as_dict().get("m_Name", "?")
                except Exception:  # noqa: BLE001
                    pass
                print("    %-72s -> %s pid=%d name=%r" % (p, tname, pid, nm))
    for name, o, go in hits[:6]:
        print("=" * 90)
        print("Canvas %s  canvas_pid=%d go_pid=%d" % (name, o.path_id, go.path_id))
        # find this GO's transform
        rect = None
        for entry in go.parse_as_dict().get("m_Component", []):
            comp = bundle.obj(entry.get("component") if isinstance(entry, dict) else entry)
            if comp is not None and comp.type.name in ("RectTransform", "Transform"):
                rect = comp.parse_as_dict()
                break
        if rect is None:
            print("    (no transform)")
            continue
        depth = 0
        cur, cur_obj = rect, None
        while True:
            g = bundle.obj(cur.get("m_GameObject"))
            gpid = g.path_id if g is not None else 0
            gname = g.parse_as_dict().get("m_Name", "?") if g is not None else "?"
            cont = bundle.containers.get(gpid, [])
            # also check the transform object itself - containers may point there
            rect_pid = 0
            for entry in (g.parse_as_dict().get("m_Component", []) if g is not None else []):
                comp = bundle.obj(entry.get("component") if isinstance(entry, dict) else entry)
                if comp is not None and comp.type.name in ("RectTransform", "Transform"):
                    rect_pid = comp.path_id
                    break
            rcont = bundle.containers.get(rect_pid, [])
            print("  [%d] name=%-28s go_pid=%-22d container=%s" % (
                depth, gname, gpid, cont[0] if cont else "-"))
            print("       rect_pid=%s rect_container=%s" % (rect_pid, rcont[0] if rcont else "-"))
            father_ref = cur.get("m_Father")
            print("       m_Father=%s  m_Children=%d" % (father_ref, len(cur.get("m_Children") or [])))
            f = bundle.obj(father_ref)
            if f is None:
                if U.ref_pid(father_ref):
                    print("       (father is cross-file: file_id=%s path_id=%s)" % (
                        U.ref_file(father_ref), U.ref_pid(father_ref)))
                    print("       externals: %s" % bundle.externals)
                break
            cur = f.parse_as_dict()
            depth += 1
            if depth > 12:
                print("       ... truncated")
                break


if __name__ == "__main__":
    main()
