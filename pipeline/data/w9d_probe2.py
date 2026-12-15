# W9-DIALOGUE probe 2: owner placement locations + real-line actors per chapter.
# Run: .venv/bin/python -I pipeline/data/w9d_probe2.py
import json
import os
import collections

RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


dialogue = load(os.path.join(RUNTIME, 'actor_dialogue.json'))
content = load(os.path.join(RUNTIME, 'content_index.json'))

print('== real-line (townnpctalk) actors ==')
for r in dialogue['actors']:
    if r['kind'] in ('townnpctalk', 'quest_begin'):
        print(' actor %-3s %-12r owner=%s chapters=%s lines=%d first=%r' % (
            r['actorId'], r['label'], r.get('owner'), r.get('chapters'), len(r['lines']),
            (r['lines'][0].get('ja') or '')[:40]))

print()
print('== where are owner actors placed? ==')
owners = {}
for r in dialogue['actors']:
    if r.get('owner'):
        owners.setdefault(r['owner']['townNpc'], []).append(r['actorId'])
for oid, aids in sorted(owners.items()):
    rows = [r for r in dialogue['actors'] if r['actorId'] in aids]
    for r in rows:
        print(' owner %s %-8r actor %-3s %-20r levels=%s' % (
            oid, r.get('name'), r['actorId'], r['label'],
            sorted(r['placements'])[:4]))

print()
print('== ch1 unplaced owners (10003/10007/10008) — any actor at all? ==')
for oid in (10003, 10007, 10008, 10005):
    hit = [r for r in dialogue['actors'] if r.get('owner', {}).get('townNpc') == oid]
    print(' owner %s -> %s' % (oid, [(r['actorId'], r['label']) for r in hit] or 'NOT PLACED in any scanned level'))

print()
print('== tutorial level actors and their kind ==')
h = load(os.path.join(WORLD, 'stage01_01_tutorial01.header.json'))
by = {r['actorId']: r for r in dialogue['actors']}
for npc in h.get('npcs', []):
    r = by.get(npc.get('npcId'), {})
    print('  npc %s %-12r kind=%s line=%r' % (
        npc.get('npcId'), r.get('label'), r.get('kind'), (r.get('lines') or [{}])[0].get('ja')))
