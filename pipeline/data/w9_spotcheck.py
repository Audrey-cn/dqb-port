# Spot-check W9 runtime outputs (read-only sanity print).
# Run: .venv/bin/python -I pipeline/data/w9_spotcheck.py
import json

def load(p):
    with open(p, encoding='utf-8') as f:
        return json.load(f)

stages = load('pipeline/out/data/runtime/stages.json')
quests = load('pipeline/out/data/runtime/quests_all.json')
content = load('pipeline/out/data/runtime/content_index.json')

print('== stage 2 entry (trimmed) ==')
st2 = next(s for s in stages['stages'] if s['id'] == 2)
for k in ('id', 'name', 'hp', 'startItems', 'questCount', 'levelCount', 'missingLevels',
          'levelAreaIds', 'stageLevelAreaIds', 'startDiorama', 'townDiorama', 'biomeMap'):
    print(' ', k, '=', st2[k])
print('  dioramas[:2] =', st2['dioramas'][:2])
print('  sources keys =', sorted(st2['sources'].keys()))

print('== quest 1 (chapter 1 root) ==')
q1 = next(q for q in quests['quests'] if q['id'] == 1)
print(json.dumps({k: q1[k] for k in ('id', 'name', 'owner', 'ownerName', 'stage', 'type',
                                     'condition', 'rewards', 'prerequisites', 'markers')},
                 ensure_ascii=False, indent=1))
print('  scenes.begin.ja =', (q1['scenes']['begin'] or {}).get('ja', '')[:60])

print('== quest 58 (type 9 diorama note) ==')
q58 = next(q for q in quests['quests'] if q['id'] == 58)
print(' ', q58['condition'])

print('== onboarding roots ==')
for r in content['onboarding']['rootQuests']:
    print('  q%d %r gates=%s' % (r['id'], r['name'], r['gates']))
print(' unattributed sample:',
      [u['name'] for u in content['unattributedLevels'][:5]],
      '... total', len(content['unattributedLevels']))
print(' worldLevelCount', content['worldLevelCount'])
