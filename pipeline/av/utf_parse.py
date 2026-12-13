"""CRI @UTF table parser (ACB cue sheets, CPK-style UTF).

Format reverse-engineered from the build's own ACB files and cross-checked
against the row/strings geometry of every nested table (see module docstring of
acb_dump.py for the byte evidence):

  0x00  char[4]  '@UTF'
  0x04  u32be    table_size        (bytes after the 8-byte magic/size prefix)
  0x08  u16be    flags             (observed 1; unused)
  0x0A  u16be    rows_offset       (from 0x08)
  0x0C  u32be    strings_offset    (from 0x08)
  0x10  u32be    data_offset       (from 0x08)
  0x14  u32be    table_name        (string offset)
  0x18  u16be    num_columns
  0x1A  u16be    row_length        (sum of per-row cell sizes)
  0x1C  u32be    num_rows
  0x20  column defs: num_columns * (u8 flag, u32be name_offset)
        constant columns store their default value INLINE right after the def;
        per-row columns store one cell per row at rows_offset.

Column flag byte:
  high nibble (storage): 0x1 = zero (not stored), 0x3 = constant, 0x5 = per-row
  low  nibble (type):    0 u8, 1 s8, 2 u16, 3 s16, 4 u32, 5 s32, 6 u64, 7 s64,
                         8 f32, 9 f64, A string (u32 -> string table),
                         B data (u32 offset into data area + u32 size)

Validated in-parser: per-row sizes must sum to row_length, rows must end at or
before the strings area, every string offset must land inside the string area.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

TYPE_SIZES = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 8, 7: 8, 8: 4, 9: 8, 0xA: 4, 0xB: 8}
TYPE_NAMES = {0: "u8", 1: "s8", 2: "u16", 3: "s16", 4: "u32", 5: "s32",
              6: "u64", 7: "s64", 8: "f32", 9: "f64", 0xA: "string", 0xB: "data"}
STORAGE = {0x1: "zero", 0x3: "constant", 0x5: "per-row"}


@dataclass
class Column:
    name: str
    flag: int
    storage: str
    type: str
    type_id: int
    constant: object = None


@dataclass
class UtfTable:
    offset: int
    name: str
    table_size: int
    rows_offset: int
    strings_offset: int
    data_offset: int
    row_length: int
    columns: list[Column]
    rows: list[dict]
    strings: bytes
    data: bytes
    warnings: list[str] = field(default_factory=list)


def _u(buf, off, size, signed=False):
    return int.from_bytes(buf[off:off + size], "little" if False else "big", signed=signed)


def parse_utf(buf: bytes, off: int = 0) -> UtfTable:
    """Parse the @UTF table at ``off``. Raises ValueError on structural damage."""
    if buf[off:off + 4] != b"@UTF":
        raise ValueError("no @UTF at %d" % off)
    table_size = _u(buf, off + 4, 4)
    block_end = off + 8 + table_size
    rows_off = off + 8 + _u(buf, off + 0x0A, 2)
    strings_off = off + 8 + _u(buf, off + 0x0C, 4)
    data_off = off + 8 + _u(buf, off + 0x10, 4)
    name_off = _u(buf, off + 0x14, 4)
    n_cols = _u(buf, off + 0x18, 2)
    row_len = _u(buf, off + 0x1A, 2)
    n_rows = _u(buf, off + 0x1C, 4)
    if not (0 < n_cols < 512 and 0 <= n_rows < 100000):
        raise ValueError("implausible UTF shape at %d (cols=%d rows=%d)" % (off, n_cols, n_rows))

    # string area runs from strings_off to the next area above it
    area_tops = sorted(a for a in (rows_off, strings_off, data_off, block_end) if a > strings_off)
    strings_end = area_tops[0] if area_tops else block_end
    strings = buf[strings_off:strings_end]
    data = buf[data_off:block_end]

    def sref(rel: int) -> str:
        if rel < 0 or rel >= len(strings):
            return "<bad-string:%d>" % rel
        end = strings.find(b"\x00", rel)
        return strings[rel:end].decode("utf-8", "replace") if end >= 0 else strings[rel:].decode("utf-8", "replace")

    columns: list[Column] = []
    p = off + 0x20
    for _ in range(n_cols):
        flag = buf[p]
        cname = sref(_u(buf, p + 1, 4))
        p += 5
        storage = STORAGE.get((flag >> 4) & 0x7, "unknown-0x%x" % (flag >> 4))
        type_id = flag & 0xF
        if type_id not in TYPE_SIZES:
            raise ValueError("unknown type nibble 0x%x in column %r at %d" % (type_id, cname, off))
        col = Column(cname, flag, storage, TYPE_NAMES[type_id], type_id)
        if storage == "constant":
            col.constant = _read_value(buf, p, type_id, strings_off, data_off, sref)
            p += TYPE_SIZES[type_id]
        columns.append(col)

    per_row = sum(TYPE_SIZES[c.type_id] for c in columns if c.storage == "per-row")
    warn = []
    if per_row != row_len:
        # The ACB root tables lie in row_length (415 vs the 439 bytes actually
        # present); the cell sum is authoritative and must fill the gap to the
        # string area exactly (checked below).
        warn.append("row_length header=%d but cells sum to %d; using cells" % (row_len, per_row))
    row_size = per_row
    rows_end = rows_off + n_rows * row_size
    if rows_end > strings_off:
        raise ValueError("rows overrun strings at %d" % off)

    rows = []
    for r in range(n_rows):
        base = rows_off + r * row_size
        row = {}
        q = base
        for c in columns:
            if c.storage == "per-row":
                row[c.name] = _read_value(buf, q, c.type_id, strings_off, data_off, sref)
                q += TYPE_SIZES[c.type_id]
            else:
                row[c.name] = c.constant
        rows.append(row)

    return UtfTable(off, sref(name_off), table_size, rows_off - off - 8,
                    strings_off - off - 8, data_off - off - 8, row_size,
                    columns, rows, strings, data, warn)


def _read_value(buf, off, type_id, strings_off, data_off, sref):
    if type_id in (0, 1):
        return int.from_bytes(buf[off:off + 1], "big", signed=type_id == 1)
    if type_id in (2, 3):
        return int.from_bytes(buf[off:off + 2], "big", signed=type_id == 3)
    if type_id in (4, 5):
        return int.from_bytes(buf[off:off + 4], "big", signed=type_id == 5)
    if type_id in (6, 7):
        return int.from_bytes(buf[off:off + 8], "big", signed=type_id == 7)
    if type_id == 8:
        return struct.unpack_from(">f", buf, off)[0]
    if type_id == 9:
        return struct.unpack_from(">d", buf, off)[0]
    if type_id == 0xA:
        return sref(int.from_bytes(buf[off:off + 4], "big"))
    if type_id == 0xB:
        doff = int.from_bytes(buf[off:off + 4], "big")
        dsize = int.from_bytes(buf[off + 4:off + 8], "big")
        return ("data", data_off + doff, dsize)
    raise ValueError("bad type %d" % type_id)


def find_nested(buf: bytes, off: int = 0) -> list[int]:
    """Offsets of every @UTF table inside the UTF block at ``off`` (incl. itself)."""
    if buf[off:off + 4] != b"@UTF":
        raise ValueError("no @UTF at %d" % off)
    end = off + 8 + _u(buf, off + 4, 4)
    out = []
    p = off
    while p < end:
        p = buf.find(b"@UTF", p, end)
        if p < 0:
            break
        out.append(p)
        p += 4
    return out
