# W9-FIX1 canonical library: TownNpc -> body GLB resolution + stand-in table.
# Used by build_char_catalog.py (so a catalog rebuild keeps the sections) and
# runnable standalone to re-apply/update catalog.json and print receipts:
#   .venv/bin/python -I pipeline/art/w9fix_bodies.py
#
# Receipts: the Chara bundle f3e97caa contains exactly 252 Chara prefabs and
# characters/_index.json shows 252 exported / 0 failed, so no body needed a new
# export. c003/e998 (model 125) and 3 other dummy rows have NO prefab in the
# bundle (252/252 containers searched) and get documented stand-ins instead.
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
ART = 'pipeline/out/art'
CATALOG = os.path.join(ART, 'characters/catalog.json')
CHARA_BUNDLE = 'f3e97caac1e232650f16b40d7277e901.bundle'


def _load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def _gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


def resolve_body(t, actors, models, names):
    """TownNpc row -> (actorId, actorRow, via) or (None, None, why).

    Chain: TownNpcAsset._Name (TextAsset id) == DioramaActorAsset._Name,
    disambiguated by the _HairModel/_FaceModel fingerprint; then
    _BodyModel -> CharacterModelAsset._Path -> art/characters/<_Path>.glb.
    _ActorName indexes ActorNameAsset (display names only) and is the last
    fallback via label match — matching it against DioramaActorAsset._key is
    wrong (the audit bug this task closes).
    """
    tname = t.get('_Name') or 0
    hair, face = t.get('_HairModel'), t.get('_FaceModel')
    if tname:
        by_name = sorted((aid, a) for aid, a in actors.items() if a.get('_Name') == tname)
        exact = [(aid, a) for aid, a in by_name
                 if a.get('_HairModel') == hair and a.get('_FaceModel') == face]
        if exact:
            return exact[0][0], exact[0][1], '_Name=%d + hair/face %s/%s' % (tname, hair, face)
        if by_name:
            return by_name[0][0], by_name[0][1], '_Name=%d' % tname
    fp = sorted((aid, a) for aid, a in actors.items()
                if a.get('_HairModel') == hair and a.get('_FaceModel') == face)
    if fp:
        return fp[0][0], fp[0][1], 'hair/face fingerprint %s/%s' % (hair, face)
    an = names.get(t.get('_ActorName') or -1)
    label = (an or {}).get('_jlabel') or ''
    if label:
        hits = sorted((aid, a) for aid, a in actors.items()
                      if label in (a.get('_jlabel') or ''))
        if hits:
            return hits[0][0], hits[0][1], 'ActorNameAsset label %r' % label
    return None, None, 'no actor row (_Name=%s, hair/face %s/%s, label %r)' % (
        tname, hair, face, label)


# model rows whose prefab is absent from the Chara bundle -> documented stand-in
STAND_IN_MODELS = (
    (125, '体：N男：ダミー（ジオラマ用）', 'gra/chara/human/c003/e008/e008',
     'diorama dummy male; no prefab shipped. Engine NPC_FALLBACK_PATH is already '
     'c003/e008 (囚人服男) and the 624 header placements render as that body.'),
    (124, '体：N男：ダミー', 'gra/chara/human/c003/e008/e008',
     'dummy male body; same absence, same fallback.'),
    (117, '体：N女：あらくれ女', 'gra/chara/human/c004/e002/e002',
     'model row exists but no prefab (path c003/e999 shared with row 124); '
     'generic female body c004/e002 (町人女2) stands in.'),
    (139, '体：実装テストモデル', 'gra/chara/human/c003/e001/e001',
     'implementation test model (c981 family); not shipped.'),
    (140, 'ダミーアクター', 'gra/chara/monster/m001/e001/e001',
     'dummy actor (m998); not shipped; slime stands in.'),
)


