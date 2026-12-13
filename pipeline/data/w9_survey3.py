# W9 survey #3: verify room id/label alignment and odd type-1 cases.
# Run: .venv/bin/python -I pipeline/data/w9_survey3.py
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

raw_rooms = {r['_SelfId']: r for r in gop('RoomAsset.json')}
joined_rooms = {r['_key']: r for r in jsonl('room.jsonl')}
print('raw vs joined room rows', len(raw_rooms), len(joined_rooms))
for rid in (22, 23, 26, 34, 45):
    raw = raw_rooms.get(rid, {})
    j = joined_rooms.get(rid, {})
    print(' room', rid, 'raw._jlabel=%r joined._jlabel=%r name=%r' % (
        raw.get('_jlabel'), j.get('_jlabel'), j.get('name')))

print('== room labels containing 病室/調理/着替 ==')
for rid in sorted(raw_rooms):
    lbl = raw_rooms[rid].get('_jlabel') or ''
    if any(w in lbl for w in ('病室', '調理', '着替', '石の守り')):
        print(' ', rid, lbl)

print('== odd quest rows full ==')
for q in jsonl('quest.jsonl'):
    if q['_key'] in (20, 45, 55, 1, 26, 58):
        print(' q%d %r type=%s args=%s condQ=%s' % (
            q['_key'], q.get('_jlabel'), q['_QuestType'], q['_CompleteArgs'], q['_ConditionQuests']))

print('== type 1 via raw room names again ==')
for q in jsonl('quest.jsonl'):
    if q['_QuestType'] == 1 and q['_key'] > 0:
        a = q['_CompleteArgs'][0]
        print(' q%-3d %-28r -> room %-4d %r' % (q['_key'], q.get('_jlabel', ''), a,
                                                raw_rooms.get(a, {}).get('_jlabel')))
