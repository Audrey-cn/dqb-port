# W9-PREP2: four-chapter content audit.
# Emits pipeline/out/data/runtime/audit.json and prints the report tables.
# Run: .venv/bin/python -I pipeline/data/audit_content.py
import json
import os
import collections

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'
ART = 'pipeline/out/art'
REAL = 'engine/public/assets/real'
OUT_JSON = os.path.join(RUNTIME, 'audit.json')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


def jsonl(name):
    with open(os.path.join(JOINED, name), encoding='utf-8') as f:
        return [json.loads(line) for line in f]


def jsonl_by_key(name):
    return {r['_key']: r for r in jsonl(name)}


def exists(path):
    return os.path.exists(path)


# ---------------------------------------------------------------------------
# sources
stages_doc = load(os.path.join(RUNTIME, 'stages.json'))
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
content = load(os.path.join(RUNTIME, 'content_index.json'))
windex = load(os.path.join(WORLD, '_index.json'))['levels']
catalog = load(os.path.join(ART, 'characters/catalog.json'))
catalog_paths = {r['glb'] for r in catalog['characters']}

items = jsonl_by_key('item.jsonl')
rooms = jsonl_by_key('room.jsonl')
stations = jsonl_by_key('craft_station.jsonl')
town = jsonl_by_key('town_npc.jsonl')
recipes = jsonl('craft_recipe.jsonl')
dioramas = gop('DioramaAsset')
resources = gop('DioramaResourceAsset')
actors = gop('DioramaActorAsset')
models = gop('CharacterModelAsset')
bgp = gop('BGPartsAsset')
room_objects = gop('RoomObjectAsset')
tutorial = list(gop('TutorialAsset').values())
scene_tables = {}
scene_en_tables = {}
for st, name in ((0, 'EventScene1Asset'), (1, 'EventScene1Asset'), (2, 'EventScene2Asset'),
                 (3, 'EventScene3Asset'), (4, 'EventScene4Asset'), (5, 'EventSceneFreeAsset')):
    scene_tables[st] = gop(name)
    scene_en_tables[st] = gop(name + 'EN')

bgp_glb = {f[:-4] for f in os.listdir(os.path.join(ART, 'bgp')) if f.endswith('.glb')}

# ---------------------------------------------------------------------------
# resolvers


def owner_body(owner_id):
    """TownNpc key -> (bodyPath, via) or (None, reason)."""
    t = town.get(owner_id)
    if t is None:
        return None, 'no TownNpcAsset row'
    name = (t.get('name') or {}).get('ja') or t.get('_jlabel')
    by_label = sorted(aid for aid, a in actors.items() if (a.get('_jlabel') or '') == (name or ''))
    cands = by_label or []
    if not cands:
        an = t.get('_ActorName')
        cands = [aid for aid, a in sorted(actors.items())
                 if a.get('_Name') == an or aid == an]
    for aid in cands:
        a = actors[aid]
        m = models.get(a.get('_BodyModel'))
        if m and m.get('_Path'):
            return m['_Path'], 'actor %d' % aid
    return None, 'no actor/body row for %r' % name


def body_status(path):
    if path is None:
        return 'no-body'
    glb_rel = 'art/characters/%s.glb' % path
    in_catalog = glb_rel in catalog_paths
    on_disk = exists(os.path.join('pipeline/out', glb_rel))
    if in_catalog and on_disk:
        return 'ok'
    if on_disk:
        return 'glb-not-in-catalog'
    return 'glb-missing'


def item_ok(iid):
    return iid == 0 or iid in items


# ---------------------------------------------------------------------------
# 1. per-chapter metrics
print('=' * 78)
print('1. PER-CHAPTER METRICS')
print('=' * 78)

