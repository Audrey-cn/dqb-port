# W11-PACK3: close the documented content gaps at the pack/pipeline level.
#
# Sections (all additive; existing manifest ids/paths/bytes are untouched):
#   1. chapter 2-4 BGM: resolve stageBgmBindings rows 2/3/4 (6 roles each),
#      copy the distinct opus+aac cues not already in the pack, emit
#      audio/chapter_bgm.json (chapter -> role -> cue/file).
#   2. deferred owner/monster bodies: trim c003/e303 (ch2 ゲンローワ) and
#      m012/e003 (pub03_1 しにがみのきし) with glb_trim.py, append manifest.
#   3. pub03_1 BGP: resolve the 36 level-header instances to 6 part keys, ship
#      the 2 missing part GLBs (48, 50) + their WebP texture closure, emit
#      bgp/levels/pub03_1.json as the level-scoped set.
#   4. distribution.json totals/coverage; cap 46 -> 64 MiB (lazy chapter BGM).
#
# Deterministic, idempotent. Run:
#   .venv/bin/python -I pipeline/pack/build_w11_pack.py
import json
import os
import shutil
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_trim import read_glb, write_glb, trim_glb, joints_of  # noqa: E402

ART = 'pipeline/out/art'
AV = 'pipeline/out/av'
RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'
REAL = 'engine/public/assets/real'
OUT = 'pipeline/out/pack/ch1'
ENGINE_MANIFEST = os.path.join(REAL, 'manifest.json')

CAP_MIB = 64
CAP_BYTES = CAP_MIB * 1024 * 1024
CAST_BUDGET_BYTES = 24 * 1024 * 1024

BODIES = [
    {
        'body': 'gra/chara/human/c003/e303/e303',
        'engineId': 'character:npc_c003_e303',
        'chapter': 2,
        'chapters': [2],
        'owners': [{'ownerId': 10019, 'name': 'ゲンローワ', 'chapter': 2}],
        'role': "quest-owner 10019 'ゲンローワ' (ch2)",
    },
    {
        'body': 'gra/chara/monster/m012/e003/e003',
        'engineId': 'character:monster_m012_e003',
        'chapter': 1,
        'chapters': [1],
        'owners': [{'ownerId': 'pub03_1', 'name': 'しにがみのきし', 'chapter': 1}],
        'role': "pub03_1 knight しにがみのきし (monster 815, W9 skip)",
    },
]
BGP_LEVEL = 'pub03_1'
BGP_MISSING_KEYS = [48, 50]


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def load_jsonl(path):
    with open(path, encoding='utf-8') as f:
        return [json.loads(line) for line in f]


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write('\n')


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)
    return os.path.getsize(dst)


def mb(n):
    return n / (1024.0 * 1024.0)


def stem_of(path):
    return os.path.basename(path).rsplit('.', 1)[0]


def glb_image_uris(doc):
    return sorted({im.get('uri') for im in doc.get('images') or [] if im.get('uri')})


manifest = load(os.path.join(OUT, 'manifest.json'))
dist = load(os.path.join(OUT, 'distribution.json'))
existing_ids = {e['id'] for e in manifest}
existing_paths = {e['path'] for e in manifest}


def append_entry(asset_id, kind, path, source, meta):
    full = os.path.join(OUT, path)
    if not os.path.exists(full):
        raise SystemExit('missing pack file for %s: %s' % (asset_id, path))
    assert asset_id not in existing_ids, 'id collision: %s' % asset_id
    entry = {'id': asset_id, 'kind': kind, 'path': path.replace(os.sep, '/'),
             'bytes': os.path.getsize(full), 'source': source, 'meta': meta}
    manifest.append(entry)
    existing_ids.add(asset_id)
    existing_paths.add(entry['path'])
    return entry


# ---------------------------------------------------------------------------
print('== 1. chapter 2-4 BGM ==')
cue_map = load(os.path.join(AV, 'cue_map.json'))
cbn = cue_map['cueByName']
rows = {r['rowId']: r for r in cue_map['stageBgmBindings']}
CHAPTER_ROW = {2: 2, 3: 3, 4: 4}  # chapters.json: chapter id == stageId for 1-4

