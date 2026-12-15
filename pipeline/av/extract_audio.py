#!/usr/bin/env python3
"""Extract all HCA streams from the two CRI AWB banks and encode them to Ogg Opus.

Banks (files ending in .bundle that are CRIWARE, not UnityFS):
  bgm  4605d41bca1da3305ccdf62ab3367abd.bundle    AFS2 at 0,      60 streams, 44.1 kHz
  se   dda081ec7a8a9826b5ce7cd47c74dcd2.bundle     AFS2 at 80320, 642 streams, 48 kHz

HCA 3.0 is decoded with clHCA. The bundled ffmpeg HCA decoder returns noisy
PCM on these banks despite a zero exit status. Only pass PCM to ffmpeg.
Outputs: pipeline/out/av/{audio,audio-aac} with independent encodes.

usage: python3 -I pipeline/av/extract_audio.py [--limit N]
"""
import collections
import concurrent.futures
from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cri_parse  # noqa: E402
import build_aac_fallback as aac

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE_DIR = os.path.join(REPO, "DRAGON QUEST BUILDERS", "DRAGON QUEST BUILDERS",
                          "DQB_Data", "StreamingAssets", "aa", "StandaloneWindows64")
OUT_DIR = os.path.join(REPO, "pipeline", "out")
AUDIO_DIR = os.path.join(OUT_DIR, "av", "audio")
FFMPEG = os.path.join(REPO, ".venv", "lib", "python3.14", "site-packages", "imageio_ffmpeg",
                      "binaries", "ffmpeg-macos-aarch64-v9.0")

BANKS = [
    ("bgm", "4605d41bca1da3305ccdf62ab3367abd.bundle", None, 96, 4),
    ("se", "dda081ec7a8a9826b5ce7cd47c74dcd2.bundle", "scan", 64, 4),
]


TOOLS = Path(REPO) / '.tools/dqb-hca'
BIN = TOOLS / 'decode_pcm'
# vgmstream/src/coding/libs. Require the reviewed files, no network on rebuild.
SOURCE_HASHES = {
    'clhca.c': 'a6cc80b0012c2623dcf623ec42f7b7f70c0bc64b4770a73d73784fcd753bdffe',
    'clhca.h': '083ee638ed41ecb295423cede35c24a2de3659c35b6f6ea5554d7c2ab96af359',
    'clhca_data.h': 'bad3edd920331b506e2d141e115c3638d3ab118b4af1752fcec96e9bd64d542c',
}


def build_decoder():
    for name, digest in SOURCE_HASHES.items():
        path = TOOLS / name
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'Expected vgmstream {path}, sha256 {digest}')
    subprocess.run(['cc', '-O3', '-I', TOOLS, Path(__file__).with_name('decode_pcm.c'),
                    TOOLS / 'clhca.c', '-o', BIN], check=True)


# Full-band audit_audio_bank.py on the default encodes. Short transients and
# decorrelated noise need more bits. Do not upcode the prior lossy exports.
SE_DETAIL_OPUS = {18, 19, 32, 58, 97, 99, 154, 165, 169, 329, 330, 374, 410, 411, 440, 623}
SE_DETAIL_AAC = {
    18, 19, 32, 55, 58, 59, 61, 62, 72, 80, 81, 97, 102, 129, 134,
    137, 153, 169, 174, 176, 189, 194, 195, 204, 205, 217, 225, 228, 230, 238,
    239, 251, 261, 265, 266, 329, 330, 332, 371, 387, 399, 401, 404, 410, 411,
    412, 416, 418, 422, 440, 451, 461, 472, 504, 511, 513, 518, 536, 537, 623,
}


def encode_one(job, staging):
    idx, bank, cue, src_name, hca_bytes, bitrate, h = job
    stem = f'{bank}_{cue}'
    opus = staging / (stem + '.opus')
    mirror = staging / (stem + '.m4a')
    br = aac.configured_bitrate(h['channels'])
    aac_options = []
    if bank == 'se':
        if cue in SE_DETAIL_OPUS:
            bitrate = 160 if h['channels'] == 1 else 224
        if cue in SE_DETAIL_AAC:
            br = 192 if h['channels'] == 1 else 256
        # High-frequency short attacks. PNS and stereo coupling were still
        # changing these even at 192/256 kb/s (worst full-clip cosine .816).
        if cue in (238, 251, 411, 440, 461):
            br = 256
            aac_options = ['-aac_coder','fast','-aac_ms','0','-aac_is','0','-aac_pns','0']
    with tempfile.TemporaryDirectory(dir=staging) as scratch:
        raw = Path(scratch) / 'in.hca'
        pcm = Path(scratch) / 'decoded.f32'
        raw.write_bytes(hca_bytes)
        info = json.loads(subprocess.check_output([BIN, raw, pcm]))
        if (info['channels'] != h['channels'] or info['rate'] != h['sampleRate']
                or pcm.stat().st_size != info['samples'] * 4 * info['channels']):
            raise ValueError(f'{stem}: HCA format or PCM size differs')
        duration = round(info['samples'] * 1000 / info['rate'])
        subprocess.run([FFMPEG, '-nostdin', '-loglevel', 'error', '-xerror',
                        '-f', 'f32le', '-ar', str(info['rate']), '-ac', str(info['channels']), '-i', pcm,
                        '-map', '0:a:0', '-c:a', 'libopus', '-b:a', f'{bitrate}k', '-vbr', 'constrained',
                        '-map_metadata', '-1', '-f', 'ogg', opus,
                        '-map', '0:a:0', '-c:a', 'aac', '-b:a', f'{br}k', *aac_options, '-movflags', '+faststart',
                        '-map_metadata', '-1', '-f', 'mp4', mirror], check=True)
    for variant in (opus, mirror):
        actual, err = aac.probe_duration_ms(variant)
        if err or actual is None or abs(duration - actual) > 50:
            raise ValueError(f'{variant.name}: duration {actual} vs {duration} ms, {err}')
    rec = dict(h, bank=bank, cueId=cue, sourceContainer=src_name, streamIndex=idx,
               path='av/audio/' + opus.name, bytes=opus.stat().st_size, decoder='clHCA', opusKbps=bitrate,
               sha256=hashlib.sha256(opus.read_bytes()).hexdigest()[:16], durationMs=duration,
               samples=info['samples'], encoderDelay=info['delay'], encoderPadding=info['padding'],
               hcaFrames=h['frames'], hcaBlockSize=h['blockSize'], cueName=None)
    rec.pop('frames')
    rec.pop('blockSize')
    alt = dict(rec, sourceDurationMs=duration, durationMs=actual,
               aacPath='av/audio-aac/' + mirror.name, aacBytes=mirror.stat().st_size,
               aacSha256=hashlib.sha256(mirror.read_bytes()).hexdigest()[:16],
               codec='aac', container='mp4', codecProfile='aac_low', bitrate=br)
    return rec, alt


