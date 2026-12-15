"""Verify StageResult._Recipes subset of CraftRecipeAsset _FreeCraft==stage."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

rec = {r['_SelfId']: r for r in load_list('CraftRecipeAsset')}
res = load_list('StageResultAsset')
for ch, base in ((1, 1), (2, 6), (3, 11), (4, 16)):
    ok = bad = 0
    p(f'chapter {ch}: rows {base}..{base + 4}')
    for row in res[base:base + 5]:
        ids = [x for x in row['_Recipes'] if x]
        flags = [rec.get(i, {}).get('_FreeCraft') for i in ids]
        good = all(f == ch for f in flags)
        ok += sum(1 for f in flags if f == ch)
        bad += sum(1 for f in flags if f != ch)
        p(f'   row {row["_SelfId"]}: recipes={ids} _FreeCraft={flags} allMatch={good}')
    p(f'   -> matching {ok}, mismatching {bad}')
    # count of recipes with _FreeCraft == ch
    cnt = sum(1 for r in rec.values() if r.get('_FreeCraft') == ch)
    p(f'   CraftRecipeAsset rows with _FreeCraft={ch}: {cnt}')
print('\n'.join(out))
