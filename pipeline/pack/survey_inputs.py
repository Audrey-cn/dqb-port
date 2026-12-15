# W8-PACK input survey (read-only). Run: .venv/bin/python -I pipeline/pack/survey_inputs.py
import json
import os
import collections

WORLD = 'pipeline/out/world'
AV = 'pipeline/out/av'
ART = 'pipeline/out/art'
RUNTIME = 'pipeline/out/data/runtime'
REAL = 'engine/public/assets/real'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


content = load(os.path.join(RUNTIME, 'content_index.json'))
cue_map = load(os.path.join(AV, 'cue_map.json'))
catalog = load(os.path.join(ART, 'characters/catalog.json'))

print('== cue_map top-level keys ==')
print(sorted(cue_map.keys()))

print('== stageBgmBindings ==')
sb = cue_map.get('stageBgmBindings')
print(type(sb).__name__, len(sb) if hasattr(sb, '__len__') else '')
if isinstance(sb, dict):
    for k in list(sb)[:12]:
        print(' ', k, '->', json.dumps(sb[k], ensure_ascii=False)[:160])
elif isinstance(sb, list):
    for row in sb[:12]:
        print(' ', json.dumps(row, ensure_ascii=False)[:200])

cbn = cue_map.get('cueByName')
print('== cueByName: %d entries ==' % (len(cbn) if hasattr(cbn, '__len__') else 0))
if isinstance(cbn, dict):
    names = sorted(cbn)
    for want in ('se_kettei', 'ME_DQ1_03_levelup', 'se_148', 'bgm_0'):
        hit = [n for n in names if want.lower() in n.lower()]
        print('  match %r -> %s' % (want, hit[:4]))
    foot = [n for n in names if 'foot' in n.lower() or 'step' in n.lower() or 'land' in n.lower() or 'yuki' in n.lower()]
    print('  footstep-ish names:', foot[:12])
    sample = names[0]
    print('  sample entry %r ->' % sample, json.dumps(cbn[sample], ensure_ascii=False)[:300])

print('== catalog models (first entries) ==')
models = catalog.get('models', [])
print(' models:', len(models))
for m in models[:3]:
    print(' ', json.dumps({k: m[k] for k in m if k != 'clips'}, ensure_ascii=False)[:220])
    print('   clips:', [c.get('name') for c in m.get('clips', [])][:16])

print('== ch1 level npc ids ==')
ch1 = content['chapters']['1']['levels']
npc_counter = collections.Counter()
monster_counter = collections.Counter()
missing = []
for lv in ch1:
    hp = os.path.join(WORLD, lv['name'] + '.header.json')
    if not os.path.exists(hp):
        missing.append(lv['name'])
        continue
    h = load(hp)
    for n in h.get('npcs', []):
        npc_counter[n.get('npcId')] += 1
    for m in h.get('monsters', []):
        monster_counter[m.get('monsterId')] += 1
print(' ch1 levels:', len(ch1), 'missing headers:', missing)
print(' npcId counts:', dict(sorted(npc_counter.items())))
print(' monsterId counts:', dict(sorted(monster_counter.items())))

print('== actors.json (engine real) npcId->body ==')
actors = load(os.path.join(REAL, 'tables/actors.json'))
by_id = {a['id']: a for a in actors.get('actors', [])}
for nid in sorted(npc_counter):
    a = by_id.get(nid)
    if a is None:
        print('  npc %s -> MISSING from actors.json' % nid)
    else:
        print('  npc %-4s -> %-22s body=%s name=%s' % (
            nid, (a.get('name') or {}).get('ja'), a.get('bodyPathUsed'),
            (a.get('name') or {}).get('en')))

print('== items.json icon fields (sample) ==')
items = load(os.path.join(REAL, 'tables/items.json'))
irows = items.get('items', items if isinstance(items, list) else [])
print(' items:', len(irows))
keys = sorted(irows[0].keys()) if irows else []
print(' keys:', keys)
for it in irows[:6]:
    print(' ', {k: it.get(k) for k in ('id', 'name', 'icon', 'iconId', 'category') if k in it})

print('== icons_index ==')
icons_idx = load(os.path.join(REAL, 'icons/index.json'))
print(' top keys:', sorted(icons_idx.keys())[:12])
sample_k = list(icons_idx.get('icons', icons_idx.get('entries', []))[:2] if isinstance(icons_idx.get('icons', icons_idx.get('entries')), list) else [])
print(' sample:', json.dumps(sample_k, ensure_ascii=False)[:300])