def main():
    limit = None
    if '--index-only' in sys.argv:
        raise SystemExit('Rebuild both variant indexes from verified PCM with extract_audio.py')
    build_decoder()
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    os.makedirs(AUDIO_DIR, exist_ok=True)
    jobs = []
    banks_meta = []
    errors = []
    for bank, src_name, at, bitrate, _ in BANKS:
        path = os.path.join(BUNDLE_DIR, src_name)
        with open(path, "rb") as f:
            buf = f.read()
        base = at if isinstance(at, int) else cri_parse.find_afs2(buf)
        afs = cri_parse.parse_afs2(buf, base if base is not None else 0)
        size_mismatch = 0
        versions = set()
        for i in range(afs.count):
            try:
                data = afs.stream_slice(buf, i)
                h = cri_parse.parse_hca(data, 0)
            except Exception as e:
                errors.append({"bank": bank, "streamIndex": i, "error": "parse: %s" % e})
                continue
            versions.add(h.version)
            expected = (h.header_size or 0) + (h.frame_count or 0) * (h.block_size or 0)
            if expected != len(data):
                size_mismatch += 1
            if h.encrypted:
                errors.append({"bank": bank, "streamIndex": i, "error": "encrypted (ciph=%r)" % h.cipher_type})
                continue
            meta = {
                "durationMs": h.duration_ms,
                "sampleRate": h.sample_rate,
                "channels": h.channels,
                "frames": h.frame_count,
                "blockSize": h.block_size,
                "loopStart": h.loop_start,
                "loopEnd": h.loop_end,
                "cipher": h.cipher_type,
            }
            jobs.append((i, bank, afs.ids[i], src_name, data, bitrate, meta))
        banks_meta.append({
            "bank": bank, "container": src_name, "afs2Offset": base, "endian": afs.endian,
            "streamCount": afs.count, "ids": afs.ids,
            "payloadSizeMismatches": size_mismatch,
            "hcaVersions": ["0x%04x" % v for v in sorted(versions)],
        })
        if limit:
            jobs = jobs[:limit]
            break
        print("%s: %d streams, %d payload-size mismatches" % (bank, afs.count, size_mismatch))

    if errors or any(b['payloadSizeMismatches'] for b in banks_meta):
        raise ValueError(f'Bank parsing failed: {errors[:5]}')
    print(f'encoding {len(jobs)} streams ...', flush=True)
    records, mirrors = [], []
    with tempfile.TemporaryDirectory(dir=Path(OUT_DIR) / 'av') as pending:
        staging = Path(pending)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            for rec, alt in pool.map(lambda job: encode_one(job, staging), jobs):
                records.append(rec)
                mirrors.append(alt)
                if len(records) % 25 == 0:
                    print(len(records), '/', len(jobs), flush=True)
        if limit:
            print('Sample verified. Full indexes unchanged.')
            return
        if len(records) != 702 or len({r['path'] for r in records}) != len(records):
            raise ValueError('Incomplete or duplicate stream bank')
        index = dict(banks=banks_meta, bitrates={'bgm': 96, 'se': 64}, streams=records,
                     errors=[], totals=dict(found=len(records), converted=len(records), failed=0))
        aac.OUT_DIR.mkdir(parents=True, exist_ok=True)
        for rec, alt in zip(records, mirrors):
            for path in (rec['path'], alt['aacPath']):
                os.replace(staging / Path(path).name, Path(OUT_DIR) / path)
        index_path = staging / '_index.json'
        index_path.write_text(json.dumps(index, ensure_ascii=False, indent=1) + '\n', encoding='utf8')
        os.replace(index_path, aac.SRC_INDEX)
        payload = aac.build_index_payload(records, collections.Counter(convert=len(records)), [], mirrors)
        aac.write_index(payload)
        print(payload['totals'])


if __name__ == "__main__":
    main()
