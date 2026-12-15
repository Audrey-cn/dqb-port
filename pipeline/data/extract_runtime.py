# W9-PREP: extract ALL chapters' content into runtime-ready tables.
#
# Outputs (pipeline/out/data/runtime/):
#   stages.json       - 7 stage rows + per-chapter content lists
#   quests_all.json   - all 150 quests with decoded conditions, scenes, markers
#   content_index.json- per-chapter level presence in pipeline/out/world + onboarding
#
# Shapes mirror engine/public/assets/real/tables/{stages,quests}.json so the engine
# can consume them without code changes (superset fields only).
#
# Run: .venv/bin/python -I pipeline/data/extract_runtime.py
import json
import os

GOP = 'pipeline/out/data/gop'
JOINED = 'pipeline/out/data/joined'
WORLD = 'pipeline/out/world'
OUT = 'pipeline/out/data/runtime'

# ---------------------------------------------------------------------------
# loaders (deterministic: keyed dicts built in sorted order where iterated)


def gop(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    rows = root.get('assetList', root if isinstance(root, list) else [])
    return rows


def gop_by_key(name):
    return {r['_key']: r for r in gop(name)}


def jsonl(name):
    with open(os.path.join(JOINED, name), encoding='utf-8') as f:
        return [json.loads(line) for line in f]


def jsonl_by_key(name):
    return {r['_key']: r for r in jsonl(name)}


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2, sort_keys=False)
        f.write('\n')
    print('wrote', path, os.path.getsize(path), 'bytes')


# ---------------------------------------------------------------------------
# sources

stages = jsonl('stage.jsonl')
quests = jsonl('quest.jsonl')
town_npcs = jsonl_by_key('town_npc.jsonl')
rooms = jsonl_by_key('room.jsonl')
items = jsonl_by_key('item.jsonl')
recipes = jsonl_by_key('craft_recipe.jsonl')

dioramas = gop_by_key('DioramaAsset')
resources = gop_by_key('DioramaResourceAsset')
level_areas = gop('LevelAreaAsset')
sla_rows = gop_by_key('StageLevelAreaAsset')
balloons = gop_by_key('BalloonAsset')
balloons_en = gop_by_key('BalloonAssetEN')
tutorial = (gop('TutorialAsset') or [{}])[0]

# quest scenes live in per-chapter tables (spec/stages.md 4.1): stage -> table
SCENE_TABLE = {
    0: 'EventScene1Asset',  # debug rows share chapter-1 script space
    1: 'EventScene1Asset',
    2: 'EventScene2Asset',
    3: 'EventScene3Asset',
    4: 'EventScene4Asset',
    5: 'EventSceneFreeAsset',
}
scenes_ja = {st: gop_by_key(name) for st, name in SCENE_TABLE.items()}
scenes_en = {st: gop_by_key(name + 'EN') for st, name in SCENE_TABLE.items()}

with open(os.path.join(WORLD, '_index.json'), encoding='utf-8') as f:
    world_index = json.load(f)
world_levels = world_index['levels']


def scene_text(stage, scene_id):
    if not scene_id:
        return None
    ja = scenes_ja.get(stage, {}).get(scene_id)
    en = scenes_en.get(stage, {}).get(scene_id)
    out = {
        'ja': (ja or {}).get('_Text') or None,
        'en': (en or {}).get('_Text') or None,
    }
    return out if (out['ja'] or out['en']) else out


def balloon_text(balloon_id):
    if not balloon_id:
        return None
    ja = balloons.get(balloon_id)
    en = balloons_en.get(balloon_id)
    return {
        'ja': (ja or {}).get('_Text') or None,
        'en': (en or {}).get('_Text') or None,
    }


