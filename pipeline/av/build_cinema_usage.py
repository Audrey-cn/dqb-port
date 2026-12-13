# W7.5-CINEMA: build pipeline/out/av/video/usage.json — video identity + flow
# slots + scene inventory + data gaps for the opening/chapter/ending flow.
# Run: .venv/bin/python -I pipeline/av/build_cinema_usage.py
import json
import os
import collections

GOP = 'pipeline/out/data/gop'
RUNTIME = 'pipeline/out/data/runtime'
AV = 'pipeline/out/av'
OUT = 'pipeline/out/av/video/usage.json'
CHAPTERS = 'engine/dist/assets/real/tables/chapters.json'
FFMPEG = ('.venv/lib/python3.14/site-packages/imageio_ffmpeg/binaries/'
          'ffmpeg-macos-aarch64-v9.0')


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def gop_map(name):
    with open(os.path.join(GOP, name + '.json'), encoding='utf-8') as f:
        root = json.load(f)
    return {r['_key']: r for r in root.get('assetList', root if isinstance(root, list) else [])}


vindex = load(os.path.join(AV, 'video/_index.json'))['videos']
chapters = load(CHAPTERS)['chapters']
quests = load(os.path.join(RUNTIME, 'quests_all.json'))['quests']
scenes = {st: gop_map('EventScene%dAsset' % st) for st in (1, 2, 3, 4)}
scenes_en = {st: gop_map('EventScene%dAssetEN' % st) for st in (1, 2, 3, 4)}
cutscenes = gop_map('CutSceneAsset')
cam = gop_map('CutSceneCameraAsset')
ss_rows = gop_map('StageStartEventAsset')

# ---- videos: same-movie verdict + canonical choice (contract/av/PLAYBACK 6) ----
by_fmt = {v['format']: v for v in vindex}
webm, mp4 = by_fmt['webm'], by_fmt['mp4']
same_movie = {
    'verdict': 'same movie, two codec remuxes of movie.na.usm',
    'evidence': {
        'durationMs': [webm['durationMs'], mp4['durationMs']],
        'frameCountDemux': [webm['frameCount'], mp4['frameCount']],
        'frameCountDecode': [4194, 4195],
        'decodePass': ('ffmpeg -i <file> -f null - reports frame= 4194 (webm) '
                       '/ 4195 (mp4) at time 00:02:19.86 both; decoded video '
                       'payload 1737 KiB both'),
        'sourceUsm': ['movie.na.usm via %s' % webm['container'],
                      'movie.na.usm via %s' % mp4['container']],
        'contract': 'contract/av/README.md: "alternate encodings of the same '
                    'source (movie.na.usm)"; PLAYBACK.md 6 cites '
                    'OpeningMovieSequence.MOVIE_FILE_PATH (dump.cs:46397)',
        'oneFrameDelta': '4195-4194 = 1 frame (33 ms) — remux boundary, not content',
    },
}
videos = [
    {
        'id': 'video_opening_mp4',
        'path': 'av/video/680c9cb3.mp4',
        'bytes': mp4['bytes'],
        'codec': 'h264 High + aac LC 5.1',
        'resolution': [1920, 1088],
        'fps': 30.0,
        'durationMs': mp4['durationMs'],
        'frames': mp4['frameCount'],
        'slot': 'title/opening',
        'role': 'canonical (Web)',
        'why': ('contract/av/PLAYBACK.md 6: "use this for the web port '
                '(Safari/iOS compatible)". H.264+AAC matches the project-wide '
                'video canonical (Wave-6).'),
        'sourceUsm': mp4['container'],
    },
    {
        'id': 'video_opening_webm',
        'path': 'av/video/26194812.webm',
        'bytes': webm['bytes'],
        'codec': 'vp9 Profile 0 + opus 5.1',
        'resolution': [1920, 1080],
        'fps': 30.0,
        'durationMs': webm['durationMs'],
        'frames': webm['frameCount'],
        'slot': 'title/opening',
        'role': 'smaller alternative where VP9 is supported',
        'why': ('43.4 MB vs 85.0 MB (half the bytes); PLAYBACK.md 6 lists it as '
                'the smaller alternative. Not Safari-safe on older iOS.'),
        'sourceUsm': webm['container'],
    },
]

# ---- flow slots ----
farewell = {1: 0x30A2, 2: 0x746, 3: 0x97, 4: 0x30A2}  # StageClearEvent 0x45D300 seq 4
by_id = {q['id']: q for q in quests}
quest_scene_counts = {}
for st in (1, 2, 3, 4):
    ids = set()
    fields = collections.Counter()
    for q in quests:
        if q['stage'] != st or q.get('placeholder'):
            continue
        for f in ('begin', 'progress', 'complete'):
            if q['sceneIds'][f]:
                fields[f] += 1
                ids.add(q['sceneIds'][f])
    quest_scene_counts[st] = {'distinctSceneIds': len(ids), 'byField': dict(fields),
                              'range': [min(ids), max(ids)] if ids else None}