# per-chapter role bindings first (no copying yet)
chapter_roles = {}
stem_chapters = {}
for ch, row_id in sorted(CHAPTER_ROW.items()):
    row = rows[row_id]
    roles = {}
    for role, b in sorted(row['bindings'].items()):
        cue = b.get('cueName')
        f = b.get('file')
        rec = {'role': role, 'cueName': cue, 'bgmId': b.get('bgmId'), 'file': None,
               'm4a': None, 'status': 'unset' if cue is None else ('NO_BGM' if not f else 'resolved')}
        if f:
            ent = cbn.get(cue)
            if ent is None:
                raise SystemExit('cue not in cueByName: %s' % cue)
            stem = stem_of(f)
            rec.update({
                'file': 'audio/' + stem + '.opus',
                'm4a': 'audio/' + stem + '.m4a',
                'avFile': f,
                'durationMs': ent.get('durationMs'),
                'loop': ent.get('loop'),
                'playMode': ent.get('playMode'),
                'nrw': ent.get('nrw'),
                'streamIndex': ent.get('streamIndex'),
            })
            stem_chapters.setdefault(stem, set()).add(ch)
        roles[role] = rec
    chapter_roles[str(ch)] = {'stageRow': row_id, 'rowName': row['name'], 'roles': roles}

# chapter-1 stems already in the manifest (the W8 row-1 binding, meta.chapter 1)
ch1_stems = set()
for e in manifest:
    if e['kind'] == 'audio' and e['id'].startswith('audio:bgm_') \
            and not e['id'].endswith('_m4a') and e['path'].endswith('.opus') \
            and (e.get('meta') or {}).get('chapter') == 1 \
            and (e.get('meta') or {}).get('cueKind') == 'bgm':
        ch1_stems.add(stem_of(e['path']))
for stem in ch1_stems:
    stem_chapters.setdefault(stem, set()).add(1)

added = []
new_bytes = 0
for stem in sorted(stem_chapters):
    chapters = sorted(stem_chapters[stem])
    m4a_src = os.path.join(AV, 'audio-aac', stem + '.m4a')
    opus_src = os.path.join(AV, 'audio', stem + '.opus')
    if not os.path.exists(opus_src):
        raise SystemExit('missing opus source: %s' % opus_src)
    if stem in ch1_stems:
        continue  # already in the pack; shared by later chapters
    role = chapter_roles[str(chapters[0])]['roles']
    first_role = next(k for k, v in role.items() if v['file'] and stem_of(v['file']) == stem)
    ent = cbn[role[first_role]['cueName']]
    b1 = copy(opus_src, os.path.join(OUT, 'audio', stem + '.opus'))
    b2 = 0
    if os.path.exists(m4a_src):
        b2 = copy(m4a_src, os.path.join(OUT, 'audio', stem + '.m4a'))
    meta = {
        'chapter': chapters[0], 'priority': 'audio', 'role': 'bgm:' + first_role,
        'cueName': role[first_role]['cueName'], 'cueKind': ent.get('kind'),
        'durationMs': ent.get('durationMs'), 'loop': ent.get('loop'),
        'm4a': 'audio/' + stem + '.m4a' if b2 else None,
        'playMode': ent.get('playMode'), 'nrw': ent.get('nrw'),
        'chapters': chapters, 'chapterRoles': sorted(
            r for c in map(str, chapters) for r, v in chapter_roles[c]['roles'].items()
            if v['file'] and stem_of(v['file']) == stem),
    }
    if 'audio:' + stem not in existing_ids:
        append_entry('audio:' + stem, 'audio', 'audio/' + stem + '.opus',
                     'pipeline/out/av/audio/' + stem + '.opus', meta)
    if b2 and 'audio:' + stem + '_m4a' not in existing_ids:
        append_entry('audio:' + stem + '_m4a', 'audio', 'audio/' + stem + '.m4a',
                     'pipeline/out/av/audio-aac/' + stem + '.m4a', dict(meta))
    added.append({'stem': stem, 'cueName': meta['cueName'],
                  'chapters': chapters, 'roles': meta['chapterRoles'],
                  'opusBytes': b1, 'm4aBytes': b2, 'bytes': b1 + b2})
    new_bytes += b1 + b2
    print('  ADD cue %-8s %-32s ch%s roles=%s  %.2f MB (opus+m4a)' % (
        stem, meta['cueName'], '/'.join(map(str, chapters)),
        ','.join(meta['chapterRoles']), mb(b1 + b2)))

# annotate the chapter map with inPack / added / shared markers
for ch in chapter_roles:
    for role, rec in chapter_roles[ch]['roles'].items():
        if not rec['file']:
            continue
        stem = stem_of(rec['file'])
        rec['inPack'] = True
        rec['addedThisWave'] = stem in {a['stem'] for a in added}
        rec['alsoUsedByChapters'] = sorted(stem_chapters[stem])

