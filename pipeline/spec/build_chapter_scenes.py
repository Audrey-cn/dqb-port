"""W14-SPEC: emit pipeline/out/spec/scenes/chapter-scenes.json.

Deterministic, read-only over pipeline/out/data. Entry ids are proven by:
  - BOX.StageStartEvent$$Update  RVA 0x463710 (SEQ_* -> intro message scene ids)
  - BOX.StageClearEvent$$Update  RVA 0x45D300 (farewell scene per chapter)
  - quests_all.json _CompleteScene of chapters.json endQuest
Scene blocks are contiguous id runs: EventScenePlayer$$UpdateScene RVA 0x446A50
increments the scene id by 1 after each command and ends on a missing/0-command
row.
"""

import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GOP = ROOT / 'pipeline/out/data/gop'
RT = ROOT / 'pipeline/out/data/runtime'
OUT = ROOT / 'pipeline/out/spec/scenes/chapter-scenes.json'

STAGE_TABLE = {1: ('EventScene1Asset', 'EventScene1AssetEN'),
               2: ('EventScene2Asset', 'EventScene2AssetEN'),
               3: ('EventScene3Asset', 'EventScene3AssetEN'),
               4: ('EventScene4Asset', 'EventScene4AssetEN'),
               5: ('EventSceneFreeAsset', 'EventSceneFreeAssetEN')}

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
TALK_CMDS = {2, 6, 19, 64}

# playability classes used by the contract
CLASS = {
    1: 'timed', 2: 'text', 6: 'text', 19: 'text', 64: 'text',
    4: 'se', 5: 'me', 8: 'fade', 9: 'fade', 10: 'fade', 11: 'fade',
    50: 'bgm', 51: 'bgm', 60: 'bgm', 61: 'bgm',
    3: 'actor_anim', 15: 'actor_anim', 43: 'actor_anim', 65: 'actor_anim', 66: 'actor_anim',
    29: 'camera', 30: 'camera', 42: 'camera', 26: 'screen_shake',
    12: 'actor_3d', 13: 'actor_3d', 31: 'actor_3d', 25: 'actor_3d', 41: 'cutscene',
}
CUT_RANGE = set(range(55, 94))

START_ENTRY = {
    1: [('startMsg0', 14201), ('startMsg1', 14221)],
    2: [('startMsg0', 22), ('startMsg1', 35)],
    3: [('startMsg0', 22), ('startMsg1', 34)],
    4: [('startMsg0_area0', 3540), ('startMsg1', 3560), ('startMsg0_area1', 3580)],
    5: [('startMsg0', 50)],
}
FAREWELL = {1: 12450, 2: 1862, 3: 151, 4: 12450}
# DioramaTutorialModule.ProcessSequence, RVA 0x514DE0. These precede
# StageStartEvent. Player input separates the contiguous VM runs.
TUTORIAL = [14011, 14051, 14065, 14072, 14078, 14082, 14095, 14113, 14117,
            14125, 14143, 14160, 14165, 14168]


def load(name):
    return json.loads((ROOT / name).read_text(encoding='utf-8'))


def gop(name):
    return json.loads((GOP / (name + '.json')).read_text(encoding='utf-8'))['assetList']


def clean(text: str) -> str:
    """Byte-for-byte the rule set in engine/src/game/actors.ts cleanDialogueText."""
    if not text:
        return ''
    text = re.sub(r'<br\s*/?>', '\n', text, flags=re.I)
    text = re.sub(r'<pname>', 'you', text, flags=re.I)
    text = re.sub(r'<[^>]*>', '', text)
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{2,}', '\n', text)
    return text.strip()


