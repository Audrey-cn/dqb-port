"""Speaker name mapping JA<->EN and KR tag inspection."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

en = load_list('ActorNameAssetEN')
ja = load_list('ActorNameAsset')
p('JA rows', len(ja), 'EN rows', len(en))
by_jatext_en = {}
for r in en:
    by_jatext_en.setdefault(r.get('_JaText') or '', r)
by_jatext_ja = {}
for r in ja:
    by_jatext_ja.setdefault(r.get('_JaText') or '', r)
for nm in ('ロロンド', 'エル', 'ガロン', 'ノリン', 'アメルダ', '姫', '精霊'):
    e = by_jatext_en.get(nm)
    j = by_jatext_ja.get(nm)
    p(f'  {nm!r}: ja_id={j and j.get("_SelfId")} en_id={e and e.get("_SelfId")} '
      f'en_sgl={e and e.get("_Sgl")!r} en_jl={e and (e.get("_jlabel") or "")[:20]!r}')

kr = {r['_SelfId']: r for r in load_list('EventScene1AssetKR')}
for sid in (15680, 12450, 14201):
    p(f'KR {sid}: {kr.get(sid, {}).get("_Text","")[:200]!r}')
print('\n'.join(out))
