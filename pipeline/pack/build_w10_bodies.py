# W10-PACK2: ship the missing quest-owner bodies into the ch1 pack.
#
# For every owner in runtime/town_npc_bodies.json: resolve the body GLB, group
# the still-missing ones by chapter (quests_all.json stage), then trim with
# glb_trim.py (keep the cbbm_* locomotion/action core, all textures/joints
# untouched) and append them to pack/ch1/characters/ + manifest.json +
# distribution.json. Additive for existing entries: no existing id/path/bytes
# changes. Inclusion order: ch4, ch3, ch2, ch1, knight (public 03-1) last, with
# a soft ~10 MiB add budget; whatever does not fit is deferred and reported.
#
# Run: .venv/bin/python -I pipeline/pack/build_w10_bodies.py
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_trim import read_glb, write_glb, trim_glb, joints_of  # noqa: E402

ART = 'pipeline/out/art'
RUNTIME = 'pipeline/out/data/runtime'
OUT = 'pipeline/out/pack/ch1'

CAP_BYTES = 46 * 1024 * 1024          # W10 engine manifest payload cap
CAST_BUDGET_BYTES = 24 * 1024 * 1024  # cast allowance inside the new cap
ADD_BUDGET = 10 * 1024 * 1024         # mission guide "add <= ~10 MB"
ADD_SOFT_SLACK = 256 * 1024           # allows the ch3 completion body (+0.12 MiB)
KNIGHT = 'gra/chara/monster/m012/e003/e003'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def dump(path, obj):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write('\n')


def mb(n):
    return n / (1024.0 * 1024.0)


def texture_sig(doc):
    sig = set()
    for img in doc.get('images') or []:
        bv = img.get('bufferView')
        length = doc['bufferViews'][bv]['byteLength'] if bv is not None else None
        sig.add((length, img.get('mimeType'), img.get('uri')))
    return sig


owners = load(os.path.join(RUNTIME, 'town_npc_bodies.json'))['owners']
catalog = load(os.path.join(ART, 'characters/catalog.json'))
catalog_glbs = {c['glb']: c for c in catalog['characters']}
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
manifest = load(os.path.join(OUT, 'manifest.json'))
dist = load(os.path.join(OUT, 'distribution.json'))

owner_stages = {}
for q in quests:
    oid = q.get('owner') or 0
    if oid:
        owner_stages.setdefault(oid, set()).add(q.get('stage'))

shipped = {e['path'] for e in manifest if e.get('kind') == 'model'}
existing_ids = {e['id'] for e in manifest}

# ---- plan -----------------------------------------------------------------
bodies = {}
for o in owners:
    body = o['bodyPath']
    chs = sorted(c for c in owner_stages.get(o['ownerId'], {0}) if c)
    rec = bodies.setdefault(body, {'owners': [], 'chapters': []})
    rec['owners'].append({'ownerId': o['ownerId'], 'name': o['name'],
                          'chapter': chs[-1] if chs else 0})
    rec['chapters'].extend(chs)
for body, rec in bodies.items():
    rec['chapters'] = sorted(set(rec['chapters']))
    rec['chapter'] = max(rec['chapters']) if rec['chapters'] else 0

plan = []
for body, rec in bodies.items():
    path = 'characters/' + body + '.glb'
    if path in shipped:
        continue
    src = os.path.join(ART, 'characters', body + '.glb')
    plan.append({'body': body, 'chapter': rec['chapter'],
                 'chapters': rec['chapters'], 'owners': rec['owners'],
                 'src': src, 'bytesIn': os.path.getsize(src), 'knight': False})
src = os.path.join(ART, 'characters', KNIGHT + '.glb')
plan.append({'body': KNIGHT, 'chapter': 0, 'chapters': [],
             'owners': [{'ownerId': 'pub03_1', 'name': 'しにがみのきし',
                         'chapter': 1}],
             'src': src, 'bytesIn': os.path.getsize(src), 'knight': True})

# priority: ch4 -> ch3 -> ch2 -> ch1 -> knight, then path
plan.sort(key=lambda p: (0 if p['knight'] else -p['chapter'], p['body']))

print('== owner bodies plan (%d rows, %d distinct bodies) ==' % (len(owners), len(bodies)))
for p in plan:
    print(' ch%-4s %-42s %8d %s' % (
        'knight' if p['knight'] else p['chapter'], p['body'], p['bytesIn'],
        '/'.join('%s.%s' % (o['ownerId'], o['name']) for o in p['owners'])))

# ---- trim + budget ---------------------------------------------------------
# Idempotence: owner bodies added by a previous run are already in the manifest
# (meta.ownerIds marks them) and count against the same add budget.
prior = [e for e in manifest
         if e.get('kind') == 'model' and (e.get('meta') or {}).get('ownerIds')]