# ---------------------------------------------------------------------------
# quest condition decode (spec/stages.md 4.3 + mission taxonomy)
#
# Decoded kinds: gather (type 4), craft (type 13), room (types 7/9).
# Everything else is 'talk' (talk-to-complete stand-in) with an evidence note.
# Two documented nuances (see contract/data README Wave 9):
#   type 9 target is a DioramaAsset id (decompiled CanComplete case 8 calls
#   DioramaContentsManager.IsAchievementByDioramaId; room table max key 300 <
#   several args) - kept as kind 'room' for engine taxonomy, tagged targetTable.
#   type 1/5 show strong item/room arg patterns but stay 'talk' per the decode
#   contract; the observed pattern is recorded in note/suggestedKind.

TALK_NOTES = {
    0: ('deleted/unpublished quest row (editor labels carry 削除/没)', None),
    1: ('args look like RoomAsset ids (10/14 labels match the room row) but the '
        'decompiled runtime only latches QuestData.param[i] flags here '
        '(QuestHandler$$CanComplete 0x677A40 case 0; who latches = '
        'UpdateConditionItem 0x67BF70, unread) [unverified]', 'room'),
    2: ('counter condition param[0] >= _CompleteArgs[0] (0x677A40 case 1); '
        'e.g. q125 竜王を倒す args [120,1] looks like [monsterId,count] '
        '[unverified]', 'kill'),
    3: ('args are prerequisite quest ids (0x677A40 case 2 = IsQuestCompleted '
        'for each)', 'quest-chain'),
    5: ('args look like [itemId, count] obtain quests (8/8 args resolve as '
        'ItemAsset rows); same runtime check as type 4 per 0x677A40 cases 3/4 '
        '[unverified]', 'gather'),
    6: ('wave battle flag (editor labels ウェーブ:x-x-x; 0x677A40 case 5 = '
        'QuestData.param[0] latch from OnCompleteWave)', 'wave'),
    8: ('boss-contents flag (0x677A40 case 7 = param[0] latch from '
        'OnCompleteBossContents)', 'boss'),
    10: ('args[0] = TownNpcAsset id to rescue (0x677A40 case 9 = '
         'TownNpcManager.IsRescued)', 'rescue-npc'),
    11: ('args[0] = required town level (0x677A40 case 10 = GetTownLevel >= arg)',
         'town-level'),
    12: ('counter via StageManager.Notify(0x2a) >= args[0] (0x677A40 case 11); '
         'patient-recovery counts', 'counter'),
    14: ('args[0] = TownNpcAsset id; sick-recovery check '
         '(0x677A40 case 13 = IsLayDownInSickRoom)', 'sick-npc'),
}


def decode_condition(q):
    t = q['_QuestType']
    a = q['_CompleteArgs'] or [0, 0, 0]
    if t == 4:
        return {
            'kind': 'gather',
            'target': a[0],
            'count': a[1] if a[1] else 1,
            'targetTable': 'ItemAsset',
            'note': 'have count of item (0x677A40 case 3 latch)',
        }
    if t == 13:
        return {
            'kind': 'craft',
            'target': a[0],
            'count': a[1] if a[1] else 1,
            'targetTable': 'CraftRecipeAsset',
            'note': 'craft recipe (0x677A40 case 12 = ParameterStorage.IsMadeRecipe)',
        }
    if t == 7:
        if a[0] == 0:
            return {
                'kind': 'room',
                'target': 0,
                'count': 1,
                'targetTable': 'RoomAsset',
                'note': 'any room: GetRoomNum() >= 1 (0x677A40 case 6)',
            }
        return {
            'kind': 'room',
            'target': a[0],
            'count': 1,
            'targetTable': 'RoomAsset',
            'note': 'build RoomAsset id (0x677A40 case 6 = TownRoomManager.HasRoom)',
        }
    if t == 9:
        return {
            'kind': 'room',
            'target': a[0],
            'count': 1,
            'targetTable': 'DioramaAsset',
            'note': ('DEVIATION: arg is a DioramaAsset id, not RoomAsset '
                     '(0x677A40 case 8 = DioramaContentsManager.'
                     'IsAchievementByDioramaId; diorama labels match the quest '
                     'wording and several args exceed the RoomAsset key range '
                     '0..300) - kind kept as room for the engine taxonomy'),
        }
    note, suggested = TALK_NOTES.get(t, ('opaque quest type', None))
    cond = {
        'kind': 'talk',
        'target': a[0],
        'count': a[1] if a[1] else 1,
        'targetTable': None,
        'note': note,
    }
    if suggested:
        cond['suggestedKind'] = suggested
    return cond


