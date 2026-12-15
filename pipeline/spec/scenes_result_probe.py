"""Probe StageResult rows -> TextAsset text, and chapter start/end block dumps."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

res = load_list('StageResultAsset')
txt = {r['_SelfId']: r for r in load_list('TextAsset')}
txten = {r['_SelfId']: r for r in load_list('TextAssetEN')}
p('StageResult rows:')
for r in res:
    tid = r['_Text']
    t = txt.get(tid, {})
    p(f"  id={r['_SelfId']} key={r['_key']} jl={r['_jlabel']!r} text_id={tid} ja={t.get('_Text','')[:60]!r} "
      f"en={(txten.get(tid) or {}).get('_Text','')[:60]!r} recipes={[x for x in r['_Recipes'] if x]}")
print('\n'.join(out))