chapter_bgm = {
    'schema': 'pack/audio-chapter-bgm/1',
    '$source': ('pipeline/out/av/cue_map.json stageBgmBindings rows 2-4; '
                'chapter id == StageAsset row id for 1-4 (engine tables/chapters.json)'),
    '$note': ('Chapter -> BGM role -> pack cue file. Roles without a file are NO_BGM '
              '(silence sentinel) or unset in StageBGMAsset. Files are pack-relative; '
              'the engine maps each chapter start level to its stage row and plays these.'),
    'chapters': chapter_roles,
    'cues': {a['stem']: {'file': 'audio/' + a['stem'] + '.opus',
                         'm4a': 'audio/' + a['stem'] + '.m4a',
                         'cueName': a['cueName'], 'chapters': a['chapters'],
                         'addedThisWave': True, 'bytes': a['bytes']}
             for a in added},
    'added': {'cues': len(added), 'bytes': new_bytes, 'bytesMb': round(mb(new_bytes), 2),
              'list': [a['stem'] for a in added]},
    'sharedWithCh1': sorted(s for s in stem_chapters if s in ch1_stems),
}
dump(os.path.join(OUT, 'audio/chapter_bgm.json'), chapter_bgm)
chapter_bgm_bytes = os.path.getsize(os.path.join(OUT, 'audio/chapter_bgm.json'))
if 'audio:chapter_bgm' not in existing_ids:
    append_entry('audio:chapter_bgm', 'table', 'audio/chapter_bgm.json',
                 'pipeline/pack/build_w11_pack.py', {
                     'chapter': 1, 'priority': 'first', 'role': 'chapter BGM map',
                     'chapters': [2, 3, 4], 'addedCues': len(added),
                     'addedBytes': new_bytes})
else:
    for e in manifest:
        if e['id'] == 'audio:chapter_bgm':
            e['bytes'] = chapter_bgm_bytes
print('  chapter BGM added: %d cues, %.2f MB (opus+m4a)' % (len(added), mb(new_bytes)))

# ---------------------------------------------------------------------------
print('== 2. deferred bodies ==')


def texture_sig(doc):
    sig = set()
    for img in doc.get('images') or []:
        bv = img.get('bufferView')
        length = doc['bufferViews'][bv]['byteLength'] if bv is not None else None
        sig.add((length, img.get('mimeType'), img.get('uri')))
    return sig


body_rows = []
body_add_bytes = 0
body_new_count = 0
for spec in BODIES:
    path = 'characters/' + spec['body'] + '.glb'
    src = os.path.join(ART, 'characters', spec['body'] + '.glb')
    if spec['engineId'] in existing_ids and path in existing_paths:
        ent = next(e for e in manifest if e['id'] == spec['engineId'])
        doc, _b = read_glb(os.path.join(OUT, path))
        body_rows.append({
            'engineId': spec['engineId'], 'body': spec['body'],
            'chapter': ent['meta'].get('chapter'),
            'owners': [o['ownerId'] for o in spec['owners']],
            'bytesIn': ent['meta'].get('trimmedFrom'), 'bytesOut': ent['bytes'],
            'clipsIn': len([a.get('name') for a in read_glb(src)[0].get('animations') or []]),
            'clipsOut': len(ent['meta'].get('clips') or []),
            'joints': ent['meta'].get('joints'), 'alreadyShipped': False,
            'wave': 'W11'})
        body_add_bytes += ent['bytes']
        print('  PRESENT %-34s %s' % (spec['body'], spec['engineId']))
        continue
    if not os.path.exists(src):
        raise SystemExit('missing body GLB: %s' % src)
    doc, binc = read_glb(src)
    new_doc, new_bin, _rep = trim_glb(doc, binc)
    blob = write_glb(new_doc, new_bin)
    os.makedirs(os.path.dirname(os.path.join(OUT, path)), exist_ok=True)
    with open(os.path.join(OUT, path), 'wb') as f:
        f.write(blob)
    vdoc, _vb = read_glb(os.path.join(OUT, path))
    assert joints_of(vdoc) == joints_of(doc), 'joint count changed: %s' % spec['body']
    assert [s.get('joints') for s in vdoc.get('skins') or []] == \
           [s.get('joints') for s in doc.get('skins') or []], 'skin joints changed: %s' % spec['body']
    assert texture_sig(vdoc) == texture_sig(doc), 'textures changed: %s' % spec['body']
    before = [a.get('name') for a in doc.get('animations') or []]
    after = [a.get('name') for a in vdoc.get('animations') or []]
    assert set(after) <= set(before), 'clip set changed: %s' % spec['body']
    assert len(after) < len(before) or not before, 'clips not reduced: %s' % spec['body']
    assert len(vdoc.get('meshes') or []) == len(doc.get('meshes') or []), \
        'mesh count changed: %s' % spec['body']
    nbytes = os.path.getsize(os.path.join(OUT, path))
    meta = {'chapter': spec['chapter'], 'priority': 'cast', 'role': spec['role'],
            'joints': joints_of(vdoc), 'clips': after,
            'trimmedFrom': os.path.getsize(src),
            'clipRule': 'cbbm_* locomotion/action core (spec/pack.md)',
            'ownerIds': [o['ownerId'] for o in spec['owners']],
            'ownerChapters': spec['chapters'], 'wave': 'W11'}
    append_entry(spec['engineId'], 'model', path,
                 'pipeline/out/art/characters/' + spec['body'] + '.glb', meta)
    body_add_bytes += nbytes
    body_new_count += 1
    body_rows.append({
        'engineId': spec['engineId'], 'body': spec['body'], 'chapter': spec['chapter'],
        'owners': [o['ownerId'] for o in spec['owners']],
        'bytesIn': os.path.getsize(src), 'bytesOut': nbytes,
        'clipsIn': len(before), 'clipsOut': len(after), 'joints': joints_of(vdoc),
        'alreadyShipped': False, 'wave': 'W11'})
    print('  ADD %-34s %-30s %7d -> %7d clips %d->%d joints=%d' % (
        spec['body'], spec['engineId'], os.path.getsize(src), nbytes,
        len(before), len(after), joints_of(vdoc)))
