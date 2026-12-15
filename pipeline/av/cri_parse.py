"""Minimal CRIWARE parsers: AFS2 stream banks (AWB) and HCA headers.

No third-party codec library is available, so this module only reads the index and
header metadata. Decoding is delegated to ffmpeg (which has a native HCA decoder).
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

AFS2_MAGIC = b"AFS2"
HCA_MAGIC = b"HCA\x00"


def u8(buf, off):
    return buf[off]


def u16be(buf, off):
    return struct.unpack_from(">H", buf, off)[0]


def u32be(buf, off):
    return struct.unpack_from(">I", buf, off)[0]


# ---------------------------------------------------------------------------
# CRI USM container (video). Sections: "@SFV" video, "@SFA" audio, "@ALP" alpha,
# "@SBT" subtitles, "@CUE" cues, "@MET" metadata. Each section/chunk is
# 4-byte tag + u32be size (size counts the bytes after those 8).
# ---------------------------------------------------------------------------
USM_TAGS = (b"@SFV", b"@SFA", b"@ALP", b"@SBT", b"@CUE", b"@MET")


def usm_start(buf: bytes) -> int:
    """Offset of the first USM section: the CRID header size excludes its 8-byte prefix."""
    if buf[:4] != b"CRID":
        raise ValueError("no CRID magic")
    return 8 + u32be(buf, 4)


@dataclass
class UsmChunk:
    tag: str
    offset: int
    size: int
    payload_offset: int
    padding: int
    stream_index: int
    payload_type: int
    time: int
    rate: int
    payload: bytes


def iter_usm_chunks(buf: bytes):
    """Yield UsmChunk for every @SFV/@SFA/@ALP/@SBT/@CUE/@MET section in a USM file."""
    pos = usm_start(buf)
    resyncs = 0
    while pos + 8 <= len(buf):
        tag = buf[pos:pos + 4]
        if tag not in USM_TAGS:
            if not any(buf[pos:]):
                break  # trailing zero padding
            cands = [buf.find(t, pos) for t in USM_TAGS]
            cands = [c for c in cands if c >= 0]
            nxt = min(cands, default=-1)
            if nxt < 0 or nxt - pos > 0x10000:
                raise ValueError("lost USM sync at %d" % pos)
            pos = nxt
            resyncs += 1
            continue
        size = u32be(buf, pos + 4)
        if size < 0x18 or pos + 8 + size > len(buf):
            raise ValueError("bad USM size %d at %d" % (size, pos))
        poff = buf[pos + 9]
        padding = u16be(buf, pos + 10)
        stream_index = u8(buf, pos + 12)
        payload_type = u8(buf, pos + 15)
        time = u32be(buf, pos + 16)
        rate = u32be(buf, pos + 20)
        start = pos + 8 + poff
        plen = size - poff - padding
        if plen < 0 or start + plen > len(buf):
            raise ValueError("bad USM payload at %d" % pos)
        yield UsmChunk(tag.decode("ascii"), pos, size, poff, padding, stream_index,
                       payload_type, time, rate, buf[start:start + plen])
        pos += 8 + size


@dataclass
class Afs2:
    base: int                 # offset of the AFS2 magic inside the container
    version: int
    offset_size: int
    id_size: int
    subkey: int
    count: int
    alignment: int
    ids: list[int]
    offsets: list[int]       # count + 1 entries, absolute from the AFS2 magic
    header_end: int          # bytes of the AFS2 block before the first stream
    endian: str = "little"    # index numbers are little-endian in this build
    warnings: list[str] = field(default_factory=list)

    def stream_slice(self, buf: bytes, i: int) -> bytes:
        """The HCA payload of stream ``i``: from its magic to the next region start.

        Regions are 32-byte aligned, so there are 0..30 zero pad bytes between the
        offset stored in the index and the HCA magic; the payload itself runs right
        up to the next stored offset (verified: header + frames * block_size).
        """
        start = self.base + self.offsets[i]
        end = self.base + self.offsets[i + 1]
        magic = buf.find(HCA_MAGIC, start, end)
        if magic < 0:
            raise ValueError("stream %d: no HCA magic in [%d,%d)" % (i, start, end))
        return buf[magic:end]


def parse_afs2(buf: bytes, base: int = 0, bounds: bool = True) -> Afs2:
    """Parse the AFS2 index at ``base``.

    The AFS2/AWB index in this build stores its integers little-endian (the classic
    CRI spec is big-endian), so both byte orders are tried and the candidate whose
    offset table points at real HCA magics wins. Raises ValueError if neither works.
    ``bounds=False`` accepts an index-only stub whose offsets point into an external
    AWB (the BGM cue sheet stores the bank header without the payloads).
    """
    if buf[base:base + 4] != AFS2_MAGIC:
        raise ValueError("no AFS2 magic at %d" % base)
    version = u8(buf, base + 4)
    offset_size = u8(buf, base + 5)
    id_size = u8(buf, base + 6)
    subkey = u8(buf, base + 7)
    if version != 2 or offset_size not in (2, 4, 8) or id_size not in (2, 4):
        raise ValueError("unsupported AFS2 header v%d off%d id%d" % (version, offset_size, id_size))

    best = None
    for endian in ("little", "big"):
        count = _uint(buf, base + 8, 4, endian)
        if not 0 < count <= 1_000_000:
            continue
        # 0x10: id table, then count+1 offsets (absolute from the AFS2 magic).
        table = base + 0x10
        ids = [_uint(buf, table + i * id_size, id_size, endian) for i in range(count)]
        off_table = table + count * id_size
        offsets = [_uint(buf, off_table + i * offset_size, offset_size, endian) for i in range(count + 1)]
        header_end = off_table - base + (count + 1) * offset_size
        block = len(buf) - base
        if offsets[0] < header_end:
            continue
        if bounds and offsets[-1] > block:
            continue
        if any(b <= a for a, b in zip(offsets, offsets[1:])):
            continue
        if bounds:
            hits = sum(1 for o in offsets[:count]
                       if buf.find(HCA_MAGIC, base + o, min(base + o + 64, len(buf))) >= 0)
        else:
            hits = 0
        score = hits / count
        alignment = _uint(buf, base + 12, 2, endian)
        cand = Afs2(base, version, offset_size, id_size, subkey, count, alignment,
                    ids, offsets, header_end, endian)
        cand.score = score
        if best is None or score > best.score:
            best = cand
    if best is None:
        raise ValueError("AFS2 index at %d does not validate in either byte order" % base)
    if bounds and best.score < 0.95:
        best.warnings.append("only %.1f%% of offsets start with HCA magic" % (best.score * 100))
    return best


def _uint(buf, off, size, endian):
    return int.from_bytes(buf[off:off + size], byteorder=endian, signed=False)


def find_afs2(buf: bytes, start: int = 0) -> int:
    return buf.find(AFS2_MAGIC, start)


@dataclass
class HcaHeader:
    magic_off: int
    version: int              # 0x0300 = HCA 3.0
    header_size: int          # bytes before the first audio frame
    chunks: list[tuple[str, bytes]]
    cipher_type: int | None = None
    channels: int | None = None
    sample_rate: int | None = None
    frame_count: int | None = None
    block_size: int | None = None
    loop_start: int | None = None
    loop_end: int | None = None

    @property
    def encrypted(self) -> bool:
        # ciph type 0 = plain; 1 = static key; 2 = per-file key in the header
        return self.cipher_type not in (None, 0)

    @property
    def duration_ms(self) -> int | None:
        if not (self.sample_rate and self.frame_count):
            return None
        return round(self.frame_count * 1024 * 1000 / self.sample_rate)  # 1024 samples/block


# HCA 3.0 chunks have a 4-byte ASCII tag and an implicit payload size (no length field);
# payloads run until the next tag or the end of the header. Sizes are tag-dependent.
HCA_TAGS = (b"fmt\x00", b"comp", b"dec\x00", b"comm", b"ciph", b"pad\x00", b"rva\x00")


def parse_hca(buf: bytes, off: int = 0) -> HcaHeader:
    """Parse an HCA 3.0 header at ``off``."""
    if buf[off:off + 4] != HCA_MAGIC:
        raise ValueError("no HCA magic at %d" % off)
    version = u16be(buf, off + 4)
    header_size = u16be(buf, off + 6)
    if not 8 <= header_size <= 0x400:
        raise ValueError("implausible HCA header size %d at %d" % (header_size, off))
    end = off + header_size
    starts = []
    for tag in HCA_TAGS:
        p = off + 8
        while True:
            p = buf.find(tag, p, end)
            if p < 0:
                break
            if p == off + 8 or p >= off + 12:  # never inside the 4-byte magic/fields
                starts.append((p, tag))
            p += 4
    starts.sort()
    chunks = []
    for idx, (p, tag) in enumerate(starts):
        payload_end = starts[idx + 1][0] if idx + 1 < len(starts) else end
        chunks.append((tag.rstrip(b"\x00").decode("ascii", "replace"), buf[p + 4:payload_end]))
    h = HcaHeader(off, version, header_size, chunks)
    for tag, p in chunks:
        if tag == "fmt" and len(p) >= 8:
            h.channels = p[0] or None
            h.sample_rate = int.from_bytes(p[1:4], "big") or None
            h.frame_count = int.from_bytes(p[4:8], "big") or None
        elif tag == "comp" and len(p) >= 2:
            h.block_size = u16be(p, 0)
        elif tag == "ciph" and len(p) >= 2:
            h.cipher_type = u16be(p, 0)
        elif tag == "comm" and len(p) >= 8:
            # loop info, when present, is the trailing pair of u32 (0 == no loop)
            h.loop_start = int.from_bytes(p[-8:-4], "big")
            h.loop_end = int.from_bytes(p[-4:], "big")
            if h.loop_end == 0:
                h.loop_start = h.loop_end = None
    return h
