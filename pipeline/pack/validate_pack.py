# W8-PACK validation gate for pipeline/out/pack/ch1/.
#
# Checks: manifest resolves (existence + byte match + unique ids), size caps
# (pack <= 64 MiB = W11 lazy-catalog cap, cast <= 24 MiB), GLB validity
# (magic/length/parse, joints for skinned cast, meshes + texture closure for
# static bgp parts), both .opus and .m4a present for every picked cue, chapter
# 2-4 BGM map (audio/chapter_bgm.json) resolves, level-scoped bgp set
# (bgp/levels/pub03_1.json) resolves to 36/36 instances, levels and headers
# present and parseable, icon files exist. Exits nonzero on failure.
#
# Run: .venv/bin/python -I pipeline/pack/validate_pack.py
import json
import os
import struct
import sys

OUT = 'pipeline/out/pack/ch1'
BUDGET_BYTES = 64 * 1024 * 1024
CAST_BUDGET_BYTES = 24 * 1024 * 1024

errors = []
warnings = []


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


manifest = load(os.path.join(OUT, 'manifest.json'))
dist = load(os.path.join(OUT, 'distribution.json'))

print('== manifest resolution ==')
ids = set()
resolved = 0
for e in manifest:
    if e['id'] in ids:
        errors.append('duplicate id %s' % e['id'])
    ids.add(e['id'])
    p = os.path.join(OUT, e['path'])
    if not os.path.exists(p):
        errors.append('missing file for id %s: %s' % (e['id'], e['path']))
        continue
    size = os.path.getsize(p)
    if size != e['bytes']:
        errors.append('size mismatch %s: manifest %d != disk %d' % (e['id'], e['bytes'], size))
        continue
    if e['kind'] not in ('table', 'world', 'model', 'texture', 'audio', 'video'):
        errors.append('bad kind %r for %s' % (e['kind'], e['id']))
        continue
    resolved += 1
print(' entries: %d, resolved: %d, unique ids: %d' % (len(manifest), resolved, len(ids)))

print('== size caps ==')
pack_bytes = sum(os.path.getsize(os.path.join(dp, f))
                 for dp, _d, fs in os.walk(OUT) for f in fs)
cast_bytes = sum(e['bytes'] for e in manifest
                 if e['kind'] == 'model' and e['id'].startswith('character:'))
print(' pack on disk: %.2f MB (cap %.0f MB)' % (pack_bytes / 1048576, BUDGET_BYTES / 1048576))
print(' cast:         %.2f MB (cap %.0f MB)' % (cast_bytes / 1048576, CAST_BUDGET_BYTES / 1048576))
if pack_bytes > BUDGET_BYTES:
    errors.append('pack over budget: %d > %d' % (pack_bytes, BUDGET_BYTES))
if cast_bytes > CAST_BUDGET_BYTES:
    errors.append('cast over budget: %d > %d' % (cast_bytes, CAST_BUDGET_BYTES))

print('== GLB validity ==')
glb_ok = 0
for e in manifest:
    if e['kind'] != 'model':
        continue
    p = os.path.join(OUT, e['path'])
    with open(p, 'rb') as f:
        data = f.read()
    if len(data) < 20:
        errors.append('GLB too small: %s' % e['path'])
        continue
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    if magic != b'glTF' or version != 2 or length != len(data):
        errors.append('GLB header invalid: %s (magic=%r ver=%d len=%d file=%d)' % (
            e['path'], magic, version, length, len(data)))
        continue
    off = 12
    json_chunk = None
    ok = True
    while off < len(data):
        clen, ctype = struct.unpack_from('<I4s', data, off)
        if ctype == b'JSON':
            json_chunk = data[off + 8:off + 8 + clen]
        off += 8 + clen
    try:
        doc = json.loads(json_chunk.decode('utf-8'))
    except Exception as exc:  # noqa: BLE001
        errors.append('GLB JSON parse failed %s: %s' % (e['path'], exc))
        continue
    joints = sum(len(s.get('joints') or []) for s in doc.get('skins') or [])
    clips = [a.get('name') for a in doc.get('animations') or []]
    meshes = doc.get('meshes') or []
    static = e['id'].startswith('bgp:')
    if joints <= 0 and not static:
        errors.append('GLB has no skin joints: %s' % e['path'])
        ok = False
    if static and joints > 0:
        errors.append('bgp static part has skin joints: %s' % e['path'])
        ok = False
    if not meshes:
        errors.append('GLB has no meshes: %s' % e['path'])
        ok = False
    if static:
        # static parts reference external WebP textures relative to the GLB
        base = os.path.dirname(p)
        for img in doc.get('images') or []:
            uri = img.get('uri')
            if not uri:
                continue
            full = os.path.join(base, uri)
            if not os.path.exists(full):
                errors.append('bgp texture missing %s -> %s' % (e['path'], uri))
                ok = False
    if not clips and not static:
        warnings.append('GLB has zero clips: %s' % e['path'])
    if ok:
        glb_ok += 1
    print('  %-46s joints=%-3d clips=%d meshes=%d%s' % (
        e['path'], joints, len(clips), len(meshes), ' static' if static else ''))
