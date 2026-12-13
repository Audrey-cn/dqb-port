# W8-PACK input survey #2. Run: .venv/bin/python -I pipeline/pack/survey_inputs2.py
import json
import os
import collections

ART = 'pipeline/out/art'
AV = 'pipeline/out/av'
GOP = 'pipeline/out/data/gop'
WORLD = 'pipeline/out/world'
RUNTIME = 'pipeline/out/data/runtime'
REAL = 'engine/public/assets/real'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


catalog = load(os.path.join(ART, 'characters/catalog.json'))
print('== catalog top keys ==', sorted(catalog.keys()))
fams = catalog.get('families', {})
c001 = fams.get('c001', {})
print(' family c001 keys:', sorted(c001.keys()))
print(' family c001 sample:', json.dumps(c001, ensure_ascii=False)[:400])
for key in ('models', 'entries', 'glbs', 'parts'):
    if key in catalog:
        v = catalog[key]
        print(' catalog[%s]: %s len=%s' % (key, type(v).__name__, len(v) if hasattr(v, '__len__') else '-'))

# find a per-model record anywhere in the catalog
def find_models(node, path='$'):
    out = []
    if isinstance(node, dict):
        if 'clips' in node and ('path' in node or 'glb' in node or 'file' in node):
            out.append((path, node))
        for k, v in node.items():
            out += find_models(v, path + '.' + k)
    elif isinstance(node, list):
        for i, v in enumerate(node[:3]):
            out += find_models(v, path + '[%d]' % i)
    return out


found = find_models(catalog)
print(' model-like records:', len(found))
for p, node in found[:3]:
    print('  at', p, '->', json.dumps({k: node[k] for k in node if k != 'clips'}, ensure_ascii=False)[:200])
    print('     clips[0:8]:', [c.get('name') for c in node.get('clips', [])][:8])

print()
print('== icons_index items map ==')
icons_idx = load(os.path.join(REAL, 'icons/index.json'))
print(' count:', icons_idx.get('count'), 'icons type:', type(icons_idx.get('icons')).__name__)
im = icons_idx.get('items')
print(' items type:', type(im).__name__, 'len:', len(im) if hasattr(im, '__len__') else '-')
if isinstance(im, dict):
    for k in list(im)[:8]:
        print('  item %s -> %r' % (k, im[k]))
elif isinstance(im, list):
    print('  sample:', json.dumps(im[:6], ensure_ascii=False)[:300])
ic = icons_idx.get('icons')
print(' icons sample:', json.dumps(ic[:4] if isinstance(ic, list) else list(ic.items())[:4], ensure_ascii=False)[:300])

print()
print('== full stageBgmBindings row 1 ==')
cue_map = load(os.path.join(AV, 'cue_map.json'))
row = cue_map['stageBgmBindings'][1]
print(json.dumps(row, ensure_ascii=False, indent=1)[:1600])
print(' fadeProfiles:', json.dumps(cue_map.get('fadeProfiles'), ensure_ascii=False)[:400])

print()
print('== cue name families (se) ==')
cbn = cue_map['cueByName']
names = sorted(cbn)
fam = collections.Counter()
for n in names:
    if n.startswith('se_'):
        fam[n.split('_')[1] if '_' in n[3:] else n[:6]] += 1
for want in ('kettei', 'cancel', 'menu', 'cursor', 'dig', 'break', 'brick', 'place',
             'put', 'stone', 'wood', 'sand', 'grass', 'hit', 'kick', 'fook', 'walk',
             'step', 'asi', 'levelup', 'fanfare'):
    hit = [n for n in names if want in n.lower()]
    if hit:
        print('  %-8s -> %s' % (want, hit[:6]))
print('  ME names:', [n for n in names if n.startswith('ME_')][:20])
print('  total se:', sum(1 for n in names if n.startswith('se_')))

print()
print('== DioramaActorAsset body resolution for ch1 npc ids ==')
actors = {r['_key']: r for r in load(os.path.join(GOP, 'DioramaActorAsset.json'))['assetList']}
models = {r['_key']: r for r in load(os.path.join(GOP, 'CharacterModelAsset.json'))['assetList']}
print(' DioramaActor rows:', len(actors), 'CharacterModel rows:', len(models))
a0 = next(iter(actors.values()))
print(' actor keys:', sorted(a0.keys()))
m0 = next(iter(models.values()))
print(' model keys:', sorted(m0.keys()))

content = load(os.path.join(RUNTIME, 'content_index.json'))
npc_counter = collections.Counter()
for lv in content['chapters']['1']['levels']:
    h = load(os.path.join(WORLD, lv['name'] + '.header.json'))
    for n in h.get('npcs', []):
        npc_counter[n.get('npcId')] += 1
body_counter = collections.Counter()
unresolved = []
for nid, cnt in sorted(npc_counter.items()):
    a = actors.get(nid)
    if a is None:
        unresolved.append(nid)
        continue
    body = models.get(a.get('_BodyModel'))
    path = body.get('_Path') if body else None
    body_counter[(path or '?', nid)] = cnt
print(' unresolved actor ids:', unresolved)
bodies = collections.Counter()
for (path, nid), cnt in body_counter.items():
    bodies[path] += cnt
print(' distinct body paths (%d):' % len(bodies))
for p, c in bodies.most_common(20):
    print('   %-44s npcs-placed=%d' % (p, c))
