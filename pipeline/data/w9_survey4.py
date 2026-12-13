# W9 survey #4: scene text for odd type-1 quests — what does the player actually get asked?
# Run: .venv/bin/python -I pipeline/data/w9_survey4.py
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

scenes = {}
for st, name in ((1, 'EventScene1Asset'), (2, 'EventScene2Asset'), (3, 'EventScene3Asset'), (4, 'EventScene4Asset')):
    scenes[st] = {r['_SelfId']: r for r in gop(name + '.json')}

rooms = {r['_key']: r for r in jsonl('room.jsonl')}

for q in jsonl('quest.jsonl'):
    if q['_key'] not in (20, 45, 55, 113, 114, 122, 133, 135, 152, 193, 10, 57):
        continue
    st = q['_Stage']
    begin = scenes[st].get(q['_BeginScene'], {})
    text = (begin.get('_Text') or '').replace('<key>', ' ').replace('<br>', ' ')[:150]
    a = q['_CompleteArgs'][0]
    room = rooms.get(a, {})
    print('q%-3d st%d type%s arg=%-4d room=%r(%s)' % (
        q['_key'], st, q['_QuestType'], a, room.get('_jlabel'), (room.get('name') or {}).get('ja')))
    print('   label:', q.get('_jlabel'))
    print('   scene:', text)