chapter_rows = {}
for sid in (0, 1, 2, 3, 4, 5, 6):
    st = next(s for s in stages_doc['stages'] if s['id'] == sid)
    qs = [q for q in quests if q['stage'] == sid and not q.get('placeholder')]
    kinds = collections.Counter(q['condition']['kind'] for q in qs)
    owners = sorted({q['owner'] for q in qs if q['owner']})
    owner_rows = []
    owner_ok = 0
    for oid in owners:
        body, via = owner_body(oid)
        status = body_status(body)
        if status == 'ok':
            owner_ok += 1
        owner_rows.append({'owner': oid,
                           'name': (town.get(oid) or {}).get('name', {}).get('ja'),
                           'body': body, 'via': via, 'status': status})
    rewards_total = sum(1 for q in qs if q['rewards']['item'] or q['rewards']['townNpc'])
    rewards_ok = sum(1 for q in qs
                     if item_ok(q['rewards']['item'])
                     and (q['rewards']['townNpc'] == 0 or q['rewards']['townNpc'] in town)
                     and (q['rewards']['item'] or q['rewards']['townNpc']))
    dios = [d for d in dioramas.values() if d.get('_Stage') == sid]
    dio_rows = []
    dio_missing_level = []
    dio_no_resource = []
    for d in sorted(dios, key=lambda r: r['_key']):
        r = resources.get(d.get('_Resource'))
        fname = (r or {}).get('_FileName') or ''
        if not fname:
            dio_no_resource.append(d['_key'])
            level_state = 'no-resource'
        elif fname in windex:
            level_state = 'on-disk'
        else:
            level_state = 'missing-file'
            dio_missing_level.append(fname)
        dio_rows.append({'id': d['_key'], 'label': d.get('_jlabel') or None,
                         'resource': d.get('_Resource') or 0, 'level': fname or None,
                         'levelState': level_state,
                         'contents': d.get('_DioramaContents') or 0,
                         'fixed': d.get('Fixed')})
    levels = st.get('levels') or []
    lv_present = sum(1 for n in levels if n in windex)
    roots = sorted(q['id'] for q in qs
                   if not any(q['prerequisites']) and not q['manualStart'])
    chapter_rows[sid] = {
        'stageId': sid,
        'name': st['name']['ja'],
        'chapter': st.get('chapter'),
        'quests': len(qs),
        'conditionKinds': dict(sorted(kinds.items())),
        'decodable': sum(v for k, v in kinds.items() if k != 'talk'),
        'talk': kinds.get('talk', 0),
        'owners': owner_rows,
        'ownersResolved': owner_ok,
        'ownersTotal': len(owner_rows),
        'rewardsResolved': rewards_ok,
        'rewardsTotal': rewards_total,
        'levelsAttributed': len(levels),
        'levelsPresent': lv_present,
        'dioramas': len(dio_rows),
        'dioramasNoResource': dio_no_resource,
        'dioramasMissingLevel': sorted(set(dio_missing_level)),
        'dioramaRows': dio_rows,
        'rootQuests': roots,
        'startDiorama': st.get('startDiorama'),
        'townDiorama': st.get('townDiorama'),
        'stageStartEvent': st.get('stageStartEvent'),
    }
    print(' stage %d %-14s quests=%3d decodable=%2d talk=%2d owners %d/%d ok  '
          'rewards %d/%d  levels %d/%d  dioramas %d (no-resource %d, missing-file %d)  roots=%s' % (
              sid, st['name']['ja'], len(qs), chapter_rows[sid]['decodable'],
              chapter_rows[sid]['talk'], owner_ok, len(owner_rows), rewards_ok,
              rewards_total, lv_present, len(levels), len(dio_rows),
              len(dio_no_resource), len(set(dio_missing_level)), roots))

# ---------------------------------------------------------------------------
# 2. blocking gap list
print()
print('=' * 78)
print('2. GAP LIST (ranked)')
print('=' * 78)

gaps = []


def gap(severity, category, where, detail, count, evidence):
    gaps.append({'severity': severity, 'category': category, 'where': where,
                 'detail': detail, 'count': count, 'evidence': evidence})
    print(' [%s] %-22s %-10s x%-4d %s' % (severity, category, where, count, detail))


