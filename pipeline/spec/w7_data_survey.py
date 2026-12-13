# W7-PREP data survey: stage/quest/tutorial/diorama/level-area relations.
# Run: .venv/bin/python -I pipeline/spec/w7_data_survey.py
import json, collections, os

BASE = 'pipeline/out/data'
GOP = os.path.join(BASE, 'gop')
JOINED = os.path.join(BASE, 'joined')

def load_gop(name):
    with open(os.path.join(GOP, name)) as f:
        root = json.load(f)
    return root.get('assetList', root if isinstance(root, list) else [])

def brief(rows, keys, limit=12):
    for r in rows[:limit]:
        print('   ', {k: r.get(k) for k in keys})

print('== stage.jsonl ==')
stages = [json.loads(l) for l in open(os.path.join(JOINED, 'stage.jsonl'))]
for r in stages:
    print(' stage', r['_SelfId'], r.get('_jlabel'), 'biome=', r['_BiomeMap'],
          'startDio=', r['_StartDiorama'], 'town=', r['_Town'],
          'waveDio=', r.get('_WaveDiorama'), 'waveCenter=', r.get('_WaveCenter'),
          'startEvent=', r.get('_StageStartEvent'), 'result=', r.get('_StageResult'),
          'buddyMax=', r.get('_BuddyMax'),
          'pops=', r.get('_PopLevels'), 'bossXZ=', list(zip(r.get('_BossXs', []), r.get('_BossZs', [])))[:6])

print('== quest.jsonl: scene/condition fields ==')
quests = [json.loads(l) for l in open(os.path.join(JOINED, 'quest.jsonl'))]
q0 = quests[0]
print(' keys:', sorted(q0.keys()))
by_stage = collections.defaultdict(list)
for q in quests:
    by_stage[q.get('_Stage')].append(q['_SelfId'])
print(' ids per stage:', {k: (len(v), v[:6]) for k, v in sorted(by_stage.items())})
cond = [q for q in quests if q.get('_ConditionQuests') and any(q['_ConditionQuests'])]
print(' quests with _ConditionQuests:', len(cond))
for q in cond[:5]:
    print('   q', q['_SelfId'], 'stage', q['_Stage'], 'type', q['_QuestType'],
          'condQ', [c for c in q['_ConditionQuests'] if c],
          'begin', q.get('_BeginScene'), 'prog', q.get('_ProgressScene'), 'comp', q.get('_CompleteScene'),
          'townLv', q.get('_ConditionTownLv'), 'manual', q.get('_IsManualStart'))
types = collections.Counter((q['_Stage'], q['_QuestType']) for q in quests)
print(' (stage,type) dist:', dict(sorted(types.items())))

for name, keys in [
    ('TutorialAsset.json', ['_SelfId', '_Text', '_Priority', '_BeginScene', '_Condition', '_ConditionArgs', '_Flag', '_Icon', '_Image', '_Title']),
    ('SaveFlagAsset.json', ['_SelfId', '_JLabel', '_jlabel', '_Text', '_FlagId', '_Index']),
    ('DioramaAsset.json', ['_SelfId', '_JLabel', '_jlabel', '_Biome', '_X', '_Z', '_DioramaType', '_Type', '_Contents', '_Size']),
    ('LevelAreaAsset.json', ['_SelfId', '_JLabel', '_jlabel', '_FreeCraftCreateStage', '_ColorR', '_ColorG', '_ColorB', '_StageLevelArea0', '_StageLevelArea1', '_StageLevelArea2', '_StageLevelArea3']),
    ('StageLevelAreaAsset.json', ['_SelfId', '_Resources', '_BiomeCave', '_Weather', '_MonsterPop', '_Name', '_Area', '_MapX', '_MapY', 'Map']),
]:
    try:
        rows = load_gop(name)
    except FileNotFoundError:
        print('== %s: MISSING ==' % name)
        continue
    print('== %s (%d rows) ==' % (name, len(rows)))
    if rows:
        print('   sample keys:', sorted(rows[0].keys()))
        brief(rows, keys)
