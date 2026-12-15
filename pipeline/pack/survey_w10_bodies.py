# W10-PACK2: survey the owner-bodied GLBs still missing from the ch1 pack.
# Read-only dry run: resolves owners -> body GLB, groups by chapter from
# quests_all stage, measures original bytes, and prints the plan. It does not
# write any pack output.
# Run: .venv/bin/python -I pipeline/pack/survey_w10_bodies.py
import json
import os

ART = 'pipeline/out/art'
RUNTIME = 'pipeline/out/data/runtime'
OUT = 'pipeline/out/pack/ch1'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


owners = load(os.path.join(RUNTIME, 'town_npc_bodies.json'))['owners']
catalog = load(os.path.join(ART, 'characters/catalog.json'))
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
manifest = load(os.path.join(OUT, 'manifest.json'))

shipped = {e['path'] for e in manifest if e['kind'] == 'model'}
owner_stages = {}
for q in quests:
    oid = q.get('owner') or 0
    if oid:
        owner_stages.setdefault(oid, set()).add(q.get('stage'))

bodies = {}
for o in owners:
    body = o['bodyPath']
    chs = owner_stages.get(o['ownerId'], {0})
    chapter = max(c for c in chs if c)
    rec = bodies.setdefault(body, {'owners': [], 'chapter': chapter})
    rec['owners'].append((o['ownerId'], o['name'], chapter))
    rec['chapter'] = max(rec['chapter'], chapter)

# W9 skipped this pub03_1 knight body; the catalog has it exported.
catalog_ids = {c['glb'] for c in catalog['characters']}
knight = 'gra/chara/monster/m012/e003/e003'
assert 'art/characters/' + knight + '.glb' in catalog_ids

print('owner rows:', len(owners), 'distinct bodies:', len(bodies))
print('already shipped model paths:', len(shipped))
print()
plan = []
for body, rec in sorted(bodies.items(), key=lambda kv: (-kv[1]['chapter'], kv[0])):
    path = 'characters/' + body + '.glb'
    state = 'SHIPPED' if path in shipped else 'MISSING'
    src = os.path.join(ART, 'characters', body + '.glb')
    size = os.path.getsize(src) if os.path.exists(src) else -1
    plan.append((rec['chapter'], body, rec['owners'], state, size))
    names = ','.join('%s:%s(ch%s)' % (o, n, c) for o, n, c in rec['owners'])
    print('ch%-2d %-4s %-42s %8d %s' % (rec['chapter'], state, body, size, names))

src = os.path.join(ART, 'characters', knight + '.glb')
size = os.path.getsize(src) if os.path.exists(src) else -1
plan.append((99, knight, [('knight', 'm012_e003', None)], 'MISSING', size))
print('last %-4s %-42s %8d pub03_1 knight (W9 skip)' % ('MISSING', knight, size))
print()
print('missing originals total bytes:', sum(p[4] for p in plan if p[3] == 'MISSING' and p[4] > 0))
print('missing count:', sum(1 for p in plan if p[3] == 'MISSING'))
