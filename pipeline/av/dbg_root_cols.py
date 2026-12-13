#!/usr/bin/env python3
"""Debug: print per-column flag/size for the BGM ACB root table and find
which cell-size assignment makes the per-row sum equal row_length=415."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import utf_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PATH = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                    "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64",
                    "2e7037cf70ea354b3138cb73e2970bbb.bundle")

buf = open(PATH, "rb").read()
off = 0
n_cols = int.from_bytes(buf[off + 0x18:off + 0x1A], "big")
row_len = int.from_bytes(buf[off + 0x1A:off + 0x1C], "big")
print("cols=%d row_len=%d" % (n_cols, row_len))

strings_off = off + 8 + int.from_bytes(buf[off + 0x0C:off + 0x10], "big")
strings = buf[strings_off:strings_off + 2000]


def sref(rel):
    end = strings.find(b"\x00", rel)
    return strings[rel:end].decode() if end >= 0 else "?"

p = off + 0x20
total = 0
for i in range(n_cols):
    flag = buf[p]
    name = sref(int.from_bytes(buf[p + 1:p + 5], "big"))
    p += 5
    storage = (flag >> 4) & 0x7
    tid = flag & 0xF
    size = utf_parse.TYPE_SIZES.get(tid, -1)
    inline = ""
    if storage == 3:  # constant: value inline
        inline = "const=%r" % buf[p:p + size]
        p += size
    if storage == 5:
        total += size
    print("%3d flag=0x%02x stor=%d type=%d size=%d %-30s %s" % (i, flag, storage, tid, size, name, inline))
print("per-row sum = %d, header row_len = %d" % (total, row_len))
