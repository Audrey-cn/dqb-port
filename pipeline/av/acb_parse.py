#!/usr/bin/env python3
"""CRI ACB (@UTF) parser: cue names / cue ids / waveforms / AFS2 stream mapping.

This is the high-level ACB reader named by the W6-B brief. It composes the
low-level `@UTF` table decoder in `utf_parse.py` (exact column-layout walk, no
string-order heuristics) with the AFS2 index reader in `cri_parse.py`, and exposes
exactly the tables the cue map needs:

    parse_bank("bgm" | "se") -> AcbBank
        .cue_names      CueNameTable: cue row index -> cue name (str)
        .cue_rows       CueTable:     every Cue row (CueId, ReferenceType,
                                        ReferenceIndex, NumRelatedWaveforms, ...)
        .cue_name_by_id CueId -> cue name  (GetCueInfoList order)
        .waveforms      WaveformTable rows (Streaming, LoopFlag, NumChannels,
                                        SamplingRate, NumSamples, StreamAwbId,
                                        MemoryAwbId, ExtensionData, ...)
        .afs2           AFS2 index (ids / offsets / count) or None
        .stream_count   number of streams in the bank (len(afs2.ids))

Why no "strings in order" fallback: the exact @UTF column layout parses cleanly
for every table (see validate() below and `pipeline/av/acb_dump.py`). The
fallback helper `cue_names_in_stream_order()` is still provided as a defensive
cross-check: it lists every string that looks like a cue name in the raw
CueNameTable order so the count can be compared against the parsed table.

Verified counts (printed by __main__, asserted in validate()):
    bgm: 62 cues / 62 cue names / 60 waveforms / 60 AFS2 streams
    se : 696 cues / 696 cue names / 642 waveforms / 642 AFS2 streams

The brief's "60 cues for BGM, 642 for SE" are the *waveform/stream* counts; the
cue-name tables carry 62 and 696 entries respectively (extra cues alias the same
waves, e.g. PSG variants and layered/duplicate cues).

usage:
    .venv/bin/python -I pipeline/av/acb_parse.py            # parse both banks, validate
    .venv/bin/python -I pipeline/av/acb_parse.py se         # one bank
"""
from __future__ import annotations

import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402
import utf_parse  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")

# cue sheet (ACB) -> bundle. The BGM bank's AFS2 *payload* lives in
# 4605d41b…; this ACB embeds only the byte-identical index (62 cues / 60 waves).
ACB_FILES = {
    "bgm": "2e7037cf70ea354b3138cb73e2970bbb.bundle",
    "se": "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle",
}

EXPECTED = {
    "bgm": {"cues": 62, "cueNames": 62, "waveforms": 60, "streams": 60},
    "se": {"cues": 696, "cueNames": 696, "waveforms": 642, "streams": 642},
}


class AcbBank:
    """Parsed view of one ACB cue sheet."""

    def __init__(self, bank, buf, root, tables):
        self.bank = bank
        self.buf = buf
        self.root = root
        self.tables = tables  # name -> UtfTable

        # CueNameTable: every CueName row maps cue row index -> cue name.
        name_t = tables.get("CueName")
        self.cue_names = {}
        self.cue_name_by_id = {}
        if name_t is not None:
            for row in name_t.rows:
                self.cue_names[int(row["CueIndex"])] = row["CueName"]
        cue_t = tables.get("Cue")
        self.cue_rows = list(cue_t.rows) if cue_t is not None else []
        for i, row in enumerate(self.cue_rows):
            name = self.cue_names.get(i)
            if name is not None:
                self.cue_name_by_id[int(row["CueId"])] = name

        wave_t = tables.get("Waveform")
        self.waveforms = list(wave_t.rows) if wave_t is not None else []

        seq_t = tables.get("Sequence")
        self.sequences = list(seq_t.rows) if seq_t is not None else []

        afs2_base = cri_parse.find_afs2(buf)
        self.afs2 = None
        if afs2_base >= 0:
            # bounds=False: the BGM ACB carries an index-only stub, not payloads.
            try:
                self.afs2 = cri_parse.parse_afs2(buf, afs2_base, bounds=False)
            except ValueError:
                self.afs2 = None
        self.stream_count = len(self.afs2.ids) if self.afs2 else 0

    def strings_in_order(self):
        """Defensive fallback: raw CueName strings in table order (no semantics).

        Returns the CueName column values as a flat list, in cue-row order, so a
        consumer can assert len() against the parsed cue-name count.
        """
        t = self.tables.get("CueName")
        if t is None:
            return []
        return [row.get("CueName", "") for row in t.rows]


_CUE_NAME_RE = re.compile(rb"(?:BGM|PSG|ME|NO|se)_[0-9A-Za-z_]+")


def strings_in_order(buf: bytes):
    """Fallback: cue-name-looking strings in file order (count-only sanity check).

    Reads the raw bytes of the CueName table (strings area included) and yields
    the longest ASCII runs that match a cue-name prefix. Used only to corroborate
    the parsed counts; it assigns no cue-id / waveform mapping.
    """
    root = utf_parse.parse_utf(buf, 0)
    end = root.offset + 8 + root.table_size
    out = []
    for m in _CUE_NAME_RE.finditer(buf[:end]):
        out.append(m.group(0).decode("ascii"))
    return out


