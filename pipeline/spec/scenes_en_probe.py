"""Probe EN variants: ActorNameAssetEN field names, EventSceneN AssetEN text."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

names_en = load_list('ActorNameAssetEN')
p('ActorNameEN keys', list(names_en[1].keys()))
p('ActorNameEN row 201', json.dumps(names_en[201] if 201 < len(names_en) else names_en[1], ensure_ascii=False))
es_en = {r['_SelfId']: r for r in load_list('EventScene1AssetEN')}
for sid in (15680, 12450, 14201):
    p(f'EN {sid}: {es_en.get(sid, {}).get("_Text","")[:220]!r}')
es_ja = {r['_SelfId']: r for r in load_list('EventScene1Asset')}
p('JA 15680 raw', json.dumps(es_ja[15680]['_Text'], ensure_ascii=False))
p('EN 15680 raw', json.dumps(es_en[15680]['_Text'], ensure_ascii=False))
for lang in ('EN', 'CH', 'TW', 'KR', 'DE', 'FR', 'IT', 'ES'):
    try:
        t = load_list('EventScene1Asset' + lang)
        p(lang, 'rows', len(t), 'has15680', any(r['_SelfId'] == 15680 for r in t))
    except Exception as e:
        p(lang, 'ERR', e)
print('\n'.join(out))
