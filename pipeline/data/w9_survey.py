# W9-PREP survey: quest condition shapes, scene tables, diorama levels per stage.
# Run: .venv/bin/python -I pipeline/data/w9_survey.py
import json, os, collections

BASE = 'pipeline/out/data'
GOP = os.path.join(BASE, 'gop')
JOINED = os.path.join(BASE, 'joined')
WORLD = 'pipeline/out/world'

def gop(name):
    with open(os.path.join(GOP, name)) as f:
        root = json.load(f)
    return root.get('assetList', root if isinstance(root, list) else [])

def jsonl(name):
    with open(os.path.join(JOINED, name)) as f:
        return [json.loads(line) for line in f]

quests = jsonl('quest.jsonl')
print('== quest _CompleteArgs by type ==')
by_type = collections.defaultdict(list)
for q in quests:
    if q['_key'] <= 0:
        continue
    by_type[q['_QuestType']].append(q)
for t in sorted(by_type):
    qs = by_type[t]
    sample = [(q['_key'], q['_CompleteArgs'], q.get('_ConditionItems'), q.get('_jlabel', '')[:18]) for q in qs[:4]]
    print(' type %2d n=%2d %s' % (t, len(qs), sample))

print('== quest owners per stage ==')
for st in (1, 2, 3, 4):
    qs = [q for q in quests if q['_Stage'] == st and q['_key'] > 0]
    owners = collections.Counter(q['_Owner'] for q in qs)
    print(' stage', st, 'n=', len(qs), 'owners:', dict(owners))

print('== scene table sizes ==')
for name in ('EventScene1Asset', 'EventScene2Asset', 'EventScene3Asset', 'EventScene4Asset', 'EventSceneFreeAsset',
             'EventScene1AssetEN', 'EventScene2AssetEN', 'EventScene3AssetEN', 'EventScene4AssetEN', 'EventSceneFreeAssetEN'):
    rows = gop(name + '.json')
    ids = [r['_SelfId'] for r in rows]
    print(' ', name, len(rows), 'id range', (min(ids), max(ids)) if ids else None)

print('== scene id resolution per stage (quest begin scenes) ==')
scenes = {}
for st, name in ((1, 'EventScene1Asset'), (2, 'EventScene2Asset'), (3, 'EventScene3Asset'), (4, 'EventScene4Asset'), (5, 'EventSceneFreeAsset')):
    scenes[st] = {r['_SelfId']: r for r in gop(name + '.json')}
for st in (1, 2, 3, 4):
    qs = [q for q in quests if q['_Stage'] == st and q['_key'] > 0]
    table = scenes[st]
    for field in ('_BeginScene', '_ProgressScene', '_CompleteScene'):
        miss = [q['_key'] for q in qs if q.get(field) and q[field] not in table]
        nonempty = sum(1 for q in qs if q.get(field))
        print('  stage', st, field, 'referenced', nonempty, 'unresolved', len(miss), miss[:5])

print('== diorama levels per stage ==')
dios = gop('DioramaAsset.json')
res = {r['_key']: r for r in gop('DioramaResourceAsset.json')}
have = {n for n in os.listdir(WORLD) if n.endswith('.blocks.bin')}
for st in (1, 2, 3, 4, 5):
    rows = [d for d in dios if d.get('_Stage') == st]
    levels = []
    missing = []
    for d in rows:
        r = res.get(d.get('_Resource'))
        fn = r.get('_FileName') if r else ''
        if not fn:
            continue
        if fn + '.blocks.bin' in have:
            levels.append(fn)
        else:
            missing.append(fn)
    uniq = sorted(set(levels))
    print(' stage', st, 'dioramas', len(rows), 'levels on disk', len(uniq), 'missing', len(set(missing)), sorted(set(missing))[:6])

print('== town_npc owners ==')
tnpcs = jsonl('town_npc.jsonl')
for r in tnpcs[:4]:
    print(' ', {k: r.get(k) for k in ('_key', '_jlabel', 'name')})
print(' total town npc rows', len(tnpcs))

print('== blueprint rows ==')
bps = jsonl('blueprint.jsonl')
print(' n=', len(bps), 'sample keys', sorted(bps[0].keys()) if bps else None)
print(' stage flag columns:', [k for k in (bps[0].keys() if bps else []) if 'tage' in k])