def parse_bank(bank: str, bundle_dir: str = BUNDLE_DIR) -> AcbBank:
    path = os.path.join(bundle_dir, ACB_FILES[bank])
    with open(path, "rb") as f:
        buf = f.read()
    root = utf_parse.parse_utf(buf, 0)
    tables = {}
    for off in utf_parse.find_nested(buf, 0)[1:]:
        try:
            t = utf_parse.parse_utf(buf, off)
        except ValueError:
            continue
        tables[t.name] = t
    return AcbBank(bank, buf, root, tables)


def validate(bank: str, obj: AcbBank) -> list[str]:
    """Assert the expected table geometry; return a list of mismatch messages."""
    exp = EXPECTED[bank]
    problems = []
    got = {
        "cues": len(obj.cue_rows),
        "cueNames": len(obj.cue_names),
        "waveforms": len(obj.waveforms),
        "streams": obj.stream_count,
    }
    for k, want in exp.items():
        if got[k] != want:
            problems.append("%s %s=%d expected %d" % (bank, k, got[k], want))
    # every CueName index must address a real Cue row and every Cue row be named
    for idx in obj.cue_names:
        if not 0 <= idx < len(obj.cue_rows):
            problems.append("%s CueName CueIndex %d has no Cue row" % (bank, idx))
    unnamed = [i for i in range(len(obj.cue_rows)) if i not in obj.cue_names]
    if unnamed:
        problems.append("%s %d Cue rows have no name (rows %s)" % (bank, len(unnamed), unnamed[:5]))
    # fallback cross-check: raw-name count should not exceed parsed names wildly
    raw = strings_in_order(obj.buf)
    if len(raw) < len(obj.cue_names):
        problems.append("%s raw cue-name strings=%d < parsed names=%d"
                        % (bank, len(raw), len(obj.cue_names)))
    # AFS2 stream ids must be 0..count-1 in this build
    if obj.afs2 is not None and obj.afs2.ids != list(range(obj.stream_count)):
        problems.append("%s AFS2 ids are not 0..%d" % (bank, obj.stream_count - 1))
    return problems


def summarize(bank: str, obj: AcbBank) -> dict:
    kinds = {}
    for name in obj.cue_names.values():
        if name.startswith("BGM_"):
            k = "bgm"
        elif name.startswith("PSG_"):
            k = "psg"
        elif name.startswith("ME_"):
            k = "me"
        elif name == "NO_BGM":
            k = "silence"
        elif name.startswith("se_voice"):
            k = "voice"
        elif name.startswith("se_fs"):
            k = "footstep"
        else:
            k = "se"
        kinds[k] = kinds.get(k, 0) + 1
    return {
        "bank": bank,
        "file": ACB_FILES[bank],
        "cues": len(obj.cue_rows),
        "cueNames": len(obj.cue_names),
        "waveforms": len(obj.waveforms),
        "streams": obj.stream_count,
        "afs2Base": obj.afs2.base if obj.afs2 else None,
        "cueKinds": kinds,
        "rawNameStrings": len(strings_in_order(obj.buf)),
    }


def main(argv):
    banks = argv[1:] or ["bgm", "se"]
    ok = True
    for bank in banks:
        if bank not in ACB_FILES:
            print("unknown bank %r (choose bgm/se)" % bank)
            return 2
        obj = parse_bank(bank)
        s = summarize(bank, obj)
        problems = validate(bank, obj)
        print("== %s ACB (%s)" % (bank, s["file"]))
        print("   root=%r  cues=%d  cueNames=%d  waveforms=%d  AFS2 streams=%d @%s"
              % (obj.root.name, s["cues"], s["cueNames"], s["waveforms"],
                 s["streams"], s["afs2Base"]))
        print("   cue kinds: %s" % ", ".join("%s=%d" % kv for kv in sorted(s["cueKinds"].items())))
        print("   fallback raw cue-name strings: %d" % s["rawNameStrings"])
        if problems:
            ok = False
            print("   VALIDATION FAILED:")
            for p in problems:
                print("      - %s" % p)
        else:
            print("   validation OK (counts match %s)" % EXPECTED[bank])
        # spot checks: a known long stereo BGM and a known short SE
        if bank == "bgm":
            for want in ("BGM_DQ4_10_machi", "NO_BGM"):
                if want in obj.cue_name_by_id.values():
                    print("   spot: cue %r present, cueId=%s"
                          % (want, [k for k, v in obj.cue_name_by_id.items() if v == want][:1]))
        if bank == "se":
            if "se_kettei" in obj.cue_name_by_id.values():
                print("   spot: cue 'se_kettei' present, cueId=%s"
                      % [k for k, v in obj.cue_name_by_id.items() if v == "se_kettei"][:1])
        print()
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
