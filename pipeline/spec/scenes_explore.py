"""W14-SPEC exploration: EventScene / chapter-clear data (read-only)."""
import json
import sys
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
GOP = ROOT / 'pipeline/out/data/gop'
RT = ROOT / 'pipeline/out/data/runtime'


def load(p):
    return json.loads(Path(p).read_text(encoding='utf-8'))


def main():
    out = []
    p = lambda *a: out.append(' '.join(str(x) for x in a))

    for name in ['EventScene1Asset', 'EventScene2Asset', 'EventScene3Asset',
                 'EventScene4Asset', 'EventSceneFreeAsset', 'CutSceneAsset',
                 'StageStartEventAsset', 'StageResultAsset', 'CutSceneCameraAsset']:
        d = load(GOP / (name + '.json'))
        keys = [k for k in d.keys() if k != 'assetList']
        p(name, 'topkeys=', keys, 'rows=', len(d.get('assetList', [])))
        if d.get('assetList'):
            p('   sample=', json.dumps(d['assetList'][0], ensure_ascii=False))
    p('---')
    q = load(RT / 'quests_all.json')
    p('quests_all topkeys', list(q.keys())[:10])
    rows = q.get('quests') or q.get('assetList') or q
    if isinstance(rows, dict):
        p('quests dict keys sample', list(rows.keys())[:5])
        rows = list(rows.values())
    p('quest rows', len(rows))
    p('quest sample', json.dumps(rows[0], ensure_ascii=False)[:800])
    p('---')
    s = load(RT / 'stages.json')
    p('stages topkeys', list(s.keys())[:10])
    cs = s.get('chapters') or []
    p('stages chapters', len(cs))
    if cs:
        p('chapter row', json.dumps(cs[0], ensure_ascii=False)[:1200])
    p('---')
    print('\n'.join(out))


if __name__ == '__main__':
    main()
