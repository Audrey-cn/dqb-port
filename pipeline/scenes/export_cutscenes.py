"""W16 engine export: CutScene command blocks + camera choreography + credits.

Deterministic, read-only over `pipeline/out/data/gop` and exported level headers.
Emits `pipeline/out/spec/scenes/cutscene-scenes.json` (dqb-cutscene-scenes/1).
Run engine/scripts/sync-real-assets.mjs separately to update the curated pack.

Grounding (decompiled receipts in `pipeline/out/spec/w16/`):
  - `BOX.SceneCommandBase$$GetEventSceneInfo` RVA 0x457FE0: a scene row is
    `pText +0x0, command +0x8, arg0 +0xA, arg1 +0xC`; a CutScene block is used
    when `EventScenePlayer+0x1C` is set (spec/event-scenes.md §1.1).
  - `BOX.CutscenePlayer$$StartCutscene` RVA 0x434E60 / `UpdateScene` 0x434F70:
    per-stage `CutSceneAsset` id walk, ends on missing / zero row.
  - `BOX.CutCameraControlCommand$$ExecCutSceneCameraCommand` RVA 0x4312E0:
    `CutSceneCameraAsset` command ids 1..16 (SET_POS/SET_LOOKAT/MOVE_POS_*/
    ZOOM/DOLLY_*/PAN_*/SHAKE) and their `_Arg0/_Arg1/_Arg2/_WholeDuration`
    fields.
  - `BOX.StageStartEvent$$Update` RVA 0x463710 + `GetTargetLookAtCamera`
    0x462BC0: `StageStartEventAsset` rows carry `CameraLookAtBlockPos`,
    `LookAtCameraAngle`, `CameraMove`, `_CameraLookAtDistance`.
  - `BOX.EndCreditsEvent` sequences: `EndCreditsStaffListAsset` rows carry
    `_Text/_Page/_Time/_FontSize/_IsCentering`.

Run:
  .venv/bin/python -I pipeline/scenes/export_cutscenes.py
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GOP = ROOT / 'pipeline/out/data/gop'
OUT_SPEC = ROOT / 'pipeline/out/spec/scenes/cutscene-scenes.json'

CMD = {
    0: 'INVALID', 1: 'WAIT', 2: 'TALK', 3: 'TIMELINE', 4: 'SE', 5: 'ME', 6: 'TALK_ACTION',
    7: 'TRADE', 8: 'FADEIN', 9: 'FADEOUT', 10: 'FADEIN_WHITE', 11: 'FADEOUT_WHITE',
    12: 'ATTACH_BG', 13: 'DETACH_BG', 14: 'GET_ITEM', 15: 'TIMELINE_SELF', 16: 'GET_RECIPE',
    17: 'GET_BLUEPRINT', 18: 'ENV_SOUND', 19: 'TALK_YESNO', 20: 'BUDDY_START', 21: 'BUDDY_END',
    22: 'GET_SKILL', 23: 'SYSTEMLOG', 24: 'SYSTEMLOG_ICON', 25: 'SET_NPC_TALK_SEQUENCE',
    26: 'SCREEN_SHAKE', 27: 'WHIRLPOOL_OPEN', 28: 'WHIRLPOOL_CLOSE', 29: 'CAMERA_AT_TO',
    30: 'CAMERA_AT_FROM', 31: 'TOWN_LIGHT_PILLAR', 32: 'SAVE', 33: 'HP_HEAL', 34: 'ST_HEAL',
    35: 'SET_ATTACH_ITEM', 36: 'FREE_CRAFT_RETURN_TOWN', 37: 'QUEST_MARKER',
    38: 'SHOW_UI_WAVE_COMPLETE', 39: 'HIDE_UI_WAVE_COMPLETE', 40: 'ENDING', 41: 'CALL_CUTSCENE',
    42: 'CAMERA_LOCK', 43: 'TAKEOVER_TIMELINE', 45: 'POP_BABY', 46: 'RIDE_ON_BABY',
    47: 'OPEN_BABY_TIPS', 48: 'ATTACH_TRIGGER_ITEM', 49: 'DETACH_TRIGGER_ITEM',
    50: 'PLAY_FIELD_BGM', 51: 'STOP_FIELD_BGM', 55: 'CUT_START', 56: 'CUT_END',
    57: 'CUT_CREATE_PLAYER_COPY', 58: 'CUT_START_CAMERA_CONTROL', 59: 'CUT_WAIT_SYNC_CAMERA',
    60: 'CUT_PLAY_BGM', 61: 'CUT_STOP_BGM', 62: 'CUT_PLAY_ENVSOUND', 63: 'CUT_STOP_ENVSOUND',
    64: 'CUT_TALK', 65: 'CUT_TIMELINE', 66: 'CUT_TIMELINE_SELF', 67: 'CUT_SET_SHOW_HIDE',
    68: 'CUT_SET_SHOW_HIDE_SELF', 69: 'CUT_SET_WEATHER', 70: 'CUT_SET_TIMEZONE',
    71: 'HOLYBALL_VFX', 72: 'CUT_MOVE_PLAYER_COPY', 73: 'ENDING_FIN', 74: 'CUT_VISNETTING_ON',
    75: 'CUT_VISNETTING_OFF', 76: 'CUT_TURN_R', 77: 'CUT_TURN_L', 78: 'CUT_TURN_R_SELF',
    79: 'CUT_TURN_L_SELF', 85: 'SHOW_UI_BOSSTITLE', 86: 'HIDE_UI_BOSSTITLE', 87: 'BOSS_CUT_START',
    88: 'BOSS_CUT_END', 89: 'BOSS_CUT_CREATE_ACTOR', 90: 'BOSS_CUT_TIMELINE', 91: 'BOSS_DARKWALL_VFX',
    92: 'BOSS_CUT_COMMAND', 93: 'BOSS_CUT_SHOW_HIDE_BOSS', 99: 'DEBUG_CUTSCENE_PREVIEW',
}
CAMERA_CMD = {
    0: 'INVALID', 1: 'SET_POS', 2: 'SET_LOOKAT', 3: 'MOVE_POS_X', 4: 'MOVE_POS_Y',
    5: 'ZOOM', 6: 'DOLLY_X', 7: 'DOLLY_Y', 8: 'DOLLY_Z', 9: 'PAN_X', 10: 'PAN_Y',
    11: 'PAN_Z', 12: 'SHAKE', 13: 'BOSS_INITIAL', 14: 'BOSS3_COMBINE_INIT',
    15: 'BOSS_INITIAL_LOOKAT_FLAG', 16: 'LOOK_AT_PLAYER_INITIAL',
}
TALK_CMDS = {2, 6, 19, 64}

# Ch4 real ending: CutSceneAsset blocks called by EventScene4 CALL_CUTSCENE
# (1980 -> 2220, 2060 -> 2900, 2508 -> 2930) plus their entry rows.
ENDING_BLOCKS = {4: [2220, 2900, 2930]}
# 2930 is a WAIT row (not CUT_START) but starts a contiguous block.
EXTRA_ENTRIES = {2930}


def load(path):
    return json.loads((ROOT / path).read_text(encoding='utf-8'))


def gop(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


def clean(text):
    if not text:
        return ''
    text = re.sub(r'<br\s*/?>', '\n', text, flags=re.I)
    text = re.sub(r'<pname>', 'you', text, flags=re.I)
    text = re.sub(r'<[^>]*>', '', text)
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{2,}', '\n', text)
    return text.strip()


def speaker_of(ja_raw, en_raw, actor_ja, actor_en):
    ja_name = None
    m = re.match(r'^([^「<>]{1,16})「', ja_raw or '')
    if m:
        cand = re.sub(r'《[^》]*》', '', m.group(1))
        if cand in actor_ja:
            ja_name = cand
    en_name = None
    m2 = re.search(r'<speaker\(([^)]+)\)>', en_raw or '')
    if m2:
        en_name = m2.group(1)
    key = actor_ja[ja_name]['_SelfId'] if ja_name in actor_ja else None
    if key is None and en_name is not None:
        for k, row in actor_en.items():
            if row.get('_Sgl') == en_name:
                key = actor_ja.get(k, {}).get('_SelfId')
                break
    en_name = en_name or (actor_en.get(ja_name, {}).get('_Sgl') if ja_name else None)
    return {'key': key, 'ja': ja_name, 'en': en_name}


def row_to_cmd(sid, ja, en, actor_ja, actor_en):
    raw_ja = ja.get('_Text') or ''
    raw_en = en.get('_Text') or ''
    text_ja = clean(raw_ja)
    text_en = clean(raw_en)
    command = ja['_Command']
    args = [int(v) for v in (ja.get('_Args') or [0, 0])]
    return {
        'id': sid,
        'command': command,
        'commandName': CMD.get(command, 'cmd%d' % command),
        'args': args,
        'label': ja.get('_jlabel') or None,
        'textJa': text_ja,
        'textEn': text_en,
        'speaker': speaker_of(raw_ja, raw_en, actor_ja, actor_en) if command in TALK_CMDS else None,
    }


def walk(table_ja, table_en, entry, actor_ja, actor_en, limit=400):
    rows = []
    sid = entry
    while sid in table_ja and table_ja[sid]['_Command'] != 0 and len(rows) < limit:
        rows.append(row_to_cmd(sid, table_ja[sid], table_en.get(sid) or {}, actor_ja, actor_en))
        sid += 1
    return rows


def scene_obj(entry, rows):
    lines = [r for r in rows if r['command'] in TALK_CMDS and r['textJa']]
    camera_controls = sorted({
        r['args'][0] for r in rows if r['command'] == 58 and r['args'][0] > 0
    })
    timelines = [
        {
            'sceneId': r['id'],
            'command': r['commandName'],
            # CutTimelineCommand.OnExecute 0x434700 passes Arg0 to the
            # timeline request and matches Arg1 to the actor for 65/90.
            'actorId': r['args'][1] if r['command'] in (65, 90) else 0,
            'id': r['args'][0],
        }
        for r in rows if r['command'] in (3, 15, 65, 66, 90)
    ]
    return {
        'entry': entry,
        'table': 'CutSceneAsset',
        'terminator': rows[-1]['id'] + 1 if rows else entry,
        'commandCount': len(rows),
        'commandSummary': dict(Counter(r['commandName'] for r in rows)),
        'linesResolvedJa': len(lines),
        'linesResolvedEn': sum(1 for r in lines if r['textEn']),
        'lines': lines,
        'commands': rows,
        'cameraControls': camera_controls,
        'timelines': timelines,
    }


def camera_block(base, cam_rows, label):
    rows = []
    sid = base
    while sid in cam_rows and cam_rows[sid]['_Command'] != 0 and len(rows) < 200:
        r = cam_rows[sid]
        rows.append({
            'row': sid,
            'command': r['_Command'],
            'commandName': CAMERA_CMD.get(r['_Command'], 'camcmd%d' % r['_Command']),
            'arg0': r['_Arg0'],
            'arg1': r['_Arg1'],
            'arg2': r['_Arg2'],
            'duration': r['_WholeDuration'],
            'actor': r['_DioramaActor'],
            'label': r['_jlabel'] or None,
        })
        sid += 1
    return {'base': base, 'label': label or None, 'rows': rows}


def camera_dioramas(scenes, camera_blocks):
    """Diorama.GetNpc (0x3F9500) resolves the header by resource id.

    Coordinates are level-local. A separate scene can render the whole set in
    that frame without guessing the stage's generated base or rotation.
    """
    starts = {r['args'][0] for s in scenes for r in s['commands'] if r['command'] == 55}
    targets = {(r['_Args'][0], r['_Args'][1]) for stage in range(1, 5)
               for r in gop(f'EventScene{stage}Asset') if r['_Command'] == 29}
    ids = starts | {d for d, _ in targets}
    resources = {r['_SelfId']: r['_FileName'] for r in gop('DioramaResourceAsset')}
    actors = {r['_SelfId']: r for r in gop('DioramaActorAsset')}
    monsters = {r['_SelfId']: r for r in gop('MonsterAsset')}
    models = {r['_SelfId']: r['_Path'] for r in gop('CharacterModelAsset')}
    result = {}
    for d in gop('DioramaAsset'):
        did = d['_SelfId']
        if did not in ids:
            continue
        level = resources[d['_Resource']]
        header = load(f'pipeline/out/world/{level}.header.json')
        marks = []
        for npc in header['npcs']:
            key = npc['npcId']
            actor = actors[key]
            monster = monsters.get(actor['_ModelMonster']) if actor['_ModelMonster'] else None
            model = monster['_Model'] if monster else actor['_BodyModel']
            path = models.get(model, '').split('/')
            model_id = None
            # Coordinates/dummies have no corresponding body on the stage.
            if len(path) >= 3 and not actor['_jlabel'].startswith(('汎用座標', 'ダミー')):
                family = 'monster' if monster else 'npc'
                model_id = f'character:{family}_{path[-3]}_{path[-2]}'
            marks.append(dict(id=key, x=npc['posX'], y=npc['posY'], z=npc['posZ'], dir=npc['dir'],
                              model=model_id, scale=actor['_ModelScale']))
        result[did] = dict(id=did, level=level, actors=marks)
    controls = {b['base']: b['rows'] for b in camera_blocks}
    for scene in scenes:
        did = next(r['args'][0] for r in scene['commands'] if r['command'] == 55)
        for base in scene['cameraControls']:
            for op in controls[base]:
                if op['command'] in (1, 2):
                    targets.add((did, op['actor']))
    for did, key in sorted(targets):
        count = sum(a['id'] == key for a in result[did]['actors'])
        if count != 1:
            raise ValueError(f'diorama {did}, camera actor {key}: {count} matches')
    print(f'camera anchors: {len(targets)} unique targets, {len(result)} dioramas')
    return list(result.values())


def main():
    actor_ja = {r.get('_JaText') or '': r for r in gop('ActorNameAsset')}
    actor_en = {r.get('_JaText') or '': r for r in gop('ActorNameAssetEN')}
    cut_ja = {r['_SelfId']: r for r in gop('CutSceneAsset')}
    cut_en = {r['_SelfId']: r for r in gop('CutSceneAssetEN')}
    cam_rows = {r['_SelfId']: r for r in gop('CutSceneCameraAsset')}
    stage_cam = {r['_SelfId']: r for r in gop('StageStartEventAsset')}
    timeline_rows = {r['_SelfId']: r for r in gop('TimelineListAsset')}
    se_files = {r['_SelfId']: r.get('_FileName') for r in gop('SEAsset') if r['_SelfId'] > 0}
    me_files = {r['_SelfId']: r.get('_FileName') for r in gop('MEAsset') if r['_SelfId'] > 0}
    bgm_files = {r['_SelfId']: r.get('_FileName') for r in gop('BGMAsset') if r['_SelfId'] > 0}

    entries = sorted({r['_SelfId'] for r in cut_ja.values() if r['_Command'] == 55} | EXTRA_ENTRIES)
    scenes = []
    camera_bases = set()
    for entry in entries:
        rows = walk(cut_ja, cut_en, entry, actor_ja, actor_en)
        if not rows:
            continue
        obj = scene_obj(entry, rows)
        obj['label'] = cut_ja[entry].get('_jlabel') or None
        for base in obj['cameraControls']:
            camera_bases.add(base)
        scenes.append(obj)

    camera_blocks = []
    for base in sorted(camera_bases):
        block = camera_block(base, cam_rows, cam_rows.get(base, {}).get('_jlabel'))
        if block['rows']:
            camera_blocks.append(block)

    stage_cameras = []
    for stage in range(1, 6):
        base = 1 + (stage - 1) * 3
        rows = []
        for row_id in range(base, base + 3):
            r = stage_cam.get(row_id)
            if r is None:
                continue
            rows.append({
                'row': row_id,
                'label': r.get('_jlabel') or None,
                'lookAtBlockPos': r['CameraLookAtBlockPos'],
                'angle': r['LookAtCameraAngle'],
                'move': r['CameraMove'],
                'distance': r['_CameraLookAtDistance'],
                'monsterPop': r['_MonsterPop'],
            })
        if rows:
            stage_cameras.append({'stage': stage, 'base': base, 'rows': rows})

    used_timelines = sorted({
        t['id'] for s in scenes for t in s['timelines']
        if isinstance(t.get('id'), int) and t['id'] > 0
    })
    timelines = []
    for tid in used_timelines:
        r = timeline_rows.get(tid)
        if r is None:
            timelines.append({'id': tid, 'file': None, 'label': None})
        else:
            timelines.append({'id': tid, 'file': r.get('_File') or None, 'label': r.get('_jlabel') or None})
    # The full 715-row TimelineListAsset id -> clip-file map: chapter EventScene
    # TIMELINE_SELF/TIMELINE ids (662 = hum_event_flag_op, 2 =
    # hum_swd_sld_idle_woman) resolve through it.
    timeline_list = [
        {'id': r['_SelfId'], 'file': r.get('_File') or None, 'label': r.get('_jlabel') or None}
        for r in timeline_rows.values() if r['_SelfId'] > 0
    ]

    credits_end = []
    for r in gop('EndCreditsStaffListAssetEN'):
        text = clean(r.get('_Text') or '')
        if not text:
            continue
        credits_end.append({
            'text': text,
            'page': r.get('_Page') or 0,
            'time': r.get('_Time') or 0.0,
            'height': r.get('_Height') or 0,
            'fontSize': r.get('_FontSize') or 0,
            'centering': r.get('_IsCentering') or 0,
        })

    endings = {
        str(ch): {'blocks': blocks, 'credits': True}
        for ch, blocks in ENDING_BLOCKS.items()
    }

    doc = {
        'schema': 'dqb-cutscene-scenes/1',
        'generatedBy': 'pipeline/scenes/export_cutscenes.py',
        'sources': {
            'tables': [
                'pipeline/out/data/gop/CutSceneAsset(+EN)',
                'pipeline/out/data/gop/CutSceneCameraAsset',
                'pipeline/out/data/gop/StageStartEventAsset',
                'pipeline/out/data/gop/TimelineListAsset',
                'pipeline/out/data/gop/EndCreditsStaffListAssetEN',
                'pipeline/out/data/gop/ActorNameAsset(+EN)',
                'pipeline/out/data/gop/{Diorama,DioramaActor,DioramaResource,CharacterModel,Monster}Asset',
                'pipeline/out/world/*.header.json',
            ],
            'decompiled': [
                'RVA 0x457FE0 SceneCommandBase$$GetEventSceneInfo',
                'RVA 0x434E60 CutscenePlayer$$StartCutscene / 0x434F70 UpdateScene',
                'RVA 0x4312E0 CutCameraControlCommand$$ExecCutSceneCameraCommand',
                'RVA 0x463710 StageStartEvent$$Update / 0x462BC0 GetTargetLookAtCamera',
                'RVA 0x434700 CutTimelineCommand$$OnExecute',
                'RVA 0x433DC0 CutShowHideCommand$$OnExecute',
                'RVA 0x4343C0 CutTalkCommand$$OnExecute',
                'RVA 0x454000 LightPillarCommand$$OnExecute',
                'RVA 0x4300D0 CameraCommand$$OnExecute / 0x3F9500 Diorama$$GetNpc',
                'RVA 0x38C040 CutSceneCamera$$setPosition / 0x37F0E0 CamParam$$GetPosition',
            ],
        },
        'commandNames': {str(k): v for k, v in CMD.items()},
        'cameraCommandNames': {str(k): v for k, v in CAMERA_CMD.items()},
        'scenes': scenes,
        'cameraBlocks': camera_blocks,
        'cameraDioramas': camera_dioramas(scenes, camera_blocks),
        'stageStartCameras': stage_cameras,
        'timelines': timelines,
        'timelineList': timeline_list,
        'seFiles': {str(k): v for k, v in se_files.items()},
        'meFiles': {str(k): v for k, v in me_files.items()},
        'bgmFiles': {str(k): v for k, v in bgm_files.items()},
        'credits': {'end': credits_end},
        'endings': endings,
    }

    text = json.dumps(doc, ensure_ascii=False, indent=1, sort_keys=False) + '\n'
    OUT_SPEC.parent.mkdir(parents=True, exist_ok=True)
    OUT_SPEC.write_text(text, encoding='utf-8')

    # One-line inventory (the chapter builder convention).
    total_cmds = sum(s['commandCount'] for s in scenes)
    names = set()
    for s in scenes:
        names.update(s['commandSummary'])
    print('cutscene scenes: %d blocks, %d commands, %d distinct command names'
          % (len(scenes), total_cmds, len(names)))
    for s in scenes:
        print('  %5d %-28s cmds=%3d lines=%3d cameras=%s'
              % (s['entry'], (s['label'] or '')[:28], s['commandCount'],
                 len(s['lines']), s['cameraControls']))
    print('camera blocks: %d, stage cameras: %d stages, timelines: %d, credits rows: %d'
          % (len(camera_blocks), len(stage_cameras), len(timelines), len(credits_end)))
    print('wrote %s' % OUT_SPEC)
    return 0


if __name__ == '__main__':
    sys.exit(main())
