"""Locate ENDING (40) / ENDING_FIN (73) / CALL_CUTSCENE (41) / CUT_START (55) rows per stage."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'
TABLES = {1: 'EventScene1Asset', 2: 'EventScene2Asset', 3: 'EventScene3Asset', 4: 'EventScene4Asset',
          5: 'EventSceneFreeAsset'}

out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))
for st, name in TABLES.items():
    rows = json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']
    idx = {r['_SelfId']: r for r in rows}
    for r in rows:
        if r['_Command'] in (40, 41, 55, 56, 73, 87, 88):
            prev = idx.get(r['_SelfId'] - 1)
            p(f'stage {st} id={r["_SelfId"]:>6} cmd={r["_Command"]} args={r["_Args"]} '
              f'jl={r["_jlabel"]!r} text={(r["_Text"] or "")[:40]!r} '
              f'prevcmd={prev and prev["_Command"]}')
print('\n'.join(out))
