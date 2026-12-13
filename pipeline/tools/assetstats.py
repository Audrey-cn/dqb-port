#!/usr/bin/env python3
"""Read-only follow-up stats on the UnityFS bundles: content map by folder,
texture formats, diorama (level) data volume, master-table languages.

usage: python3 -I assetstats.py <bundle-dir>
"""
import collections
import os
import re
import sys

import UnityPy


def main():
    d = sys.argv[1]
    folders = collections.Counter()
    folder_bytes = collections.Counter()
    tex_fmt = collections.Counter()
    tex_fmt_px = collections.Counter()
    biggest_tex = (0, "")
    diorama = collections.Counter()
    diorama_n = collections.Counter()
    gop_lang = collections.Counter()
    gop_base = collections.defaultdict(set)
    mono_sizes = []
    errors = collections.Counter()
    samples = []

    for name in sorted(os.listdir(d)):
        p = os.path.join(d, name)
        if not os.path.isfile(p):
            continue
        with open(p, "rb") as f:
            if f.read(7) != b"UnityFS":
                continue
        env = UnityPy.load(p)
        for path, ptr in env.container.items():
            try:
                obj = ptr.deref()
            except Exception:
                continue  # directory / placeholder entry with a null pointer
            t = obj.type.name
            size = getattr(obj, "byte_size", 0) or 0
            m = re.match(r"Assets/Game/Bundles/([^/]+)/([^/]+)", path)
            key = m.group(1) + "/" + m.group(2) if m else "(other)"
            folders[key] += 1
            folder_bytes[key] += size

            try:
                if t == "Texture2D":
                    x = obj.read()
                    fmt = str(getattr(x, "m_TextureFormat", "?"))
                    w, h = getattr(x, "m_Width", 0), getattr(x, "m_Height", 0)
                    tex_fmt[fmt] += 1
                    tex_fmt_px[fmt] += w * h
                    if w * h > biggest_tex[0]:
                        biggest_tex = (w * h, "%s %dx%d %s" % (path, w, h, fmt))
                elif t == "MonoBehaviour":
                    if "/Diorama/Data/" in path:
                        stage = re.match(r"(stage\d|pub\d|diorama\d|[\w]+?_\d)", os.path.basename(path))
                        kind = "header" if path.endswith("_header.asset") else "data"
                        k = "%s/%s" % (stage.group(1) if stage else "other", kind)
                        diorama[k] += size
                        diorama_n[k] += 1
                        if kind == "data" and len(samples) < 6:
                            raw = None
                            for fn in ("get_raw_data", "get_raw_data_bytes"):
                                if hasattr(obj, fn):
                                    raw = getattr(obj, fn)()
                                    break
                            if raw is None and hasattr(obj, "raw_data"):
                                raw = obj.raw_data
                            samples.append((path, size, bytes(raw)[:80] if raw else None))
                    if "/Gop/" in path:
                        base = os.path.basename(path)[:-6]
                        mm = re.match(r"(.+?)([A-Z]{2})$", base)
                        lang = mm.group(2) if mm and mm.group(2) in (
                            "EN", "FR", "IT", "DE", "ES", "TW", "KR", "JP", "CH", "PT", "SC", "TC", "CN") else "default"
                        gop_lang[lang] += 1
                        gop_base[mm.group(1) if lang != "default" else base].add(lang)
                    if "/Diorama/Data/" not in path and "/Gop/" not in path:
                        mono_sizes.append((size, path))
            except Exception as e:
                errors["%s: %s" % (t, type(e).__name__)] += 1

    print("CONTENT MAP (container entries / serialized bytes) by bundle folder")
    for k, c in sorted(folders.items(), key=lambda kv: -folder_bytes[kv[0]]):
        print("    %-40s n=%-6d %8.2f MB" % (k, c, folder_bytes[k] / 1048576))

    print()
    print("TEXTURE2D formats")
    for fmt, c in tex_fmt.most_common():
        print("    %-28s n=%-5d pixels=%d" % (fmt, c, tex_fmt_px[fmt]))
    print("    biggest:", biggest_tex[1])

    print()
    print("DIORAMA (level) data: serialized bytes by stage/kind")
    for k, b in sorted(diorama.items()):
        print("    %-28s n=%-5d %9.2f MB" % (k, diorama_n[k], b / 1048576))

    print()
    print("GOP master tables by language suffix")
    for lang, c in gop_lang.most_common():
        print("    %-10s %d" % (lang, c))
    multi = {b: langs for b, langs in gop_base.items() if len(langs) > 1}
    print("    table base names: %d, localized into >1 language: %d" % (len(gop_base), len(multi)))
    for b in sorted(multi)[:40]:
        print("      %-34s %s" % (b, ",".join(sorted(multi[b]))))

    print()
    print("OTHER MonoBehaviours (prefab components etc.): n=%d" % len(mono_sizes))
    for size, path in sorted(mono_sizes, reverse=True)[:8]:
        print("    %9d  %s" % (size, path))

    print()
    print("DIORAMA raw samples")
    for path, size, head in samples:
        print("    %s (%d bytes)" % (path, size))
        print("        %r" % (head,))

    print()
    print("ERRORS:", dict(errors) or "none")


if __name__ == "__main__":
    main()
