# W9 survey #2: resolve type-1/type-9 quest args as room vs diorama ids.
# Run: .venv/bin/python -I pipeline/data/w9_survey2.py
import json, os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'

def gop(name):
    with open(os.path.join(GOP, name)) as f:
        root = json.load(f)
    return root.get('assetList', root if isinstance(root, list) else [])

def jsonl(name):
    with open(os.path.join(JOINED, name)) as f:
        return [json.loads(line) for line in f]

rooms = {r['_key']: r for r in jsonl('room.jsonl')}
dios = {r['_key']: r for r in gop('DioramaAsset.json')}
quests = jsonl('quest.jsonl')

print('room row count', len(rooms), 'max key', max(rooms))
print('diorama row count', len(dios), 'max key', max(dios))

print('== type 1 args: room? diorama? ==')
for q in quests:
    if q['_QuestType'] == 1 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        room = rooms.get(a)
        dio = dios.get(a)
        print(' q%-3d arg=%-5d room=%-14r dio=%r' % (
            q['_key'], a,
            (room.get('_jlabel') if room else None),
            (dio.get('_jlabel') if dio else None)))

print('== type 9 args: room? diorama? ==')
for q in quests:
    if q['_QuestType'] == 9 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        room = rooms.get(a)
        dio = dios.get(a)
        print(' q%-3d arg=%-5d room=%-14r dio=%r' % (
            q['_key'], a,
            (room.get('_jlabel') if room else None),
            (dio.get('_jlabel') if dio else None)))

print('== type 7 args ==')
for q in quests:
    if q['_QuestType'] == 7 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        room = rooms.get(a)
        print(' q%-3d arg=%-5d room=%r' % (q['_key'], a, room.get('_jlabel') if room else None))

print('== type 5 args: item or recipe? ==')
items = {r['_key']: r for r in jsonl('item.jsonl')}
recipes = {r['_key']: r for r in jsonl('craft_recipe.jsonl')}
for q in quests:
    if q['_QuestType'] == 5 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        it = items.get(a)
        rc = recipes.get(a)
        print(' q%-3d arg=%-5d item=%-16r recipe=%r' % (
            q['_key'], a,
            (it.get('_jlabel') if it else None),
            (rc.get('_jlabel') if rc else None)))

print('== type 4 args: item check ==')
for q in quests:
    if q['_QuestType'] == 4 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        it = items.get(a)
        print(' q%-3d arg=%-5d item=%r' % (q['_key'], a, it.get('_jlabel') if it else None))

print('== type 13 args: recipe check ==')
for q in quests:
    if q['_QuestType'] == 13 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        rc = recipes.get(a)
        print(' q%-3d arg=%-5d recipe=%r' % (q['_key'], a, rc.get('_jlabel') if rc else None))