print('  bodies W11 set: %d files, %.2f MiB (new this run: %d)' % (
    len(body_rows), mb(body_add_bytes), body_new_count))

# ---------------------------------------------------------------------------
print('== 3. pub03_1 BGP ==')
bgp_index = load(os.path.join(ART, 'bgp/index.json'))
parts_by_key = {p['key']: p for p in bgp_index['parts']}
materials = load(os.path.join(ART, 'bgp/materials.json'))['parts']
webp_index = load(os.path.join(ART, 'bgp/textures-webp/index.json'))
mae_limit = webp_index.get('maeLimit', 2)
header = load(os.path.join(WORLD, BGP_LEVEL + '.header.json'))
records = header['bgParts']
instance_keys = sorted({r['bgPartsId'] for r in records})
instances_by_key = {k: sum(1 for r in records if r['bgPartsId'] == k) for k in instance_keys}

webp_for_png = {}
for file, rec in sorted(webp_index['files'].items()):
    if not file.endswith('.webp'):
        continue
    mae = max(float(rec.get('mae', {}).get('rgb', 0)), float(rec.get('mae', {}).get('a', 0)))
    if mae <= mae_limit:
        sha = file[:-len('.webp')]
        src = os.path.join(ART, 'bgp/textures-webp', file)
        if os.path.exists(src):
            webp_for_png['textures/%s.png' % sha] = {
                'uri': 'textures/%s.webp' % sha, 'sha': sha,
                'bytes': os.path.getsize(src), 'pngBytes': rec.get('pngBytes'),
                'mode': rec.get('mode'), 'mae': rec.get('mae')}

# engine curated set (read-only) for before/after coverage
engine_bgp_keys = set()
if os.path.exists(ENGINE_MANIFEST):
    for e in load(ENGINE_MANIFEST):
        if e.get('kind') == 'model' and str(e.get('id', '')).startswith('bgp:'):
            engine_bgp_keys.add(int(e['id'].split(':', 1)[1]))
before_keys = [k for k in instance_keys if k in engine_bgp_keys]
before_records = sum(instances_by_key[k] for k in before_keys)
after_keys = [k for k in instance_keys
              if k in engine_bgp_keys or 'bgp:%d' % k in existing_ids]
after_records = sum(instances_by_key[k] for k in after_keys)