# 2a. dioramas without exported level
for sid in (1, 2, 3, 4):
    rows = [d for d in chapter_rows[sid]['dioramaRows'] if d['levelState'] != 'on-disk']
    named = [d for d in rows if d['label'] and any(
        w in d['label'] for w in ('拠点', 'クエスト', '扉', '開始'))]
    if rows:
        sev = 'blocking' if named else 'cosmetic'
        gap(sev, 'diorama-level', 'stage %d' % sid,
            '%d dioramas without exported level (%d look story-critical: %s); '
            'rows carry _Resource=0 (never named a level; cut/unplaceable content)' % (
                len(rows), len(named), ', '.join(d['label'] or str(d['id']) for d in named[:4])),
            len(rows), 'DioramaAsset._Resource -> DioramaResourceAsset._FileName vs world/_index.json')
    if chapter_rows[sid]['dioramasNoResource']:
        gap('cosmetic', 'diorama-no-resource', 'stage %d' % sid,
            'diorama rows with no _Resource/_Biome/Fixed (unplaceable; no quest marker or '
            'condition references them): %s' % chapter_rows[sid]['dioramasNoResource'][:12],
            len(chapter_rows[sid]['dioramasNoResource']), 'DioramaAsset._Resource == 0')

# 2b. NPC body GLBs
for sid in (1, 2, 3, 4):
    bad = [o for o in chapter_rows[sid]['owners'] if o['status'] != 'ok']
    if bad:
        gap('blocking', 'npc-body-glb', 'stage %d' % sid,
            'quest owners without usable body GLB: %s' % ', '.join(
                '%s(%s:%s)' % (o['name'], o['owner'], o['status']) for o in bad),
            len(bad), 'TownNpcAsset -> DioramaActorAsset._BodyModel -> CharacterModelAsset._Path -> art/characters')
# header npcs per chapter (placement side)
for sid in (1, 2, 3, 4):
    missing = collections.Counter()
    total = 0
    for lv in content['chapters'][str(sid)]['levels']:
        hp = os.path.join(WORLD, lv['name'] + '.header.json')
        if not exists(hp):
            continue
        h = load(hp)
        for n in h.get('npcs', []):
            total += 1
            a = actors.get(n.get('npcId'))
            m = models.get(a.get('_BodyModel')) if a else None
            p = m.get('_Path') if m else None
            if body_status(p) != 'ok':
                missing[p or 'no-body:%s' % n.get('npcId')] += 1
    if missing:
        gap('cosmetic', 'header-npc-body', 'stage %d' % sid,
            'level-header NPC placements with no body GLB (engine falls back to c003/e008): %s'
            % dict(missing.most_common(6)),
            sum(missing.values()), 'world/*.header.json npcs -> DioramaActorAsset')

# 2c. stations / room objects without BGParts model
item_use = gop('ItemUseAsset')
station_missing = []
station_ok = 0
for sid, s in sorted(stations.items()):
    if sid == 0:
        continue
    iid = s.get('_ItemId') or 0
    if iid == 0:
        continue  # placeholder row (e.g. station 100: empty label, item 0)
    item = items.get(iid)
    use_id = (item or {}).get('_ItemUse') or 0
    part = (item_use.get(use_id) or {}).get('_BGParts') or 0
    glb_ok = str(part) in bgp_glb if part else False
    if not part or not glb_ok:
        station_missing.append({'station': sid, 'label': s.get('_jlabel'),
                                'item': iid, 'itemUse': use_id, 'bgParts': part, 'glb': glb_ok})
    else:
        station_ok += 1
if station_missing:
    gap('blocking', 'station-bgp', 'all',
        'craft stations without BGParts GLB: %s' % ', '.join(
            '%s(item %s, part %s)' % (s['label'] or s['station'], s['item'], s['bgParts'])
            for s in station_missing[:6]),
        len(station_missing), 'CraftStationAsset._ItemId -> ItemAsset._ItemUse -> ItemUseAsset._BGParts -> art/bgp/<key>.glb')
print(' station BGParts route: %d ok / %d total' % (station_ok, station_ok + len(station_missing)))

# room objects used by room-type quests (type 7) + full requirement set
room_req_ids = set()
for q in quests:
    if q['condition']['kind'] == 'room' and q['condition'].get('targetTable') == 'RoomAsset':
        rid = q['condition']['target']
        r = rooms.get(rid)
        if r:
            for o in r.get('_Objects') or []:
                if o:
                    room_req_ids.add(o)
ro_missing = []
for oid in sorted(room_req_ids):
    ro = room_objects.get(oid)
    if ro is None:
        ro_missing.append((oid, 'no-room-object-row'))
        continue
    # reverse: BGPartsAsset rows whose _RoomObject == oid
    parts = [k for k, b in bgp.items() if b.get('_RoomObject') == oid]
    if not parts:
        # block-backed objects (category 3) are fine
        continue
    if not any(str(p) in bgp_glb for p in parts):
        ro_missing.append((oid, 'bgparts-without-glb:%s' % parts[:3]))
