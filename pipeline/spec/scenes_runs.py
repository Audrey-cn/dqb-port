"""Detect contiguous scene-id runs (scene blocks) and inspect chapter-clear regions."""
import json
from collections import Counter
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'
TABLES = {1: 'EventScene1Asset', 2: 'EventScene2Asset', 3: 'EventScene3Asset',
          4: 'EventScene4Asset', 5: 'EventSceneFreeAsset'}


def load(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

for st, name in TABLES.items():
    rows = load(name)
    ids = {r['_SelfId']: r for r in rows}
    key_eq = sum(1 for r in rows if r['_key'] == r['_SelfId'])
    p(f'{name}: rows={len(rows)} key==id {key_eq} minid={min(ids)} maxid={max(ids)}')
    # runs: consecutive id with command != 0
    sorted_ids = sorted(ids)
    runs = []
    start = prev = None
    for i in sorted_ids:
        if ids[i]['_Command'] == 0:
            if start is not None:
                runs.append((start, prev))
                start = None
            prev = i
            continue
        if start is None:
            start = i
        elif i != prev + 1:
            runs.append((start, prev))
            start = i
        prev = i
    if start is not None:
        runs.append((start, prev))
    lens = Counter(b - a + 1 for a, b in runs)
    p('   runs=', len(runs), 'length histogram=', dict(sorted(lens.items())[:12]),
      'maxlen=', max(b - a + 1 for a, b in runs))
    big = sorted(runs, key=lambda r: -(r[1] - r[0]))
    p('   longest runs:', big[:8])
    # rows with command 0 (the terminators)
    zeros = [i for i in sorted_ids if ids[i]['_Command'] == 0]
    p('   zero-command rows:', len(zeros), zeros[:10])
    # chapter-clear neighbourhood
    for sid in (12450, 15680, 1862, 3535, 151, 3555, 1810, 1750, 1780):
        if sid in ids:
            r = ids[sid]
            nxt = ids.get(sid + 1)
            p(f'   id {sid}: cmd={r["_Command"]} args={r["_Args"]} next={ "cmd=%d args=%s" % (nxt["_Command"], nxt["_Args"]) if nxt else "ABSENT"}')
print('\n'.join(out))