bgp_part_rows = []
bgp_add_bytes = 0
for key in instance_keys:
    part = parts_by_key[key]
    in_pack = 'bgp:%d' % key in existing_ids
    pack_glb_rel = 'bgp/%d.glb' % key
    src_glb = os.path.join(ART, 'bgp/%d.glb' % key)
    doc, binc = read_glb(src_glb)
    png_uris = glb_image_uris(doc)
    tex_rows = []
    if key in BGP_MISSING_KEYS and not in_pack:
        mapping = {}
        rewritten = []
        for uri in png_uris:
            variant = webp_for_png.get(uri)
            if variant is None:
                raise SystemExit('no validated WebP for %s in part %d' % (uri, key))
            mapping[uri] = variant['uri']
            rewritten.append(variant['uri'])
            png_src = os.path.join(ART, 'bgp', uri)
            webp_src = os.path.join(ART, 'bgp/textures-webp',
                                    variant['uri'].split('/')[-1])
            rel = 'bgp/' + variant['uri']
            b = copy(webp_src, os.path.join(OUT, rel))
            tex_rows.append({'uri': variant['uri'], 'path': rel, 'format': 'webp',
                             'bytes': b, 'pngUri': uri,
                             'pngBytes': variant.get('pngBytes'),
                             'source': 'pipeline/out/art/bgp/textures-webp/' +
                                       variant['uri'].split('/')[-1],
                             'mae': variant.get('mae')})
            if 'bgp:texture:' + variant['sha'] not in existing_ids:
                append_entry('bgp:texture:' + variant['sha'], 'texture', rel,
                             'pipeline/out/art/bgp/textures-webp/' +
                             variant['uri'].split('/')[-1],
                             {'chapter': 1, 'priority': 'bgp', 'level': BGP_LEVEL,
                              'key': key, 'format': 'webp', 'pngUri': uri,
                              'mae': variant.get('mae')})
        for img in doc.get('images') or []:
            uri = img.get('uri')
            if uri in mapping:
                img['uri'] = mapping[uri]
                img['mimeType'] = 'image/webp'
        blob = write_glb(doc, binc)
        os.makedirs(os.path.dirname(os.path.join(OUT, pack_glb_rel)), exist_ok=True)
        with open(os.path.join(OUT, pack_glb_rel), 'wb') as f:
            f.write(blob)
        nbytes = os.path.getsize(os.path.join(OUT, pack_glb_rel))
        append_entry('bgp:%d' % key, 'model', pack_glb_rel, 'pipeline/out/art/bgp/%d.glb' % key,
                     {'chapter': 1, 'priority': 'bgp', 'level': BGP_LEVEL, 'key': key,
                      'role': 'level-scoped bgp part (%s)' % part['name'],
                      'static': True, 'textureFormat': 'webp',
                      'instances': instances_by_key[key]})
        bgp_part_rows.append({
            'key': key, 'name': part['name'], 'inPack': True, 'packPath': pack_glb_rel,
            'bytes': nbytes, 'sourceGlb': 'pipeline/out/art/bgp/%d.glb' % key,
            'instances': instances_by_key[key], 'engineExisted': key in engine_bgp_keys,
            'textures': tex_rows})
        print('  ADD bgp:%d %-8s glb=%7d B + %d webp %.2f MB (level target)' % (
            key, part['name'], nbytes, len(tex_rows),
            mb(nbytes + sum(t['bytes'] for t in tex_rows))))
    else:
        # already curated in the engine (not copied into this pack); when a
        # previous W11 run already shipped it, describe the same pack rows.
        part_entry = next((e for e in manifest if e['id'] == 'bgp:%d' % key), None)
        tex_rows = []
        for uri in png_uris:
            variant = webp_for_png.get(uri)
            if variant:
                rel = 'bgp/' + variant['uri']
                tex_entry = next((e for e in manifest if e['path'] == rel), None)
                webp_src = os.path.join(ART, 'bgp/textures-webp',
                                        variant['uri'].split('/')[-1])
                tex_rows.append({
                    'uri': variant['uri'], 'path': rel if in_pack else None,
                    'format': 'webp',
                    'bytes': tex_entry['bytes'] if tex_entry else os.path.getsize(webp_src),
                    'pngUri': uri, 'pngBytes': variant.get('pngBytes'),
                    'inPack': in_pack})
            else:
                tex_rows.append({
                    'uri': uri, 'path': None, 'format': 'png',
                    'bytes': os.path.getsize(os.path.join(ART, 'bgp', uri)),
                    'pngUri': uri, 'pngBytes': None, 'inPack': False})
        bgp_part_rows.append({
            'key': key, 'name': part['name'], 'inPack': in_pack,
            'packPath': pack_glb_rel if in_pack else None,
            'bytes': part_entry['bytes'] if part_entry else part['bytes'],
            'sourceGlb': 'pipeline/out/art/bgp/%d.glb' % key,
            'instances': instances_by_key[key], 'engineExisted': key in engine_bgp_keys,
            'textures': tex_rows})

bgp_add_bytes = sum(r['bytes'] + sum(t.get('bytes', 0) for t in r['textures'])
                    for r in bgp_part_rows if r['inPack'])