if ro_missing:
    gap('blocking', 'room-object-bgp', 'ch1-4 rooms',
        'room-requirement objects with no BGParts GLB: %s' % ro_missing[:8],
        len(ro_missing), 'RoomAsset._Objects -> BGPartsAsset._RoomObject -> art/bgp/<key>.glb')
print(' room-requirement objects: %d distinct (from room-type quests); '
      'bgpart-backed with GLB: %d; missing: %d' % (
          len(room_req_ids), sum(1 for oid in room_req_ids
                                 if any(str(k) in bgp_glb for k, b in bgp.items()
                                         if b.get('_RoomObject') == oid)),
          len(ro_missing)))

# engine curated bgp subset (ship-side)
engine_bgp = {f[:-4] for f in os.listdir(os.path.join(REAL, 'bgp')) if f.endswith('.glb')}
need_parts = set()
for oid in sorted(room_req_ids):
    for k, b in bgp.items():
        if b.get('_RoomObject') == oid and str(k) in bgp_glb:
            need_parts.add(str(k))
not_shipped = sorted(p for p in need_parts if p not in engine_bgp)
if not_shipped:
    gap('cosmetic', 'bgp-not-curated', 'engine real/bgp',
        '%d room-requirement parts exported but not in the engine curated set (rooms render without them)' % len(not_shipped),
        len(not_shipped), 'engine/public/assets/real/bgp vs art/bgp')

# 2d. deleted / unimplemented quest types
deleted = [q for q in quests if q['type'] == 0 and not q.get('placeholder')]
if deleted:
    gap('cosmetic', 'cut-quest', 'mixed',
        'quest rows marked 削除/没 (type 0): %s' % [q['id'] for q in deleted],
        len(deleted), 'quest.jsonl _QuestType == 0 (CanComplete 0x677A40 default = always true)')

# 2e. localized text coverage (cosmetic)
text_gaps = {}
for sid in (1, 2, 3, 4):
    qs = [q for q in quests if q['stage'] == sid]
    name_no_en = sum(1 for q in qs if not q['name'].get('en'))
    tbl = scene_tables[sid]
    en = scene_en_tables[sid]
    scene_no_en = 0
    scene_checked = 0
    for q in qs:
        for field in ('begin', 'progress', 'complete'):
            sidv = q['sceneIds'][field]
            if sidv and sidv in tbl:
                scene_checked += 1
                ja = (tbl[sidv].get('_Text') or '')
                ent = (en.get(sidv) or {}).get('_Text') or ''
                if ja and not ent:
                    scene_no_en += 1
    text_gaps[sid] = {'questNameNoEn': name_no_en, 'sceneNoEn': scene_no_en,
                      'sceneChecked': scene_checked}
    gap('cosmetic', 'text-locale', 'stage %d' % sid,
        'quest names without EN: %d/%d; scene rows with JA but empty EN: %d/%d' % (
            name_no_en, len(qs), scene_no_en, scene_checked),
        name_no_en + scene_no_en, 'quest.jsonl name.en + EventScene*AssetEN._Text')

# 2f. onboarding entries only exist for chapter 1
onb = content.get('onboarding') or {}
onb_ch = onb.get('chapter')
if onb_ch != 1:
    gap('cosmetic', 'onboarding', 'ch2-4', 'content_index.onboarding covers chapter %s only' % onb_ch,
        3, 'content_index.json onboarding')
gap('cosmetic', 'onboarding', 'ch2-4',
    'no onboarding/root-quest bootstrap entries beyond ch1 (root quests computed per chapter in this audit)',
    3, 'spec/stages.md 3 (ch1 only)')

# 2g. recipes without station (per chapter unlock) - informational
recipe_no_station = 0
st_recipe_ids = set()
for s in stations.values():
    for r in (s.get('_Recipes') or []) + (s.get('_RecipeExs') or []):
        if r:
            st_recipe_ids.add(r)
for r in recipes:
    if r['_key'] and r['_key'] not in st_recipe_ids:
        recipe_no_station += 1