# ---------------------------------------------------------------------------
# quests_all.json

quest_defs = []
for q in sorted(quests, key=lambda r: r['_key']):
    stage = q['_Stage']
    owner = town_npcs.get(q['_Owner'])
    args = q['_CompleteArgs'] or [0, 0, 0]
    cond_items = q['_ConditionItems'] or [0, 0]
    cond_quests = q['_ConditionQuests'] or [0, 0, 0]
    markers = {
        'dioramas': [d for d in (q.get('_MarkerDioramas') or []) if d],
        'actors': [a for a in (q.get('_MarkerActors') or []) if a],
    }
    quest_defs.append({
        'id': q['_key'],
        'placeholder': q['_key'] == 0,
        'name': {
            'ja': (q.get('name') or {}).get('ja') or q.get('_jlabel') or None,
            'zh': (q.get('name') or {}).get('zh') or None,
            'tw': (q.get('name') or {}).get('tw') or None,
            'en': (q.get('name') or {}).get('en') or None,
        },
        'editorLabel': q.get('_jlabel') or None,
        'owner': q['_Owner'],
        'ownerName': (owner or {}).get('name') or None,
        'stage': stage,
        'type': q['_QuestType'],
        'manualStart': bool(q.get('_IsManualStart')),
        'prerequisites': cond_quests,
        'conditionItems': cond_items,
        'conditionTownLv': q['_ConditionTownLv'],
        'conditionTravelDoor': q.get('_ConditionTravelDoor') or 0,
        'completeArgs': args,
        'condition': decode_condition(q),
        'rewardItem': q['_RewardItem'],
        'rewardCount': q['_RewardItemCount'],
        'rewardTownNpc': q['_RewardTownNpc'],
        'rewards': {
            'item': q['_RewardItem'],
            'count': q['_RewardItemCount'],
            'townNpc': q['_RewardTownNpc'],
        },
        'startWave': q.get('_StartWave') or 0,
        'afterTalkSequence': q.get('_AfterTalkSequence') or 0,
        'balloon': balloon_text(q.get('_PlayingBalloon')),
        'scenes': {
            'begin': scene_text(stage, q.get('_BeginScene')),
            'progress': scene_text(stage, q.get('_ProgressScene')),
            'complete': scene_text(stage, q.get('_CompleteScene')),
        },
        'sceneIds': {
            'begin': q.get('_BeginScene') or 0,
            'progress': q.get('_ProgressScene') or 0,
            'complete': q.get('_CompleteScene') or 0,
        },
        'markers': markers,
    })

dump(os.path.join(OUT, 'quests_all.json'), {
    '$source': ('pipeline/out/data/joined/quest.jsonl + gop/EventScene1..4Asset(+EN) '
                '+ EventSceneFreeAsset(+EN) + BalloonAsset(+EN) + joined/town_npc.jsonl'),
    '$note': (
        'ALL 150 quest rows (chapters 1-4 + stage-0 debug rows). Scene texts are '
        'the real EventScene rows per stage table (spec/stages.md 4.1); en from the '
        '*AssetEN variants. condition decode: gather (type 4), craft (type 13), '
        'room (types 7/9, see targetTable - type 9 args are DioramaAsset ids per '
        'decompile 0x677A40 case 8), everything else talk + evidence note. '
        'Quest display names have no localized table beyond the joined name '
        'columns; editorLabel is the raw _jlabel.'),
    'decode': {
        'gather': 'type 4: _CompleteArgs = [itemId, count]',
        'craft': 'type 13: _CompleteArgs = [recipeId, count]',
        'room': 'type 7: RoomAsset id (0 = any room); type 9: DioramaAsset id (targetTable)',
        'talk': 'opaque types 0/1/2/3/5/6/8/10/11/12/14 with per-type evidence notes',
    },
    'count': len(quest_defs),
    'quests': quest_defs,
})