farewell_rows = {}
for st, sid in sorted(farewell.items()):
    row = scenes[st].get(sid)
    en = scenes_en[st].get(sid)
    text = (row or {}).get('_Text') or ''
    farewell_rows[str(st)] = {
        'sceneId': sid,
        'table': 'EventScene%dAsset' % st,
        'label': (row or {}).get('_jlabel') or None,
        'command': (row or {}).get('_Command'),
        'args': (row or {}).get('_Args'),
        'textJa': text[:120] or None,
        'textEn': ((en or {}).get('_Text') or '')[:120] or None,
        'available': bool(text),
        'note': ('stage 4 reuses scene 12450 but EventScene4Asset row is empty '
                 '(stage-4 id space is 160..4220); ch4 end is the Dragonlord '
                 'ending instead') if not text else 'stage-farewell dialogue',
    }

end_quest_rows = {}
for c in chapters:
    q = by_id.get(c.get('endQuest'))
    if not q:
        end_quest_rows[str(c['id'])] = {'endQuest': c.get('endQuest'), 'available': False,
                                        'note': 'free craft — no terminal quest'}
        continue
    sid = q['sceneIds']['complete']
    row = scenes[q['stage']].get(sid)
    end_quest_rows[str(c['id'])] = {
        'endQuest': c['endQuest'],
        'endQuestName': c.get('endQuestName'),
        'completeSceneId': sid,
        'completeSceneTable': 'EventScene%dAsset' % q['stage'],
        'textJa': ((row or {}).get('_Text') or '')[:120] or None,
        'available': bool((row or {}).get('_Text')),
    }

cut_entries = [
    {'sceneRow': r['_key'], 'label': r.get('_jlabel'),
     'command': r.get('_Command'), 'args': r.get('_Args'),
     'slotHint': ('ending-battle' if '竜王' in (r.get('_jlabel') or '') else
                  'ending-epilogue' if 'エンディング' in (r.get('_jlabel') or '') else
                  'chapter-cutscene' if 'ステージ' in (r.get('_jlabel') or '') else
                  'tutorial' if 'チュートリアル' in (r.get('_jlabel') or '') else
                  'other')}
    for r in sorted(cutscenes.values(), key=lambda r: r['_key']) if r.get('_jlabel')
]

