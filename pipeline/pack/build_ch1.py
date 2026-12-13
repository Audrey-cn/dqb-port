# W8-PACK: build the chapter-1 shippable asset pack into pipeline/out/pack/ch1/.
#
# Outputs: characters/ (trimmed GLBs), audio/ (opus+m4a pairs), world/ (ch1
# levels), tables/ (engine tables + runtime trio), blocks/ (atlas), ui/, icons/
# (ch1 item subset), manifest.json, distribution.json.
#
# Deterministic: all listings sorted; no timestamps. Inputs are read-only.
# Run: .venv/bin/python -I pipeline/pack/build_ch1.py
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_trim import read_glb, write_glb, trim_glb, joints_of  # noqa: E402

ART = 'pipeline/out/art'
AV = 'pipeline/out/av'
GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'
REAL = 'engine/public/assets/real'
OUT = 'pipeline/out/pack/ch1'

BUDGET_BYTES = 30 * 1024 * 1024
CAST_BUDGET_BYTES = 10 * 1024 * 1024


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def load_jsonl(path):
    with open(path, encoding='utf-8') as f:
        return [json.loads(line) for line in f]


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write('\n')


def copy(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copyfile(src, dst)
    return os.path.getsize(dst)


def mb(n):
    return n / (1024.0 * 1024.0)


manifest = []


def emit(asset_id, kind, path, source, meta):
    full = os.path.join(OUT, path)
    nbytes = os.path.getsize(full)
    manifest.append({
        'id': asset_id,
        'kind': kind,
        'path': path.replace(os.sep, '/'),
        'bytes': nbytes,
        'source': source,
        'meta': meta,
    })
    return nbytes


report = {'categories': {}}


def add_cat(cat, nbytes, count=1):
    row = report['categories'].setdefault(cat, {'bytes': 0, 'files': 0})
    row['bytes'] += nbytes
    row['files'] += count


# ---------------------------------------------------------------------------
print('== cast selection ==')
content = load(os.path.join(RUNTIME, 'content_index.json'))
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
actors = {r['_key']: r for r in load(os.path.join(GOP, 'DioramaActorAsset.json'))['assetList']}
models = {r['_key']: r for r in load(os.path.join(GOP, 'CharacterModelAsset.json'))['assetList']}
catalog = load(os.path.join(ART, 'characters/catalog.json'))
catalog_by_glb = {r['glb']: r for r in catalog['characters']}
town = {r['_key']: r for r in load_jsonl(os.path.join(JOINED, 'town_npc.jsonl'))}

# ch1 quest owners -> distinct body paths, ranked by quest count
owner_quests = {}
for q in quests:
    if q['stage'] == 1 and q['owner'] and not q.get('placeholder'):
        owner_quests[q['owner']] = owner_quests.get(q['owner'], 0) + 1
label_to_actor = {}
for aid, a in sorted(actors.items()):
    label_to_actor.setdefault(a.get('_jlabel') or '', []).append(aid)


def actor_body(aid):
    a = actors.get(aid)
    if a is None:
        return None
    m = models.get(a.get('_BodyModel'))
    return m.get('_Path') if m else None


owner_resolution = []
owner_bodies = []  # (priority_score, path, reason)
for oid, cnt in sorted(owner_quests.items(), key=lambda kv: (-kv[1], kv[0])):
    name = (town.get(oid) or {}).get('name', {}).get('ja')
    body = None
    via = None
    for aid in label_to_actor.get(name or '', []):
        body = actor_body(aid)
        via = 'actor %s by label %r' % (aid, name)
        break
    if body is None:
        actor_name = (town.get(oid) or {}).get('_ActorName')
        for aid, a in sorted(actors.items()):
            if a.get('_Name') == actor_name or aid == actor_name:
                body = actor_body(aid)
                via = 'actor %s by _ActorName %r' % (aid, actor_name)
                break
    if body is None:
        body = 'gra/chara/human/c003/e008/e008'
        via = 'fallback c003/e008 (no actor row)'
    owner_resolution.append({'owner': oid, 'name': name, 'quests': cnt,
                             'body': body, 'via': via})
    owner_bodies.append((cnt, body, 'quest-owner %s %r' % (oid, name)))
    print('  owner %s %-8r quests=%d body=%s (%s)' % (oid, name, cnt, body, via))

# header-referenced bodies by placement count (ch1 levels)
placement = {}
for lv in content['chapters']['1']['levels']:
    h = load(os.path.join(WORLD, lv['name'] + '.header.json'))
    for n in h.get('npcs', []):
        body = actor_body(n.get('npcId'))
        if body:
            placement[body] = placement.get(body, 0) + 1
print('  header bodies:', {p: c for p, c in sorted(placement.items(), key=lambda kv: -kv[1])})

MONSTERS = [
    ('gra/chara/monster/m001/e001/e001', 'combat slime'),
    ('gra/chara/monster/m012/e001/e001', 'combat knight'),
]
HERO = ('gra/chara/human/c001/e001/e001', 'player')

selection = [(100, HERO[0], HERO[1])]
for score, body, why in owner_bodies:
    selection.append((50 + score, body, why))
for body, cnt in sorted(placement.items(), key=lambda kv: (-kv[1], kv[0])):
    selection.append((cnt, body, 'ch1 level headers x%d' % cnt))
for body, why in MONSTERS:
    selection.append((90, body, why))

# dedupe keeping highest priority reason first; budget gate (required: hero,
# owner bodies, monsters; optional: header extras dropped first)
seen = set()
required = {HERO[0]} | {b for _, b, _ in owner_bodies} | {m[0] for m in MONSTERS}
ordered = []
for score, body, why in sorted(selection, key=lambda t: (-t[0], t[1])):
    if body in seen:
        continue
    seen.add(body)
    ordered.append((score, body, why))

cast_bytes = 0
cast_entries = []
for score, body, why in ordered:
    src_rel = body + '.glb'
    src = os.path.join(ART, 'characters', src_rel)
    if not os.path.exists(src):
        print('  SKIP (no GLB):', body, why)
        continue
    if body not in required:
        # estimate headroom with a dry read of original size
        if cast_bytes + os.path.getsize(src) > CAST_BUDGET_BYTES:
            print('  BUDGET-SKIP optional:', body, why)
            continue
    dst_rel = 'characters/' + src_rel
    dst = os.path.join(OUT, dst_rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    doc, bin_chunk = read_glb(src)
    joints_before = joints_of(doc)
    names_before = [a.get('name') for a in doc.get('animations') or []]
    new_doc, new_bin, trep = trim_glb(doc, bin_chunk)
    blob = write_glb(new_doc, new_bin)
    with open(dst, 'wb') as f:
        f.write(blob)
    # verification
    vdoc, vbin = read_glb(dst)
    joints_after = joints_of(vdoc)
    names_after = [a.get('name') for a in vdoc.get('animations') or []]
    assert joints_after == joints_before, 'joint count changed in %s' % body
    assert len(names_after) < len(names_before) or not names_before, 'clips not reduced in %s' % body
    assert set(names_after) <= set(names_before), 'clip set changed in %s' % body
    cat = catalog_by_glb.get('art/characters/' + src_rel, {})
    cat_clips = [c.get('name') for c in cat.get('clips', [])]
    engine_id = ('character:hero_c001' if 'c001/e001' in body else
                 'character:monster_m001' if 'm001/' in body else
                 'character:monster_m012_e001' if 'm012/e001' in body else
                 'character:npc_%s_%s' % tuple(body.split('/')[-3:-1]))
    nbytes = len(blob)
    cast_bytes += nbytes
    cast_entries.append({
        'body': body, 'engineId': engine_id, 'reason': why,
        'bytesIn': os.path.getsize(src), 'bytesOut': nbytes,
        'joints': joints_after,
        'clipsIn': names_before, 'clipsOut': names_after,
        'dropped': [n for n in names_before if n not in names_after],
    })
    emit(engine_id, 'model', dst_rel, 'pipeline/out/art/characters/' + src_rel,
         {'chapter': 1, 'priority': 'cast', 'role': why, 'joints': joints_after,
          'clips': names_after, 'trimmedFrom': os.path.getsize(src),
          'clipRule': 'cbbm_* locomotion/action core (spec/pack.md)'})
    add_cat('cast', nbytes)
    print('  CAST %-44s %7.2f -> %6.2f MB  clips %d->%d joints=%d  %s' % (
        body, mb(os.path.getsize(src)), mb(nbytes), len(names_before),
        len(names_after), joints_after, why))

print('  cast total: %.2f MB (budget %.0f MB) %s' % (
    mb(cast_bytes), mb(CAST_BUDGET_BYTES), 'OK' if cast_bytes <= CAST_BUDGET_BYTES else 'OVER'))

# ---------------------------------------------------------------------------
print('== audio pack ==')
cue_map = load(os.path.join(AV, 'cue_map.json'))
cbn = cue_map['cueByName']
se_asset = {r['_key']: r for r in load(os.path.join(GOP, 'SEAsset.json'))['assetList']}
fs_asset = {r['_key']: r for r in load(os.path.join(GOP, 'FootstepsAsset.json'))['assetList']}

bgm_picks = []
for slot, binding in sorted(cue_map['stageBgmBindings'][1]['bindings'].items()):
    if binding.get('file'):
        bgm_picks.append((slot, binding['cueName'], binding['bgmId']))
se_names = [
    ('confirm', 'se_kettei'), ('confirm-craft', 'se_kettei_craft'),
    ('menu', 'se_cursor'), ('dig', 'se_dig'),
    ('break-soil', 'se_break_soil'), ('break-stone', 'se_break_stone'),
    ('break-wood', 'se_break_wood'), ('break-sand', 'se_break_sand'),
    ('place', 'se_locate_grass'),
    ('hit-stone', 'se_hit_stone'), ('hit-wood', 'se_hit_wood'),
    ('hit-sand', 'se_hit_sand'),
]
for rid in (1, 2, 3, 4):  # FootstepsAsset ground rows: soil/stone/gravel/grass
    for fld, label in (('_FootstepsSe', 'footstep'), ('_LandSe', 'land')):
        sid = fs_asset[rid].get(fld)
        fn = (se_asset.get(sid) or {}).get('_FileName')
        if fn:
            se_names.append(('ground%d-%s' % (rid, label), fn))
se_names.append(('levelup', 'ME_DQ1_03_levelup'))

audio_bytes = 0
audio_picks = []


def pick_audio(asset_id_stem, cue_name, role):
    global audio_bytes
    ent = cbn.get(cue_name)
    if ent is None:
        print('  MISSING cue:', cue_name)
        return
    opus_src = os.path.join('pipeline/out', ent['file'])
    stem = os.path.basename(opus_src).rsplit('.', 1)[0]
    m4a_src = os.path.join(AV, 'audio-aac', stem + '.m4a')
    opus_dst = 'audio/' + stem + '.opus'
    m4a_dst = 'audio/' + stem + '.m4a'
    b1 = copy(opus_src, os.path.join(OUT, opus_dst))
    b2 = 0
    if os.path.exists(m4a_src):
        b2 = copy(m4a_src, os.path.join(OUT, m4a_dst))
    else:
        print('  WARN no m4a for', cue_name)
    meta = {'chapter': 1, 'priority': 'audio', 'role': role, 'cueName': cue_name,
            'cueKind': ent.get('kind'), 'durationMs': ent.get('durationMs'),
            'loop': ent.get('loop'), 'm4a': m4a_dst if b2 else None,
            'playMode': ent.get('playMode'), 'nrw': ent.get('nrw')}
    emit('audio:' + stem, 'audio', opus_dst, 'pipeline/out/' + ent['file'], meta)
    if b2:
        emit('audio:' + stem + '_m4a', 'audio', m4a_dst,
             'pipeline/out/av/audio-aac/' + stem + '.m4a', meta)
    audio_bytes += b1 + b2
    audio_picks.append({'stem': stem, 'cue': cue_name, 'role': role,
                        'bytes': b1 + b2, 'hasOpus': True, 'hasM4a': bool(b2)})
    print('  AUDIO %-12s %-26s %-16s %6.2f MB (opus+m4a)' % (
        stem, cue_name, role, mb(b1 + b2)))


for slot, cue_name, bgm_id in bgm_picks:
    pick_audio('bgm', cue_name, 'bgm:' + slot)
for role, cue_name in se_names:
    pick_audio('se', cue_name, role)
add_cat('audio', audio_bytes, len(audio_picks) * 2)
print('  audio total: %.2f MB (%d cues x2 codecs)' % (mb(audio_bytes), len(audio_picks)))

# ---------------------------------------------------------------------------
print('== levels (ch1) ==')
windex = load(os.path.join(WORLD, '_index.json'))['levels']
level_bytes = 0
for lv in content['chapters']['1']['levels']:
    name = lv['name']
    for ext in ('.blocks.bin', '.header.json'):
        src = os.path.join(WORLD, name + ext)
        dst = 'world/' + name + ext
        b = copy(src, os.path.join(OUT, dst))
        level_bytes += b
        if ext == '.blocks.bin':
            emit('world:' + name, 'world', dst,
                 'pipeline/out/world/' + name + ext,
                 {'chapter': 1, 'priority': 'level', 'header': 'world/' + name + '.header.json',
                  'cells': windex.get(name, {}).get('cells'),
                  'size': [windex.get(name, {}).get('sizeX'),
                           windex.get(name, {}).get('sizeY'),
                           windex.get(name, {}).get('sizeZ')]})
add_cat('levels', level_bytes, len(content['chapters']['1']['levels']))
print('  levels: %d, %.2f MB' % (len(content['chapters']['1']['levels']), mb(level_bytes)))

# ---------------------------------------------------------------------------
print('== tables ==')
table_bytes = 0
tables_src = os.path.join(REAL, 'tables')
for f in sorted(os.listdir(tables_src)):
    if not f.endswith('.json'):
        continue
    stem = f[:-5]
    b = copy(os.path.join(tables_src, f), os.path.join(OUT, 'tables', f))
    table_bytes += b
    emit(stem, 'table', 'tables/' + f, 'engine/public/assets/real/tables/' + f,
         {'chapter': 1, 'priority': 'first', 'enginePath': 'real/tables/' + f})
runtime_bytes = 0
for f in sorted(os.listdir(RUNTIME)):
    if not f.endswith('.json'):
        continue
    b = copy(os.path.join(RUNTIME, f), os.path.join(OUT, 'tables', 'runtime', f))
    runtime_bytes += b
    emit('table:runtime:' + f[:-5], 'table', 'tables/runtime/' + f,
         'pipeline/out/data/runtime/' + f,
         {'chapter': 1, 'priority': 'first', 'enginePath': 'real/tables/runtime/' + f})
add_cat('tables', table_bytes + runtime_bytes,
        len([f for f in os.listdir(tables_src) if f.endswith('.json')])
        + len([f for f in os.listdir(RUNTIME) if f.endswith('.json')]))
print('  tables: engine %d files %.2f MB + runtime %d files %.2f MB' % (
    len([f for f in os.listdir(tables_src) if f.endswith('.json')]), mb(table_bytes),
    len([f for f in os.listdir(RUNTIME) if f.endswith('.json')]), mb(runtime_bytes)))

# ---------------------------------------------------------------------------
print('== atlas + ui ==')
atlas_bytes = 0
for f in ('atlas.png', 'atlas.json'):
    src = os.path.join(REAL, 'blocks', f)
    kind = 'texture' if f.endswith('.png') else 'table'
    b = copy(src, os.path.join(OUT, 'blocks', f))
    atlas_bytes += b
    emit('block_atlas' if f.endswith('.png') else 'block_atlas_data', kind,
         'blocks/' + f, 'engine/public/assets/real/blocks/' + f,
         {'chapter': 1, 'priority': 'first', 'enginePath': 'real/blocks/' + f})
ui_bytes = 0
ui_files = []
ui_src = os.path.join(REAL, 'ui')
for dirpath, _d, files in sorted(os.walk(ui_src)):
    for f in sorted(files):
        rel = os.path.relpath(os.path.join(dirpath, f), ui_src).replace(os.sep, '/')
        b = copy(os.path.join(dirpath, f), os.path.join(OUT, 'ui', rel))
        ui_bytes += b
        ui_files.append(rel)
        kind = 'texture' if f.endswith(('.png', '.jpg')) else 'table'
        emit('ui:' + rel.rsplit('.', 1)[0].replace('/', '_'), kind, 'ui/' + rel,
             'engine/public/assets/real/ui/' + rel,
             {'chapter': 1, 'priority': 'first', 'enginePath': 'real/ui/' + rel})
add_cat('atlas', atlas_bytes, 2)
add_cat('ui', ui_bytes, len(ui_files))
print('  atlas: %.2f MB  ui: %d files %.2f MB' % (mb(atlas_bytes), len(ui_files), mb(ui_bytes)))

# ---------------------------------------------------------------------------
print('== icons subset (ch1 item ids) ==')
ch1_items = set()
for q in quests:
    if q['stage'] != 1 or q.get('placeholder'):
        continue
    if q['rewards']['item']:
        ch1_items.add(q['rewards']['item'])
    for it in q['conditionItems']:
        if it:
            ch1_items.add(it)
    if q['condition']['kind'] == 'gather' and q['condition']['target']:
        ch1_items.add(q['condition']['target'])
stage1 = load_jsonl(os.path.join(JOINED, 'stage.jsonl'))
for row in stage1:
    if row['_key'] != 1:
        continue
    for it, num in zip(row['_Items'], row['_ItemNums']):
        if it and num:
            ch1_items.add(it)
rec_rows = load_jsonl(os.path.join(JOINED, 'craft_recipe.jsonl'))
for r in rec_rows:
    lv = r.get('_StageLevels') or [99] * 4
    if lv[0] != 99:
        if r.get('_Item'):
            ch1_items.add(r['_Item'])
        for m in r.get('_Materials') or []:
            if m:
                ch1_items.add(m)
icons_index = load(os.path.join(REAL, 'icons/index.json'))
item_icon = {row['item']: row for row in icons_index['items']}
icon_files = {}
for item in sorted(ch1_items):
    row = item_icon.get(item)
    if not row:
        continue
    icon_files[row['icon']] = row['png']
icon_bytes = 0
for icon_id, png in sorted(icon_files.items()):
    src = os.path.join('pipeline/out', png) if png.startswith('art/') else os.path.join(REAL, 'icons', os.path.basename(png))
    if not os.path.exists(src):
        src = os.path.join(ART, 'icons', os.path.basename(png))
    b = copy(src, os.path.join(OUT, 'icons', os.path.basename(png)))
    icon_bytes += b
    emit('icon:%d' % icon_id, 'texture', 'icons/' + os.path.basename(png),
         png, {'chapter': 1, 'priority': 'hud', 'items': sorted(
             i for i in ch1_items if item_icon.get(i, {}).get('icon') == icon_id)[:12]})
add_cat('icons', icon_bytes, len(icon_files))
print('  ch1 items: %d -> unique icons: %d, %.2f MB' % (
    len(ch1_items), len(icon_files), mb(icon_bytes)))

# ---------------------------------------------------------------------------
print('== manifest + distribution ==')
manifest.sort(key=lambda e: (e['kind'], e['id']))
total = sum(e['bytes'] for e in manifest)
# files on disk include both audio twins; manifest bytes counts each emitted entry
pack_dir_bytes = sum(os.path.getsize(os.path.join(dp, f))
                    for dp, _d, fs in os.walk(OUT) for f in fs
                    if not f.endswith(('manifest.json', 'distribution.json')))
dump(os.path.join(OUT, 'manifest.json'), manifest)

stream_later = {
    'bgpTextures': {'bytes': sum(os.path.getsize(os.path.join(dp, f))
                                 for dp, _d, fs in os.walk(ART + '/bgp/textures') for f in fs),
                    'note': 'per-part lazy load (W6-D); KTX2 target, see spec/mobile.md'},
    'fullCastExtras': {'bytes': sum(os.path.getsize(os.path.join(ART, 'characters', b + '.glb'))
                                   for b in placement if b + '.glb' and os.path.exists(os.path.join(ART, 'characters', b + '.glb'))
                                   and ('characters/' + b + '.glb') not in {e['path'] for e in manifest}),
                       'note': 'remaining ch1 header bodies + all ch2-4 casts'},
    'otherChaptersLevels': {'bytes': sum(windex[n]['binBytes']
                                         for ch in ('2', '3', '4', '5')
                                         for n in [lv['name'] for lv in content['chapters'][ch]['levels']]
                                         if n in windex),
                            'note': 'ch2-4 + free-craft levels'},
    'remainingAudio': {'bytes': sum(os.path.getsize(os.path.join(dp, f))
                                    for dp, _d, fs in os.walk(AV + '/audio') for f in fs),
                       'note': 'other BGM/SE/ME cues (single codec shown; dual in av/audio-aac)'},
    'video': {'bytes': sum(os.path.getsize(os.path.join(AV, 'video', f))
                           for f in os.listdir(AV + '/video') if not f.startswith('_')),
              'note': 'opening/ending cutscenes: stream only (spec/mobile.md §1)'},
}
distribution = {
    '$source': 'pipeline/pack/build_ch1.py (W8-PACK)',
    '$note': ('Chapter-1 first-play pack. Sizes are on-disk bytes measured at '
              'build time. manifest.json entries use the engine real/manifest '
              'shape {id,kind,path,bytes,source,meta}; paths are pack-relative '
              'and meta.enginePath records the engine target where applicable. '
              'Cast GLBs are animation-trimmed (joints/textures preserved).'),
    'capBytes': BUDGET_BYTES,
    'totalBytes': pack_dir_bytes,
    'manifestBytes': total,
    'withinCap': pack_dir_bytes <= BUDGET_BYTES,
    'categories': report['categories'],
    'castBudgetBytes': CAST_BUDGET_BYTES,
    'castBytes': cast_bytes,
    'cast': cast_entries,
    'ownerResolution': owner_resolution,
    'audioPicks': audio_picks,
    'fadeProfiles': cue_map.get('fadeProfiles'),
    'iconItems': sorted(ch1_items),
    'streamLater': stream_later,
    'counts': {'manifestEntries': len(manifest),
               'levels': len(content['chapters']['1']['levels']),
               'icons': len(icon_files),
               'audioCues': len(audio_picks)},
}
dump(os.path.join(OUT, 'distribution.json'), distribution)

print()
print('=' * 64)
print('CATEGORY'.ljust(14), 'FILES', '      MB')
for cat in sorted(report['categories']):
    row = report['categories'][cat]
    print(cat.ljust(14), str(row['files']).rjust(5), ('%8.2f' % mb(row['bytes'])).rjust(10))
print('TOTAL on disk'.ljust(14), ''.rjust(5), ('%8.2f' % mb(pack_dir_bytes)).rjust(10),
      'cap 30.00', 'OK' if pack_dir_bytes <= BUDGET_BYTES else 'OVER')
print('manifest entries:', len(manifest))
print('stream-later pool: %.2f MB' % mb(sum(v['bytes'] for v in stream_later.values())))
