# W9-DIALOGUE probe: town_npc keys, talk linkage, actor 8, sync actors.json shape.
# Run: .venv/bin/python -I pipeline/data/w9d_probe.py
import json
import os

JOINED = 'pipeline/out/data/joined'
GOP = 'pipeline/out/data/gop'
REAL = 'engine/public/assets/real'


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
t = town[10005]
print('== town_npc 10005 keys ==')
print(sorted(t.keys()))
print(' _TalkScene =', t.get('_TalkScene'))
print(' talk fields:', {k: v for k, v in t.items() if 'cene' in k or 'Talk' in k or 'Balloon' in k})

talks = gop('TownNpcTalkAsset')
print()
print('== TownNpcTalkAsset rows with sequences ==')
n = 0
for k, r in sorted(talks.items()):
    seqs = [s for s in (r.get('_Sequences') or []) if s]
    if seqs:
        n += 1
        if n <= 8:
            print(' talk %d %r townIn=%s buddy=%s seqs=%s' % (
                k, r.get('_jlabel'), r.get('_TownInScene'), r.get('_BuddyScene'), seqs[:6]))
print(' rows with any sequence:', n, 'of', len(talks))

print()
print('== engine actors.json shape (first entry) ==')
actors = json.load(open(os.path.join(REAL, 'tables/actors.json'), encoding='utf-8'))
print(' top keys:', sorted(actors.keys()))
a = actors['actors'][0]
print(' actor keys:', sorted(a.keys()))
for x in actors['actors']:
    if x['id'] == 8:
        print(' actor 8:', json.dumps(x, ensure_ascii=False)[:400])
        break

print()
print('== tutorial level placed actors ==')
h = json.load(open('pipeline/out/world/stage01_01_tutorial01.header.json', encoding='utf-8'))
dios = gop('DioramaActorAsset')
for npc in h.get('npcs', []):
    a = dios.get(npc.get('npcId'), {})
    print('  npcId=%s pos=(%s,%s,%s) label=%r body=%s' % (
        npc.get('npcId'), npc.get('posX'), npc.get('posY'), npc.get('posZ'),
        a.get('_jlabel'), a.get('_BodyModel')))