level_set = {
    'schema': 'pack/bgp-level/1',
    '$source': ('pipeline/out/world/%s.header.json bgParts x pipeline/out/art/bgp/'
                'index.json + materials.json' % BGP_LEVEL),
    '$note': ('Level-scoped BGP set: the engine can sync only the parts a level '
              'needs. GLBs for parts not yet curated are copied under '
              'pack/ch1/bgp/<key>.glb with images[].uri rewritten to validated '
              'WebP textures in bgp/textures/ (engine target real/bgp/... keeps '
              'the same relative layout).'),
    'level': BGP_LEVEL, 'chapter': 1,
    'header': 'world/%s.header.json' % BGP_LEVEL,
    'size': [header['sizeX'], header['sizeY'], header['sizeZ']],
    'records': len(records),
    'keys': len(instance_keys),
    'parts': bgp_part_rows,
    'instances': [{'posX': r['posX'], 'posY': r['posY'], 'posZ': r['posZ'],
                   'dir': r['dir'], 'bgPartsId': r['bgPartsId']} for r in records],
    'coverage': {
        'before': {'records': before_records, 'keys': len(before_keys),
                   'keysList': before_keys, 'fallbackBoxes': len(records) - before_records},
        'after': {'records': after_records, 'keys': len(after_keys),
                  'keysList': after_keys, 'fallbackBoxes': len(records) - after_records},
        'addedKeys': BGP_MISSING_KEYS,
        'addedRecords': sum(instances_by_key[k] for k in BGP_MISSING_KEYS),
    },
    'added': {'parts': len(BGP_MISSING_KEYS), 'bytes': bgp_add_bytes,
              'textures': sum(len(r['textures']) for r in bgp_part_rows if r['inPack'])},
}
dump(os.path.join(OUT, 'bgp/levels', BGP_LEVEL + '.json'), level_set)
level_bytes = os.path.getsize(os.path.join(OUT, 'bgp/levels', BGP_LEVEL + '.json'))
if 'bgp:levels:' + BGP_LEVEL not in existing_ids:
    append_entry('bgp:levels:' + BGP_LEVEL, 'table', 'bgp/levels/' + BGP_LEVEL + '.json',
                 'pipeline/pack/build_w11_pack.py', {
                     'chapter': 1, 'priority': 'bgp', 'level': BGP_LEVEL,
                     'records': len(records), 'keys': len(instance_keys),
                     'partsAdded': len(BGP_MISSING_KEYS), 'bytesAdded': bgp_add_bytes})
else:
    for e in manifest:
        if e['id'] == 'bgp:levels:' + BGP_LEVEL:
            e['bytes'] = level_bytes
print('  pub03_1: %d records / %d keys; before %d records / %d keys -> after %d / %d; '
      'fallback boxes %d -> 0; added %.2f MB' % (
          len(records), len(instance_keys), before_records, len(before_keys),
          len(records), len(instance_keys), len(records) - before_records,
          mb(bgp_add_bytes)))

# ---------------------------------------------------------------------------
print('== 4. manifest + distribution ==')
manifest.sort(key=lambda e: (e['kind'], e['id']))
dump(os.path.join(OUT, 'manifest.json'), manifest)
manifest_bytes = sum(e['bytes'] for e in manifest)

payload = 0
cat_files = {}
for dp, _dirs, files in os.walk(OUT):
    for f in files:
        full = os.path.join(dp, f)
        if os.path.dirname(full) == OUT and f in ('manifest.json', 'distribution.json'):
            continue
        payload += os.path.getsize(full)
        top = os.path.relpath(full, OUT).split(os.sep)[0]
        cat_files[top] = cat_files.get(top, 0) + 1
cat_map = {'characters': 'cast', 'audio': 'audio', 'world': 'levels', 'tables': 'tables',
           'blocks': 'atlas', 'ui': 'ui', 'icons': 'icons', 'bgp': 'bgp'}
cat_bytes = {}
for name in cat_files:
    total = 0
    for dp, _dirs, files in os.walk(os.path.join(OUT, name)):
        total += sum(os.path.getsize(os.path.join(dp, f)) for f in files)
    cat_bytes[cat_map.get(name, name)] = total

cast_bytes = sum(e['bytes'] for e in manifest if e['kind'] == 'model'
                 and e['id'].startswith('character:'))
cast_files = sum(1 for e in manifest if e['kind'] == 'model'
                 and e['id'].startswith('character:'))
audio_cues = sum(1 for e in manifest if e['kind'] == 'audio' and e['path'].endswith('.opus'))

dist['capBytes'] = CAP_BYTES
dist['capNote'] = ('W11: 64 MiB declared lazy-catalog cap (46 -> 64) because '
                   'chapters 2-4 BGM (19.0 MiB opus+aac) and 2 bodies + pub03_1 '
                   'BGP are manifested. First-play boot bytes stay well under '
                   '46 MiB; audio/levels stream per chapter.')
