"""Verify spec claims: language variant coverage, <key> share over text rows."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

for lang in ('', 'EN', 'CH', 'TW', 'KR', 'DE', 'FR', 'IT', 'ES', 'PB', 'LE'):
    try:
        rows = {r['_SelfId']: r for r in load('EventScene4Asset' + lang)}
        p(f'EventScene4Asset{lang or "(JA)"}: rows={len(rows)} has1810={1810 in rows} '
          f'has12450={12450 in rows} has3540={3540 in rows}')
    except Exception as e:
        p('EventScene4Asset' + lang, 'ERR', e)

# <key> share among text rows in chapter blocks
TABLES = {1: 1, 2: 2, 3: 3, 4: 4}
anchors = {1: [12450, 15680, 14201, 14221], 2: [1862, 3535, 22, 35],
           3: [151, 3555, 22, 34], 4: [1810, 3540, 3560, 3580]}
total = tagged = 0
for st, sid_list in anchors.items():
    rows = {r['_SelfId']: r for r in load(f'EventScene{st}Asset')}
    for a in sid_list:
        sid = a
        while sid in rows and rows[sid]['_Command'] != 0 and sid < a + 200:
            r = rows[sid]
            if r['_Command'] in (2, 6, 19, 64) and r['_Text']:
                total += 1
                if '<key>' in r['_Text']:
                    tagged += 1
            sid += 1
p(f'text rows in chapter blocks: {total}, with <key>: {tagged}')

# typo check on result row 1
texts = {r['_SelfId']: r for r in load('TextAsset')}
p('result row1 ja:', texts[736]['_Text'])
print('\n'.join(out))
