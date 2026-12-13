#!/usr/bin/env python3
"""Read-only probe: print the serialized shapes of UI objects in the main UI bundle.

Answers, before export_layout.py is written:
- how PPtrs appear inside ``parse_as_dict()`` output,
- RectTransform / GameObject / Canvas field names,
- MonoBehaviour class inventory (Image, TextMeshProUGUI, Button, Box.BUI selectors, ...),
- one truncated sample dict per interesting class.

The full transcript is mirrored to pipeline/out/ui/probe_shapes.txt.

usage: .venv/bin/python -I pipeline/ui/probe_shapes.py
"""
from __future__ import annotations

import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402
from art import unity  # noqa: E402

UI_BUNDLE = "cc0fabb3"
LOG = os.path.join(game.OUT_DIR, "ui", "probe_shapes.txt")

# Classes whose sample dict gets printed to stdout (the rest goes to the log only).
KEY_CLASSES = (
    "UnityEngine.UI.Image",
    "UnityEngine.UI.RawImage",
    "UnityEngine.UI.Button",
    "UnityEngine.UI.CanvasScaler",
    "UnityEngine.UI.Text",
    "TMPro.TextMeshProUGUI",
    "BOX.LanguageTextSelector",
    "BOX.LanguageImageSelector",
    "BOX.BUI.HUDBase",
    "BOX.BUI.HUDButtonBase",
    "BOX.BUI.Craft.CraftWindowController",
    "BOX.BUI.MapTime.BirdViewIcon",
    "BOX.Fonts.FontRegister",
)

os.makedirs(os.path.dirname(LOG), exist_ok=True)
_log = open(LOG, "w", encoding="utf-8")


def log(*a):
    line = " ".join(str(x) for x in a)
    print(line)
    _log.write(line + "\n")


def brief(v, limit=110):
    """One-line, bounded description of any parsed value."""
    t = type(v).__name__
    if hasattr(v, "m_PathID") and not isinstance(v, (dict, list, tuple)):
        return "%s(path_id=%s)" % (t, getattr(v, "m_PathID", "?"))
    if isinstance(v, dict):
        return "dict(%s)" % ", ".join("%s:%s" % (k, brief(val, 40)) for k, val in list(v.items())[:6])
    if isinstance(v, (list, tuple)):
        head = ", ".join(brief(x, 30) for x in list(v)[:3])
        return "list[%d](%s)" % (len(v), head)
    s = repr(v)
    return s if len(s) <= limit else s[: limit - 3] + "..."


def show_dict(d, title, max_keys=40, to_stdout=True):
    lines = ["--- %s (%d keys)" % (title, len(d))]
    for k, v in list(d.items())[:max_keys]:
        lines.append("    %-28s %s" % (k, brief(v)))
    if len(d) > max_keys:
        lines.append("    ... (%d more keys)" % (len(d) - max_keys))
    text = "\n".join(lines)
    _log.write(text + "\n")
    if to_stdout:
        print(text)


def main():
    game.require_game()
    env = unity.load_bundle(UI_BUNDLE)
    objs = list(env.objects)
    log("bundle %s objects=%d serialized_files=%d" % (
        env.dqb_bundle, len(objs), len({o.assets_file.name for o in objs})))
    log("type counts: %s" % dict(Counter(o.type.name for o in objs).most_common()))

    cont = unity.container_paths(env)
    log("container paths: %d" % sum(len(v) for v in cont.values()))
    shown = 0
    for pid, paths in sorted(cont.items(), key=lambda kv: kv[1][0]):
        log("    %s  path_id=%d" % (paths[0], pid))
        shown += 1
        if shown >= 25:
            log("    ...")
            break

    # --- engine shapes -------------------------------------------------
    index = {o.path_id: o for o in objs}
    rt = unity.typed_objects(env, "RectTransform")[0]
    show_dict(rt.parse_as_dict(), "RectTransform #%d" % rt.path_id)
    go = index.get(rt.parse_as_dict()["m_GameObject"]["m_PathID"])
    show_dict(go.parse_as_dict(), "its GameObject")

    canvases = unity.typed_objects(env, "Canvas")
    log("Canvas objects: %d" % len(canvases))
    if canvases:
        c = canvases[0]
        show_dict(c.parse_as_dict(), "Canvas #%d" % c.path_id)

    # --- MonoBehaviour class inventory ---------------------------------
    cls_count = Counter()
    samples = {}
    for o in unity.typed_objects(env, "MonoBehaviour"):
        try:
            script = game.script_of(o)
        except Exception:
            script = None
        cls = "%s.%s" % (script.m_Namespace, script.m_ClassName) if script and script.m_Namespace else (
            script.m_ClassName if script else "?<no script>")
        cls_count[cls] += 1
        samples.setdefault(cls, o)
    log("MonoBehaviour classes (%d distinct):" % len(cls_count))
    for cls, n in cls_count.most_common():
        log("    %-60s %d" % (cls, n))

    # --- sample dicts: key classes to stdout, every class to the log ----
    for cls in sorted(samples):
        o = samples[cls]
        try:
            d = o.parse_as_dict()
        except Exception as e:
            show_dict({}, "%s  parse failed: %r" % (cls, e), to_stdout=False)
            continue
        show_dict(d, "%s  (path_id=%d)" % (cls, o.path_id), max_keys=60,
                  to_stdout=cls in KEY_CLASSES)
    _log.close()
    print("full transcript: %s" % LOG)


if __name__ == "__main__":
    main()
