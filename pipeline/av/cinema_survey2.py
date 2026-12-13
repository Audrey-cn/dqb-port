# W7.5-CINEMA survey 2: farewell/end-quest/cutscene scene rows.
# Run: .venv/bin/python -I pipeline/av/cinema_survey2.py
import json
import os

GOP = 'pipeline/out/data/gop'
RUNTIME = 'pipeline/out/data/runtime'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop_map(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


print('== chapters.json end quests ==')
ch = load('engine/dist/assets/real/tables/chapters.json')
for c in ch['chapters']:
    print(' ch%s stage=%s startLevel=%s stageStartEvent=%s stageResult=%s endQuest=%s %r next=%s' % (
        c['id'], c['stageId'], c.get('startLevel'), c.get('stageStartEvent'),
        c.get('stageResult'), c.get('endQuest'), c.get('endQuestName'), c.get('nextChapter')))

print()
print('== farewell scene ids (StageClearEvent m_targetEventScene, spec/stages.md 1.3) ==')
farewell = {1: 0x30A2, 2: 0x746, 3: 0x97, 4: 0x30A2}
scenes = {st: gop_map('EventScene%dAsset' % st) for st in (1, 2, 3, 4)}
scenes_en = {st: gop_map('EventScene%dAssetEN' % st) for st in (1, 2, 3, 4)}
for st, sid in sorted(farewell.items()):
    row = scenes[st].get(sid)
    en = scenes_en[st].get(sid)
    print(' stage %d -> scene %d (%s): %r' % (
        st, sid, 'EventScene%dAsset' % st,
        (row or {}).get('_jlabel') or ((row or {}).get('_Text') or '')[:60]))
    print('    cmd=%s args=%s text=%r' % (
        (row or {}).get('_Command'), (row or {}).get('_Args'),
        ((row or {}).get('_Text') or '')[:90]))
    print('    en=%r' % ((en or {}).get('_Text') or '')[:90])

print()
print('== end quests: complete scenes ==')
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
by_id = {q['id']: q for q in quests}
for c in ch['chapters']:
    qid = c.get('endQuest')
    q = by_id.get(qid)
    if not q:
        print(' ch%s endQuest %s MISSING' % (c['id'], qid))
        continue
    sid = q['sceneIds']['complete']
    row = scenes[q['stage']].get(sid)
    print(' ch%s q%-4d %-28r type=%s completeScene=%d text=%r' % (
        c['id'], qid, q['name']['ja'], q['type'], sid,
        ((row or {}).get('_Text') or '')[:70]))

print()
print('== CutSceneAsset command census ==')
cs = gop_map('CutSceneAsset')
import collections
cc = collections.Counter(r.get('_Command') for r in cs.values())
print(' rows=%d command histogram: %s' % (len(cs), dict(sorted(cc.items()))))
labels = [(r['_key'], r.get('_jlabel'), r.get('_Command'), (r.get('_Text') or '')[:40])
          for r in cs.values() if r.get('_jlabel')]
print(' labelled rows (%d):' % len(labels))
for row in labels[:20]:
    print('  ', row)

print()
print('== CutSceneCameraAsset whole-duration census ==')
cca = gop_map('CutSceneCameraAsset')
durs = [r.get('_WholeDuration', 0) for r in cca.values() if r.get('_WholeDuration')]
print(' rows=%d with duration=%d total=%.1fs max=%.1fs' % (
    len(cca), len(durs), sum(durs), max(durs) if durs else 0))
