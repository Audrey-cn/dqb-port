"""Probe SE/BGM resolution and speaker-name derivation for chapter scenes."""
import json
import re
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'


def load_list(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

se = {r['_SelfId']: r for r in load_list('SEAsset')}
me = {r['_SelfId']: r for r in load_list('MEAsset')}
p('SEAsset rows', len(se), 'MEAsset rows', len(me))
for i in (150, 287, 97, 98, 145):
    p(f'  SE {i}: {se.get(i, {}).get("_jlabel")!r} file={se.get(i, {}).get("_FileName")!r}')
for i in (2, 3, 4, 5):
    p(f'  ME {i}: {me.get(i, {}).get("_jlabel")!r} file={me.get(i, {}).get("_FileName")!r}')

cue = json.loads((ROOT / 'pipeline/out/av/cue_map.json').read_text(encoding='utf-8'))
entries = cue['entries']
se_rows = [e for e in entries if e['table'] == 'SEAsset']
by_row = {e['rowId']: e for e in se_rows}
p('cue_map SEAsset entries', len(se_rows), 'row 287 ->', json.dumps(by_row.get(287), ensure_ascii=False)[:400])
p('cue_map has row 150 ->', json.dumps(by_row.get(150), ensure_ascii=False)[:200])

# ActorNameAsset
names = load_list('ActorNameAsset')
p('ActorNameAsset rows', len(names), 'sample', json.dumps(names[1] if len(names) > 1 else names[0], ensure_ascii=False))
namelist = sorted({(r.get('_Text') or '') for r in names if (r.get('_Text') or '')})
p('names count', len(namelist))

# speaker derivation on four chapter-end blocks
STAGE_TABLE = {1: ('EventScene1Asset', 'EventScene1AssetEN'), 2: ('EventScene2Asset', 'EventScene2AssetEN'),
               3: ('EventScene3Asset', 'EventScene3AssetEN'), 4: ('EventScene4Asset', 'EventScene4AssetEN')}
anchors = {1: [12450, 15680, 14201, 14221], 2: [1862, 3535, 22, 35], 3: [151, 3555, 22, 34], 4: [1810, 3540, 3560, 3580]}
tagpat = re.compile(r'<([a-zA-Z_]+)')
tags = {}
for st, (ja, en) in STAGE_TABLE.items():
    rows = {r['_SelfId']: r for r in load_list(ja)}
    for a in anchors[st]:
        sid = a
        while sid in rows and rows[sid]['_Command'] != 0 and sid < a + 200:
            r = rows[sid]
            t = r['_Text'] or ''
            for m in tagpat.finditer(t):
                tags[m.group(1)] = tags.get(m.group(1), 0) + 1
            if r['_Command'] in (2, 6, 19):
                m = re.match(r'^([^「\s]{1,10})「', t)
                if m and m.group(1) != 'you':
                    pass
            sid += 1
p('markup tags in chapter blocks:', tags)
print('\n'.join(out))