flow = {
    'title/opening': {
        'content': 'movie.na.usm opening movie (the only video in the game)',
        'dataRefs': ['OpeningMovieSequence.MOVIE_FILE_PATH (dump.cs:46397)',
                     'LAYOUTID_OPENING_MOVIE=504', 'OpeningMovieWindowController '
                     '(IPointerDownHandler = tap-to-skip)', 'MoviePlayer + '
                     'CriManaMovieMaterial states WAIT_TITLE->LOADING->READY->'
                     'PLAYING->END'],
        'videos': ['video_opening_mp4 (canonical)', 'video_opening_webm (alt)'],
        'durationMs': 139860,
        'availability': 'data-complete',
        'engineStatus': 'video loader exists (asset kind video); no flow uses it',
        'gaps': ['no <video> flow wired at title', '5.1 audio needs stereo downmix',
                 'no subtitles/alpha in USM (@SBT/@ALP absent)'],
    },
    'chapter-intro': {
        'content': 'StageStartEventAsset in-engine camera cuts (3 per chapter) + message',
        'dataRefs': ['StageAsset._StageStartEvent 1/4/7/10/13 -> StageStartEventAsset rows',
                     'StageStartEvent$$Start 0x463340 / $$Update 0x463710'],
        'rows': {str(r['_SelfId']): {'label': r.get('_jlabel'),
                                    'monsterPop': r.get('_MonsterPop'),
                                    'lookAt': r.get('CameraLookAtBlockPos'),
                                    'distance': r.get('_CameraLookAtDistance')}
                 for r in sorted(ss_rows.values(), key=lambda r: r['_SelfId'])
                 if r.get('_jlabel')},
        'durationMs': None,
        'durationNote': 'code-driven (StageStartEvent CUTSCENE_LOOP_NUM=2, '
                        'CUTSCENE_SHOW_TIME=3 -> ~6 s per cut [unverified runtime])',
        'availability': 'data-complete',
        'engineStatus': 'chapter machine plays only a curtain caption',
        'gaps': ['camera-cut playback not implemented (in-engine, no video needed)',
                 'monster pops from _MonsterPop rows not tied to the cuts'],
    },
    'quest-events': {
        'content': 'EventScene{1..4,Free}Asset dialogue scripts (begin/progress/complete)',
        'dataRefs': ['runtime/quests_all.json sceneIds', 'EventSceneCommandId '
                    '(dump.cs:229628): TALK=2, TALK_ACTION=6, WAIT=1, CUT_TALK=64'],
        'perStage': quest_scene_counts,
        'durationMs': None,
        'durationNote': 'interactive (key-press advance <key> markers)',
        'availability': 'data-complete (texts JA+EN 402/402 checked rows)',
        'engineStatus': 'balloon/quest-line stand-in only (W7 farewell/result stubs; '
                        'quest dialogue scenes not played)',
        'gaps': ['scene script VM not implemented; a text-only subset (TALK rows) '
                 'would cover most quest events [unverified coverage %]'],
    },
    'chapter-end': {
        'content': 'end-quest complete scene -> StageClearEvent farewell walk + '
                   'farewell scene -> result screen (StageResultAsset text + recipes)',
        'dataRefs': ['chapters.json endQuest', 'StageClearEvent$$Update 0x45D300 '
                     'seq 4 sets m_targetEventScene; seq 0xe OnStageClear 0x62AD40; '
                     'seq 0x10 UIAgentStageResult', 'spec/stages.md 1.3'],
        'endQuests': end_quest_rows,
        'farewellScenes': farewell_rows,
        'resultRows': {str(c['id']): c.get('stageResult') for c in chapters},
        'durationMs': None,
        'durationNote': 'farewell walk ~6 s (seq 5 timer 6.0) + dialogue interactive',
        'availability': 'data-complete for ch1-3; ch4 farewell row empty',
        'engineStatus': 'ChapterClearMachine announce/fade/flag/next played; '
                        'farewell + result = stub (README-WAVE7 §3)',
        'gaps': ['ch4 farewell scene 12450 row empty in EventScene4Asset '
                 '(ending covers the slot)',
                 'StageResultAsset localized text not exported as text (W7 note)',
                 'farewell NPC walk anim (UpdateNpcMove) not implemented'],
    },
    'ending': {
        'content': 'Dragonlord battle cutscene + epilogue + credits',
        'dataRefs': ['CutSceneAsset rows 2220 カット：竜王変身前撃破, 2930 '
                     'カット：エンディング後日談; EventSceneCommandId ENDING=40 / '
                     'ENDING_FIN=73; EndCreditsEvent (dump.cs:31881)'],
        'cutsceneEntryPoints': cut_entries,
        'cameraRows': {'rows': len(cam),
                       'withDuration': sum(1 for r in cam.values() if r.get('_WholeDuration')),
                       'totalSeconds': round(sum(r.get('_WholeDuration', 0) for r in cam.values()), 1),
                       'maxSeconds': max((r.get('_WholeDuration', 0) for r in cam.values()), default=0)},
        'durationMs': None,
        'durationNote': 'in-engine scripted (camera + dialogue); no fixed duration',
        'availability': 'data-complete (script rows); playback engine missing',
        'engineStatus': 'not implemented',
        'gaps': ['scene/cutscene VM missing (544 CutSceneAsset rows unusable)',
                 'no ending movie exists (do not invent one)'],
    },
}

usage = {
    '$source': 'pipeline/av/build_cinema_usage.py (W7.5-CINEMA)',
    '$note': ('Video identity + cinema flow mapping. video/_index.json facts are '
              'from the USM demux/convert pipeline; frame counts independently '
              'verified with the pinned imageio-ffmpeg binary '
              '(decode pass, both time 00:02:19.86). Canonical choice follows '
              'contract/av/PLAYBACK.md 6. Scene rows come from gop tables + '
              'runtime/quests_all.json + engine chapters.json (W7 derived).'),
    'ffmpeg': FFMPEG,
    'sameMovie': same_movie,
    'videos': videos,
    'flowSlots': flow,
    'streaming': {
        'firstPlayPack': 'excluded (spec/pack.md: stream-later pool 122.41 MB video)',
        'policy': ('title-triggered fetch of the canonical MP4 only; never '
                   'preload both; WebM optional per canPlayType probe'),
        'bytes': {'video_opening_mp4': mp4['bytes'], 'video_opening_webm': webm['bytes']},
        'note': 'cutscene/quest dialogue is table text (KBs) — no video streaming beyond the opening',
    },
    'counts': {
        'videos': 2,
        'cutSceneAssetRows': len(cutscenes),
        'cutSceneEntryPoints': len(cut_entries),
        'cutSceneCameraRows': len(cam),
        'stageStartEventRows': sum(1 for r in ss_rows.values() if r.get('_jlabel')),
        'questSceneIds': sum(v['distinctSceneIds'] for v in quest_scene_counts.values()),
    },
}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(usage, f, ensure_ascii=False, indent=1)
    f.write('\n')
print('wrote', OUT, os.path.getsize(OUT), 'bytes')
print('same movie:', same_movie['verdict'])
print('canonical: video_opening_mp4 (%.1f MB) | alt webm (%.1f MB)' % (
    mp4['bytes'] / 1048576, webm['bytes'] / 1048576))
for slot, s in flow.items():
    print(' slot %-15s availability=%s' % (slot, s['availability']))
print(' farewell scenes:', {k: (v['sceneId'], v['available']) for k, v in farewell_rows.items()})
print(' end quests:', {k: v.get('endQuest') for k, v in end_quest_rows.items()})