gap('cosmetic', 'recipe-no-station', 'all',
    'recipes never referenced by any CraftStationAsset._Recipes/_RecipeExs (free-craft/quest-locked): %d' % recipe_no_station,
    recipe_no_station, 'craft_recipe.jsonl vs craft_station.jsonl')

# ---------------------------------------------------------------------------
# 3. opaque quest types
print()
print('=' * 78)
print('3. OPAQUE (talk) QUEST TYPES')
print('=' * 78)

talk_quests = [q for q in quests if q['condition']['kind'] == 'talk' and not q.get('placeholder')]
per_type = collections.Counter(q['type'] for q in talk_quests)
per_chapter_talk = collections.Counter(q['stage'] for q in talk_quests)
shape_counter = collections.Counter()
for q in talk_quests:
    a = tuple(q['completeArgs'] or (0, 0, 0))
    shape = ('nonzero' if a[0] else '0', 'nonzero' if a[1] else '0', 'nonzero' if a[2] else '0')
    shape_counter[shape] += 1
print(' talk quests total: %d of %d' % (len(talk_quests), sum(1 for q in quests if not q.get('placeholder'))))
print(' per chapter:', dict(sorted(per_chapter_talk.items())))
print(' per type:', dict(sorted(per_type.items())))
print(' top 5 completeArgs shapes (x,y,z each nonzero|0):')
top_shapes = []
for shape, n in shape_counter.most_common(5):
    print('   %s x%d' % (shape, n))
    top_shapes.append({'shape': shape, 'count': n})
# representative examples for the top shapes
shape_examples = {}
for q in talk_quests:
    a = tuple(q['completeArgs'] or (0, 0, 0))
    shape = ('nonzero' if a[0] else '0', 'nonzero' if a[1] else '0', 'nonzero' if a[2] else '0')
    shape_examples.setdefault(shape, []).append(
        {'id': q['id'], 'type': q['type'], 'args': list(a), 'label': q.get('editorLabel')})

opaque = {
    'total': len(talk_quests),
    'totalQuests': sum(1 for q in quests if not q.get('placeholder')),
    'perChapter': dict(sorted(per_chapter_talk.items())),
    'perType': dict(sorted(per_type.items())),
    'topShapes': [dict(s, examples=shape_examples[s['shape']][:3]) for s in top_shapes],
    'typeNotes': {t: q['condition'].get('note') for t, q in
                  {q['type']: q for q in talk_quests}.items()},
}

# ---------------------------------------------------------------------------
# 4. unattributed levels
print()
print('=' * 78)
print('4. UNATTRIBUTED LEVELS')
print('=' * 78)

unattr = content.get('unattributedLevels') or []
print(' unattributed count:', len(unattr))
by_guess = collections.Counter(u.get('stageGuess') for u in unattr)
print(' existing name-rule guess distribution:', dict(sorted(by_guess.items(), key=lambda kv: (kv[0] is None, kv[0]))))
prefix_counter = collections.Counter()
for u in unattr:
    n = u['name']
    if n.startswith('stage0') and len(n) > 7 and n[6].isdigit():
        prefix_counter['stage0%d_*' % int(n[6])] += 1
    elif n.startswith('stage') and len(n) > 6 and n[5].isdigit():
        prefix_counter['stage%d_*' % int(n[5])] += 1
    elif n.startswith('freecraft'):
        prefix_counter['freecraft_*'] += 1
    elif n.startswith('pub'):
        prefix_counter['pub*'] += 1
    elif n.startswith('boss'):
        prefix_counter['boss*'] += 1
    elif n.startswith('diorama'):
        prefix_counter['dioramaNNN'] += 1
    else:
        prefix_counter['other:' + n.split('_')[0]] += 1
print(' prefix distribution:', dict(prefix_counter.most_common()))

# Rule proposals:
#  A name-prefix refined: stage0N/stageN -> N, bossN -> N, freecraft -> 5, pub/diorama -> 0
#  B DioramaResourceAsset orphan check: resource rows whose FileName is unattributed
#     -> attribute via the diorama rows that share the resource KEY elsewhere? (none)
#  C header npcs -> actor ids: actors have _SelfId ranges per stage? not reliable.
resolved_by_rule = 0
rule_conflicts = []
rule_rows = []
resource_by_file = {}
for r in resources.values():
    fn = r.get('_FileName') or ''
    if fn:
        resource_by_file.setdefault(fn, []).append(r['_key'])