selected, deferred = [], []
added = sum(e['bytes'] for e in prior)
for p in plan:
    doc, binc = read_glb(p['src'])
    new_doc, new_bin, rep = trim_glb(doc, binc)
    blob = write_glb(new_doc, new_bin)
    out_size = len(blob)
    if added + out_size > ADD_BUDGET + ADD_SOFT_SLACK:
        deferred.append({'body': p['body'], 'chapter': p['chapter'],
                         'owners': p['owners'], 'bytesIn': p['bytesIn'],
                         'trimmedBytes': out_size,
                         'why': 'add budget %s' % ('%.2f MiB limit' % mb(
                             ADD_BUDGET + ADD_SOFT_SLACK))})
        print(' DEFER ch%-4s %-42s trimmed=%8d (budget)' % (
            'knight' if p['knight'] else p['chapter'], p['body'], out_size))
        continue
    dst_rel = 'characters/' + p['body'] + '.glb'
    dst = os.path.join(OUT, dst_rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, 'wb') as f:
        f.write(blob)
    # ---- verification: joints + textures unchanged, clips reduced ----
    vdoc, _vbin = read_glb(dst)
    assert joints_of(vdoc) == joints_of(doc), 'joint count changed: %s' % p['body']
    assert [s.get('joints') for s in vdoc.get('skins') or []] == \
           [s.get('joints') for s in doc.get('skins') or []], 'skin joints changed: %s' % p['body']
    assert texture_sig(vdoc) == texture_sig(doc), 'textures changed: %s' % p['body']
    before = [a.get('name') for a in doc.get('animations') or []]
    after = [a.get('name') for a in vdoc.get('animations') or []]
    assert set(after) <= set(before), 'clip set changed: %s' % p['body']
    assert len(after) < len(before) or not before, 'clips not reduced: %s' % p['body']
    assert len(vdoc.get('meshes') or []) == len(doc.get('meshes') or []), \
        'mesh count changed: %s' % p['body']
    p['bytesOut'] = out_size
    p['report'] = rep
    p['clipsIn'] = before
    p['clipsOut'] = after
    p['dst'] = dst_rel
    p['joints'] = joints_of(vdoc)
    added += out_size
    selected.append(p)
    print(' ADD   ch%-4s %-42s %8d -> %8d clips %d->%d joints=%d' % (
        'knight' if p['knight'] else p['chapter'], p['body'], p['bytesIn'],
        out_size, len(before), len(after), p['joints']))

print('added: %d files, %d bytes (%.2f MiB)' % (len(selected), added, mb(added)))

# ---- manifest (append + resort by (kind,id)) -------------------------------
def role_of(p):
    if p['knight']:
        return "pub03_1 knight しにがみのきし (W9 skip)"
    names = '/'.join("quest-owner %s '%s'" % (o['ownerId'], o['name'])
                     for o in p['owners'])
    return '%s (ch%s)' % (names, '/'.join(str(c) for c in p['chapters']))


for p in selected:
    if p['knight']:
        engine_id = 'character:monster_m012_e003'
    else:
        family, model = p['body'].split('/')[-3:-1]
        engine_id = 'character:npc_%s_%s' % (family, model)
    assert engine_id not in existing_ids, 'id collision: %s' % engine_id
    existing_ids.add(engine_id)
    manifest.append({
        'id': engine_id,
        'kind': 'model',
        'path': p['dst'],
        'bytes': p['bytesOut'],
        'source': 'pipeline/out/art/characters/' + p['body'] + '.glb',
        'meta': {
            'chapter': min(p['chapters']) if p['chapters'] else 1,
            'priority': 'cast',
            'role': role_of(p),
            'joints': p['joints'],
            'clips': p['clipsOut'],
            'trimmedFrom': p['bytesIn'],
            'clipRule': 'cbbm_* locomotion/action core (spec/pack.md)',
            'ownerIds': [o['ownerId'] for o in p['owners']],
            'ownerChapters': p['chapters'],
        },
    })
manifest.sort(key=lambda e: (e['kind'], e['id']))
# chapter metadata = first chapter that needs the body (shared bodies such as
# c003/e301 are also ch4 assets but ch1 ロロンド 10003 needs them first).
for e in manifest:
    chapters = (e.get('meta') or {}).get('ownerChapters')
    if chapters:
        e['meta']['chapter'] = min(chapters)
dump(os.path.join(OUT, 'manifest.json'), manifest)
manifest_bytes = sum(e['bytes'] for e in manifest)

# ---- distribution (existing keys kept, totals refreshed, W10 block appended)
cast_bytes = sum(e['bytes'] for e in manifest if e['kind'] == 'model')
cast_files = sum(1 for e in manifest if e['kind'] == 'model')
payload = 0
cat_files = {}
for dp, _dirs, files in os.walk(OUT):
    for f in files:
        full = os.path.join(dp, f)
        if os.path.dirname(full) == OUT and f in ('manifest.json', 'distribution.json'):
            continue
        size = os.path.getsize(full)
        rel = os.path.relpath(full, OUT).split(os.sep)[0]
        payload += size
        cat_files[rel] = cat_files.get(rel, 0) + 1
cat_map = {'characters': 'cast', 'audio': 'audio', 'world': 'levels',
           'tables': 'tables', 'blocks': 'atlas', 'ui': 'ui', 'icons': 'icons'}