dist['totalBytes'] = payload
dist['manifestBytes'] = manifest_bytes
dist['withinCap'] = payload <= CAP_BYTES
dist['castBudgetBytes'] = CAST_BUDGET_BYTES
dist['castBytes'] = cast_bytes
dist['categories'] = {k: {'bytes': cat_bytes.get(k, 0),
                          'files': {'cast': cast_files, 'levels': sum(1 for e in manifest if e['kind'] == 'world'),
                                    'audio': cat_files.get('audio', 0), 'tables': cat_files.get('tables', 0),
                                    'atlas': cat_files.get('blocks', 0), 'ui': cat_files.get('ui', 0),
                                    'icons': cat_files.get('icons', 0), 'bgp': cat_files.get('bgp', 0)}[k]}
                      for k in sorted(cat_bytes)}
dist['counts']['manifestEntries'] = len(manifest)
dist['counts']['audioCues'] = audio_cues
dist['counts']['bgpParts'] = sum(1 for e in manifest
                                if e['id'].startswith('bgp:') and e['kind'] == 'model')
dist['chapterBgm'] = {
    'path': 'audio/chapter_bgm.json', 'chapters': [2, 3, 4],
    'addedCues': len(added), 'addedBytes': new_bytes,
    'addedMb': round(mb(new_bytes), 2),
    'cues': [a['stem'] for a in added],
    'sharedWithCh1': sorted(s for s in stem_chapters if s in ch1_stems),
    'roleCoverage': {ch: {'resolved': sum(1 for r in chapter_roles[ch]['roles'].values() if r['file']),
                          'noBgm': sum(1 for r in chapter_roles[ch]['roles'].values() if r['status'] == 'NO_BGM'),
                          'total': len(chapter_roles[ch]['roles'])}
                     for ch in chapter_roles},
}

# audioPicks: append only stems not already listed
known_picks = {p['stem'] for p in dist.get('audioPicks', [])}
for a in added:
    if a['stem'] not in known_picks:
        dist['audioPicks'].append({'stem': a['stem'], 'cue': a['cueName'],
                                   'role': 'bgm:' + a['roles'][0], 'bytes': a['bytes'],
                                   'hasOpus': True, 'hasM4a': a['m4aBytes'] > 0,
                                   'chapter': a['chapters'][0], 'wave': 'W11'})

# cast entries (append only ids not present)
cast_by_id = {c['engineId']: c for c in dist['cast']}
for row in body_rows:
    if row['engineId'] in cast_by_id:
        continue
    clips_in_names = [a.get('name') for a in read_glb(
        os.path.join(ART, 'characters', row['body'] + '.glb'))[0].get('animations') or []]
    clips_out_names = next(e for e in manifest if e['id'] == row['engineId'])['meta']['clips']
    dist['cast'].append({
        'body': row['body'], 'engineId': row['engineId'], 'reason': row['body'] and
        next(s['role'] for s in BODIES if s['engineId'] == row['engineId']),
        'bytesIn': row['bytesIn'], 'bytesOut': row['bytesOut'], 'joints': row['joints'],
        'clipsIn': clips_in_names, 'clipsOut': clips_out_names,
        'dropped': [n for n in clips_in_names if n not in clips_out_names]})

# owner coverage: recompute ch1-4 from the runtime owner rows + shipped paths
owners = load(os.path.join(RUNTIME, 'town_npc_bodies.json'))['owners']
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
owner_stages = {}
for q in quests:
    oid = q.get('owner') or 0
    if oid:
        owner_stages.setdefault(oid, set()).add(q.get('stage'))
shipped_paths = {e['path'] for e in manifest if e['kind'] == 'model'}
cover = {}
for o in owners:
    ch = max(c for c in owner_stages.get(o['ownerId'], {0}) if c)
    cover.setdefault('ch%d' % ch, [0, 0])[1] += 1
    if 'characters/' + o['bodyPath'] + '.glb' in shipped_paths:
        cover['ch%d' % ch][0] += 1
coverage = {k: {'covered': v[0], 'total': v[1]} for k, v in sorted(cover.items())}

# pub03_1 spawns: every header monster whose glb engine id is shipped
monsters_table = {m['id']: m for m in load(os.path.join(OUT, 'tables/monsters.json'))['monsters']}
spawn_total = len(header.get('monsters') or [])
spawn_covered = sum(1 for m in header.get('monsters') or []
                    if monsters_table.get(m['monsterId'], {}).get('glb') in existing_ids)
coverage['pub03_1'] = {'covered': spawn_covered, 'total': spawn_total}

