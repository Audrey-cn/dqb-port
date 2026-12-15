# W9-PREP validation gate for pipeline/out/data/runtime/.
#
# Prints: quests per chapter, decodable conditions, resolved rewards, chapters
# with >=1 playable level, and every dangling reference. Exits nonzero on any
# failure (dangling reference, missing chapter level, structural breakage).
#
# Run: .venv/bin/python -I pipeline/data/validate_runtime.py
import json
import os
import sys

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
RUNTIME = 'pipeline/out/data/runtime'


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


def jsonl_by_key(name):
    with open(os.path.join(JOINED, name), encoding='utf-8') as f:
        return {r['_key']: r for r in (json.loads(line) for line in f)}


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


errors = []
warnings = []

stages_doc = load(os.path.join(RUNTIME, 'stages.json'))
quests_doc = load(os.path.join(RUNTIME, 'quests_all.json'))
content_doc = load(os.path.join(RUNTIME, 'content_index.json'))

items = jsonl_by_key('item.jsonl')
recipes = jsonl_by_key('craft_recipe.jsonl')
rooms = jsonl_by_key('room.jsonl')
town_npcs = jsonl_by_key('town_npc.jsonl')
dioramas = gop('DioramaAsset')
actors = gop('DioramaActorAsset')
level_areas = gop('LevelAreaAsset')
sla_rows = gop('StageLevelAreaAsset')
scene_tables = {
    0: gop('EventScene1Asset'),
    1: gop('EventScene1Asset'),
    2: gop('EventScene2Asset'),
    3: gop('EventScene3Asset'),
    4: gop('EventScene4Asset'),
    5: gop('EventSceneFreeAsset'),
}

quests = quests_doc['quests']
stages = stages_doc['stages']
by_id = {q['id']: q for q in quests}

# ---------------------------------------------------------------------------
print('== structural ==')
if quests_doc['count'] != len(quests):
    errors.append('quests_all count %d != %d rows' % (quests_doc['count'], len(quests)))
if stages_doc['count'] != len(stages):
    errors.append('stages count %d != %d rows' % (stages_doc['count'], len(stages)))
print(' quests rows: %d (stages.json claims %d)' % (len(quests), quests_doc['count']))
print(' stage rows:  %d (stages.json claims %d)' % (len(stages), stages_doc['count']))

# ---------------------------------------------------------------------------
print('== quests per chapter ==')
per_stage = {}
for q in quests:
    per_stage.setdefault(q['stage'], []).append(q)
for st in sorted(per_stage):
    real = [q for q in per_stage[st] if not q['placeholder']]
    print(' stage %d: %2d quests (%d rows incl. placeholder)' % (st, len(real), len(per_stage[st])))
for sid in (1, 2, 3, 4):
    if not per_stage.get(sid):
        errors.append('stage %d has no quests' % sid)

# ---------------------------------------------------------------------------
print('== decodable conditions ==')
kinds = {}
decodable = 0
for q in quests:
    if q['placeholder']:
        continue
    k = q['condition']['kind']
    kinds[k] = kinds.get(k, 0) + 1
    if k != 'talk':
        decodable += 1
real_count = sum(1 for q in quests if not q['placeholder'])
print(' decoded (gather/craft/room): %d / %d' % (decodable, real_count))
for k in sorted(kinds):
    marker = 'decoded' if k != 'talk' else 'talk/stand-in'
    print('  %-6s %3d  (%s)' % (k, kinds[k], marker))
if decodable == 0:
    errors.append('no decodable conditions at all')

# ---------------------------------------------------------------------------
print('== rewards resolved ==')
rewards_ok = 0
rewards_total = 0
for q in quests:
    if q['placeholder']:
        continue
    r = q['rewards']
    has = r['item'] != 0 or r['townNpc'] != 0
    if not has:
        continue
    rewards_total += 1
    ok = True
    if r['item'] and r['item'] not in items:
        ok = False
        errors.append('q%d reward item %d not in item.jsonl' % (q['id'], r['item']))
    if r['townNpc'] and r['townNpc'] not in town_npcs:
        ok = False
        errors.append('q%d rewardTownNpc %d not in town_npc.jsonl' % (q['id'], r['townNpc']))
    if ok:
        rewards_ok += 1
print(' rewards resolved: %d / %d quests with rewards (%d quests carry none)' % (
    rewards_ok, rewards_total, real_count - rewards_total))

