# W9-PREP2 detail probe 2. Run: .venv/bin/python -I pipeline/data/audit_details2.py
import json
import os

GOP = 'pipeline/out/data/gop'
RUNTIME = 'pipeline/out/data/runtime'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


actors = gop('DioramaActorAsset')
print('actor key range:', min(actors), '-', max(actors), 'n=', len(actors))
for aid in (239, 240):
    a = actors.get(aid)
    print(' actor', aid, '->', None if a is None else {k: a.get(k) for k in ('_jlabel', '_BodyModel', '_Name')})

quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
refs = []
for q in quests:
    for d in q['markers']['dioramas']:
        if d in (227, 256, 290):
            refs.append((q['id'], q['stage'], d))
print('quest marker refs to dioramas 227/256/290:', refs)
# also check whether any quest completeArgs target them (type 9 diorama ids)
refs2 = [(q['id'], q['condition']['target']) for q in quests
         if q['condition'].get('targetTable') == 'DioramaAsset'
         and q['condition']['target'] in (227, 256, 290)]
print('quest condition refs (type 9):', refs2)

# ch4 owner bodies via _ActorName as actor key
town = {r['_key']: r for r in (json.loads(l) for l in open('pipeline/out/data/joined/town_npc.jsonl'))}
models = gop('CharacterModelAsset')
for oid in (10041, 10045):
    an = (town.get(oid) or {}).get('_ActorName')
    print('owner', oid, '_ActorName', an, type(an).__name__,
          'actor-row?', an in actors if isinstance(an, int) else 'n/a')
