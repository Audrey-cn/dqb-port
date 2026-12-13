#!/usr/bin/env python3
"""Debug: walk the BGM ACB root row as 93 cells (415 bytes) and dump the
trailing 24 bytes between row end and the string table, to see where the last
three data cells (PaddingArea/StreamAwbTocWork/StreamAwbAfs2Header) live."""
import os

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PATH = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                    "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64",
                    "2e7037cf70ea354b3138cb73e2970bbb.bundle")
buf = open(PATH, "rb").read()

rows_at = 8 + int.from_bytes(buf[0x0A:0x0C], "big")
strings_at = 8 + int.from_bytes(buf[0x0C:0x10], "big")
data_at = 8 + int.from_bytes(buf[0x10:0x14], "big")
print("rows@%d strings@%d data@%d" % (rows_at, strings_at, data_at))

p = rows_at
names = ["FileIdentifier", "Size", "Version", "Type", "Target", "AcfMd5Hash",
         "CategoryExtension", "CueTable", "CueNameTable", "WaveformTable", "AisacTable"]
for i in range(11):
    if i in (0, 1, 2):
        v = int.from_bytes(buf[p:p+4], "big"); p += 4
    elif i in (3, 4, 6):
        v = buf[p]; p += 1
    else:
        v = (int.from_bytes(buf[p:p+4], "big"), int.from_bytes(buf[p+4:p+8], "big")); p += 8
    extra = ""
    if isinstance(v, tuple):
        extra = " -> fileoff %d" % (data_at + v[0])
    print("%-18s %s%s" % (names[i], v, extra))

print("tail 24 bytes at %d: %s" % (rows_at + 415, buf[rows_at + 415:rows_at + 439].hex()))
for i in range(3):
    o = rows_at + 415 + i * 8
    off = int.from_bytes(buf[o:o+4], "big")
    size = int.from_bytes(buf[o+4:o+8], "big")
    print("  cell%d: offset=%d size=%d -> fileoff %d" % (i, off, size, data_at + off))
