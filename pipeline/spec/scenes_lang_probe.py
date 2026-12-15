"""Verify <speaker(...)> usage per language and ActorName EN mapping."""
import json
import re
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

ids = [15680, 15681, 15682, 12450, 12451, 12452, 3535, 3536, 3555, 3556, 1810, 14201, 22, 3540, 3580]
for lang in ('', 'EN', 'CH', 'TW', 'KR', 'DE', 'FR', 'IT', 'ES'):
    for st in (1, 2, 3, 4):
        try:
            rows = {r['_SelfId']: r for r in load_list(f'EventScene{st}Asset{lang}')}
        except Exception as e:
            p(lang, st, 'ERR', e)
            continue
        sample = []
        for sid in ids:
            if sid in rows and rows[sid]['_Text']:
                t = rows[sid]['_Text']
                if '<speaker(' in t:
                    m = re.search(r'<speaker\(([^)]*)\)>', t)
                    sample.append(f'{sid}:SPK={m.group(1) if m else ""}')
                elif re.match(r'^[^<「]{1,12}「', t):
                    sample.append(f'{sid}:INLINE')
                else:
                    sample.append(f'{sid}:TAGONLY')
        if sample:
            p(f'{lang or "JA"} st{st}', ' '.join(sample[:4]))

# EN speaker name -> JA name mapping
ja_names = {r['_JaText'] for r in load_list('ActorNameAsset') if r.get('_JaText')}
en_names = load_list('ActorNameAssetEN')
p('ActorNameAssetEN rows', len(en_names))
for nm in ('ロロンド', 'エル', 'ガロン', 'ノリン', 'アメルダ', '姫'):
    hits = [r for r in en_names if nm in (r.get('_jlabel') or '')]
    p(f'  {nm}: {[(h.get("_SelfId"), h.get("_Sgl"), h.get("_JaText")) for h in hits][:3]}')
print('\n'.join(out))
