# W9-FIX1: definitive prefab/container search for e998/e999/c981/m998 + owner parts.
# Run: .venv/bin/python -I pipeline/art/probe_w9fix_prefabs.py
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art import unity  # noqa: E402
from common import game  # noqa: E402

ART = 'pipeline/out/art'

idx = json.load(open(os.path.join(ART, 'characters/_index.json'), encoding='utf-8'))
s = idx.get('summary', {})
print('== characters/_index.json summary ==')
print({k: s.get(k) for k in ('prefabs', 'exported', 'failed', 'with_skin', 'with_animations')})
fails = idx.get('failures') or []
print(' failures:', len(fails))
for f in fails[:12]:
    print('  FAIL', f.get('prefab'), '->', f.get('error'))

print()
print('== Chara bundle container search ==')
game.require_game()
env = unity.load_bundle(unity.CHARS)
paths = sorted(p for p in unity.container_paths(env).keys() if True) if isinstance(
    unity.container_paths(env), dict) else []
# container_paths returns dict[int, list[str]] per the annotation — handle both shapes
cp = unity.container_paths(env)
if isinstance(cp, dict):
    flat = []
    for v in cp.values():
        flat.extend(v if isinstance(v, list) else [v])
    paths = sorted(set(flat))
else:
    paths = sorted(cp)
prefabs = [p for p in paths if p.endswith('.prefab')]
chara = [p for p in prefabs if p.startswith('Assets/Game/Bundles/Chara/')]
print(' bundle:', unity.CHARS, 'containers=%d chara-prefabs=%d' % (len(paths), len(chara)))
for want in ('e998', 'e999', 'c981', 'm998', 'e303', 'e005', 'h203', 'f203', 'h007', 'f037', 'h037'):
    hits = [p for p in chara if want in p]
    print('  %-5s -> %s' % (want, hits if hits else 'NO PREFAB (searched %d Chara containers)' % len(chara)))

print()
print('== owner hair/face parts (TownNpc 10041 hair=21 face=49; 10045 hair=7 face=37) ==')
cat = json.load(open(os.path.join(ART, 'characters/catalog.json'), encoding='utf-8'))
cat_paths = {r['glb'] for r in cat['characters']}
gops = {r['_key']: r for r in json.load(
    open('pipeline/out/data/gop/CharacterModelAsset.json', encoding='utf-8'))['assetList']}
for mid in (21, 49, 7, 37, 26, 53):
    m = gops.get(mid, {})
    p = m.get('_Path')
    glb = 'art/characters/%s.glb' % p if p else None
    disk = os.path.exists(os.path.join(ART, glb[len('art/'):])) if glb else False
    print('  model %-3d %-22r %s cat=%s disk=%s' % (
        mid, m.get('_jlabel'), p, glb in cat_paths if glb else False, disk))
