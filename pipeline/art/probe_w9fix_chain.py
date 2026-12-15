# W9-FIX1 chain probe. Run: .venv/bin/python -I pipeline/art/probe_w9fix_chain.py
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


actor_names = gop('ActorNameAsset')
print('== ActorNameAsset == rows', len(actor_names), 'key range', min(actor_names), '-', max(actor_names))
a0 = next(iter(actor_names.values()))
print(' row keys:', sorted(a0.keys()))
for nid in (239, 240, 28, 30, 201):
    r = actor_names.get(nid)
    print('  ActorName %s -> %s' % (nid, {k: r.get(k) for k in r if k not in ('_JLabel',)} if r else None))

dios = gop('DioramaActorAsset')
models = gop('CharacterModelAsset')
print()
print('== DioramaActorAsset scan for _Name in {239,240} ==')
hits = []
for aid, a in sorted(dios.items()):
    if a.get('_Name') in (239, 240):
        hits.append((aid, a.get('_jlabel'), a.get('_Name'), a.get('_BodyModel'),
                     a.get('_HairModel'), a.get('_FaceModel')))
print(' hits:', hits)
print(' actors with _Name 0..5 sample fields:')
for aid in (237, 238, 239, 240, 241, 242, 255, 256, 260, 261):
    a = dios.get(aid)
    if a:
        print('  actor %d label=%r name=%s body=%s hair=%s face=%s' % (
            aid, a.get('_jlabel'), a.get('_Name'), a.get('_BodyModel'),
            a.get('_HairModel'), a.get('_FaceModel')))

town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
print()
print('== TownNpc 10041/10045 full model fields ==')
for oid in (10041, 10045, 10040):
    t = town.get(oid, {})
    print(' ', oid, {k: t.get(k) for k in t if 'odel' in k or k in ('_jlabel', '_ActorName', '_Sex', '_Name')})

print()
print('== model rows for body paths ==')
for mid, m in sorted(models.items()):
    p = m.get('_Path') or ''
    if any(w in p for w in ('e998', 'e203', 'e204', 'e302', 'e010')):
        print('  model %d _Path=%r label=%r' % (mid, p, m.get('_jlabel')))

print()
print('== catalog coverage of e998 / e203 ==')
cat = load(os.path.join(ART, 'characters/catalog.json'))
paths = {r['glb'] for r in cat['characters']}
for w in ('e998', 'c004/e203', 'c003/e204'):
    hits = [p for p in paths if w in p]
    print('  %s -> %s' % (w, hits or 'ABSENT from catalog'))
print('  catalog glbs:', len(paths))
