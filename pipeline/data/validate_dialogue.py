# W9-DIALOGUE validation: per-chapter dialogue coverage + owner/body coverage.
# Run: .venv/bin/python -I pipeline/data/validate_dialogue.py
# Exits nonzero when any placed actor lacks a usable line or a JSON breaks.
import json
import os
import sys
import collections

RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'

errors = []


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


dialogue = load(os.path.join(RUNTIME, 'actor_dialogue.json'))
bodies = load(os.path.join(RUNTIME, 'town_npc_bodies.json'))
content = load(os.path.join(RUNTIME, 'content_index.json'))
by_actor = {r['actorId']: r for r in dialogue['actors']}

print('== structural ==')
if dialogue['counts']['actors'] != len(dialogue['actors']):
    errors.append('actor_dialogue counts.actors mismatch')
if not dialogue['actors']:
    errors.append('actor_dialogue empty')
print(' actor_dialogue entries: %d | kinds: %s' % (
    len(by_actor), dialogue['counts']['byKind']))
print(' town_npc_bodies owners: %d (resolved %d, standIn %d)' % (
    bodies['counts']['owners'], bodies['counts']['resolved'], bodies['counts']['standInOwners']))

# per-chapter placement census
SYNCED7 = ('stage01_01_refugees01', 'stage02_01_craftstation01', 'freecraft_02_house',
           'stage01_03_quest01', 'boss1_1', 'stage04_04_dragonlordcastle', 'pub03_1')
chapter_actors = {}
for ch in ('1', '2', '3', '4', '5'):
    ids = set()
    for lv in content['chapters'][ch]['levels']:
        hp = os.path.join(WORLD, lv['name'] + '.header.json')
        if not os.path.exists(hp):
            errors.append('missing level header %s' % lv['name'])
            continue
        for npc in load(hp).get('npcs', []):
            ids.add(npc.get('npcId'))
    chapter_actors[ch] = ids
extra = set()
for n in SYNCED7:
    hp = os.path.join(WORLD, n + '.header.json')
    if os.path.exists(hp):
        for npc in load(hp).get('npcs', []):
            extra.add(npc.get('npcId'))

print()
print('== per-chapter dialogue coverage ==')
print(' %-4s %8s %8s %8s %8s' % ('ch', 'placed', 'real', 'fallback', 'missing'))
for ch in ('1', '2', '3', '4', '5'):
    ids = chapter_actors[ch]
    real = fallback = missing = 0
    for aid in sorted(ids):
        r = by_actor.get(aid)
        if r is None:
            missing += 1
            errors.append('actor %s placed in chapter %s has no dialogue entry' % (aid, ch))
            continue
        if not r['lines'] or not (r['lines'][0].get('ja') or r['lines'][0].get('en')):
            errors.append('actor %s has empty lines' % aid)
        if r['kind'] in ('townnpctalk', 'quest_begin'):
            real += 1
        else:
            fallback += 1
    print(' %-4s %8d %8d %8d %8d' % (ch, len(ids), real, fallback, missing))
all_ids = set().union(*chapter_actors.values(), extra)
print(' synced7 extras add %d unique ids; union of all placed = %d' % (
    len(extra - set().union(*chapter_actors.values())), len(all_ids)))
missing_all = [a for a in sorted(all_ids) if a not in by_actor]
if missing_all:
    errors.append('actors without dialogue entries: %s' % missing_all[:10])

print()
print('== QA bug actor 8 (汎用座標7) ==')
r8 = by_actor.get(8)
if r8 is None:
    errors.append('actor 8 missing from actor_dialogue.json')
    print(' MISSING')
else:
    print(' kind=%s label=%r lines[0].ja=%r' % (r8['kind'], r8['label'], r8['lines'][0].get('ja')))
    print(' source=%s' % r8['source'])
    print(' placements=%s' % r8['placements'])

print()
print('== owner dialogue + body coverage (ch1-4) ==')
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
owners_by_ch = collections.defaultdict(set)
for q in quests:
    if q['owner'] and not q.get('placeholder'):
        owners_by_ch[q['stage']].add(q['owner'])
body_by_owner = {o['ownerId']: o for o in bodies['owners']}
print(' %-4s %8s %10s %10s %10s' % ('ch', 'owners', 'body-GLB', 'placed', 'with-line'))
for ch in (1, 2, 3, 4):
    owners = owners_by_ch[ch]
    body_ok = placed = with_line = 0
    for oid in sorted(owners):
        o = body_by_owner.get(oid)
        if o and o['resolved']:
            body_ok += 1
        else:
            errors.append('owner %s (ch%s) has no resolved body GLB' % (oid, ch))
        # placed = any actor row referencing this owner
        actor_rows = [r for r in dialogue['actors'] if r.get('owner', {}).get('townNpc') == oid]
        if actor_rows:
            placed += 1
            if any(r['kind'] in ('townnpctalk', 'quest_begin') for r in actor_rows):
                with_line += 1
    print(' %-4s %8d %10d %10d %10d' % (ch, len(owners), body_ok, placed, with_line))

print()
print('== owner placement status ==')
for ch in (1, 2, 3, 4):
    unplaced = []
    for oid in sorted(owners_by_ch[ch]):
        actor_rows = [r for r in dialogue['actors'] if r.get('owner', {}).get('townNpc') == oid]
        if not actor_rows:
            unplaced.append(oid)
    print(' ch%s owners not placed in any level header: %s' % (ch, unplaced or 'none'))

print()
checks = [
    ('all placed actors covered', not missing_all),
    ('every entry has a line', not any('empty lines' in e for e in errors)),
    ('owners have bodies', bodies['counts']['resolved'] == bodies['counts']['owners']),
    ('actor 8 usable', r8 is not None and bool(r8['lines'])),
]
for name, ok in checks:
    print(' %-26s %s' % (name, 'PASS' if ok else 'FAIL'))
if errors:
    print('\nVALIDATION FAILED: %d error(s)' % len(errors))
    for e in errors[:20]:
        print(' -', e)
    sys.exit(1)
print('\nVALIDATION PASSED')
sys.exit(0)
