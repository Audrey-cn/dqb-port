# W7-PREP data survey #2: diorama/level-area/scene/tips/flag relations.
# Run: .venv/bin/python -I pipeline/spec/w7_data_survey2.py
import json, collections, os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'

def load_gop(name):
    with open(os.path.join(GOP, name)) as f:
        root = json.load(f)
    return root.get('assetList', root if isinstance(root, list) else [])

print('== DioramaAsset: stage/levelarea/biome mapping ==')
dios = load_gop('DioramaAsset.json')
print(' rows:', len(dios), 'keys:', sorted(dios[0].keys()))
c = collections.Counter((d.get('_Stage'), d.get('_LevelArea')) for d in dios)
for k in sorted(c, key=lambda t: (t[0] or 0, t[1] or 0)):
    print('   stage=%s levelArea=%s -> %d dioramas' % (k[0], k[1], c[k]))
bio = collections.Counter((d.get('_Stage'), d.get('_Biome')) for d in dios)
print(' (stage,biome):', dict(sorted(bio.items(), key=lambda t: (t[0][0] or 0, t[0][1] or 0))))
for d in dios[:3]:
    print('   sample:', {k: d.get(k) for k in ['_SelfId', '_jlabel', '_Stage', '_LevelArea', '_Biome', '_DioramaContents', '_Resource', '_NecessaryGrid', 'Fixed']})
# town/start dioramas
for want in (7, 38, 201, 401, 600, 801, 834, 601):
    row = next((d for d in dios if d['_SelfId'] == want), None)
    if row:
        print('   dio %d %r stage=%s levelArea=%s biome=%s contents=%s fixed=%s' % (
            want, row.get('_jlabel'), row.get('_Stage'), row.get('_LevelArea'),
            row.get('_Biome'), row.get('_DioramaContents'), row.get('Fixed')))

print('== LevelAreaAsset ==')
las = load_gop('LevelAreaAsset.json')
print(' rows:', len(las))
for r in las:
    print('   LA', r['_SelfId'], r.get('_jlabel'), 'freeCraftStage=', r.get('_FreeCraftCreateStage'),
          'color=', r.get('Color'), 'stageLevelAreas=', r.get('_StageLevelAreas'))

print('== StageLevelAreaAsset (first 8 + area dist) ==')
slas = load_gop('StageLevelAreaAsset.json')
print(' rows:', len(slas), 'area dist:', collections.Counter(s.get('_Area') for s in slas))
for r in slas[:8]:
    print('   SLA', r['_SelfId'], 'area=', r.get('_Area'), 'res=', r.get('_Resources'),
          'cave=', r.get('_BiomeCave'), 'weather=', r.get('_Weather'), 'pop=', r.get('_MonsterPop'),
          'name=', r.get('_Name'), 'map=', r.get('Map'))

print('== TipsAsset ==')
tips = load_gop('TipsAsset.json')
print(' rows:', len(tips), 'keys:', sorted(tips[0].keys()) if tips else '-')
for r in tips[:6]:
    print('   tip', {k: r.get(k) for k in list(sorted(r.keys()))[:12]})

print('== FlagLevelAsset ==')
fl = load_gop('FlagLevelAsset.json')
print(' rows:', len(fl), 'keys:', sorted(fl[0].keys()) if fl else '-')
for r in fl[:6]:
    print('   ', {k: r.get(k) for k in list(sorted(r.keys()))[:12]})

print('== EventScene1Asset ==')
es = load_gop('EventScene1Asset.json')
print(' rows:', len(es), 'keys:', sorted(es[0].keys()) if es else '-')
for r in es[:5]:
    print('   ', {k: r.get(k) for k in list(sorted(r.keys()))[:14]})

print('== quest scene id ranges per stage ==')
quests = [json.loads(l) for l in open(os.path.join(JOINED, 'quest.jsonl'))]
for st in (1, 2, 3, 4):
    qs = [q for q in quests if q['_Stage'] == st]
    ids = [q['_BeginScene'] for q in qs if q.get('_BeginScene')]
    print('   stage', st, 'beginScene min/max:', min(ids) if ids else None, max(ids) if ids else None, 'n=', len(ids))

print('== TutorialAsset ==')
tut = load_gop('TutorialAsset.json')
print(' rows:', len(tut))
for r in tut:
    print('   ', r)

print('== StageResultAsset / StageStartEventAsset ==')
for name in ('StageResultAsset.json', 'StageStartEventAsset.json', 'TownLevelAsset.json'):
    rows = load_gop(name)
    print(' ==', name, len(rows), 'rows; keys:', sorted(rows[0].keys()) if rows else '-')
    for r in rows[:4]:
        print('   ', {k: r.get(k) for k in list(sorted(r.keys()))[:14]})