# ---------------------------------------------------------------------------
# stages.json (all 7 rows + per-chapter content lists)

STAGE_SRC = 'pipeline/out/data/joined/stage.jsonl'
stage_defs = []
for row in sorted(stages, key=lambda r: r['_key']):
    sid = row['_key']
    stage_quests = [q for q in quest_defs if q['stage'] == sid and not q['placeholder']]
    quest_ids = sorted(q['id'] for q in stage_quests)

    stage_dios = []
    levels_seen = {}
    missing = []
    for did in sorted(dioramas):
        d = dioramas[did]
        if d.get('_Stage') != sid:
            continue
        r = resources.get(d.get('_Resource'))
        fname = (r or {}).get('_FileName') or ''
        present = fname in world_levels if fname else False
        entry = {
            'id': did,
            'label': d.get('_jlabel') or None,
            'resource': d.get('_Resource') or 0,
            'level': fname or None,
            'levelArea': d.get('_LevelArea') or 0,
            'biome': d.get('_Biome') or 0,
            'contents': d.get('_DioramaContents') or 0,
            'fixed': d.get('Fixed'),
            'levelPresent': present,
        }
        stage_dios.append(entry)
        if fname:
            levels_seen.setdefault(fname, []).append(did)
            if not present:
                missing.append(fname)

    level_area_ids = sorted({
        la['_SelfId'] for la in level_areas
        if sid < len(la.get('_StageLevelAreas') or []) and la['_StageLevelAreas'][sid]
    })
    sla_ids = sorted({
        la['_StageLevelAreas'][sid] for la in level_areas
        if sid < len(la.get('_StageLevelAreas') or []) and la['_StageLevelAreas'][sid]
    })

    start_items = [
        {'item': it, 'count': row['_ItemNums'][i]}
        for i, it in enumerate(row['_Items'])
        if it and row['_ItemNums'][i] > 0
    ]
    stage_defs.append({
        'id': sid,
        'chapter': sid if 1 <= sid <= 4 else None,
        'name': {
            'ja': (row.get('name') or {}).get('ja') or row.get('_jlabel') or None,
            'zh': (row.get('name') or {}).get('zh') or None,
            'tw': (row.get('name') or {}).get('tw') or None,
            'en': (row.get('name') or {}).get('en') or None,
        },
        'hp': row['_HP'],
        'strength': row['_Strength'],
        'defence': row['_Defence'],
        'startItems': start_items,
        'biomeMap': row['_BiomeMap'],
        'startDiorama': row['_StartDiorama'],
        'townDiorama': row['_Town'],
        'waveDiorama': row['_WaveDiorama'],
        'waveCenter': row['_WaveCenter'],
        'stageStartEvent': row['_StageStartEvent'],
        'stageResult': row['_StageResult'],
        'buddyMax': row['_BuddyMax'],
        'popLevels': row['_PopLevels'],
        'bossPositions': [
            {'x': x, 'z': z} for x, z in zip(row['_BossXs'], row['_BossZs']) if x or z
        ],
        'questIds': quest_ids,
        'questCount': len(quest_ids),
        'levelAreaIds': level_area_ids,
        'stageLevelAreaIds': sla_ids,
        'dioramas': stage_dios,
        'levels': sorted(levels_seen),
        'levelCount': len(levels_seen),
        'missingLevels': sorted(set(missing)),
        'sources': {
            'id/name/hp/strength/defence/startItems/biomeMap/startDiorama/townDiorama/'
            'waveDiorama/waveCenter/stageStartEvent/stageResult/buddyMax/popLevels/'
            'bossPositions': STAGE_SRC,
            'questIds': 'joined/quest.jsonl:_Stage == %d (spec/stages.md 1.4)' % sid,
            'levelAreaIds': 'gop/LevelAreaAsset.json:_StageLevelAreas[%d] (spec/stages.md 1.4)' % sid,
            'stageLevelAreaIds': 'gop/LevelAreaAsset.json -> gop/StageLevelAreaAsset.json',
            'dioramas/levels/missingLevels':
                'gop/DioramaAsset.json:_Stage == %d + DioramaResourceAsset._FileName '
                'checked against pipeline/out/world/_index.json' % sid,
        },
    })

