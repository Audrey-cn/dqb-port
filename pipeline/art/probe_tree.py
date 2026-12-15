#!/usr/bin/env python3
"""Read-only probe: print the typetree-shaped skeleton (keys / lengths / scalars) of an object.

usage: python3 -I pipeline/art/probe_tree.py <bundle8> <type-name> <index> [max-depth]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from common import game  # noqa: E402

PREFIX = {"f3e97caa": "f3e97caac1e232650f16b40d7277e901.bundle",
          "bd3e6c28": "bd3e6c2818d5ef03a17c255116a182d.bundle",
          "cc0fabb3": "cc0fabb36d56e07e5c6ed348e8dab1ea.bundle",
          "5a74043f": "5a74043f562b50fe2deeaaa414b77474.bundle",
          "781774b2": "781774b2327de8655ae9b0b596d1cda9.bundle",
          "9b84eaa0": "9b84eaa0342e1d9530044b00c1997aa3.bundle",
          "dc9ae84d": "dc9ae84daf8c54e753c7167adcb20077.bundle",
          "cba6cd7a": "cba6cd7a6b8cbb773e2171e31f48c600.bundle",
          "396f9d39": "396f9d393281a1e25a506f3ac77dc955.bundle"}


def show(d, indent, maxdepth, maxlist=4):
    pad = " " * indent
    if isinstance(d, dict):
        for k, v in d.items():
            if isinstance(v, (dict,)):
                print("%s%s:" % (pad, k))
                if indent // 2 < maxdepth:
                    show(v, indent + 2, maxdepth)
            elif isinstance(v, (list, tuple)):
                if len(v) and isinstance(v[0], (dict,)):
                    print("%s%s: list[%d] of %s" % (pad, k, len(v), type(v[0]).__name__))
                    for item in v[:maxlist]:
                        show(item, indent + 4, maxdepth)
                        print("%s    --" % pad)
                    if len(v) > maxlist:
                        print("%s    ... (%d more)" % (pad, len(v) - maxlist))
                else:
                    s = repr(v[:12])
                    if len(v) > 12:
                        s += " ...(%d)" % len(v)
                    print("%s%s: %s" % (pad, k, s))
            else:
                print("%s%s: %r" % (pad, k, v))


def main():
    bundle, tname, idx = sys.argv[1], sys.argv[2], int(sys.argv[3])
    maxdepth = int(sys.argv[4]) if len(sys.argv) > 4 else 3
    env = game.load(PREFIX[bundle[:8]])
    objs = [o for o in env.objects if o.type.name == tname]
    print("%s objects of type %s; showing #%d" % (len(objs), tname, idx))
    o = objs[idx]
    print("path_id=%d container=%r" % (o.path_id, o.container))
    d = o.parse_as_dict()
    show(d, 0, maxdepth)


if __name__ == "__main__":
    main()