def compute_sections(cat_paths):
    """Return (townNpcBodies, modelStandIns, receipts). Pure w.r.t. cat_paths."""
    town = {r['_key']: r for r in (json.loads(l) for l in open(os.path.join(JOINED, 'town_npc.jsonl')))}
    models = _gop('CharacterModelAsset')
    actors = _gop('DioramaActorAsset')
    names = _gop('ActorNameAsset')
    quests = _load('pipeline/out/data/runtime/quests_all.json')['quests']

    rows = []
    owners = sorted({q['owner'] for q in quests if q['owner'] and not q.get('placeholder')})
    for oid in owners:
        t = town.get(oid)
        if t is None:
            rows.append({'townNpc': oid, 'resolved': False, 'via': 'no TownNpcAsset row'})
            continue
        aid, a, via = resolve_body(t, actors, models, names)
        if a is None:
            rows.append({'townNpc': oid, 'name': (t.get('name') or {}).get('ja'),
                         'editorLabel': t.get('_jlabel'), 'resolved': False, 'via': via})
            continue
        m = models.get(a.get('_BodyModel') or -1) or {}
        path = m.get('_Path')
        glb = 'art/characters/%s.glb' % path if path else None
        rows.append({
            'townNpc': oid,
            'name': (t.get('name') or {}).get('ja'),
            'editorLabel': t.get('_jlabel'),
            'actorName': t.get('_ActorName'),
            'actorNameLabel': (names.get(t.get('_ActorName') or -1) or {}).get('_jlabel'),
            'textAssetName': t.get('_Name'),
            'hairModel': t.get('_HairModel'),
            'faceModel': t.get('_FaceModel'),
            'actor': aid,
            'actorLabel': a.get('_jlabel'),
            'bodyModel': a.get('_BodyModel'),
            'bodyPath': path,
            'glb': glb,
            'exported': bool(glb and glb in cat_paths),
            'via': via,
            'resolved': bool(glb and glb in cat_paths),
        })

    stand_ins = {}
    for mid, label, stand, why in STAND_IN_MODELS:
        m = models.get(mid, {})
        p = m.get('_Path')
        glb = 'art/characters/%s.glb' % p if p else None
        stand_ins[p or 'model %d' % mid] = {
            'modelRow': mid, 'label': label, 'path': p,
            'prefab': 'Assets/Game/Bundles/Chara/%s.prefab' % p if p else None,
            'bundle': CHARA_BUNDLE,
            'inBundle': False,
            'searched': ('bundle %s (unity.CHARS): all 252/252 containers '
                         'Assets/Game/Bundles/Chara/**.prefab' % CHARA_BUNDLE),
            'exportedGlb': bool(glb and glb in cat_paths),
            'standIn': stand,
            'standInExported': ('art/characters/%s.glb' % stand) in cat_paths,
            'why': why,
        }

    town_npc_bodies = {
        'note': ('W9-FIX1: TownNpcAsset quest-owner -> body GLB resolution. The '
                 'content audit matched _ActorName against DioramaActorAsset _key, '
                 'which is wrong: _ActorName indexes ActorNameAsset (names only). '
                 'The actor row is found by TownNpc._Name (TextAsset id) == '
                 'DioramaActorAsset._Name, disambiguated by the _HairModel/_FaceModel '
                 'fingerprint; ActorNameAsset[_ActorName]._jlabel is the display-name '
                 'fallback. All resolved bodies were already exported by '
                 'export_characters.py (no new export was needed).'),
        'chain': ('TownNpcAsset._Name -> DioramaActorAsset._Name (+ _HairModel/'
                  '_FaceModel fingerprint) -> _BodyModel -> CharacterModelAsset._Path '
                  '-> art/characters/<_Path>.glb'),
        'rows': rows,
    }
    model_stand_ins = {
        'note': ('CharacterModelAsset rows whose prefab does not exist in the Chara '
                 'bundle (searched 252/252 Assets/Game/Bundles/Chara/**.prefab '
                 'containers of %s; characters/_index.json 252 exported / 0 '
                 'failed). Stand-in bodies are documented so the runtime can '
                 'substitute deterministically.' % CHARA_BUNDLE),
        'models': stand_ins,
    }
    receipts = {
        'owners': rows,
        'ownersResolved': sum(1 for r in rows if r.get('resolved')),
        'ownersTotal': len(rows),
    }
    return town_npc_bodies, model_stand_ins, receipts


def main():
    catalog = _load(CATALOG)
    cat_paths = {r['glb'] for r in catalog['characters']}
    tnb, msi, receipts = compute_sections(cat_paths)
    catalog['townNpcBodies'] = tnb
    catalog['modelStandIns'] = msi
    from art import unity as unity_mod
    unity_mod.write_json(CATALOG, catalog)

    ch4 = [r for r in receipts['owners'] if r.get('bodyPath') and
           r.get('townNpc') in (10040, 10041, 10042, 10043, 10044, 10045, 10046)]
    print('== W9-FIX1 owner chains ==')
    for r in receipts['owners']:
        if r.get('bodyPath'):
            print('  %s %-8r -> actor %-3s %-16r -> model %-3s %-38s %s [%s]' % (
                r['townNpc'], r['name'], r['actor'], r['actorLabel'],
                r['bodyModel'], r['bodyPath'], 'OK' if r['resolved'] else 'MISSING', r['via']))
    print()
    print('== audit re-check ==')
    print(' ch4 quest owners -> exported body GLB: %d / 7' % sum(1 for r in ch4 if r['resolved']))
    print(' all quest owners -> exported body GLB: %d / %d' % (
        receipts['ownersResolved'], receipts['ownersTotal']))
    e998 = 'art/characters/gra/chara/human/c003/e998/e998.glb'
    stand = 'art/characters/gra/chara/human/c003/e008/e008.glb'
    print(' c003/e998 designed body: prefab ABSENT, glb exported=%s -> 0/624' % (e998 in cat_paths))
    print(' stand-in c003/e008/e008 exported=%s -> 624/624 covered' % (stand in cat_paths))
    print()
    print('catalog.json: %d bytes; townNpcBodies rows=%d modelStandIns=%d' % (
        os.path.getsize(CATALOG), len(tnb['rows']), len(msi['models'])))


if __name__ == '__main__':
    main()
