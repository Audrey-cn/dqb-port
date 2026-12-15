# W11 survey: bgp texture closure for pub03_1 missing keys + chapters BGM row check.
import json
import os

ART = 'pipeline/out/art'
WORLD = 'pipeline/out/world'
AV = 'pipeline/out/av'


def load(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def glb_json(path):
    with open(path, 'rb') as f:
        data = f.read()
    off = 12
    while off < len(data):
        clen, ctype = int.from_bytes(data[off:off + 4], 'little'), data[off + 4:off + 8]
        if ctype == b'JSON':
            return json.loads(data[off + 8:off + 8 + clen].decode('utf-8'))
        off += 8 + clen
    return {}


idx = load(os.path.join(ART, 'bgp/index.json'))
parts = {p['key']: p for p in idx['parts']}
mats = load(os.path.join(ART, 'bgp/materials.json'))['parts']

hdr = load(os.path.join(WORLD, 'pub03_1.header.json'))
uniq = sorted({r['bgPartsId'] for r in hdr['bgParts']})
print('pub03_1: %d records, %d distinct keys %s' % (len(hdr['bgParts']), len(uniq), uniq))
for k in uniq:
    p = parts[k]
    print('  key %-4d %-12s glb=%-18s bytes=%-7d textured=%s texBytes=%d' % (
        k, p['name'], p['glb'], p['bytes'], p['textured'], p['textureBytes']))

print()
print('== texture closure per distinct key ==')
closure = {}
for k in uniq:
    doc = glb_json(os.path.join(ART, 'bgp/%d.glb' % k))
    uris = sorted({im.get('uri') for im in doc.get('images') or [] if im.get('uri')})
    mat_tex = set()
    for m in mats.get(str(k), []):
        for slot, rel in (m.get('textures') or {}).items():
            mat_tex.add(rel)
    print(' key %d images=%s' % (k, uris))
    print('        materials textures=%s' % sorted(mat_tex))
    for u in uris:
        png = u.replace('textures/', '')
        base = png.rsplit('.', 1)[0]
        w = os.path.join(ART, 'bgp/textures-webp', base + '.webp')
        pth = os.path.join(ART, 'bgp', u)
        print('   %-40s png=%-6s webp=%-6s %d/%d B' % (
            u, os.path.getsize(pth) if os.path.exists(pth) else 'MISS',
            os.path.getsize(w) if os.path.exists(w) else 'MISS',
            os.path.getsize(pth) if os.path.exists(pth) else 0,
            os.path.getsize(w) if os.path.exists(w) else 0))
        closure.setdefault(k, []).append({'uri': u, 'bytes': os.path.getsize(pth)
                                          if os.path.exists(pth) else 0,
                                          'webpBytes': os.path.getsize(w)
                                          if os.path.exists(w) else 0})
print()
print('closure total png: %d, webp: %d' % (
    sum(c['bytes'] for v in closure.values() for c in v),
    sum(c['webpBytes'] for v in closure.values() for c in v)))

print()
print('== engine curated bgp keys missing pub03_1 ==')
em = load('engine/public/assets/real/manifest.json')
eng = {int(e['id'].split(':')[1]) for e in em if e['kind'] == 'model' and e['id'].startswith('bgp:')}
print('engine bgp model keys: %d' % len(eng))
for k in uniq:
    n = sum(1 for r in hdr['bgParts'] if r['bgPartsId'] == k)
    print(' key %-4d instances=%-2d inEngine=%s' % (k, n, k in eng))

print()
print('== chapter BGM rows ==')
cm = load(os.path.join(AV, 'cue_map.json'))
rows = cm['stageBgmBindings']
for ch in (2, 3, 4):
    row = rows[ch]
    print('ch%d -> row %d %s' % (ch, row['rowId'], row['name']))
    for role, b in sorted(row['bindings'].items()):
        print('   %-24s %-32s %s' % (role, b.get('cueName'), b.get('file')))
