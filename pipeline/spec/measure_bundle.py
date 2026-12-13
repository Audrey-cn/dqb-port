# W8-PREP payload/texture/memory measurement. Read-only.
# Run: .venv/bin/python -I pipeline/spec/measure_bundle.py
import json
import os
import struct
import zlib

ROOT = '.'
REAL = 'engine/public/assets/real'
ART = 'pipeline/out/art'
AV = 'pipeline/out/av'
WORLD = 'pipeline/out/world'
DATA = 'pipeline/out/data'
RUNTIME = 'pipeline/out/data/runtime'


def kb(n):
    return n / 1024.0


def mb(n):
    return n / (1024.0 * 1024.0)


def du(path):
    total = 0
    if os.path.isfile(path):
        return os.path.getsize(path)
    for dirpath, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(dirpath, f))
            except OSError:
                pass
    return total


def png_size(path):
    """Return (width, height, bitdepth, colortype) from IHDR; None if not PNG."""
    try:
        with open(path, 'rb') as f:
            head = f.read(33)
        if head[:8] != b'\x89PNG\r\n\x1a\n':
            return None
        w, h, bit, ctype = struct.unpack('>IIBB', head[16:26])
        return (w, h, bit, ctype)
    except OSError:
        return None


def png_alpha_share(path, sample_limit=64):
    """Decode IDAT (small PNGs only) and report fraction of non-opaque pixels.
    Returns None when the file is too large to bother. Labelled as sampled."""
    try:
        size = os.path.getsize(path)
        if size > 4_000_000:
            return None
        with open(path, 'rb') as f:
            data = f.read()
        pos = 8
        idat = b''
        w = h = bit = ctype = None
        plte = None
        while pos + 8 <= len(data):
            (ln, tag) = struct.unpack('>I4s', data[pos:pos + 8])
            chunk = data[pos + 8:pos + 8 + ln]
            if tag == b'IHDR':
                w, h, bit, ctype = struct.unpack('>IIBB', chunk[:10])
            elif tag == b'PLTE':
                plte = chunk
            elif tag == b'IDAT':
                idat += chunk
            elif tag == b'IEND':
                break
            pos += 12 + ln
        if not idat or bit != 8 or ctype not in (2, 3, 6) or w is None:
            return None
        if ctype != 6:
            return 0.0  # RGB/palette: no alpha channel to speak of
        raw = zlib.decompress(idat)
        ch = 4
        stride = w * ch + 1
        if len(raw) < stride * h:
            return None
        prev = bytearray(w * ch)
        opaque = 0
        total = w * h
        for y in range(h):
            row = bytearray(raw[y * stride + 1:(y + 1) * stride])
            ft = raw[y * stride]
            for i in range(len(row)):
                a = row[i - ch] if i >= ch else 0
                b = prev[i]
                c = prev[i - ch] if i >= ch else 0
                if ft == 1:
                    row[i] = (row[i] + a) & 0xFF
                elif ft == 2:
                    row[i] = (row[i] + b) & 0xFF
                elif ft == 3:
                    row[i] = (row[i] + (a + b) // 2) & 0xFF
                elif ft == 4:
                    p = a + b - c
                    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                    pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                    row[i] = (row[i] + pr) & 0xFF
            for x in range(w):
                if row[x * 4 + 3] == 255:
                    opaque += 1
            prev = row
        return 1.0 - (opaque / total)
    except Exception:
        return None


def load_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


print('=' * 72)
print('1. ENGINE real/ INVENTORY (bytes on disk)')
print('=' * 72)
real_total = 0
for name in sorted(os.listdir(REAL)):
    p = os.path.join(REAL, name)
    b = du(p)
    real_total += b
    print('  %-14s %10.2f MB' % (name, mb(b)))
print('  %-14s %10.2f MB' % ('TOTAL', mb(real_total)))

manifest = load_json(os.path.join(REAL, 'manifest.json'))
by_kind = {}
for e in manifest:
    k = e['kind']
    n, b = by_kind.get(k, (0, 0))
    by_kind[k] = (n + 1, b + e['bytes'])
print('  manifest entries by kind:')
for k in sorted(by_kind):
    n, b = by_kind[k]
    print('    %-8s %4d entries %10.2f MB (declared)' % (k, n, mb(b)))
print('    manifest declared total: %.2f MB (%d entries)' % (
    mb(sum(e['bytes'] for e in manifest)), len(manifest)))

print()
print('=' * 72)
print('2. pipeline/out INVENTORY')
print('=' * 72)
for label, path in [
    ('art/textures', ART + '/textures'),
    ('art/textures/_orphan', ART + '/textures/_orphan'),
    ('art/textures/UI', ART + '/textures/UI'),
    ('art/textures/Blueprint', ART + '/textures/Blueprint'),
    ('art/characters', ART + '/characters'),
    ('art/bgp', ART + '/bgp'),
    ('art/bgp/textures', ART + '/bgp/textures'),
    ('art/icons', ART + '/icons'),
    ('art/sprites', ART + '/sprites'),
    ('art/animations', ART + '/animations'),
    ('block_atlas.png', ART + '/block_atlas.png'),
    ('av/audio (opus)', AV + '/audio'),
    ('av/audio-aac (m4a)', AV + '/audio-aac'),
    ('av/video', AV + '/video'),
    ('av/acb', AV + '/acb'),
    ('world (490 levels)', WORLD),
    ('data/gop', DATA + '/gop'),
    ('data/joined', DATA + '/joined'),
    ('data/runtime', DATA + '/runtime'),
]:
    print('  %-22s %10.2f MB' % (label, mb(du(path))))

print()
print('=' * 72)
print('3. TEXTURE PIXEL ACCOUNTING (PNG IHDR)')
print('=' * 72)
groups = {
    'block_atlas.png': [ART + '/block_atlas.png'],
    'bgp/textures': [],
    'art/icons': [],
    'textures/UI': [],
    'textures/Blueprint': [],
    'textures/Font': [],
    'textures/_orphan': [],
}
for d, key in ((ART + '/bgp/textures', 'bgp/textures'), (ART + '/icons', 'art/icons'),
               (ART + '/textures/UI', 'textures/UI'), (ART + '/textures/Blueprint', 'textures/Blueprint'),
               (ART + '/textures/Font', 'textures/Font'), (ART + '/textures/_orphan', 'textures/_orphan')):
    if os.path.isdir(d):
        found = []
        for dirpath, _dirs, files in os.walk(d):
            for f in sorted(files):
                if f.endswith('.png'):
                    found.append(os.path.join(dirpath, f))
        groups[key] = sorted(found)
fmt_index = load_json(ART + '/textures/_index.json')
print('  source formats (textures/_index.json per_format):')
for fmt in sorted(fmt_index.get('per_format', {})):
    row = fmt_index['per_format'][fmt]
    print('    %-14s ok=%-5d empty=%d' % (fmt, row.get('ok', 0), row.get('empty', 0)))

for name in ['block_atlas.png', 'bgp/textures', 'art/icons', 'textures/UI',
             'textures/Blueprint', 'textures/Font', 'textures/_orphan']:
    files = groups[name]
    nbytes = 0
    px = 0
    alpha_px = 0
    decoded = 0
    dims = []
    for p in files:
        sz = os.path.getsize(p)
        nbytes += sz
        info = png_size(p)
        if info:
            px += info[0] * info[1]
            dims.append((info[0] * info[1], p, info))
        if name in ('bgp/textures', 'art/icons', 'block_atlas.png'):
            a = png_alpha_share(p)
            if a is not None:
                decoded += 1
                alpha_px += a
    print('  %-16s %4d PNG  %8.2f MB  %11.2f Mpx  mean %.2f B/px' % (
        name, len(files), mb(nbytes), px / 1e6, nbytes / px if px else 0))
    if decoded:
        print('       alpha share (decoded %d files): %.1f%% non-opaque' % (
            decoded, 100.0 * alpha_px / decoded))
    if dims:
        dims.sort(reverse=True)
        for _b, p, info in dims[:3]:
            print('       largest: %s %dx%d ctype=%d %.2f MB' % (
                os.path.basename(p), info[0], info[1], info[3], mb(os.path.getsize(p))))

# bgp materials format evidence
mats = load_json(ART + '/bgp/materials.json')
tex = mats.get('textures', {})
bfmt = {}
for v in tex.values():
    f = v.get('format', '?')
    bfmt[f] = bfmt.get(f, 0) + 1
print('  bgp/materials.json textures: %d files, formats %s' % (len(tex), bfmt))

print()
print('=' * 72)
print('4. WORLD LEVELS + CHAPTER-1 SUBSET')
print('=' * 72)
windex = load_json(WORLD + '/_index.json')['levels']
total_bin = sum(v['binBytes'] for v in windex.values())
print('  world index: %d levels, %.2f MB blocks.bin total' % (len(windex), mb(total_bin)))
content = load_json(RUNTIME + '/content_index.json')
ch1 = content['chapters']['1']['levels']
ch1_bytes = 0
for lv in ch1:
    v = windex.get(lv['name'])
    if v:
        ch1_bytes += v['binBytes'] + os.path.getsize(os.path.join(WORLD, v['header']))
print('  chapter-1 levels: %d on disk, %.2f MB (bin+header)' % (len(ch1), mb(ch1_bytes)))
sizes = sorted(((windex[n]['binBytes'], n) for n in windex), reverse=True)
print('  largest levels:')
for b, n in sizes[:5]:
    print('    %-32s %8.2f MB' % (n, mb(b)))
for sid in ('2', '3', '4'):
    lvs = content['chapters'][sid]['levels']
    b = 0
    for lv in lvs:
        v = windex.get(lv['name'])
        if v:
            b += v['binBytes'] + os.path.getsize(os.path.join(WORLD, v['header']))
    print('  chapter-%s levels: %d, %.2f MB' % (sid, len(lvs), mb(b)))

print()
print('=' * 72)
print('5. AUDIO / VIDEO')
print('=' * 72)


def file_list(d):
    out = []
    for f in sorted(os.listdir(d)):
        p = os.path.join(d, f)
        if os.path.isfile(p):
            out.append((os.path.getsize(p), f))
    return out


opus = file_list(AV + '/audio')
m4a = file_list(AV + '/audio-aac')
print('  opus: %d files %.2f MB | m4a: %d files %.2f MB' % (
    len(opus), mb(sum(b for b, _ in opus)), len(m4a), mb(sum(b for b, _ in m4a))))
bgm = [(b, f) for b, f in opus if f.startswith('bgm_')]
bgm.sort(reverse=True)
print('  bgm (opus): %d files, largest:' % len(bgm))
for b, f in bgm[:5]:
    print('    %-14s %8.2f MB' % (f, mb(b)))
se = [(b, f) for b, f in opus if f.startswith('se_')]
print('  se (opus): %d files %.2f MB, mean %.1f KB' % (
    len(se), mb(sum(b for b, _ in se)), kb(sum(b for b, _ in se) / max(1, len(se)))))
for f in sorted(os.listdir(AV + '/video')):
    p = os.path.join(AV, 'video', f)
    if os.path.isfile(p):
        print('  video %-20s %8.2f MB' % (f, mb(os.path.getsize(p))))

print()
print('=' * 72)
print('6. FIRST-PLAY BUNDLE (chapter 1)  [assembled from measurements above]')
print('=' * 72)
tables = du(REAL + '/tables')
atlas = os.path.getsize(ART + '/block_atlas.png')
ui = du(REAL + '/ui')
starter = 0
for f in ('human_c001_e001_e001.glb', 'npc_c003_e008.glb', 'monster_m001_e001_e001.glb'):
    p = os.path.join(REAL, 'characters', f)
    if os.path.exists(p):
        starter += os.path.getsize(p)
catalog = os.path.getsize(os.path.join(REAL, 'characters', 'index.json'))
audio_probe = 0
for f in ('bgm_0.opus',):
    p = os.path.join(AV, 'audio', f)
    if os.path.exists(p):
        audio_probe += os.path.getsize(p)
config_tbl = os.path.getsize(os.path.join(REAL, 'tables', 'config.json'))
rows = [
    ('tables (real/tables, all)', tables),
    ('block_atlas.png', atlas),
    ('ui (real/ui)', ui),
    ('3 starter GLBs', starter),
    ('characters index.json', catalog),
    ('bgm_0.opus (1 cue)', audio_probe),
    ('ch-1 levels (%d)' % len(ch1), ch1_bytes),
]
first = 0
for label, b in rows:
    first += b
    print('  %-30s %8.2f MB' % (label, mb(b)))
print('  %-30s %8.2f MB' % ('FIRST-PLAY MINIMAL TOTAL', mb(first)))
print('  target 20-30 MB -> gap: %+.2f MB vs 25 MB mid-target (negative = under)' % (
    mb(first) - 25))
icons_real = du(REAL + '/icons')
all_chars = du(REAL + '/characters')
se_10 = sum(b for b, _ in sorted(se, reverse=True)[:10])
bgm_first3 = sum(b for b, _ in sorted(bgm, reverse=True)[:3])
extra = [
    ('icons (real/icons, HUD)', icons_real),
    ('full cast GLBs (real/characters)', all_chars - starter - catalog),
    ('3 bgm cues (largest 3)', bgm_first3),
    ('10 se cues (largest 10)', se_10),
]
print('  -- playable-HUD add-ons --')
second = first
for label, b in extra:
    second += b
    print('  %-30s %8.2f MB' % (label, mb(b)))
print('  %-30s %8.2f MB' % ('PLAYABLE CHAPTER-1 TOTAL', mb(second)))
print('  target 20-30 MB -> gap: %+.2f MB vs 25 MB (negative = under)' % (mb(second) - 25))
stream_later = mb(du(AV + '/audio') + du(AV + '/audio-aac') + du(AV + '/video')
                 + du(ART + '/bgp/textures'))
print('  stream-later pool (audio both codecs + video + bgp textures): %.2f MB'
      % stream_later)

print()
print('=' * 72)
print('7. CHARACTER GLB TEXTURE SCAN (glb JSON chunk images)')
print('=' * 72)


def glb_image_bytes(path):
    try:
        with open(path, 'rb') as f:
            header = f.read(12)
            if header[:4] != b'glTF':
                return None
            (clen, ctype) = struct.unpack('<I4s', f.read(8))
            chunk = f.read(clen)
        j = json.loads(chunk.decode('utf-8'))
        imgs = j.get('images', [])
        views = j.get('bufferViews', [])
        total = 0
        for im in imgs:
            bv = im.get('bufferView')
            if bv is not None and bv < len(views):
                total += views[bv].get('byteLength', 0)
        return (len(imgs), total, j.get('meshes') and sum(
            p.get('attributes', {}).get('POSITION') is not None
            for m in j.get('meshes', []) for p in m.get('primitives', [])))
    except Exception:
        return None


char_rows = []
for f in sorted(os.listdir(os.path.join(REAL, 'characters'))):
    if not f.endswith('.glb'):
        continue
    p = os.path.join(REAL, 'characters', f)
    r = glb_image_bytes(p)
    if r:
        char_rows.append((os.path.getsize(p), f, r))
char_rows.sort(reverse=True)
tot_img = 0
for b, f, (nimg, imgb, nprim) in char_rows[:14]:
    tot_img += imgb
    print('  %-32s %6.2f MB glb | %d embedded images %.2f MB' % (f, mb(b), nimg, mb(imgb)))
print('  (all %d GLBs in real/characters)' % len(char_rows))
atlas_info = png_size(ART + '/block_atlas.png')
print('  block_atlas.png dims: %sx%s' % (atlas_info[0], atlas_info[1]))

print()
print('=' * 72)
print('8. GPU/RAM ESTIMATES (labelled [estimate]; decode = RGBA8 x 1.33 mips)')
print('=' * 72)


def gpu_mb_from_px(px):
    return mb(px * 4 * 1.333)


# collect real per-group pixel totals again from section 3 walk
px_atlas = atlas_info[0] * atlas_info[1]
px_bgp = 0
for p in groups['bgp/textures']:
    info = png_size(p)
    if info:
        px_bgp += info[0] * info[1]
px_icons = 0
for p in groups['art/icons']:
    info = png_size(p)
    if info:
        px_icons += info[0] * info[1]
print('  block_atlas        %8.2f Mpx -> GPU RGBA8+mips %8.1f MB' % (
    px_atlas / 1e6, gpu_mb_from_px(px_atlas)))
print('  bgp textures ALL   %8.2f Mpx -> GPU RGBA8+mips %8.1f MB  [estimate]' % (
    px_bgp / 1e6, gpu_mb_from_px(px_bgp)))
print('  bgp textures if KTX2 BC1 (0.5 B/px, no inflate): %.1f MB GPU  [estimate]' % (mb(px_bgp * 0.5)))
print('  icons (all 850)    %8.2f Mpx -> GPU RGBA8+mips %8.1f MB  [estimate]' % (
    px_icons / 1e6, gpu_mb_from_px(px_icons)))
char_img_px_est = 0
for b, f, (nimg, imgb, _n) in char_rows:
    # embedded textures decoded: assume 4 B/px; derive px from png-ness is not
    # possible here (glb container), so scale from bytes: PNG ~0.76 B/px
    char_img_px_est += imgb / 0.76
print('  character embedded textures (all GLBs): %.2f MB on disk in GLB -> '
      'GPU RGBA8+mips %.1f MB  [estimate, 0.76 B/px PNG factor]' % (
          mb(sum(r[2][1] for r in char_rows)), gpu_mb_from_px(char_img_px_est)))
chunk_cells = 16 * 16 * 16
print('  block voxels: 64 chunks x 4096 cells x u16 = %.2f MB RAM  [exact]' % (
    mb(64 * chunk_cells * 2)))
print('  chunk meshes: 64 chunks x ~10-30k verts x ~36 B vert+idx -> '
      '~25-70 MB RAM+GPU  [estimate]')
print('  total if bgp textures all loaded: ~%.0f MB GPU textures alone '
      '[estimate] - iOS Safari jetsam risk band is commonly ~1.5-3 GB per tab '
      'with practical WebGL texture budgets well below that' % (
          gpu_mb_from_px(px_atlas + px_bgp + px_icons + char_img_px_est)))
print('  total with KTX2 bgp + atlas kept: ~%.0f MB GPU textures  [estimate]' % (
    gpu_mb_from_px(px_atlas + char_img_px_est) + mb(px_bgp * 0.5) + gpu_mb_from_px(px_icons)))
