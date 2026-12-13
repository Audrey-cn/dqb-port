# W8-PACK survey #4: BGM sizes, SE id->cue names, cue_map entries shape.
# Run: .venv/bin/python -I pipeline/pack/survey_inputs4.py
import json
import os

AV = 'pipeline/out/av'
GOP = 'pipeline/out/data/gop'


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


cue_map = load(os.path.join(AV, 'cue_map.json'))
cbn = cue_map['cueByName']
entries = cue_map.get('entries')
print('== cue_map.entries type ==', type(entries).__name__,
      'len', len(entries) if hasattr(entries, '__len__') else '-')
if isinstance(entries, list) and entries:
    print(' entry keys:', sorted(entries[0].keys()))
    for e in entries[:3]:
        print(' ', json.dumps(e, ensure_ascii=False)[:260])

print()
print('== stage-1 BGM files sizes ==')
row = cue_map['stageBgmBindings'][1]['bindings']
picked = []
for k, v in row.items():
    if v.get('file'):
        f = os.path.join(AV, v['file'].split('av/')[1] if v['file'].startswith('av/') else v['file'])
        # file field is like "av/audio/bgm_22.opus" relative to pipeline/out/
        p = os.path.join('pipeline/out', v['file'])
        op = os.path.getsize(p)
        mp = os.path.join('pipeline/out/av/audio-aac', os.path.basename(p).replace('.opus', '.m4a'))
        ms = os.path.getsize(mp) if os.path.exists(mp) else -1
        picked.append((k, v['cueName'], os.path.basename(p), op, ms))
        print('  %-22s %-28s %-12s opus %7.2f MB  m4a %7.2f MB' % (
            k, v['cueName'], os.path.basename(p), op / 1048576, ms / 1048576))
print('  4-BGM totals: opus %.2f MB + m4a %.2f MB = %.2f MB' % (
    sum(p[3] for p in picked) / 1048576, sum(max(0, p[4]) for p in picked) / 1048576,
    (sum(p[3] for p in picked) + sum(max(0, p[4]) for p in picked)) / 1048576))

print()
print('== SEAsset rows for FootstepsAsset ids 86-89/99-102 ==')
se = {r['_key']: r for r in load(os.path.join(GOP, 'SEAsset.json'))['assetList']}
print(' SEAsset rows:', len(se), 'keys:', sorted(next(iter(se.values())).keys()))
for sid in (86, 87, 88, 89, 99, 100, 101, 102, 85, 84):
    r = se.get(sid)
    print('  SE %3s -> _FileName=%r label=%r' % (sid, (r or {}).get('_FileName'), (r or {}).get('_jlabel')))

print()
print('== candidate SE cue sizes ==')
want = ['se_kettei', 'se_kettei_craft', 'se_cursor', 'se_dig', 'se_cancel',
        'se_break_soil', 'se_break_stone', 'se_break_wood', 'se_break_sand',
        'se_hit_stone', 'se_hit_wood', 'se_hit_sand', 'se_locate_grass',
        'ME_DQ1_03_levelup']
tot_o = tot_m = 0
for n in want:
    e = cbn.get(n)
    if not e:
        print('  %-18s MISSING' % n)
        continue
    p = os.path.join('pipeline/out', e['file'])
    op = os.path.getsize(p) if os.path.exists(p) else -1
    mp = os.path.join('pipeline/out/av/audio-aac', os.path.basename(p).replace('.opus', '.m4a'))
    ms = os.path.getsize(mp) if os.path.exists(mp) else -1
    tot_o += max(0, op)
    tot_m += max(0, ms)
    print('  %-18s %-10s dur=%6dms opus %6.0f KB m4a %6.0f KB' % (
        n, e.get('kind'), e.get('durationMs', 0), max(0, op) / 1024, max(0, ms) / 1024))
print('  SE/ME totals: opus %.2f MB + m4a %.2f MB' % (tot_o / 1048576, tot_m / 1048576))

print()
print('== footstep/land cue names (FootstepsAsset rows 1-4) ==')
fs = {r['_key']: r for r in load(os.path.join(GOP, 'FootstepsAsset.json'))['assetList']}
for rid in (1, 2, 3, 4):
    r = fs[rid]
    names = {}
    for fld in ('_FootstepsSe', '_LandSe'):
        sid = r.get(fld)
        row = se.get(sid)
        names[fld] = (sid, row.get('_FileName') if row else None)
    print('  ground %d:' % rid, names)
