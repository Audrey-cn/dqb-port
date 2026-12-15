# W9-DIALOGUE: build actor_dialogue.json + town_npc_bodies.json.
# Run: .venv/bin/python -I pipeline/data/build_dialogue.py
#
# actor_dialogue.json: every DioramaActor placed in the playable chapter levels
# (content_index chapters 1..5 + the wave-4 synced set) gets usable lines.
# Resolution order (kind):
#   1. townnpctalk  - TownNpcAsset._TalkScene -> TownNpcTalkAsset._Sequences -> EventScene text
#   2. quest_begin  - the actor's owned quest begin/progress text
#   3. baloon       - deterministic BalloonAsset row: keys[actorId % len(keys)]
#   4. generic      - documented port stand-in greeting
# town_npc_bodies.json: owner -> body/hair/face GLB mapping from the W9-FIX1
# catalog sections (pipeline/out/art/characters/catalog.json).
import json
import os
import collections

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
RUNTIME = 'pipeline/out/data/runtime'
WORLD = 'pipeline/out/world'
ART = 'pipeline/out/art'
OUT_DIALOGUE = os.path.join(RUNTIME, 'actor_dialogue.json')
OUT_BODIES = os.path.join(RUNTIME, 'town_npc_bodies.json')

GENERIC = {'ja': 'こんにちは！', 'en': 'Hello!',
           'note': 'port stand-in greeting (not from game data); documented in spec/dialogue.md'}
# Talk sequences include author-time placeholder rows the original never shows
# (their text is literally 未使用 / 表示されない想定…). Skip them deterministically.
PLACEHOLDER_MARKERS = ('未使用', '表示されない想定')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print('wrote', path, os.path.getsize(path), 'bytes')


actors = gop('DioramaActorAsset')
town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
talks = gop('TownNpcTalkAsset')
balloons = gop('BalloonAsset')
balloons_en = gop('BalloonAssetEN')
models = gop('CharacterModelAsset')
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
content = load(os.path.join(RUNTIME, 'content_index.json'))
catalog = load(os.path.join(ART, 'characters/catalog.json'))
cat_paths = {r['glb'] for r in catalog['characters']}

scene_cache = {}


def scene_table(stage):
    if stage not in scene_cache:
        name = {0: 'EventScene1Asset', 1: 'EventScene1Asset', 2: 'EventScene2Asset',
                3: 'EventScene3Asset', 4: 'EventScene4Asset', 5: 'EventSceneFreeAsset'}[stage]
        en = name + 'EN'
        scene_cache[stage] = (gop(name), gop(en))
    return scene_cache[stage]


def scene_text(stage, sid):
    if not sid:
        return None
    ja, en = scene_table(stage)
    j = (ja.get(sid) or {}).get('_Text') or ''
    e = (en.get(sid) or {}).get('_Text') or ''
    if not j and not e:
        return None
    return {'ja': j or None, 'en': e or None}


# ---------------------------------------------------------------------------
# 1. actor -> owner mapping (W9-FIX1 chain, run in reverse)
#    TownNpc._Name == DioramaActor._Name (+ hair/face fingerprint) -> body chain.
owner_rows = catalog.get('townNpcBodies', {}).get('rows', [])
actor_to_owner = collections.defaultdict(list)
for r in owner_rows:
    if r.get('actor') is not None:
        actor_to_owner[r['actor']].append(r)


def resolve_owner(aid, a):
    """Return the catalog owner row for this actor, or None.

    Catalog rows (W9-FIX1) are authoritative: TownNpc._Name == DioramaActor._Name
    + hair/face fingerprint. The live fallback uses ONLY the exact _Name
    (TextAsset id) match — a hair/face fallback would false-match every generic
    marker that carries the default 1/35 pair (TownNpc row 0/10000 do too).
    """
    if aid in actor_to_owner:
        return actor_to_owner[aid][0]
    tname = a.get('_Name') or 0
    if tname:
        for oid, t in sorted(town.items()):
            if oid and t.get('_Name') == tname:
                return {'townNpc': oid, 'name': (t.get('name') or {}).get('ja'),
                        'actor': aid, 'via': 'live _Name match'}
    return None


# ---------------------------------------------------------------------------
# 2. placed actors across all playable chapter levels (+ the 7 wave-4 synced)
SYNCED7 = ('stage01_01_refugees01', 'stage02_01_craftstation01', 'freecraft_02_house',
           'stage01_03_quest01', 'boss1_1', 'stage04_04_dragonlordcastle', 'pub03_1')
levels_by_chapter = {ch: [lv['name'] for lv in content['chapters'][ch]['levels']]
                     for ch in ('1', '2', '3', '4', '5')}
extra_levels = [n for n in SYNCED7 if n not in {n for lst in levels_by_chapter.values() for n in lst}]