# ---------------------------------------------------------------------------
print('== playable levels per chapter ==')
for sid in (1, 2, 3, 4):
    st = next(s for s in stages if s['id'] == sid)
    present = st['levelCount'] - len(st['missingLevels'])
    status = 'OK' if present >= 1 and not st['missingLevels'] else 'FAIL'
    print(' chapter %d (%s): %d levels on disk, %d missing -> %s' % (
        sid, st['name']['ja'], present, len(st['missingLevels']), status))
    if present < 1:
        errors.append('chapter %d has no playable level on disk' % sid)
    for lv in st['missingLevels']:
        errors.append('chapter %d missing level %s' % (sid, lv))
ci_ok = all(
    sum(1 for lv in content_doc['chapters'][str(sid)]['levels'] if lv['present']) >= 1
    for sid in (1, 2, 3, 4)
)
print(' content_index agrees: %s' % ('OK' if ci_ok else 'FAIL'))
if not ci_ok:
    errors.append('content_index chapter level presence disagrees')

# ---------------------------------------------------------------------------
print('== dangling references ==')
dangling = 0


def dangle(msg, warn=False):
    global dangling
    dangling += 1
    (warnings if warn else errors).append(msg)


for q in quests:
    qid = q['id']
    if q['placeholder']:
        continue
    if q['owner'] and q['owner'] not in town_npcs:
        dangle('q%d owner %d not in town_npc.jsonl' % (qid, q['owner']))
    for p in q['prerequisites']:
        if p and p not in by_id:
            dangle('q%d prerequisite %d not a quest id' % (qid, p))
    table = scene_tables.get(q['stage'], {})
    for field in ('begin', 'progress', 'complete'):
        sid_val = q['sceneIds'][field]
        if sid_val and sid_val not in table:
            dangle('q%d %s scene %d not in %s' % (qid, field, sid_val, 'EventScene%d' % q['stage']))
    cond = q['condition']
    tt = cond.get('targetTable')
    tgt = cond['target']
    if tt == 'ItemAsset' and tgt and tgt not in items:
        dangle('q%d condition item %d not in item.jsonl' % (qid, tgt))
    if tt == 'CraftRecipeAsset' and tgt and tgt not in recipes:
        dangle('q%d condition recipe %d not in craft_recipe.jsonl' % (qid, tgt))
    if tt == 'RoomAsset' and tgt and tgt not in rooms:
        dangle('q%d condition room %d not in room.jsonl' % (qid, tgt))
    if tt == 'DioramaAsset' and tgt and tgt not in dioramas:
        dangle('q%d condition diorama %d not in DioramaAsset' % (qid, tgt))
    for d in q['markers']['dioramas']:
        if d not in dioramas:
            dangle('q%d marker diorama %d not in DioramaAsset' % (qid, d))
    for a in q['markers']['actors']:
        if a not in actors:
            dangle('q%d marker actor %d not in DioramaActorAsset' % (qid, a))

for st in stages:
    for d in st['dioramas']:
        if d['resource'] and d['level'] and not d['levelPresent']:
            dangle('stage %d diorama %d level %s not on disk' % (st['id'], d['id'], d['level']))
    for la in st['levelAreaIds']:
        if la not in {row['_SelfId'] for row in level_areas.values()}:
            dangle('stage %d levelArea %d not in LevelAreaAsset' % (st['id'], la))
    for sla in st['stageLevelAreaIds']:
        if sla not in sla_rows:
            dangle('stage %d stageLevelArea %d not in StageLevelAreaAsset' % (st['id'], sla))

print(' dangling references: %d' % dangling)
for msg in errors[:20]:
    if 'not in' in msg or 'missing' in msg or 'no ' in msg:
        print('  FAIL', msg)
for msg in warnings[:10]:
    print('  warn', msg)

# ---------------------------------------------------------------------------
print('== summary ==')
checks = [
    ('structure', not any('count' in e or 'rows' in e for e in errors)),
    ('quests per chapter', all(per_stage.get(s) for s in (1, 2, 3, 4))),
    ('decodable conditions', decodable > 0),
    ('rewards resolved', rewards_ok == rewards_total),
    ('playable levels', ci_ok and all(
        next(s for s in stages if s['id'] == sid)['levelCount'] >= 1 for sid in (1, 2, 3, 4))),
    ('no dangling refs', dangling == 0),
]
for name, ok in checks:
    print(' %-22s %s' % (name, 'PASS' if ok else 'FAIL'))

if errors:
    print('\nVALIDATION FAILED: %d error(s)' % len(errors))
    for msg in errors:
        print(' -', msg)
    sys.exit(1)
print('\nVALIDATION PASSED (%d warnings)' % len(warnings))
sys.exit(0)
