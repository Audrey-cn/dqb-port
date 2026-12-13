# W9-PREP2 detail probe (read-only). Run: .venv/bin/python -I pipeline/data/audit_details.py
import json
import os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
WORLD = 'pipeline/out/world'
RUNTIME = 'pipeline/out/data/runtime'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


stations = gop('CraftStationAsset')
dios = gop('DioramaAsset')
town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
actors = gop('DioramaActorAsset')

print('== station 100 ==')
s = stations.get(100, {})
print({k: s.get(k) for k in ('_key', '_jlabel', '_ItemId', '_RecipeId')})
print(' all station ids:', sorted(stations)[:5], '...', sorted(stations)[-5:], 'n=', len(stations))

print('== dioramas 227/256/290 ==')
for did in (227, 256, 290):
    d = dios.get(did, {})
    print(' ', did, 'label=%r stage=%s levelArea=%s biome=%s contents=%s fixed=%s resource=%s' % (
        d.get('_jlabel'), d.get('_Stage'), d.get('_LevelArea'), d.get('_Biome'),
        d.get('_DioramaContents'), d.get('Fixed'), d.get('_Resource')))

print('== ch4 owners 10041/10045 ==')
for oid in (10041, 10045):
    t = town.get(oid, {})
    print(' ', oid, 'name=%r label=%r actorName=%s' % (
        (t.get('name') or {}).get('ja'), t.get('_jlabel'), t.get('_ActorName')))
    # any actor row with this label?
    name = (t.get('name') or {}).get('ja')
    hits = [aid for aid, a in actors.items() if (a.get('_jlabel') or '') == name]
    print('    actor label hits:', hits)

print('== ch4 owner list + quest counts ==')
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
import collections
c = collections.Counter(q['owner'] for q in quests if q['stage'] == 4 and q['owner'])
for oid, n in sorted(c.items()):
    t = town.get(oid, {})
    print('  owner %s %-10r quests=%d' % (oid, (t.get('name') or {}).get('ja'), n))

print('== stage-2 no-resource dioramas vs their contents labels ==')
dc1 = gop('DioramaContentsStage1Asset')
dc2 = gop('DioramaContentsStage2Asset')
for did in (227, 256, 290):
    d = dios.get(did, {})
    cid = d.get('_DioramaContents') or 0
    row = dc2.get(cid) or dc1.get(cid)
    print('  dio', did, 'contents', cid, '->', (row or {}).get('_jlabel'))