placements = collections.defaultdict(lambda: collections.defaultdict(int))  # actor -> level -> n
level_chapter = {}
for ch, names in levels_by_chapter.items():
    for n in names:
        level_chapter[n] = int(ch)
for n in extra_levels:
    level_chapter.setdefault(n, 0)
for n in sorted(level_chapter):
    hp = os.path.join(WORLD, n + '.header.json')
    if not os.path.exists(hp):
        continue
    for npc in load(hp).get('npcs', []):
        placements[npc.get('npcId')][n] += 1

print('== placed actors ==')
print(' levels scanned: %d (chapters 1-5) + %d wave-4 extras' % (
    sum(len(v) for v in levels_by_chapter.values()), len(extra_levels)))
print(' unique DioramaActor ids placed:', len(placements))

# ---------------------------------------------------------------------------
# 3. balloon deterministic pick
balloon_keys = sorted(k for k, r in balloons.items() if k > 0 and (r.get('_Text') or '').strip())
print(' balloons with text: %d' % len(balloon_keys))


def balloon_line(actor_id):
    if not balloon_keys:
        return None, None
    bid = balloon_keys[actor_id % len(balloon_keys)]
    return bid, {
        'ja': balloons[bid].get('_Text') or None,
        'en': (balloons_en.get(bid) or {}).get('_Text') or None,
    }


# ---------------------------------------------------------------------------
# 4. quest owners -> quest begin lines
owner_quests = collections.defaultdict(list)
for q in quests:
    if q['owner'] and not q.get('placeholder'):
        owner_quests[q['owner']].append(q)

# ---------------------------------------------------------------------------
# 5. build actor_dialogue.json
rows = []
kind_counter = collections.Counter()
for aid in sorted(placements):
    a = actors.get(aid, {})
    label = a.get('_jlabel') or None
    own = resolve_owner(aid, a)
    lines = []
    kind = None
    source = None
    quest_entries = []
    if own:
        oid = own['townNpc']
        t = town.get(oid, {})
        talk = talks.get(t.get('_TalkScene') or -1)
        seqs = [s for s in (talk.get('_Sequences') or []) if s] if talk else []
        seen = set()
        for sid in seqs:
            txt = scene_text(1 if (t.get('_Stage') or 1) == 0 else (t.get('_Stage') or 1), sid)
            # talk sequences live in the owning stage's EventScene table; use
            # the owner's _Stage when set, else scan ch1 (Pippa's rows are in
            # EventScene1Asset ids 17850+).
            if txt is None:
                for st in (1, 2, 3, 4):
                    txt = scene_text(st, sid)
                    if txt:
                        break
            if txt and (txt['ja'], txt['en']) not in seen:
                ja = txt['ja'] or ''
                if any(m in ja for m in PLACEHOLDER_MARKERS):
                    continue
                seen.add((txt['ja'], txt['en']))
                lines.append(txt)
            if len(lines) >= 3:
                break
        if lines:
            kind = 'townnpctalk'
            source = 'TownNpcAsset(%d)._TalkScene=%s -> TownNpcTalkAsset._Sequences -> EventScene' % (
                oid, t.get('_TalkScene'))
        for q in owner_quests.get(oid, []):
            b = q.get('scenes', {}).get('begin')
            if b and (b.get('ja') or b.get('en')):
                quest_entries.append({'id': q['id'], 'type': q['type'],
                                      'begin': b, 'complete': q.get('scenes', {}).get('complete')})
        if kind is None and quest_entries:
            lines = [quest_entries[0]['begin']]
            kind = 'quest_begin'
            source = 'quests_all.json q%d _BeginScene (owner %d)' % (quest_entries[0]['id'], oid)
    if kind is None:
        bid, bline = balloon_line(aid)
        if bline:
            lines = [bline]
            kind = 'baloon'
            source = ('BalloonAsset(%d) via deterministic rule keys[actorId %% len(%d)]; '
                      'quest-flavour text used as idle stand-in [unverified semantics]'
                      % (bid, len(balloon_keys)))
    if kind is None:
        lines = [{'ja': GENERIC['ja'], 'en': GENERIC['en']}]
        kind = 'generic'
        source = 'generic-greeting v1 (port stand-in)'
    name = (own or {}).get('name') if own else None
    row = {
        'actorId': aid,
        'label': label,
        'name': name,
        'kind': kind,
        'lines': lines,
        'source': source,
    }
    if own:
        row['owner'] = {'townNpc': own['townNpc'], 'name': own.get('name'),
                        'via': own.get('via')}
    if quest_entries:
        row['quests'] = quest_entries
    row['placements'] = dict(sorted(placements[aid].items()))
    row['chapters'] = sorted({level_chapter[lv] for lv in placements[aid] if lv in level_chapter})
    rows.append(row)
    kind_counter[kind] += 1

