# W7.5-CINEMA survey: cutscene/timeline/eventscene tables + video mapping candidates.
# Run: .venv/bin/python -I pipeline/av/cinema_survey.py
import json
import os
import collections

GOP = 'pipeline/out/data/gop'
RUNTIME = 'pipeline/out/data/runtime'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop_rows(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return root.get('assetList', root if isinstance(root, list) else [])


def gop_map(name):
    return {r['_key']: r for r in gop_rows(name)}


print('== CutSceneAsset ==')
cs = gop_rows('CutSceneAsset')
print(' rows:', len(cs), 'keys:', sorted(cs[0].keys()) if cs else '-')
for r in cs[:20]:
    print(' ', {k: r.get(k) for k in sorted(r.keys()) if k not in ('_JLabel',)})

print()
print('== CutSceneCameraAsset ==')
cc = gop_rows('CutSceneCameraAsset')
print(' rows:', len(cc), 'keys:', sorted(cc[0].keys()) if cc else '-')
for r in cc[:6]:
    print(' ', {k: r.get(k) for k in sorted(r.keys()) if k not in ('_JLabel',)} )

print()
print('== CommonTimelineAsset ==')
ct = gop_rows('CommonTimelineAsset')
print(' rows:', len(ct), 'keys:', sorted(ct[0].keys()) if ct else '-')
for r in ct[:10]:
    print(' ', {k: r.get(k) for k in sorted(r.keys()) if k not in ('_JLabel',)})

print()
print('== TimelineListAsset ==')
tl = gop_rows('TimelineListAsset')
print(' rows:', len(tl), 'keys:', sorted(tl[0].keys()) if tl else '-')
for r in tl[:8]:
    print(' ', {k: r.get(k) for k in sorted(r.keys()) if k not in ('_JLabel',)})

print()
print('== StageStartEventAsset (camera cuts) ==')
ss = gop_rows('StageStartEventAsset')
print(' rows:', len(ss))
for r in ss:
    print(' ', {k: r.get(k) for k in ('_SelfId', '_jlabel', '_MonsterPop', 'CameraLookAtBlockPos', '_CameraLookAtDistance')})

print()
print('== movie/video-ish fields across gop tables ==')
for name in os.listdir(GOP):
    if not name.endswith('.json') or any(l in name for l in ('CH', 'DE', 'EN', 'ES', 'FR', 'IT', 'KR', 'LE', 'PB', 'TW', 'JP')):
        continue
    try:
        rows = gop_rows(name[:-5])
    except Exception:
        continue
    if not rows:
        continue
    keys = rows[0].keys()
    hit = [k for k in keys if any(w in k.lower() for w in ('movie', 'video', 'cutscene', 'usm', 'file'))]
    if hit and any(w in name for w in ('Cut', 'Movie', 'Video', 'Event', 'Timeline', 'Stage', 'Opening', 'Staff', 'Credit', 'End')):
        print(' ', name, 'rows=%d fields=%s' % (len(rows), hit))

print()
print('== quest scene id inventory (runtime/quests_all.json) ==')
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
per = collections.Counter()
scene_ids = collections.defaultdict(set)
for q in quests:
    if q.get('placeholder'):
        continue
    for f in ('begin', 'progress', 'complete'):
        sid = q['sceneIds'][f]
        if sid:
            per[(q['stage'], f)] += 1
            scene_ids[q['stage']].add(sid)
for st in sorted(scene_ids):
    ids = sorted(scene_ids[st])
    print(' stage %d: %d distinct scene ids, min=%d max=%d' % (st, len(ids), ids[0], ids[-1]))
print(' counts per (stage,field):', dict(sorted(per.items())))