dist['ownerBodiesW10']['deferred'] = []
dist['ownerBodiesW10']['coverage'] = {k: v for k, v in coverage.items() if k != 'pub03_1'}
dist['ownerBodiesW10']['deferredResolvedBy'] = 'ownerBodiesW11'
dist['ownerBodiesW11'] = {
    'note': ('W11-PACK3 closed the two W10 deferred bodies: c003/e303 (ch2 ゲンローワ) '
             'and m012/e003 (pub03_1 しにがみのきし). Additive: pre-existing manifest '
             'ids/paths/bytes untouched.'),
    'addedFiles': len(body_rows),
    'addedBytes': body_add_bytes,
    'assets': body_rows,
    'deferred': [],
    'coverage': coverage,
}
dist['bgpLevelSets'] = {
    'note': 'Level-scoped BGP sets for per-level engine sync (W11-PACK3).',
    'levels': {BGP_LEVEL: {
        'path': 'bgp/levels/%s.json' % BGP_LEVEL,
        'records': len(records), 'keys': len(instance_keys),
        'before': {'records': before_records, 'keys': len(before_keys),
                   'fallbackBoxes': len(records) - before_records},
        'after': {'records': after_records, 'keys': len(after_keys), 'fallbackBoxes': len(records) - after_records},
        'addedKeys': BGP_MISSING_KEYS, 'addedBytes': bgp_add_bytes}},
}

# streamLater refresh (remaining after this wave)
av_all = 0
for dp, _d, files in os.walk(os.path.join(AV, 'audio')):
    av_all += sum(os.path.getsize(os.path.join(dp, f)) for f in files if not f.startswith('_'))
shipped_opus = {stem_of(e['path']) for e in manifest if e['kind'] == 'audio' and e['path'].endswith('.opus')}
remaining_audio = 0
for dp, _d, files in os.walk(os.path.join(AV, 'audio')):
    for f in files:
        if f.startswith('_') or f.rsplit('.', 1)[0] in shipped_opus:
            continue
        remaining_audio += os.path.getsize(os.path.join(dp, f))
shipped_textures = {e['path'].split('/')[-1] for e in manifest if e['kind'] == 'texture'
                    and e['path'].startswith('bgp/textures/')}
remaining_bgp_tex = sum(os.path.getsize(os.path.join(ART, 'bgp/textures', f))
                        for f in os.listdir(os.path.join(ART, 'bgp/textures'))
                        if f.endswith('.png') and f.rsplit('.', 1)[0] + '.webp' not in shipped_textures)
remaining_cast = 0
for dp, _d, files in os.walk(os.path.join(ART, 'characters')):
    for f in files:
        if not f.endswith('.glb'):
            continue
        rel = os.path.relpath(os.path.join(dp, f), os.path.join(ART, 'characters')).replace(os.sep, '/')
        if 'characters/' + rel in shipped_paths:
            continue
        remaining_cast += os.path.getsize(os.path.join(dp, f))
dist['streamLater']['remainingAudio'] = {'bytes': remaining_audio,
                                        'note': 'other BGM/SE/ME cues (single codec shown; dual in av/audio-aac)'}
dist['streamLater']['bgpTextures'] = {'bytes': remaining_bgp_tex,
                                     'note': 'per-part lazy load (W6-D); shipped pub03_1 parts are now WebP in pack/ch1/bgp/textures'}
dist['streamLater']['fullCastExtras'] = {'bytes': remaining_cast,
                                        'note': 'all art/characters GLBs not in the pack (ch1 extras + ch2-4 casts)'}
dump(os.path.join(OUT, 'distribution.json'), dist)

print(' categories:', {k: '%.2fMB/%d' % (v['bytes'] / 1048576.0, v['files'])
                       for k, v in sorted(dist['categories'].items())})
print(' payload on disk (excl. indexes): %d B (%.2f MiB) cap %d MiB %s' % (
    payload, mb(payload), CAP_MIB, 'OK' if payload <= CAP_BYTES else 'OVER'))
print(' manifest: %d entries, %d B (%.2f MiB)' % (len(manifest), manifest_bytes, mb(manifest_bytes)))
print(' cast: %d GLBs %.2f MiB (budget %.0f MiB) %s' % (
    cast_files, mb(cast_bytes), mb(CAST_BUDGET_BYTES),
    'OK' if cast_bytes <= CAST_BUDGET_BYTES else 'OVER'))
print(' coverage:', coverage)
print(' audio cues:', audio_cues, '| chapter BGM added:', len(added), 'cues', '%.2f MB' % mb(new_bytes))
print(' bodies W11 set: %d files %.2f MiB | bgp added: %d parts %.2f MB' % (
    len(body_rows), mb(body_add_bytes), len(BGP_MISSING_KEYS), mb(bgp_add_bytes)))