dialogue_doc = {
    '$source': 'pipeline/data/build_dialogue.py (W9-DIALOGUE)',
    '$note': ('Usable dialogue lines for every DioramaActor placed in the playable '
              'chapter levels. npcId in world headers indexes DioramaActorAsset '
              '(not TownNpcAsset). Resolution order: TownNpcTalkAsset sequences '
              'via the matched owner -> owned quest begin text -> deterministic '
              'BalloonAsset row -> generic greeting. Text is raw EventScene markup '
              '(<key>/<speaker>/<pname>/<br>); the engine strips tags '
              '(cleanDialogueText). Balloon rule: sorted non-empty BalloonAsset '
              'keys, keys[actorId % len]; generic line is a port stand-in.'),
    'genericGreeting': GENERIC,
    'balloonRule': {'keys': len(balloon_keys), 'rule': 'keys[actorId % len(keys)]'},
    'counts': {
        'actors': len(rows),
        'byKind': dict(sorted(kind_counter.items())),
        'withOwner': sum(1 for r in rows if 'owner' in r),
        'withQuests': sum(1 for r in rows if r.get('quests')),
    },
    'actors': rows,
}
dump(OUT_DIALOGUE, dialogue_doc)

# ---------------------------------------------------------------------------
# 6. town_npc_bodies.json (from catalog townNpcBodies + modelStandIns)
hair_face_cache = {}


def part_info(mid):
    if not mid:
        return None
    if mid in hair_face_cache:
        return hair_face_cache[mid]
    m = models.get(mid)
    p = m.get('_Path') if m else None
    glb = 'art/characters/%s.glb' % p if p else None
    out = {'modelId': mid, 'path': p, 'glb': glb,
           'exported': bool(glb and glb in cat_paths)}
    hair_face_cache[mid] = out
    return out


owners_out = []
for r in sorted(owner_rows, key=lambda r: r['townNpc']):
    owners_out.append({
        'ownerId': r['townNpc'],
        'actorName': r.get('actorNameLabel') or r.get('name'),
        'actorNameId': r.get('actorName'),
        'name': r.get('name'),
        'actor': r.get('actor'),
        'actorLabel': r.get('actorLabel'),
        'bodyGlb': r.get('glb'),
        'bodyPath': r.get('bodyPath'),
        'bodyModel': r.get('bodyModel'),
        'hair': part_info(r.get('hairModel')),
        'face': part_info(r.get('faceModel')),
        'standIn': None,
        'via': r.get('via'),
        'resolved': r.get('resolved'),
    })
# owners not covered by catalog rows but resolvable live (audit parity)
known = {o['ownerId'] for o in owners_out}
for oid, t in sorted(town.items()):
    if oid == 0 or oid in known:
        continue
    if oid in owner_quests:
        owners_out.append({
            'ownerId': oid, 'actorName': (t.get('name') or {}).get('ja'),
            'actorNameId': t.get('_ActorName'), 'name': (t.get('name') or {}).get('ja'),
            'actor': None, 'actorLabel': None, 'bodyGlb': None, 'bodyPath': None,
            'bodyModel': None, 'hair': part_info(t.get('_HairModel')),
            'face': part_info(t.get('_FaceModel')),
            'standIn': {'path': 'gra/chara/human/c003/e008/e008',
                        'reason': 'owner not resolved by catalog chain; engine '
                                  'NPC_FALLBACK_PATH stands in'},
            'via': 'fallback (not in catalog townNpcBodies)',
            'resolved': False,
        })
        kind_counter['owner-fallback'] += 1

bodies_doc = {
    '$source': ('pipeline/out/art/characters/catalog.json townNpcBodies + '
                'modelStandIns (built by pipeline/art/w9fix_bodies.py); '
                'pipeline/data/build_dialogue.py'),
    '$note': ('Quest-owner -> body/hair/face GLB mapping for the engine sync '
              '(same entry fields as requested: ownerId, actorName, bodyGlb, '
              'hair, face, standIn). hair/face carry modelId/path/glb/exported '
              'from CharacterModelAsset. modelStandIns copies the catalog '
              'stand-in decisions for model rows whose prefab is absent from '
              'the Chara bundle (e.g. c003/e998 -> c003/e008).'),
    'owners': sorted(owners_out, key=lambda r: r['ownerId']),
    'modelStandIns': catalog.get('modelStandIns', {}).get('models', {}),
    'counts': {
        'owners': len(owners_out),
        'resolved': sum(1 for o in owners_out if o['resolved']),
        'standInOwners': sum(1 for o in owners_out if o['standIn']),
    },
}
dump(OUT_BODIES, bodies_doc)

print()
print('== coverage ==')
print(' actors by kind:', dict(sorted(kind_counter.items())))
real = kind_counter['townnpctalk'] + kind_counter['quest_begin']
print(' actors with real game lines: %d / %d' % (real, len(rows)))
print(' owners resolved to body GLB: %d / %d' % (
    bodies_doc['counts']['resolved'], bodies_doc['counts']['owners']))
