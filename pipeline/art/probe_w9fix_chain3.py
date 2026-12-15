# W9-FIX1 chain probe 3: correct owner->actor->model mapping + prefab evidence.
# Run: .venv/bin/python -I pipeline/art/probe_w9fix_chain3.py
import json
import os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
ART = 'pipeline/out/art'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
models = gop('CharacterModelAsset')
dios = gop('DioramaActorAsset')
names = gop('ActorNameAsset')
quests = load('pipeline/out/data/runtime/quests_all.json')['quests']

cat = load(os.path.join(ART, 'characters/catalog.json'))
catalog_paths = {r['glb']: r for r in cat['characters']}

print('== ch4 quest owners via CORRECT chain: TownNpc._Name -> DioramaActorAsset._Name ==')
ch4_owners = sorted({q['owner'] for q in quests if q['stage'] == 4 and q['owner']})
rows_out = []
for oid in ch4_owners:
    t = town[oid]
    tname = t.get('_Name')
    # actor rows whose _Name == TownNpc._Name AND hair/face match
    cands = [(aid, a) for aid, a in sorted(dios.items())
             if a.get('_Name') == tname and tname != 0]
    exact = [(aid, a) for aid, a in cands
             if a.get('_HairModel') == t.get('_HairModel')
             and a.get('_FaceModel') == t.get('_FaceModel')]
    picked = exact[0] if exact else (cands[0] if cands else None)
    aname = names.get(t.get('_ActorName') or -1, {})
    print(' owner %s %-8r _ActorName=%s(ActorName=%r) _Name=%s hair=%s face=%s' % (
        oid, t.get('_jlabel'), t.get('_ActorName'), aname.get('_jlabel'),
        tname, t.get('_HairModel'), t.get('_FaceModel')))
    if picked:
        aid, a = picked
        mid = a.get('_BodyModel')
        m = models.get(mid, {})
        p = m.get('_Path')
        glb = 'art/characters/%s.glb' % p if p else None
        in_cat = glb in catalog_paths if glb else False
        on_disk = os.path.exists(os.path.join('pipeline/out', glb)) if glb else False
        print('   -> actor %d %r name=%s body=%s hair=%s face=%s' % (
            aid, a.get('_jlabel'), a.get('_Name'), mid, a.get('_HairModel'), a.get('_FaceModel')))
        print('      model %d %r -> %s | glb %s cat=%s disk=%s' % (
            mid, m.get('_jlabel'), p, glb, in_cat, on_disk))
        rows_out.append((oid, aid, mid, p, in_cat, on_disk, exact != []))
    else:
        print('   -> NO actor row with _Name=%s' % tname)
        rows_out.append((oid, None, None, None, False, False, False))

print()
print('== all model labels 100-140 (story bodies) ==')
for mid in range(100, 141):
    m = models.get(mid)
    if m:
        glb = 'art/characters/%s.glb' % m.get('_Path')
        print('  %3d %-28r %s cat=%s' % (mid, m.get('_jlabel'), m.get('_Path'), glb in catalog_paths))

print()
print('== bundle manifest prefab evidence ==')
man = load(os.path.join(ART, 'manifest.json'))
want = ('e998', 'e303', 'e203', 'e104', 'e302')
for e in man.get('entries', []):
    src = e.get('source') or {}
    cont = src.get('container') or ''
    pth = e.get('path', '')
    if e.get('kind') == 'character' and any(w in cont or w in pth for w in want):
        print('  %s' % json.dumps({'id': e['id'], 'path': pth,
                                   'bundle': src.get('bundle'), 'container': cont,
                                   'bytes': e.get('bytes')}, ensure_ascii=False))
print(' manifest character entries:', sum(1 for e in man.get('entries', []) if e.get('kind') == 'character'))
