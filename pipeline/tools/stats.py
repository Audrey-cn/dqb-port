#!/usr/bin/env python3
"""Read-only scale estimate from an IL2CPP global-metadata.dat (version 29).

Counts types / methods / fields per assembly so the amount of compiled game
logic is a number rather than a guess. Never writes anything.

usage: python3 -I stats.py <path/to/global-metadata.dat>
"""
import struct
import sys
from collections import Counter

TYPEDEF_SIZE = 88  # Il2CppTypeDefinition, metadata v24.1 .. v29
IMAGE_SIZE = 40  # Il2CppImageDefinition
METHOD_SIZE = 32  # Il2CppMethodDefinition (no returnParameterToken before v31)


def main():
    with open(sys.argv[1], "rb") as f:
        data = f.read()
    sanity, version = struct.unpack_from("<Ii", data, 0)
    print("sanity=0x%08X version=%d file=%d bytes" % (sanity, version, len(data)))

    # Header = (offset, size) int32 pairs after sanity+version, up to the first section.
    first = struct.unpack_from("<I", data, 8)[0]
    pairs = [struct.unpack_from("<Ii", data, 8 + i * 8) for i in range((first - 8) // 8)]
    for i, (off, size) in enumerate(pairs):
        print("  [%2d] off=0x%08X size=%d" % (i, off, size))

    string_off, string_size = pairs[2]

    def s(idx):
        if idx >= string_size:
            return ""
        end = data.index(b"\0", string_off + idx)
        return data[string_off + idx:end].decode("utf-8", "replace")

    # Locate the image table by validation rather than trusting a fixed index.
    img_i = None
    for i, (off, size) in enumerate(pairs):
        if size >= IMAGE_SIZE and size % IMAGE_SIZE == 0 and off + size <= len(data):
            if s(struct.unpack_from("<I", data, off)[0]).endswith(".dll"):
                img_i = i
                break
    if img_i is None:
        sys.exit("could not locate the image table")
    types_i = img_i - 1
    methods_i = 5
    t_off, t_size = pairs[types_i]
    m_off, m_size = pairs[methods_i]
    print("images[%d] size=%d (%d images)" % (img_i, pairs[img_i][1], pairs[img_i][1] // IMAGE_SIZE))
    print("typeDefinitions[%d] size=%d  %%88=%d" % (types_i, t_size, t_size % TYPEDEF_SIZE))
    print("methods[%d] size=%d  %%32=%d" % (methods_i, m_size, m_size % METHOD_SIZE))
    if t_size % TYPEDEF_SIZE or m_size % METHOD_SIZE:
        sys.exit("unexpected struct sizes; adjust constants")

    def typedef(n):
        base = t_off + n * TYPEDEF_SIZE
        v = struct.unpack_from("<16i8H2I", data, base)
        return {
            "name": s(v[0]), "ns": s(v[1]), "method_start": v[9], "field_start": v[8],
            "methods": v[16], "fields": v[18],
        }

    i_off = pairs[img_i][0]
    rows = []
    for n in range(pairs[img_i][1] // IMAGE_SIZE):
        name_i, _asm, type_start, type_count = struct.unpack_from("<4i", data, i_off + n * IMAGE_SIZE)
        td = [typedef(type_start + k) for k in range(type_count)]
        rows.append((s(name_i), type_count, sum(t["methods"] for t in td), sum(t["fields"] for t in td), td))

    total_t = sum(r[1] for r in rows)
    total_m = sum(r[2] for r in rows)
    total_f = sum(r[3] for r in rows)
    print()
    print("%-52s %7s %7s %7s" % ("assembly", "types", "methods", "fields"))
    for name, nt, nm, nf, _ in sorted(rows, key=lambda r: -r[2]):
        if nt:
            print("%-52s %7d %7d %7d" % (name, nt, nm, nf))
    print("%-52s %7d %7d %7d" % ("TOTAL", total_t, total_m, total_f))

    for name, nt, nm, nf, td in rows:
        if not any(k in name for k in ("Assembly-CSharp", "Artdink")) or not nt:
            continue
        print()
        print("== %s: %d types, %d methods, %d fields ==" % (name, nt, nm, nf))
        by_ns = Counter()
        by_ns_m = Counter()
        for t in td:
            top = t["ns"].split(".")[0] if t["ns"] else "(global)"
            by_ns[top] += 1
            by_ns_m[top] += t["methods"]
        for ns, c in by_ns.most_common(30):
            print("    %-28s types=%-5d methods=%d" % (ns, c, by_ns_m[ns]))
        big = sorted(td, key=lambda t: -t["methods"])[:25]
        print("    -- largest classes by method count --")
        for t in big:
            full = (t["ns"] + "." + t["name"]) if t["ns"] else t["name"]
            print("    %-64s methods=%-4d fields=%d" % (full, t["methods"], t["fields"]))


if __name__ == "__main__":
    main()
