# W8-PACK input survey #3. Run: .venv/bin/python -I pipeline/pack/survey_inputs3.py
import json
import os

ART = 'pipeline/out/art'
GOP = 'pipeline/out/data/gop'
RUNTIME = 'pipeline/out/data/runtime'
JOINED = 'pipeline/out/data/joined'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


catalog = load(os.path.join(ART, 'characters/catalog.json'))
chars = catalog['characters']

print('== clip names per interesting model ==')
want = ('c001/e001', 'c004/e008', 'c003/e006', 'c003/e008', 'c004/e002', 'm001/e001', 'm012/e001', 'e998')
for rec in chars:
    g = rec.get('glb', '')
    if any(w in g for w in want) and rec.get('class') == 'full-body':
        clips = [c.get('name') for c in rec.get('clips', [])]
        print(' %s  bytes=%d joints=%d clips=%d' % (g, rec.get('bytes', 0), rec.get('joints', 0), len(clips)))
        print('   ', clips)
        if 'c001/e001' in g:
            c0 = rec['clips'][0]
            print('    clip record keys:', sorted(c0.keys()), 'sample:', json.dumps(c0, ensure_ascii=False)[:220])

print()
print('== FootstepsAsset ==')
try:
    fs = load(os.path.join(GOP, 'FootstepsAsset.json'))['assetList']
    print(' rows:', len(fs))
    if fs:
        print(' keys:', sorted(fs[0].keys()))
    for r in fs[:12]:
        print(' ', {k: r.get(k) for k in r if k not in ('_JLabel', '_jlabel', '_key')})
except FileNotFoundError as e:
    print(' MISSING', e)

print()
print('== ch1 quest owners -> body ==')
town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
actors = {r['_key']: r for r in load(os.path.join(GOP, 'DioramaActorAsset.json'))['assetList']}
models = {r['_key']: r for r in load(os.path.join(GOP, 'CharacterModelAsset.json'))['assetList']}
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
ch1_owners = sorted({q['owner'] for q in quests if q['stage'] == 1 and q['owner']})
print(' ch1 owner townNpc ids:', ch1_owners)
label_to_actor = {}
for aid, a in actors.items():
    label_to_actor.setdefault(a.get('_jlabel') or '', []).append(aid)
for oid in ch1_owners:
    t = town.get(oid)
    name = (t or {}).get('name', {}).get('ja')
    # town npc _BodyModel? check keys
    print(' owner %s name=%r town keys=%s' % (oid, name, sorted((t or {}).keys())[:14]))
    cands = label_to_actor.get(name or '', [])
    for aid in cands[:3]:
        a = actors[aid]
        m = models.get(a.get('_BodyModel'))
        print('    actor %s label=%r body=%s' % (aid, a.get('_jlabel'), m.get('_Path') if m else None))

print()
print('== town_npc body fields sample ==')
for oid in ch1_owners[:3]:
    t = town.get(oid) or {}
    print(' ', oid, {k: t.get(k) for k in t if 'odel' in k or k in ('_jlabel', '_Sex', '_HairColor')})

print()
print('== ch1 recipes items (for icon subset) ==')
recipes = load(os.path.join(RUNTIME, 'quests_all.json'))  # reuse; real recipes below
import io
rec_rows = [json.loads(l) for l in open(os.path.join(JOINED, 'craft_recipe.jsonl'))]
stage1 = [r for r in rec_rows if r.get('_StageLevels', [99] * 4)[0] != 99]
print(' recipes unlocked in stage1 col:', len(stage1))
ids = set()
for r in stage1:
    if r.get('_Item'):
        ids.add(r['_Item'])
    for m in (r.get('_Materials') or []):
        if m:
            ids.add(m)
print(' distinct item ids in stage-1 recipes:', len(ids))