dump(os.path.join(OUT, 'stages.json'), {
    '$source': ('pipeline/out/data/joined/stage.jsonl + joined/quest.jsonl + '
                'gop/DioramaAsset + DioramaResourceAsset + LevelAreaAsset + '
                'StageLevelAreaAsset + pipeline/out/world/_index.json'),
    '$note': (
        'ALL 7 StageAsset rows with per-chapter content lists (quest ids, diorama '
        '+ level names, level-area ids). Chapter = stage id (GameManager$$NewGame '
        '0xB73E30, spec/stages.md 1.2). Level presence checked against the 490 '
        'exported DQBW levels. Stage 0/5/6 are debug / free-craft / diorama-editor '
        'rows (chapter = null). No name-rule level mapping is used here: levels '
        'are joined through DioramaResourceAsset._FileName only.'),
    'count': len(stage_defs),
    'stages': stage_defs,
})

# ---------------------------------------------------------------------------
# content_index.json

world_entries = []
for name in sorted(world_levels):
    lv = world_levels[name]
    world_entries.append({
        'name': name,
        'bytes': lv.get('binBytes'),
        'size': {'x': lv.get('sizeX'), 'y': lv.get('sizeY'), 'z': lv.get('sizeZ')},
        'nNpc': lv.get('nNpc'),
        'nMonster': lv.get('nMonster'),
        'nBgParts': lv.get('nBgParts'),
    })

# every level referenced by any DioramaAsset._Resource (any stage)
referenced = {}
for did in sorted(dioramas):
    d = dioramas[did]
    r = resources.get(d.get('_Resource'))
    fname = (r or {}).get('_FileName') or ''
    if fname:
        referenced.setdefault(fname, {'dioramaIds': [], 'stages': set()})
        referenced[fname]['dioramaIds'].append(did)
        referenced[fname]['stages'].add(d.get('_Stage'))

unattributed = []
for entry in world_entries:
    name = entry['name']
    if name in referenced:
        continue
    # name-rule stage guess (engine stages.ts stageIdForLevel) - UNVERIFIED
    guess = None
    if name.startswith('stage0') and len(name) > 7 and name[6].isdigit():
        guess = int(name[6])
    elif name.startswith('freecraft_'):
        guess = 5
    elif name.startswith('pub') or name.startswith('boss') or name.startswith('diorama'):
        guess = 0
    unattributed.append({
        'name': name,
        'stageGuess': guess,
        'mapping': 'name-rule [unverified] (engine stages.ts stageIdForLevel)',
    })

chapters = {}
for sid in (1, 2, 3, 4, 5):
    st = next(s for s in stage_defs if s['id'] == sid)
    chapters[str(sid)] = {
        'stageId': sid,
        'name': st['name']['ja'],
        'dioramaCount': len(st['dioramas']),
        'levels': [
            {
                'name': lv,
                'present': True,
                'dioramaIds': sorted(set(referenced[lv]['dioramaIds'])),
            }
            for lv in st['levels']
        ],
        'missingLevels': st['missingLevels'],
        'questIds': st['questIds'],
        'levelAreaIds': st['levelAreaIds'],
        'stageLevelAreaIds': st['stageLevelAreaIds'],
    }

