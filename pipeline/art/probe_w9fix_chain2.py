# W9-FIX1 chain probe 2: _BodyEquips and actor links. Run:
#   .venv/bin/python -I pipeline/art/probe_w9fix_chain2.py
import json
import os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
ART = 'pipeline/out/art'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
models = gop('CharacterModelAsset')
dios = gop('DioramaActorAsset')

print('== TownNpc _BodyEquips for ch4 owners + known good ==')
for oid in (10040, 10041, 10042, 10043, 10044, 10045, 10046, 10005, 10003):
    t = town.get(oid, {})
    be = t.get('_BodyEquips')
    print(' %s %-8r actorName=%s hair=%s face=%s bodyEquips=%r (%s)' % (
        oid, t.get('_jlabel'), t.get('_ActorName'), t.get('_HairModel'),
        t.get('_FaceModel'), be, type(be).__name__))

print()
print('== what indexes does _BodyEquips use? model rows named for story NPCs ==')
want = ('ローラ', 'ラスタン', '姫', '詩人', 'ゲンじい', '王子', '王様', '女', '男')
for mid, m in sorted(models.items()):
    lbl = m.get('_jlabel') or ''
    if any(w in lbl for w in ('ローラ', 'ラスタン')):
        print(' model %d %r -> %s' % (mid, lbl, m.get('_Path')))

print()
print('== actor rows around the ch4 story set (by label keywords) ==')
for aid, a in sorted(dios.items()):
    lbl = a.get('_jlabel') or ''
    if any(w in lbl for w in ('ステージ４', 'ラスタン', 'ローラ', '姫', 'ラダトーム', '王', '詩人')):
        print(' actor %d label=%r name=%s body=%s hair=%s face=%s' % (
            aid, lbl, a.get('_Name'), a.get('_BodyModel'), a.get('_HairModel'), a.get('_FaceModel')))

print()
print('== model label census for _BodyEquips candidates ==')
be_values = set()
for oid in (10040, 10041, 10042, 10043, 10044, 10045, 10046):
    t = town.get(oid, {})
    be = t.get('_BodyEquips')
    if isinstance(be, list):
        for v in be:
            be_values.add(v)
    elif be is not None:
        be_values.add(be)
for v in sorted(be_values):
    m = models.get(v)
    print('  _BodyEquips value %s -> model %r %s' % (v, (m or {}).get('_jlabel'), (m or {}).get('_Path')))
