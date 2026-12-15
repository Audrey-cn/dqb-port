"""Inventory scenes: group EventScene rows by _SelfId, dump row lists for key ids."""
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'

TABLES = {
    1: 'EventScene1Asset',
    2: 'EventScene2Asset',
    3: 'EventScene3Asset',
    4: 'EventScene4Asset',
    5: 'EventSceneFreeAsset',
}


def load(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

index = {}
for st, name in TABLES.items():
    rows = load(name)
    by = defaultdict(list)
    for r in rows:
        by[r['_SelfId']].append(r)
    index[st] = by
    p(f'{name}: rows={len(rows)} scenes={len(by)} empty_scene0={len(by.get(0, []))}')

targets = {1: [12450, 15680, 11051, 1, 2, 3, 5000],
           2: [1862, 3535, 140, 200, 260],
           3: [151, 3555, 407],
           4: [12450, 1810, 220]}
for st, ids in targets.items():
    p(f'=== stage {st} ===')
    for sid in ids:
        rows = index[st].get(sid)
        if not rows:
            p(f'  scene {sid}: MISSING')
            continue
        p(f'  scene {sid}: rows={len(rows)} keys={rows[0]["_key"]}..{rows[-1]["_key"]}')
        for r in rows:
            t = r['_Text']
            p(f'     k{r['_key']} cmd={r['_Command']} args={r['_Args']} jl={r['_jlabel']!r} text={t[:110]!r}')

# command histogram overall
p('=== command histogram (all stage tables) ===')
for st in TABLES:
    c = Counter(r['_Command'] for r in sum((v for v in index[st].values()), []) if r['_Command'])
    p(st, dict(sorted(c.items())))
print('\n'.join(out))