# onboarding: the gates that hold back the first quests (spec/stages.md 3/4.2)
def quest_gate(qid):
    q = next(x for x in quest_defs if x['id'] == qid)
    return {
        'id': qid,
        'name': q['name']['ja'],
        'owner': q['owner'],
        'gates': {
            'prerequisites': [p for p in q['prerequisites'] if p],
            'conditionItems': [c for c in q['conditionItems'] if c],
            'conditionTownLv': q['conditionTownLv'],
            'conditionTravelDoor': q['conditionTravelDoor'],
            'manualStart': q['manualStart'],
        },
        'condition': q['condition'],
    }

chapter1_roots = sorted(
    q['id'] for q in quest_defs
    if q['stage'] == 1 and not q['placeholder']
    and not any(q['prerequisites']) and not q['manualStart']
)

onboarding = {
    'chapter': 1,
    'tutorialDiorama': {
        'id': 7,
        'label': dioramas.get(7, {}).get('_jlabel'),
        'fixed': dioramas.get(7, {}).get('Fixed'),
        'contents': dioramas.get(7, {}).get('_DioramaContents'),
    },
    'stageStartEvent': {
        'id': 1,
        'note': 'StageStartEventAsset rows 1..3 are the chapter-1 opening cuts '
                '(spec/stages.md 1.3/3)',
    },
    'rootQuests': [quest_gate(qid) for qid in chapter1_roots],
    'firstQuestChainHint': [1, 2, 3, 5, 6],
    'flagMechanics': {
        'questSequence': 'ParameterStorage.QuestData.sequence 0..3 '
                         '(spec/stages.md 4.1; 3 demotes to 2 when conditions break)',
        'travelDoorLatch': 'QuestData.param[7] (START_CONDITION_INDEX) set by '
                           'QuestHandler.OnPutTravelDoor; gates '
                           '_ConditionTravelDoor quests (spec/stages.md 4.2)',
        'tipsHistory': 'SystemSaveData.tipsHistory[<=104] persists across chapters '
                       '(ParameterStorage$$IsTips 0x629B80; spec/stages.md 3)',
        'gameFlags': 'ParameterStorage.m_gameFlag[32] bit table '
                     '(GetSaveFlag 0x6286A0; spec/stages.md 4.4)',
    },
    'tutorialAssetRow': {
        'hp': tutorial.get('_HP'),
        'satiety': tutorial.get('_Satiety'),
        'moveDistance': tutorial.get('_MoveDistance'),
        'note': 'contextual hint thresholds only (TutorialAsset has 1 row); '
                'the tutorial UI itself is TipsAsset (92 rows)',
    },
    'tipsCount': len(gop('TipsAsset')),
}

dump(os.path.join(OUT, 'content_index.json'), {
    '$source': ('pipeline/out/world/_index.json + gop/DioramaAsset + '
                'DioramaResourceAsset + joined/quest.jsonl + spec/stages.md 3'),
    '$note': (
        'Level presence for every chapter against the 490 exported DQBW levels. '
        'Levels are attributed to chapters ONLY via DioramaAsset._Resource -> '
        'DioramaResourceAsset._FileName (table join). Levels not referenced by any '
        'diorama are listed under unattributed with a name-rule stage guess marked '
        '[unverified] (engine stages.ts stageIdForLevel). Onboarding lists the '
        'flags that gate chapter-1 first quests.'),
    'worldLevelCount': len(world_entries),
    'worldLevels': world_entries,
    'chapters': chapters,
    'unattributedLevels': unattributed,
    'onboarding': onboarding,
})

print('quests:', len(quest_defs), 'stages:', len(stage_defs),
      'world levels:', len(world_entries), 'unattributed:', len(unattributed))