for u in unattr:
    n = u['name']
    guess = None
    reason = 'unresolved'
    if n.startswith('stage0') and len(n) > 7 and n[6].isdigit():
        guess = int(n[6])
        reason = 'name:stage0N'
    elif n.startswith('stage') and len(n) > 6 and n[5].isdigit():
        guess = int(n[5])
        reason = 'name:stageN'
    elif n.startswith('boss') and len(n) > 4 and n[4].isdigit():
        guess = int(n[4])
        reason = 'name:bossN (chapter boss floor)'
    elif n.startswith('freecraft'):
        guess = 5
        reason = 'name:freecraft'
    elif n.startswith('pub') or n.startswith('diorama'):
        guess = 0
        reason = 'name:pub/diorama (debug)'
    res_keys = resource_by_file.get(n)
    if res_keys:
        # resource exists but no diorama stamps it; cannot confirm stage
        reason += ' +DioramaResource(orphan keys %s)' % res_keys[:3]
    old = u.get('stageGuess')
    if guess is not None:
        resolved_by_rule += 1
        if old is not None and old != guess:
            rule_conflicts.append({'name': n, 'nameRuleOld': old, 'refined': guess})
    rule_rows.append({'name': n, 'stageGuess': guess, 'reason': reason,
                      'oldGuess': old, 'resourceKeys': res_keys or []})
print(' refined name-rule resolves: %d / %d; conflicts with old guess: %d' % (
    resolved_by_rule, len(unattr), len(rule_conflicts)))
for c in rule_conflicts[:10]:
    print('   conflict:', c)
unresolved_names = [r['name'] for r in rule_rows if r['stageGuess'] is None]
print(' still unresolved:', len(unresolved_names), unresolved_names[:10])

unattributed = {
    'total': len(unattr),
    'oldGuessDistribution': {str(k): v for k, v in sorted(by_guess.items(), key=lambda kv: (kv[0] is None, kv[0]))},
    'prefixDistribution': dict(prefix_counter.most_common()),
    'refinedRule': ('name:stage0N|stageN->N, bossN->N (chapter boss floors), '
                    'freecraft->5, pub*/dioramaNNN->0; DioramaResource orphan keys noted'),
    'refinedResolved': resolved_by_rule,
    'conflicts': rule_conflicts,
    'unresolved': unresolved_names,
    'rows': rule_rows,
}

# ---------------------------------------------------------------------------
# write audit.json
audit = {
    '$source': 'pipeline/data/audit_content.py (W9-PREP2)',
    '$note': ('Four-chapter content audit over runtime/{stages,quests_all,'
              'content_index}.json + gop/joined tables + world/_index.json + '
              'art/characters/catalog.json + art/bgp. Severity: blocking = '
              'chapter play cannot be reproduced from extracted data; '
              'cosmetic = degraded presentation or stand-in only. Inferences '
              'marked [unverified] in spec/content-audit.md.'),
    'chapters': {str(k): v for k, v in sorted(chapter_rows.items())},
    'gaps': gaps,
    'opaqueQuests': opaque,
    'unattributedLevels': unattributed,
    'textCoverage': {str(k): v for k, v in sorted(text_gaps.items())},
    'counts': {
        'stages': len(stages_doc['stages']),
        'quests': len(quests),
        'worldLevels': len(windex),
        'dioramas': len(dioramas),
        'bgpGlbExported': len(bgp_glb),
        'bgpGlbEngineCurated': len(engine_bgp),
        'catalogGlbs': len(catalog_paths),
    },
}
os.makedirs(RUNTIME, exist_ok=True)
with open(OUT_JSON, 'w', encoding='utf-8') as f:
    json.dump(audit, f, ensure_ascii=False, indent=2)
    f.write('\n')
print()
print('wrote', OUT_JSON, os.path.getsize(OUT_JSON), 'bytes')
print('gap counts: blocking=%d cosmetic=%d' % (
    sum(1 for g in gaps if g['severity'] == 'blocking'),
    sum(1 for g in gaps if g['severity'] == 'cosmetic')))
