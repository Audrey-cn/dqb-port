#!/usr/bin/env python3
"""Read-only inventory of UnityFS asset bundles. Never writes anything.

usage: python3 -I inventory.py <site-packages-dir> <bundle-dir>
"""
import collections
import os
import struct
import sys


def bundle_flags(path):
    """Return (format_version, flags) from a UnityFS header, or None."""
    with open(path, "rb") as f:
        head = f.read(512)
    if not head.startswith(b"UnityFS\0"):
        return None
    pos = 8
    version = struct.unpack_from("<I", head, pos)[0]
    pos += 4
    for _ in range(2):  # player version, engine version (C strings)
        pos = head.index(b"\0", pos) + 1
    _size, _cbs, _ubs, flags = struct.unpack_from("<qiiI", head, pos)
    return version, flags


def first(obj, names, default=None):
    for n in names:
        if hasattr(obj, n):
            return getattr(obj, n)
    return default


def to_bytes(v):
    if isinstance(v, (bytes, bytearray)):
        return bytes(v)
    if isinstance(v, str):
        return v.encode("utf-8", "surrogateescape")
    return b""


def main():
    site, bundle_dir = sys.argv[1], sys.argv[2]
    if site:
        sys.path.append(site)
    import UnityPy

    print("UnityPy", getattr(UnityPy, "__version__", "?"))
    grand = collections.Counter()
    grand_bytes = collections.Counter()
    scripts = collections.Counter()
    shaders = set()
    text_assets = []

    for name in sorted(os.listdir(bundle_dir)):
        path = os.path.join(bundle_dir, name)
        if not os.path.isfile(path):
            continue
        hdr = bundle_flags(path)
        if hdr is None:
            continue
        env = UnityPy.load(path)
        objs = list(env.objects)
        counts = collections.Counter(o.type.name for o in objs)
        sizes = collections.Counter()
        for o in objs:
            sizes[o.type.name] += getattr(o, "byte_size", 0) or 0
        grand.update(counts)
        for k, v in sizes.items():
            grand_bytes[k] += v

        print("=" * 100)
        print("%s  file=%d  fmt=%d flags=0x%x  objects=%d" % (name, os.path.getsize(path), hdr[0], hdr[1], len(objs)))
        for t, c in counts.most_common():
            print("    %-22s n=%-6d bytes=%d" % (t, c, sizes[t]))

        try:
            cont = list(env.container.keys())
        except Exception as e:  # API differences between UnityPy versions
            cont = []
            print("    container unavailable: %r" % (e,))
        print("    container entries: %d" % len(cont))
        for p in cont[:12]:
            print("      ", p)

        for o in objs:
            tname = o.type.name
            try:
                if tname == "MonoScript":
                    d = o.read()
                    asm = first(d, ["m_AssemblyName"], "?")
                    ns = first(d, ["m_Namespace"], "")
                    cls = first(d, ["m_ClassName"], "?")
                    scripts["%s:%s.%s" % (asm, ns, cls)] += 1
                elif tname == "TextAsset":
                    d = o.read()
                    raw = to_bytes(first(d, ["m_Script"], b""))
                    text_assets.append((name, str(first(d, ["m_Name"], "?")), len(raw), o.byte_size, raw[:48]))
                elif tname == "Shader":
                    d = o.read()
                    pf = first(d, ["m_ParsedForm"], None)
                    shaders.add(str(first(d, ["m_ParsedForm.m_Name"], None) or first(pf, ["m_Name"], None) or first(d, ["m_Name"], "?")))
            except Exception as e:
                print("    ! %s read failed: %r" % (tname, e))

    print("=" * 100)
    print("GRAND TOTALS by type")
    for t, c in grand.most_common():
        print("    %-22s n=%-6d bytes=%d (%.1f MB)" % (t, c, grand_bytes[t], grand_bytes[t] / 1048576))
    print("TOTAL objects=%d bytes=%d (%.1f MB)" % (sum(grand.values()), sum(grand_bytes.values()), sum(grand_bytes.values()) / 1048576))

    print("=" * 100)
    print("MONOSCRIPT classes referenced in bundles: %d" % len(scripts))
    by_asm = collections.Counter(k.split(":")[0] for k in scripts)
    for a, c in by_asm.most_common():
        print("    %-40s %d" % (a, c))
    for k in sorted(scripts):
        print("      ", k)

    print("=" * 100)
    print("SHADERS: %d" % len(shaders))
    for s in sorted(shaders):
        print("      ", s)

    print("=" * 100)
    print("TEXTASSETS: %d" % len(text_assets))
    for name, aname, n, bs, head in sorted(text_assets, key=lambda x: -x[2]):
        print("    [%s] %-48s len=%-9d serialized=%-9d head=%r" % (name[:8], aname, n, bs, head))


if __name__ == "__main__":
    main()