def main():
    tables = {}
    for st, (ja, en) in STAGE_TABLE.items():
        tables[st] = {'ja': {r['_SelfId']: r for r in gop(ja)},
                      'en': {r['_SelfId']: r for r in gop(en)}}

    actor_ja = {r.get('_JaText') or '': r for r in gop('ActorNameAsset')}
    actor_en = {r.get('_JaText') or '': r for r in gop('ActorNameAssetEN')}
    se_asset = {r['_SelfId']: r for r in gop('SEAsset')}
    me_asset = {r['_SelfId']: r for r in gop('MEAsset')}
    bgm_asset = {r['_SelfId']: r for r in gop('BGMAsset')}
    timeline = {r['_SelfId']: r for r in gop('TimelineListAsset')}
    common_timeline = {r['_SelfId']: r for r in gop('CommonTimelineAsset')}
    result_asset = {r['_SelfId']: r for r in gop('StageResultAsset')}
    text_ja = {r['_SelfId']: r for r in gop('TextAsset')}
    text_en = {r['_SelfId']: r for r in gop('TextAssetEN')}
    event_zh = {r['_SelfId']: r for r in gop('EventScene1AssetCH')}
    cam = {r['_SelfId']: r for r in gop('StageStartEventAsset')}

    quests = {q['id']: q for q in load('pipeline/out/data/runtime/quests_all.json')['quests']}
    chapters = load('engine/public/assets/real/tables/chapters.json')['chapters']

    def speaker_of(ja_raw: str, en_raw: str):
        ja_name = None
        m = re.match(r'^([^「<>]{1,16})「', ja_raw or '')
        if m:
            # strip inline furigana readings: 姫《ひめ》 → 姫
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

    def walk(stage, entry):
        t = tables[stage]
        rows = []
        sid = entry
        while sid in t['ja'] and t['ja'][sid]['_Command'] != 0 and len(rows) < 200:
            r = t['ja'][sid]
            en = t['en'].get(sid) or {}
            ja_raw = r['_Text'] or ''
            en_raw = en.get('_Text') or ''
            rows.append({
                'id': sid,
                'command': r['_Command'],
                'commandName': CMD.get(r['_Command'], f'cmd{r["_Command"]}'),
                'args': r['_Args'],
                'label': r['_jlabel'] or None,
                'textJa': clean(ja_raw),
                'textEn': clean(en_raw),
                'speaker': speaker_of(ja_raw, en_raw) if r['_Command'] in TALK_CMDS else None,
            })
            sid += 1
        return rows

    def scene_obj(stage, entry, kind):
        rows = walk(stage, entry)
        counts = Counter(CLASS.get(r['command'], 'other') for r in rows)
        cmds = Counter(r['commandName'] for r in rows)
        lines = [r for r in rows if r['command'] in TALK_CMDS and r['textJa']]
        return {
            'kind': kind,
            'entry': entry,
            'table': STAGE_TABLE[stage][0],
            'commandCount': len(rows),
            'terminator': rows[-1]['id'] + 1 if rows else entry,
            'linesResolvedJa': len(lines),
            'linesResolvedEn': sum(1 for r in lines if r['textEn']),
            'commandSummary': dict(cmds),
            'playability': dict(counts),
            'lines': lines,
            'commands': rows,
        }

    def camera_rows(stage, base):
        out = []
        for i in range(base, base + 3):
            row = cam.get(i)
            if row is None:
                continue
            out.append({
                'row': i,
                'label': row['_jlabel'],
                'lookAtBlockPos': row['CameraLookAtBlockPos'],
                'angle': row['LookAtCameraAngle'],
                'move': row['CameraMove'],
                'distance': row['_CameraLookAtDistance'],
                'monsterPop': row['_MonsterPop'],
            })
        return out

    def resolve_audio(rows):
        se, me, bgm = [], [], []
        for r in rows:
            c, a = r['command'], r['args']
            if c in (4, 62) and a[0]:
                se.append({'command': r['commandName'], 'id': a[0], 'sceneId': r['id'],
                           'cueName': se_asset.get(a[0], {}).get('_FileName') or None,
                           'label': se_asset.get(a[0], {}).get('_jlabel') or None})
            if c == 5 and a[0]:
                me.append({'command': 'ME', 'id': a[0], 'sceneId': r['id'],
                           'cueName': me_asset.get(a[0], {}).get('_FileName') or None})
            if c in (50, 60) and a[0]:
                bgm.append({'command': r['commandName'], 'id': a[0], 'sceneId': r['id'],
                            'label': bgm_asset.get(a[0], {}).get('_jlabel') or None})
        return se, me, bgm

    chapter_rows = []
    for ch in chapters:
        cid, st = ch['id'], ch['stageId']
        if st not in tables or ch.get('kind') != 'story':
            continue
        endq = ch.get('endQuest')
        complete_entry = (quests.get(endq, {}).get('sceneIds') or {}).get('complete') if endq else None

        start_entries = []
        all_start_rows = []
        for kind, entry in START_ENTRY.get(st, []):
            sc = scene_obj(st, entry, kind)
            start_entries.append(sc)
            all_start_rows.extend(sc['commands'])

        complete = scene_obj(st, complete_entry, 'endQuestComplete') if complete_entry else None
        if st in FAREWELL:
            far = scene_obj(st, FAREWELL[st], 'farewell')
            if far['commandCount'] == 0:
                far['missing'] = True
        else:
            far = None
        end_rows = (complete or {}).get('commands', []) + (far or {}).get('commands', [])
        tutorial = []
        if st == 1:
            for entry in TUTORIAL:
                rows = walk(1, entry)
                if not rows:
                    raise ValueError(f'missing tutorial scene {entry}')
                for row in rows:
                    if row['command'] not in TALK_CMDS:
                        continue
                    zh = event_zh[row['id']]
                    if zh['_Command'] != row['command'] or not zh['_Text']:
                        raise ValueError(f'missing Chinese tutorial line {row["id"]}')
                    # Keep author-supplied button tokens until the desktop
                    # adapter knows the active input binding.
                    body = zh['_Text'].replace('<pname>', '创造师').replace('<button(Item)>', '{Item}')
                    row['textZh'] = clean(body)
                tutorial.append({'entry': entry, 'commands': rows})
        tutorial_rows = [row for block in tutorial for row in block['commands']]
        se, me, bgm = resolve_audio(all_start_rows + end_rows + tutorial_rows)

        result_base = ch.get('stageResult') or 0
        result_rows = []
        for rid in range(result_base, result_base + 5):
            row = result_asset.get(rid)
            if row is None:
                continue
            tid = row['_Text']
            result_rows.append({
                'row': rid, 'label': row['_jlabel'] or None, 'textId': tid,
                'textJa': (text_ja.get(tid) or {}).get('_Text') or None,
                'textEn': (text_en.get(tid) or {}).get('_Text') or None,
                'recipes': [x for x in row['_Recipes'] if x],
            })

        # timeline ids inside the chapter scenes -> TimelineListAsset rows
        timelines = []
        for r in all_start_rows + end_rows + tutorial_rows:
            if r['command'] in (3, 15, 43, 65, 66) and r['args'][0]:
                tid = r['args'][0]
                timelines.append({
                    'sceneId': r['id'], 'command': r['commandName'], 'id': tid,
                    'label': (timeline.get(tid) or common_timeline.get(tid) or {}).get('_jlabel') or None,
                    'file': (timeline.get(tid) or {}).get('_File') or None,
                })

        gaps = []
        vis = Counter()
        for r in all_start_rows + end_rows:
            cls = CLASS.get(r['command'], 'other')
            if cls in ('actor_3d', 'actor_anim', 'camera', 'screen_shake', 'cutscene'):
                vis[cls] += 1
        if vis:
            gaps.append('visual commands present and not playable in the port: '
                        + ', '.join(f'{k}={v}' for k, v in sorted(vis.items()))
                        + ' (commands are in the JSON; treat as no-ops)')
        if far is None:
            gaps.append('no farewell scene for this stage')
        elif far.get('missing'):
            gaps.append(f'farewell scene {FAREWELL[st]} absent from {STAGE_TABLE[st][0]} '
                        '(decompiled id 0x30a2 selects nothing on stage 4)')
        if complete is not None and complete['linesResolvedJa'] <= 1:
            gaps.append('endQuest complete scene is a single line; the story outcome plays '
                        'through CutSceneAsset (ch4: 2220/2900/2930 via CALL_CUTSCENE), not this row')
        if cid == 4:
            gaps.append('chapter 4 ending = CutSceneAsset blocks + ENDING/ENDING_FIN + EndCredits '
                        '(needs the cutscene VM; not an EventScene block)')
        if any(r['command'] in CUT_RANGE for r in end_rows):
            gaps.append('cutscene block (CUT_*/BOSS_CUT_*) present: needs the cutscene VM')

        chapter_rows.append({
            'chapter': cid,
            'stage': st,
            'name': ch.get('name'),
            'startLevel': ch.get('startLevel'),
            'endQuest': endq,
            'endQuestName': ch.get('endQuestName'),
            'nextChapter': ch.get('nextChapter'),
            'stageStartEventBase': ch.get('stageStartEvent'),
            'stageResultBase': result_base,
            'tutorial': tutorial,
            'startScene': {
                'entries': start_entries,
                'linesResolvedJa': sum(s['linesResolvedJa'] for s in start_entries),
                'linesResolvedEn': sum(s['linesResolvedEn'] for s in start_entries),
                'cameraRows': camera_rows(st, ch.get('stageStartEvent') or 0),
                'lines': [ln for s in start_entries for ln in s['lines']],
            },
            'endScene': {
                'completeScene': complete,
                'farewellScene': far,
                'linesResolvedJa': (complete or {}).get('linesResolvedJa', 0) +
                (far or {}).get('linesResolvedJa', 0),
                'linesResolvedEn': (complete or {}).get('linesResolvedEn', 0) +
                (far or {}).get('linesResolvedEn', 0),
                'lines': (complete or {}).get('lines', []) + (far or {}).get('lines', []),
            },
            'resultScene': {
                'base': result_base,
                'rows': result_rows,
                'recipeUnlockRule': 'ParameterStorage$$OnAcquireFreeCraftRecipeStageResult '
                                    '(RVA 0x62A8E0): unlock every CraftRecipeAsset row with '
                                    'byte@+0x5C (JSON _FreeCraft) == stageId',
            },
            'audio': {
                'se': se + [{'command': 'StageClearEvent seq9 (fixed)', 'id': 287, 'sceneId': None,
                             'cueName': se_asset.get(287, {}).get('_FileName'),
                             'label': 'warp SE played at the fade (0x45D300 seq9)'}],
                'me': me,
                'bgm': bgm,
                'bgmNote': 'chapter-clear blocks carry no BGM command; the chapter BGM keeps '
                           'playing until the fixed fade-out',
            },
            'timelines': timelines,
            'availability': {
                'dialogueText': 'playable (ja+en+8 more languages in EventScene* tables)',
                'timedWaits': 'playable (WAIT arg0 = centiseconds, RVA 0x459E60)',
                'fades': 'playable (fade arg0 = centiseconds, default 1.0 s, RVA 0x458750)',
                'seMe': 'playable via SEAsset._FileName -> cue_map -> engine playSe',
                'bgm': 'no in-scene BGM command; chapter BGM continues',
                'camera': 'data present (StageStartEventAsset 3 rows/chapter); no port camera '
                          'choreography -> documented no-op',
                'actorAnimation': 'timeline ids resolve to TimelineListAsset files; no 3D pawn '
                                  '-> no-op',
                'cutsceneBlocks': 'not playable (no cutscene VM)',
            },
            'gaps': gaps,
        })

    # chapter 5 (free craft) intro only
    fc = scene_obj(5, 50, 'startMsg0')
    chapter5 = {'chapter': 5, 'stage': 5, 'name': {'ja': 'フリークラフト', 'en': 'Free Craft'},
                'startScene': {'entries': [fc], 'linesResolvedJa': fc['linesResolvedJa'],
                               'linesResolvedEn': fc['linesResolvedEn'],
                               'cameraRows': camera_rows(5, 13),
                               'lines': fc['lines']},
                'endScene': None,
                'gaps': ['free-craft mode has no end quest / StageClearEvent']}

    doc = {
        'schema': 'dqb-chapter-scenes/1',
        'generatedBy': 'pipeline/spec/build_chapter_scenes.py',
        'sources': {
            'tables': [
                'pipeline/out/data/gop/EventScene{1,2,3,4,Free}Asset(+EN,CH,TW,KR,DE,FR,IT,ES)',
                'pipeline/out/data/gop/StageStartEventAsset',
                'pipeline/out/data/gop/StageResultAsset + TextAsset(+EN) + CraftRecipeAsset',
                'pipeline/out/data/gop/SEAsset / MEAsset / BGMAsset / TimelineListAsset / CommonTimelineAsset',
                'pipeline/out/data/runtime/quests_all.json (sceneIds.complete)',
                'engine/public/assets/real/tables/chapters.json (endQuest, stageStartEvent, stageResult)',
            ],
            'decompiled': [
                'RVA 0x446A50 BOX.EventScenePlayer$$UpdateScene (scene id++ per command; ends on missing/0 row)',
                'RVA 0x446880 BOX.EventScenePlayer$$StartEventScene',
                'RVA 0x457FE0 BOX.SceneCommandBase$$GetEventSceneInfo (row +0x54 command, +0x58 text, '
                'args[0]=+0x5A, args[1]=+0x5C; stage table by GameManager+0x12, CutSceneAsset when player+0x1C)',
                'RVA 0x459190 BOX.TalkCommand$$OnExecute (TALK prints _Text; null npc = narration)',
                'RVA 0x459E60 / 0x459EA0 BOX.WaitCommand (arg0/100 s)',
                'RVA 0x458750 / 0x458A90 BOX.ScreenEffectCommand (FADEIN/OUT arg0/100 s)',
                'RVA 0x458E10 BOX.SoundCommand$$OnUpdate (SE 4 / ME 5 -> PlaySE/PlayME(arg0))',
                'RVA 0x4597D0 BOX.TimelineCommand$$OnExecute (arg0 -> character timeline)',
                'RVA 0x463710 BOX.StageStartEvent$$Update (intro message scene ids per stage)',
                'RVA 0x514DE0 BOX.DioramaTutorialModule$$ProcessSequence (stage 1 tutorial before stage title)',
                'RVA 0x45D300 BOX.StageClearEvent$$Update (farewell ids 0x30a2/0x746/0x97; SE 287; VFX 150)',
                'RVA 0x62A8E0 BOX.ParameterStorage$$OnAcquireFreeCraftRecipeStageResult (recipe unlock by stage)',
            ],
        },
        'scenes': chapter_rows,
        'freeCraft': chapter5,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')

    # console summary for the report
    for c in chapter_rows:
        s, e = c['startScene'], c['endScene']
        far = e['farewellScene']
        comp = e['completeScene']
        print(f"ch{c['chapter']} stage{c['stage']} start={[x['entry'] for x in s['entries']]} "
              f"startLines={s['linesResolvedJa']} cam={len(s['cameraRows'])} | "
              f"complete={comp and comp['entry']} ({comp and comp['linesResolvedJa']}) "
              f"farewell={far and far['entry']} ({far and far['linesResolvedJa']})"
              f"{' MISSING' if far and far.get('missing') else ''} | "
              f"result={c['resultScene']['base']}..{c['resultScene']['base'] + 4} "
              f"({len(c['resultScene']['rows'])}) | se={len(c['audio']['se'])} tl={len(c['timelines'])}")
    print(f'freeCraft start={chapter5["startScene"]["entries"][0]["entry"]} '
          f'lines={chapter5["startScene"]["linesResolvedJa"]} cam={len(chapter5["startScene"]["cameraRows"])}')
    print('wrote', OUT)


if __name__ == '__main__':
    main()