print(' GLB valid: %d / %d' % (glb_ok, sum(1 for e in manifest if e['kind'] == 'model')))

print('== audio pairs ==')
cues = [e for e in manifest if e['kind'] == 'audio' and not e['id'].endswith('_m4a')]
pair_ok = 0
for e in cues:
    stem = e['path'].rsplit('.', 1)[0]
    op = os.path.join(OUT, stem + '.opus')
    m4 = os.path.join(OUT, stem + '.m4a')
    if not os.path.exists(op):
        errors.append('opus missing for %s' % e['id'])
        continue
    if not os.path.exists(m4):
        errors.append('m4a missing for %s' % e['id'])
        continue
    if not e['meta'].get('cueName'):
        warnings.append('cue without cueName: %s' % e['id'])
    pair_ok += 1
print(' cues with both codecs: %d / %d' % (pair_ok, len(cues)))
bgm = [e for e in cues if str(e['meta'].get('role', '')).startswith('bgm:')]
chapter_bgm = load(os.path.join(OUT, 'audio/chapter_bgm.json'))
added_bgm = int(chapter_bgm['added']['cues'])
bgm_expected = 4 + added_bgm
print(' bgm cues: %d (expect %d = 4 ch1 + %d ch2-4) | se/me cues: %d' % (
    len(bgm), bgm_expected, added_bgm, len(cues) - len(bgm)))
if len(bgm) != bgm_expected:
    errors.append('expected %d BGM cues, found %d' % (bgm_expected, len(bgm)))
for ch in ('2', '3', '4'):
    rows = chapter_bgm['chapters'][ch]['roles']
    resolved_roles = [r for r in rows.values() if r.get('file')]
    if len(resolved_roles) != 4:
        errors.append('chapter %s BGM roles resolved %d/4' % (ch, len(resolved_roles)))
    for rec in resolved_roles:
        for rel in (rec['file'], rec.get('m4a')):
            if rel and not os.path.exists(os.path.join(OUT, rel)):
                errors.append('chapter %s BGM file missing: %s' % (ch, rel))
        stems = {c['path'].rsplit('.', 1)[0] for c in cues}
        if rec['file'].rsplit('.', 1)[0] not in stems:
            errors.append('chapter %s BGM cue not in manifest: %s' % (ch, rec['file']))
print(' chapter BGM: ch2/3/4 %s' % ' '.join(
    'ch%s=%d/4' % (ch, sum(1 for r in chapter_bgm['chapters'][ch]['roles'].values()
                          if r.get('file')) ) for ch in ('2', '3', '4')))

print('== levels ==')
windex = load('pipeline/out/world/_index.json')['levels']
lv_ok = 0
for e in manifest:
    if e['kind'] != 'world':
        continue
    name = e['id'].split(':', 1)[1]
    binp = os.path.join(OUT, e['path'])
    hdr = os.path.join(OUT, 'world', name + '.header.json')
    if not os.path.exists(binp) or not os.path.exists(hdr):
        errors.append('level files missing: %s' % name)
        continue
    try:
        h = load(hdr)
        _ = h['sizeX'] * h['sizeY'] * h['sizeZ']
    except Exception as exc:  # noqa: BLE001
        errors.append('level header bad %s: %s' % (name, exc))
        continue
    if windex.get(name) is None:
        warnings.append('level not in world _index: %s' % name)
    lv_ok += 1
print(' levels ok: %d / %d' % (lv_ok, sum(1 for e in manifest if e['kind'] == 'world')))

