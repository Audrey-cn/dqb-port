"""Inspect quests_all + stages.json + engine tables chapters.json."""
import json
from pathlib import Path

ROOT = Path('/Users/audrey/项目/dqb-port')
RT = ROOT / 'pipeline/out/data/runtime'
ENG = ROOT / 'engine'


def load(p):
    return json.loads(Path(p).read_text(encoding='utf-8'))


out = []
p = lambda *a: out.append(' '.join(str(x) for x in a))

q = load(RT / 'quests_all.json')
p('$source:', q.get('$source'), '$note:', q.get('$note'), 'count:', q.get('count'))
p('decode:', json.dumps(q.get('decode'), ensure_ascii=False)[:600])
rows = q['quests']
# pretend entries
p('placeholder rows:', sum(1 for r in rows if r.get('placeholder')))

# print rows with scenes complete
for r in rows:
    sc = r.get('sceneIds') or {}
    if sc.get('complete') or sc.get('begin'):
        p(f"q{r['id']:>4} stage={r['stage']} type={r['type']} owner={r['owner']} "
          f"begin={sc.get('begin')} progress={sc.get('progress')} complete={sc.get('complete')} "
          f"name={(r.get('name') or {}).get('ja')}")

p('=== stages.json ===')
s = load(RT / 'stages.json')
p('keys', list(s.keys()))
p('count', s.get('count'))
p('first stage', json.dumps(s['stages'][0], ensure_ascii=False)[:1500])
p('=== engine chapters.json ===')
ch = load(ENG / 'public/assets/real/tables/chapters.json')
p('keys', list(ch.keys()) if isinstance(ch, dict) else type(ch))
if isinstance(ch, dict):
    for k, v in ch.items():
        if isinstance(v, list):
            p(k, 'len', len(v), json.dumps(v[0], ensure_ascii=False)[:900] if v else '')
        else:
            p(k, json.dumps(v, ensure_ascii=False)[:400])
print('\n'.join(out))
