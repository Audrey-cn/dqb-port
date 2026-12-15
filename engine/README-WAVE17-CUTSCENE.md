# W17-CUTSCENE — EventScene/CutScene residual commands

Date: 2026-12-12. Scope: the items W16 left as approximated/no-op
(`engine/README-WAVE16-CUTSCENE.md` §4). Data: `real/tables/cutscene_scenes.json`
(schema `dqb-cutscene-scenes/1`) + `real/tables/chapter_scenes.json`.
Browser receipt: `engine/qa/w17-cutscene.log`.

## Status

| # | Item | Status | Evidence |
|---:|---|---|---|
| 1 | Nested `CALL_CUTSCENE` return stack | implemented | `ScenePlayer.hold()/resume()` + `PlaySession.sceneStack` (depth 8); parent pauses at the call and resumes at the next command. Table has 0 `CALL_CUTSCENE` rows, so verified by unit test + QA injection (depth 1 → 0). |
| 2 | BGM/ME by id | implemented | `cutscene_scenes.json#bgmFiles` + `cue_map` resolve ids; synthetic `stageBgmBindings` feed the real `SoundSystem.requestBgm`/`stopBgm`; ME uses `playMe`. BGM id 2 `BGM_DQ4_10_machi` plays/stops; ME 1 plays; missing streams go to `qaCutsceneState.missingStreams`. ch4 BGM 13 = `BGM_DQ1_08_ryuou` (`bgm_6`, shipped in W17 asset sync). |
| 3 | `CUT_SET_WEATHER` / `CUT_SET_TIMEZONE` | implemented (sky approximated) | Weather 62/63/67 + generic rain/snow 4/5 drive scene fog/background + procedural particles; timezone 0/1/2 → dayFraction 0 / 0.6 / 0.7 (GameConfig 26–28: 360/60/180 s over 600 s). Restores previous fog/background/clock on scene end. |
| 4 | Non-205 `ATTACH_BG` | implemented | `bgp:<id>` from the manifest mounts the real model clone; absent models get a **labelled** proxy (`BGPART <id> (approx)`); 205 stays the procedural hope banner; `DETACH` clears. Table has 0 non-205 rows today. |
| 5 | Boss cameras 13–16 | implemented (anchor approximated) | Defaults from the decompiled `CutSceneCameraAsset` path: 13 20°/5 m boss orbit, 14 GameConfig 523–525 + (27.66858, 8.300573, 27.66858), 15 10°/5 m flag orbit, 16 20°/5 m reverse player view. 0 command rows today; unit-tested. |
| 6 | 2900 yes/no | prompt implemented, branch data blocked | No `YESNO`/2920 rows exist; the authored prompt is displayed (accept/decline), accept continues into 2930, decline explicitly says no exported branch and continues accept. `qaCutsceneState.choicePending/choiceApproximated`. |
| 7 | Timeline motion | approximated | `timelineMotion()` maps clips: idle loops, walk/run procedural displacement, `mon_*_dmg/ded/enco/atk/magic` → hurt/death/pop/attack. Never blocks text. ch4 uses `mon_common_dmg` → hurt. |
| 8 | Credits layout/speed | implemented (pacing blocked) | Real row order + `_Height`/`_FontSize`: 48/42 px line height, 25/23 px font, 55 px/s, total **277.9 s**, 337 EN rows; `_Page/_Time/_WaitTime/_FadeInTime/_FadeOutTime/_IsStop` are all 0 in every `EndCreditsStaffListAsset`, so per-page pauses/fades cannot be reconstructed. |

## ch4 chain (preview `?chapter=4&qa=1&fresh=1`)

1. Skip start scene → `qaCompleteChapter()` (125).
2. 2220: weather 63 (dark), timezone 0, `cameraActive/Busy`, timeline `mon_common_dmg` → hurt, 7 lines.
3. 2900: weather 67 (dark), BGM 13 → `BGM_DQ1_08_ryuou`, `missingStreams: []`, 8 lines.
4. Choice prompt (`choicePending:true`, accept/decline approximated).
5. 2930: 12 lines, `ENDING_FIN`.
6. Credits: `creditsShown:true`, `creditsDurationSec 277.9`, progress > 0.
7. `qaSkipCredits()` → flag → result 5 rows → `qaFreeCraftRecipes 50` → next → `?chapter=5&qa=1&world=real&level=freecraft_02_house`.

ch1: start scene 14201 camera + flag 205 + `hum_event_flag_op`; line 7–8 `flagAttached/lightPillar:true`; farewell skip → `farewellWalk:true`, sceneNpc 8.

## Files

- `engine/src/game/scene.ts`, `cutscene.ts`, `play.ts`
- `engine/src/render/cutscene-camera.ts`, `cutscene-fx.ts`
- `engine/src/ui/credits.ts`
- `engine/tests/cutscene.test.ts`, `cutscene-camera.test.ts`, `credits.test.ts`, `scene.test.ts`

## Remaining

- Absolute stage-camera anchors (`CAMERA_AT_TO/FROM`, boss 13–16) use spawn/nearest-NPC anchors; needs a cutscene diorama-actor export.
- Real `walk`/`run` AnimationClips need `NpcEntity`/`cast.ts` to expose the clip directory (only idle is exposed today); motion is procedural.
- 2900 decline rows and credits page timing fields do not exist in the data (documented, not invented).
- Physical-device/iOS QA remains manual (`spec/device-qa.md`).