print('== level-scoped bgp set ==')
bgp_level = load(os.path.join(OUT, 'bgp/levels/pub03_1.json'))
bgp_ok = 0
if bgp_level.get('records') != 36 or bgp_level.get('keys') != 6:
    errors.append('bgp level set pub03_1: records=%s keys=%s (expect 36/6)' % (
        bgp_level.get('records'), bgp_level.get('keys')))
for part in bgp_level.get('parts') or []:
    if part.get('inPack'):
        glb = os.path.join(OUT, part['packPath'])
        if not os.path.exists(glb):
            errors.append('bgp level part GLB missing: %s' % part['packPath'])
            continue
        if os.path.getsize(glb) != part['bytes']:
            errors.append('bgp level part size mismatch: %s' % part['packPath'])
            continue
        for tex in part.get('textures') or []:
            if tex.get('inPack') and not os.path.exists(os.path.join(OUT, tex['path'])):
                errors.append('bgp level texture missing: %s' % tex.get('path'))
                continue
        bgp_ok += 1
    elif part.get('engineExisted'):
        bgp_ok += 1
cov = bgp_level.get('coverage', {})
print(' pub03_1 bgp: %d/%d keys, before %s -> after %s, fallback %s' % (
    bgp_ok, bgp_level.get('keys', 0), (cov.get('before') or {}).get('records'),
    (cov.get('after') or {}).get('records'), (cov.get('after') or {}).get('fallbackBoxes')))
if (cov.get('after') or {}).get('records') != 36 or \
        (cov.get('after') or {}).get('fallbackBoxes') != 0:
    errors.append('bgp level set coverage is not 36/36 with zero fallbacks')

print('== tables + icons ==')
tbl = [e for e in manifest if e['kind'] == 'table']
icons = [e for e in manifest if e['id'].startswith('icon:')]
tbl_ok = 0
for e in tbl:
    try:
        load(os.path.join(OUT, e['path']))
        tbl_ok += 1
    except Exception as exc:  # noqa: BLE001
        errors.append('table parse failed %s: %s' % (e['path'], exc))
icon_ok = sum(1 for e in icons if os.path.exists(os.path.join(OUT, e['path'])))
print(' tables parse: %d / %d | icons present: %d / %d' % (
    tbl_ok, len(tbl), icon_ok, len(icons)))

print('== distribution cross-check ==')
if dist.get('counts', {}).get('manifestEntries') != len(manifest):
    warnings.append('distribution manifestEntries=%s != %d' % (
        dist.get('counts', {}).get('manifestEntries'), len(manifest)))
for name in ('world', 'characters', 'audio', 'tables', 'icons', 'ui', 'blocks', 'bgp'):
    p = os.path.join(OUT, name)
    if not os.path.isdir(p):
        errors.append('pack dir missing: %s' % name)
print(' categories:', {k: '%.2fMB' % (v['bytes'] / 1048576)
                       for k, v in sorted(dist['categories'].items())})

print()
print('== summary ==')
checks = [
    ('manifest resolves', resolved == len(manifest) and len(ids) == len(manifest)),
    ('pack <= 64 MB', pack_bytes <= BUDGET_BYTES),
    ('cast <= 24 MB', cast_bytes <= CAST_BUDGET_BYTES),
    ('glbs valid', glb_ok == sum(1 for e in manifest if e['kind'] == 'model')),
    ('audio pairs', pair_ok == len(cues)),
    ('bgm %d cues' % bgm_expected, len(bgm) == bgm_expected),
    ('chapter bgm', all(sum(1 for r in chapter_bgm['chapters'][ch]['roles'].values()
                            if r.get('file')) == 4 for ch in ('2', '3', '4'))),
    ('bgp level 36/36', bgp_ok == 6 and (cov.get('after') or {}).get('fallbackBoxes') == 0),
    ('levels ok', lv_ok == sum(1 for e in manifest if e['kind'] == 'world')),
    ('tables+icons', tbl_ok == len(tbl) and icon_ok == len(icons)),
]
for name, ok in checks:
    print(' %-18s %s' % (name, 'PASS' if ok else 'FAIL'))
for w in warnings:
    print('  warn', w)
if errors:
    print('\nVALIDATION FAILED: %d error(s)' % len(errors))
    for msg in errors:
        print(' -', msg)
    sys.exit(1)
print('\nVALIDATION PASSED (%d warnings)' % len(warnings))
sys.exit(0)
