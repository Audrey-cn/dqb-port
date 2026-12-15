#!/usr/bin/env python3
"""Container inventory / receipts for the CRIWARE media in the original build.

Prints, for every non-Unity bundle that is CRIWARE:
  - magic and size
  - AFS2 index details (version, endian, alignment, id/offset table)
  - HCA version + cipher of the first stream
  - for the BGM cue sheet: whether the embedded AFS2 stub matches the external bank
  - for USM: CRID header, per-section counts, IVF header, alpha/subtitle presence

usage: python3 -I pipeline/av/inspect_containers.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")

FILES = [
    ("4605d41bca1da3305ccdf62ab3367abd.bundle", "bgm_bank"),
    ("dda081ec7a8a9826b5ce7cd47c74dcd2.bundle", "se_bank"),
    ("2e7037cf70ea354b3138cb73e2970bbb.bundle", "bgm_cue_sheet"),
    ("aba8785ad6ca741caa3731bb5873c467.bundle", "dsp_settings"),
    ("26194812027601c5c59747e41f3a4916.bundle", "movie_vp9"),
    ("680c9cb3f68935492ad19b523de31f99.bundle", "movie_h264"),
]


def inspect_afs2(label, data, bounds=True):
    base = cri_parse.find_afs2(data)
    if base < 0:
        print("  no AFS2 index")
        return None
    afs = cri_parse.parse_afs2(data, base, bounds=bounds)
    print("  AFS2 at %d: v%d off%d id%d subkey=%d count=%d alignment=%d endian=%s header_end=%d%s"
          % (base, afs.version, afs.offset_size, afs.id_size, afs.subkey, afs.count,
             afs.alignment, afs.endian, afs.header_end,
             "" if bounds else " (index-only stub)"))
    print("  ids[:6]=%s ids[-2:]=%s offsets[-1]=%d" % (afs.ids[:6], afs.ids[-2:], afs.offsets[-1]))
    if bounds:
        data0 = afs.stream_slice(data, 0)
        h = cri_parse.parse_hca(data0, 0)
        print("  stream0: %d bytes HCA v0x%04x hdr=%d ch=%d rate=%d frames=%d block=%d cipher=%r"
              % (len(data0), h.version, h.header_size, h.channels, h.sample_rate, h.frame_count,
                 h.block_size, h.cipher_type))
    return afs


def inspect_usm(data):
    if data[:4] != b"CRID":
        print("  not a USM/CRID file")
        return
    start = cri_parse.usm_start(data)
    print("  CRID header size -> first section at %d (0x%x)" % (start, start))
    counts = {}
    dkif = None
    for c in cri_parse.iter_usm_chunks(data):
        counts[c.tag] = counts.get(c.tag, 0) + 1
        if c.tag == "@SFV" and c.payload[:4] == b"DKIF" and dkif is None:
            dkif = c.payload
    print("  sections:", counts)
    print("  alpha plane (@ALP): %s; subtitles (@SBT): %s" % (
        "yes" if counts.get("@ALP") else "no", "yes" if counts.get("@SBT") else "no"))
    if dkif:
        import struct
        hdr = dkif[:32]
        print("  IVF: %s w=%d h=%d fps=%d/%d frames=%d"
              % (hdr[8:12].decode(), struct.unpack_from("<H", hdr, 12)[0],
                 struct.unpack_from("<H", hdr, 14)[0], struct.unpack_from("<I", hdr, 16)[0],
                 struct.unpack_from("<I", hdr, 20)[0], struct.unpack_from("<I", hdr, 24)[0]))


def main():
    banks = {}
    for fn, label in FILES:
        data = open(os.path.join(BUNDLE_DIR, fn), "rb").read()
        print("== %-14s %s (%d bytes) magic=%r" % (label, fn, len(data), data[:4]))
        if label.endswith("bank"):
            banks[label] = inspect_afs2(label, data)
        elif label == "bgm_cue_sheet":
            stub = inspect_afs2(label, data, bounds=False)
            bank = banks.get("bgm_bank")
            if stub and bank:
                print("  stub ids/offsets identical to bgm bank: ids=%s offsets=%s"
                      % (stub.ids == bank.ids, stub.offsets == bank.offsets))
                print("  bank offsets[:3]=%s stub offsets[:3]=%s deltas=%s"
                      % (bank.offsets[:3], stub.offsets[:3],
                         [s - b for s, b in zip(stub.offsets[:3], bank.offsets[:3])]))
        elif label in ("movie_vp9", "movie_h264"):
            inspect_usm(data)
        print()


if __name__ == "__main__":
    main()