cat_bytes = {}
for name in cat_files:
    total = 0
    for dp, _dirs, files in os.walk(os.path.join(OUT, name)):
        total += sum(os.path.getsize(os.path.join(dp, f)) for f in files)
    cat_bytes[cat_map.get(name, name)] = total
files_by_key = {
    'cast': sum(1 for e in manifest if e['kind'] == 'model'),
    'levels': sum(1 for e in manifest if e['kind'] == 'world'),
    'audio': cat_files.get('audio', 0),
    'tables': cat_files.get('tables', 0),
    'atlas': cat_files.get('blocks', 0),
    'ui': cat_files.get('ui', 0),
    'icons': cat_files.get('icons', 0),
}
for key in dist.get('categories', {}):
    dist['categories'][key] = {'bytes': cat_bytes.get(key, 0),
                               'files': files_by_key.get(key, 0)}
dist['capBytes'] = CAP_BYTES
dist['totalBytes'] = payload
dist['manifestBytes'] = manifest_bytes
dist['withinCap'] = payload <= CAP_BYTES
dist['castBudgetBytes'] = CAST_BUDGET_BYTES
dist['castBytes'] = cast_bytes
for p in selected:
    engine_id = ('character:monster_m012_e003' if p['knight'] else
                 'character:npc_%s_%s' % tuple(p['body'].split('/')[-3:-1]))
    dist['cast'].append({
        'body': p['body'], 'engineId': engine_id, 'reason': role_of(p),
        'bytesIn': p['bytesIn'], 'bytesOut': p['bytesOut'], 'joints': p['joints'],
        'clipsIn': p['clipsIn'], 'clipsOut': p['clipsOut'],
        'dropped': [n for n in p['clipsIn'] if n not in p['clipsOut']],
    })
dist['counts']['manifestEntries'] = len(manifest)
# per-owner coverage after this pass
body_path = {o['ownerId']: o['bodyPath'] for o in owners}
body_path['pub03_1'] = KNIGHT
shipped_paths = {e['path'] for e in manifest if e['kind'] == 'model'}
cover = {}
rows = []
for o in owners:
    ch = max(c for c in owner_stages.get(o['ownerId'], {0}) if c)
    ok = 'characters/' + o['bodyPath'] + '.glb' in shipped_paths
    cover.setdefault('ch%d' % ch, [0, 0])[1] += 1
    if ok:
        cover['ch%d' % ch][0] += 1
    rows.append({'owner': o['ownerId'], 'name': o['name'], 'chapter': ch,
                 'body': o['bodyPath'], 'shipped': ok})
w10_models = [e for e in manifest
              if e.get('kind') == 'model' and (e.get('meta') or {}).get('ownerIds')]
cast_by_id = {c['engineId']: c for c in dist['cast']}
w10_assets = []
for e in w10_models:
    c = cast_by_id.get(e['id'], {})
    w10_assets.append({
        'engineId': e['id'],
        'body': e['path'][len('characters/'):-len('.glb')],
        'chapter': e['meta'].get('chapter'),
        'owners': e['meta'].get('ownerIds'),
        'bytesIn': e['meta'].get('trimmedFrom'),
        'bytesOut': e['bytes'],
        'clipsIn': len(c.get('clipsIn') or []),
        'clipsOut': len(c.get('clipsOut') or e['meta'].get('clips') or []),
        'joints': e['meta'].get('joints'),
    })
dist['ownerBodiesW10'] = {
    'note': 'W10-PACK2 owner-body pass: every town_npc_bodies.owners[] row is '
            'verified against pack/ch1/characters/**. Additive: pre-existing '
            'manifest ids/paths/bytes are untouched.',
    'addedFiles': len(w10_models),
    'addedBytes': sum(e['bytes'] for e in w10_models),
    'addBudgetBytes': ADD_BUDGET,
    'addSoftSlackBytes': ADD_SOFT_SLACK,
    'castBudgetBytes': CAST_BUDGET_BYTES,
    'assets': w10_assets,
    'deferred': deferred,
    'coverage': {k: {'covered': v[0], 'total': v[1]}
                 for k, v in sorted(cover.items())},
    'owners': rows,
}
dump(os.path.join(OUT, 'distribution.json'), dist)

print('== distribution ==')
print('categories:', {k: '%.2fMB/%d' % (v['bytes'] / 1048576.0, v['files'])
                      for k, v in sorted(dist['categories'].items())})
print('payload on disk (excl. indexes): %d bytes (%.2f MiB) cap %.0f MiB %s' % (
    payload, mb(payload), mb(CAP_BYTES), 'OK' if payload <= CAP_BYTES else 'OVER'))
print('manifest entries: %d, bytes: %d (%.2f MiB)' % (len(manifest), manifest_bytes, mb(manifest_bytes)))
print('cast: %d files %.2f MiB (budget %.0f MiB) %s' % (
    cast_files, mb(cast_bytes), mb(CAST_BUDGET_BYTES),
    'OK' if cast_bytes <= CAST_BUDGET_BYTES else 'OVER'))
print('coverage:', dist['ownerBodiesW10']['coverage'])
print('deferred:', [(d['body'], d['trimmedBytes']) for d in deferred])
