# DQB Web 验收记录

## W29 站台判定原版对齐（进行中）

2026-12-13，`index-CwBvP4Yu.js`（W26/W27 回执中的 `index-CEAflAFM.js` 为历史对照）。[审计](../logs/2026-12-13-w29-alignment.md) · [假设登记](../docs/12-assumption-register.md) · [原生 RVA](../docs/13-blueprint-and-station-native.md)。

- 站台判定从 32 格半径改为原生 `CollisionShapeAsset 107`（2×0.75×2）+ 1.5m 交互裕量；`craft-station.ts`、`craft-station.test.ts` 3 项；全量 99 文件 / 907 测试通过。
- **dist 已重新构建**（此前 4188 一直服务 08:37 的旧 `index-CEAflAFM.js`，是 8 轮失败的直接原因）。
- mainline 默认禁用 stationless；#10 改回与匹玲对话接取。
- 干净 #5 的 Playwright 重跑已采到 6/6 草，但第 6 份草把玩家卡在房内窄缝；BFS 生成路径但执行 blocked。详细失败路径见 `logs/2026-12-13-w29-alignment.md`。
- 按用户拍板，主线逻辑改由 **无浏览器集成测试** 验证：`tests/chapter-one.test.ts` 已从 #1 扩到 **#15**（#6 交易、#9 收纳箱、#10 真实蓝图 cost/制作/交付、#11 营救、#181 奇美拉之翼、#13 厨房、#14 料理、#7 据点 2 级、#36 首防、#15 旅行门）；全量 100 文件 / 909 项通过。
- 蓝图居中 `CenteringOffsetBlock` 已接入；`CanPutGimmick` 的高度/海面/重复设计图检查已接入（建筑区条件仍待 `+0x12` 语义）。

## W27 同档主线 #2–#6

2026-12-13，`index-CEAflAFM.js`。[机制、发现与复测](README-WAVE27-WEB.md) · 回执 `qa/w27-mainline.json`、`qa/w27-q10.json`、`artifacts/qa/w28-q10-*.json`。**入门委托同档推进通过；四章通关未验收。**

- 从 #1 交付后的 `localStorage` 存档导出，注入全新 Edge 配置，走普通标题「继续冒险」，继续同一条 QA 冒险槽。没有 K、瞬移、改包、任务注入或预置装备；视角与固定路线由脚本设置，移动/交谈/制作/放置用真实键鼠。
- 一次浏览器会话从 `after-q1` 存档连续跑完 19 步：`resume → #2 → #3 → #5 → #6 → #9`，无页面错误。#2 接取获粗树枝×1、蓝油×1，配方 #4 得火把×5；#3 室内放火把后扫描 `空房间 row 1 · 27 cells (6×6) · 228×1`；#5 采集 6 份坚韧的草、制作 2 张干草床铺，扫描 `铺干草的寝室 row 5 · score 100 · 247×2 228×1`；#6 野外采集 5 个，交付后背包 5→3（报酬×3）；#9 用石工作台制作收纳箱，粗树枝 3→0，交付获×2，#10 可接。
- 关键限制：#5 配方要求石/铁工作台；镇上 part 147 石切台存在，但制床点距它约 47 格，超出引擎 32 格检测半径，使用了 HUD 的「便携制作」站台近似。#10 的柴火 #15、干草门 #51 在拆掉 part 147 后也走了便携制作。#6 完成场景的 after 脚本异步执行，委托面板行可能保持 `ready`，验收以 `qaChapterQuests()` 实时 phase 为准。
- #10 已完成：委托面板接取；蓝图 #34（8×7、两层）需要土 48、柴火 1、收纳箱 1、石工作台 1、干草门 1。自然取得拆石切台、树枝、坚韧的草、45 土；**蓝油 1 与最后 2 草使用标注的 QA 给予**。在平坦 8×7 空地「按图施工」，`bgpPlaced` 3→7，交付完成，#11 可接。回执 `qa/w27-q10.json`、`artifacts/qa/w28-q10-*.json`。
- **W29 对齐**：站台判定从 32 格半径改为 part footprint + 玩家圆柱（`craft-station.ts`，原版 `CraftStationGimmick.OnCollision` RVA 0x3d6470）；mainline 默认禁用 stationless。干净重跑 #5 目前 5/6 草（`1125,836` 不可达），#10 自然蓝油/草重跑未开始；蓝图居中/`CanPutGimmick` 校验待实现。

## W26 桌面 Web 近战与地形判定

2026-12-13，`index-CEAflAFM.js`。[项目交接](../HANDOFF.md) · [复测方法](README-WAVE26-WEB.md) · [构建及实测回执](qa/w26-desktop.json) · [原程序判定](README-WAVE26-HIT-NATIVE.md)。**近战专项通过。四章同档通关仍待验收。**

- 交接复跑通过类型检查、98 个文件 904 项测试、独立生产构建、3255 项资源核验和章节矩阵。候选构建的 HTML、主包和清单与本机预览目录一致。
- 隔离 Edge 复跑平挥误挖及出洞修墙。俯视落空和击杀后连点均未损伤地面，刻意下打和精准采集可破坏方块。新档固定种子 12345，跳过影片、辅助瞄准和快进部分对白，徒步至 #1 交付重载、#2 可接。
- W26 战斗回执记录 49 次非静音播放、44 项材质音效和 9 项采集检查。30 场加速防守和 4 场实时首领均预置装备、补给和任务，终点为可交付。实际听感、正常养成难度与原版逐帧表现仍待验证。

## W25 桌面 Web 连续地图与剧情系统

2026-12-13，`index-9Zn6Skn2.js`。[范围与复测](README-WAVE25-WEB.md) · [回执](qa/w25-desktop.json) · [146 项委托逐条验收](qa/w25-quests.csv)。**桌面集成测试通过，完整通关验收未通过。**

- 新档从王座、墓室教学走到城镇插旗、接修墙委托、进屋补五格、交付与重载，#2 可接。键鼠输入，QA 辅助瞄准，跳过部分对白。没有跳过教学、传送或写入背包、地形及任务。出洞后实走到台座一段 60.2 FPS，P95 17.5 ms。
- 4 个剧情章与自由建造分别启动和读档，种子 12345 共 366 个地图实例。9 个种子、45 张图、6588 次入口与地表站位。含野外资源扫描的扩展套件为 94 个文件 856 项。两次生成清单一致，3253 项 340.61 MiB。冷启动遮罩后 1.2 秒共 5.64 MiB，114 请求。
- 146 项委托的依赖、配方、整图耗材及 17 份治疗用品已推演，402 个脚本入口另核。30 场加速防卫、4 场首领实战、病房事件、彩虹往返和四章结算至自由建造均有预置条件。自然物资、无辅助调查、原版随机序列与所有演出仍缺完整对照。

## W24 桌面 Web 一格攀爬、牢门与据点

2026-12-13，`index-DEQdD9Q6.js`。[核对与复跑方法](README-WAVE24-WEB.md) · [实测](qa/w24-desktop.json)。类型检查、82 文件 714 项测试、构建、3223 条资产检查及章节矩阵通过。构建提示主包较大。首屏检查 5.25 MiB、64 次请求，FCP 44 ms。

- Windows 默认普通移动可上一格，Z 慢走不可。网页版 T 菜单可关闭。WebGPU 和 WebGL2 均测同一块土和开关持久化。
- 新档以视角辅助和键鼠走完从墓穴到出洞的 16 段事件，快进剧情，无 K 或位置、背包写入。旧档门口单独验证自动开门、E 开门、逐页对白及刷新。两种方式均触发原半径内判定。
- 据点单图验证了插旗前后模型与音乐转换、重载、匹玲首场对话及首项委托指定五格判定。四项委托在辅助站位脚本中完成。首场防御战和四章普通流程未通验。高刷测试测定时提交，屏幕实际高刷尚待验证。

## W23 桌面 Web 对话、转场和音效

2026-12-13，`index-B_3EcQ_n.js`。[操作与剩余差异](README-WAVE23-WEB.md) · [实测记录](qa/w23-desktop.json)。类型检查、76 文件 663 项测试、构建和两项资源检查通过。加载遮罩消失后 1.2 秒累计 5.25 MiB，64 个请求，首次内容绘制 36 ms。开场首句累计 6.81 MiB。

Edge 159 桌面主窗口逐页点击开场 17 页，恢复原生锁定且可以转向。NPC 对话验证了释放和恢复，Esc 后视角不再跟随鼠标，拒绝锁定的环境也能转向。实测 53 次对白相关音源有非零波形。物件专项 44 组、69 次音源启动，另核对了开锁和制作。两种编码均走过五段音乐。

普通走跳两档均为 60 FPS。两个场景和两档分辨率的 90/120 Hz 定时工作测试共 2,400 帧，未见超预算，实际高刷屏幕仍未验证。四章 146 项任务仅通过材料与进度推演。动作、剧情触发、怪物数值、动态掉落、部分 NPC 及宝箱仍有差距。

## W22 桌面 Web 物件交互与碰撞（历史）

[本轮操作、依据和缺口](README-WAVE22-WEB.md) · [实测数据](qa/w22-desktop.json)。2026-12-12，`index-B1LKTcyZ.js`。类型检查、72 个文件 618 项测试、生产构建、资产检查和章节检查通过。3,223 条资源共 350.74 MiB，生产清单大小逐条核对通过。主包 1,413.82 kB，仍有分包警告。

378 种物件、342 张地图、16,126 个锚点和 22,080 个占格完成离线复核。888 次四向碰撞盒核对和 4,536 项支撑探测通过。物件拆放、支撑、树桩、灯光、普通门、梯子及锁使用隔离档在 WebGPU 和 WebGL2 实测。普通开场及跳过剧情后均可进入墓穴。首载监测 5.24 MiB，两档分辨率短测均值 60 FPS。保留 [楼梯例外](README-WAVE21-STAIRS.md)。动态球体、独立容器、睡眠及若干机关未完整还原，四章推演仍不能替代正常通关。

## W21 桌面 Web 测试版（历史）

[操作和复验](README-WAVE21-WEB.md) · [实测数据](qa/w21-desktop.json) · [逐系统审计](README-WAVE21-PARITY.md)。2026-12-12，`index-BIS1n_vu.js`。类型检查、65 文件 567 项测试、生产构建、资产检查及章节检查通过。3,219 条资源共 343.84 MiB，首载监测 5.78 MiB，110 请求。主包 1,389.38 kB，仍有大分包警告。

两档分辨率下各约 7.6 秒的普通桌面走跳均为 60 FPS。男女主角 151 个源片段逐个解码核查，已导出 21 个。换装、交付、首击、四向楼梯、首项委托等专项使用独立浏览器配置并注明预设条件。第一章五段场景 BGM、标题跨循环、Opus 与 AAC 播放均通过。四章材料推演按 146 项通过，尚未证明四章按正常流程可连续通关。用户手机未接入本轮。

## W20 桌面 Web 测试版（历史）

[操作、源码依据与复测命令](README-WAVE20-WEB.md) · [桌面数据](qa/w20-desktop.json)。2026-12-12 构建 `index-CtQm41vs.js`。61 个文件共 517 项测试、类型、构建、资产和章节检查通过。清单 3,171 项，349.23 MiB。主包 1,382.32 kB，仍有大分包警告。

完整桌面专项测于 `index-Dsc6hJGd.js`，其后只改教学和旅行提示。两条贴土边路线全程接地，擦角镜头单步最大位移从 0.88901 降至 0.07333 格。WebGPU、WebGL2 各 6 段楼梯双向通过。全目录同向坡面接缝 2,918 次，2,899 次走到目标，另 19 次受到上方实体限制。[保留例外坐标](README-WAVE20-STAIRS.md)。普通档测试开篇与第二章换装，独立 QA 档测试后期装备和采矿。四章 146 项委托仅做离线推演。两档短测均 60 FPS，高刷新率与持续战斗待测。下文为历史记录。

## W19 桌面 Web 测试版（历史）

[试玩和回归命令](README-WAVE19-WEB.md) · [实测数据](qa/w19-desktop.json)。2026-12-12 构建 `index-CdDNqquF.js`，56 个文件共 476 项测试、类型、构建、资产和章节检查通过。清单 3,105 项，303.29 MiB。主包 1,356.93 kB，仍有大分包警告。

W18 监听到非零输出却漏检了 HCA 解码失真。现验收包含双格式音频文件散列、波形抽检、第一章五段场景音乐和走跳触地同步。实测草丛通行、采集及重载、工作台两角高度和原始帧间隔。未测扬声器端到端延时、高刷新率屏幕或完整四章连续游玩。下文为历史记录。

## W10c historical checklist

Final deliverable state for the W10c pass (2026-12-12). Every row is a measured
receipt from this working tree, re-runnable with the commands at the bottom.
Scope: all engine work lives under `engine/**`; `pipeline/out/**` and the
original build were read-only inputs.

## 1. Deliverable checklist (measured)

| # | Deliverable | Status | Receipt |
|---:|---|---|---|
| 1 | W11-PACK3 asset sync (additive) | PASS | manifest **681 entries / 67.83 MiB** (W10b 653 / 45.20). +28 entries = 9 BGM cues ×2 codecs (20 978 042 B), 2 bodies (2 559 248 B), `bgp:48`/`bgp:50` + 4 WebP textures (165 026 B), 2 tables (20 970 B). Total +23 723 286 B = 22.62 MiB. No id/path renamed or removed. |
| 2 | Chapter BGM plays (ch1–4) | PASS | `dqbAudio.status.bgmCue`: ch1 `BGM_DQ4_11_machi_yoru` (bgm_22), ch2 `BGM_DQ3_11_night_village` (bgm_15), ch3 `BGM_DQ3_06_night_town` (bgm_13), ch4 `BGM_DQ2_10_rekuiemu` (bgm_10); all `_TownDaytimeBGM`, `missingStreams:[]`, `chapterBgmChapters:3`. |
| 3 | Day↔night role switch | PASS | `qaSetTime(0.8)` → `_TownNightBGM`, `bgmSilent:true`, `bgmCue:null` on ch1/2/3/4; `qaSetTime(0.1)` restores the day cue (ch2 receipt). `NO_BGM` fades out (6 s time-zone profile) and does not fall back. |
| 4 | Town/field rule | PASS | Island `?world=island&stage=1&qa=1` → `BGM_DQ1_05_kouyawoyuku`, `_FieldDaytimeBGM` (cue_map row 1). Start levels are town/start dioramas; a level name `field_…`/`…_field` is the only field override. |
| 5 | New bodies in NPC precedence | PASS | `verify-wave9-matrix.mjs`: **6/6 · 6/6 · 6/6 · 7/7** (ch2 was 5/6). ch2 owner `ゲンローワ = character:npc_c003_e303` (`owner-body`). `character:monster_m012_e003` shipped. |
| 6 | `pub03_1` 36/36 parts, 0 fallback | PASS | `dqbPlay.bgpSummary = {records:36, instances:36, keys:6, missing:0}`; stats line `36/36 bgPart models (6 part keys)`; 18 knights (`qaMonsters().length === 18`). |
| 7 | Unit tests | PASS | `npm run test`: **36 files / 280 tests** (W10b 35/271; +`chapter-bgm.test.ts` 8 tests, +1 npc-body test net). New pure resolver covers role selection, NO_BGM, distinct cues, channel ids, absent chapters. |
| 8 | Type check | PASS | `npm run check` — `tsc --noEmit` clean. |
| 9 | Production build | PASS | `npm run build`: **1 168.18 kB raw / 323.37 kB gzip** (W10b 1 163.85 / 322.17; +0.33 kB raw). CSS 17.42 kB / 3.93 gzip; mesher worker 3.84 kB. |
| 10 | Asset verifiers | PASS | `verify-wave8-assets.mjs`: `QA PASSED` (681 / 67.83 MiB, audio 35 cues, bgp 56 parts/117 textures, chapter bgm 3/3, pub03_1 36/36). `verify-wave9-matrix.mjs`: `W9 MATRIX PASSED`. |
| 11 | Boot bytes + time (lazy) | PASS | Preview `localhost:4173`, warm origin, new navigation: **6 178 302 B = 5.89 MiB / 90 unique resources / 101 request entries**; navigation-start → loading hidden **430.6 ms** (earlier run 383.8 ms). Assets 21/681 loaded counters (manifest is lazy; chapter BGM/bodies/pub03_1 are not fetched). |
| 12 | Island stability | PASS | Two screenshots 120 ms apart → `inspect-wave6e-framediff.mjs`: **0.01% (83 / 921600 px)**, within the 0.02–0.1% budget. |
| 13 | Screens (`I`/`M`) | PASS | `I` opens the inventory screen (`dqbScreens.isOpen === true`), `Esc` closes (`false`), `M` opens the map/time screen (`true`). |
| 14 | Touch layout (393×852) | PASS (layout) | Touch UI `display:none` until `.touch-ui.active`; with `.active`: action cluster x253–373 / y426–552, hotbar y631–694 (no overlap), stats `stats compact`. W16 real-event touch + landscape receipts are in §3b; only iOS Safari / physical ergonomics remain manual (gap 4). |
| 15 | World regressions | PASS | `/?demo=character`, `/?ui=plain&chapter=1`, `/?world=fixture`, `/?world=island&stage=1`, `/?world=real&level=pub03_1` all boot with `#error` hidden and the expected stats line. |
| 16 | Docs | PASS | `engine/README-WAVE10.md` §W10c; this file. |

## 2. How to reproduce

```bash
cd engine
node scripts/sync-real-assets.mjs        # W11 audio/bodies/bgp/tables (+ cap 68)
node scripts/sync-ui-assets.mjs          # ui_layout + 49 sprite closure (681 total)
node scripts/verify-wave8-assets.mjs     # QA PASSED
node scripts/verify-wave9-matrix.mjs     # MATRIX PASSED
npm run check                            # clean
npm run test                             # 36 files / 280 tests
npm run build                            # 1 168.18 kB / 323.37 kB gzip
npm run preview                          # http://localhost:4173
```

Browser QA (preview): `?chapter=N&qa=1&fresh=1` for N = 1..4; click/keydown
once to unlock audio; `dqbAudio.status` for `bgmCue`/`bgmBindingRole`.
`dqbPlay.qaSetTime(0.8)` then `0.1` checks the night/`NO_BGM` path without
waiting a day. `?world=real&level=pub03_1&qa=1&fresh=1` checks 36/36 parts and
18 monsters. `?world=island&stage=1&fresh=1&qa=1` for field BGM + frame diff.

## 3. Historical audit receipts (2026-12-12, measured in this working tree; W17 final)

| # | Check | Receipt |
|---:|---|---|
| 1 | Gates | `npm run check` clean · `npm run test` **41 files / 369 tests** · `npm run build` **1 264.63 kB / 351.97 kB gzip** (CSS 17.42 / 3.93, mesher 3.84) |
| 2 | Asset verifiers | `verify-wave8-assets.mjs` **QA PASSED** (682 entries / 73.02 MiB, 35 curated cues + 33 gameplay/cutscene streams, 56 bgp parts/117 textures, 3/3 chapter BGM, pub03_1 36/36) · `verify-wave9-matrix.mjs` **W9 MATRIX PASSED** |
| 3 | Ch1 start scene | `?chapter=1&qa=1&fresh=1`: `qaSceneState` = `{kind:'start', line:1, total:10}`, text “The land you see before you was once known as Cantlin.”; Esc skips to `null` and gameplay resumes |
| 4 | Ch1 farewell | `qaCompleteChapter()` → `phase:'farewell'`, `{kind:'farewell', total:13}`, speaker Rollo, final row “Farewell, you! May we meet again some day! Bwaaahahahahaaa! Haha... (sob) (sniffle)” (13/13); closing it releases the hold gate |
| 5 | Ch1 result + unlock | `phase:'result'`, `{kind:'result', total:5}`: line 1 “You can now build fire blades in Terra Incognita!”, line 5 “…featherfall footwear…”; toast `StageResult: 335 free-craft recipes unlocked ( _FreeCraft == 1 )`; curtain `CHAPTER 1 COMPLETE`; `qaFreeCraftRecipes` **335** |
| 6 | Ch1 → ch2 | After the last result row the `next` phase fires: `chapterState` becomes **chapter 2 リムルダール編**, `startLevel stage02_01_startpoint`, and its own start scene runs (8 lines) |
| 7 | Ch4 farewell absence | `?chapter=4&qa=1&fresh=1` + `qaCompleteChapter()` (125): the farewell phase samples show **no scene and no dialogue**, machine proceeds fade→flag; result `{kind:'result', total:5}` “You can now build the legendary items of Erdrick in Terra Incognita!”, toast `StageResult: 50 free-craft recipes unlocked ( _FreeCraft == 4 )`, `qaFreeCraftRecipes` **50**, curtain `CHAPTER 4 COMPLETE` |
| 8 | Water stability | Canonical paused-idle capture 100 ms apart, `inspect-wave6e-framediff.mjs`: **0.00 %** on the water-heavy and ground views (`QA-W15.md` §8) |
| 9 | Boot | Warm preview reloads **208–272 ms** navigation-start → loading hidden · island **2.47 MiB wire / 2.48 MiB decoded / 58 resources**; ch1 **3.49 MiB wire / 14.04 MiB decoded / 347 ms** |

## 3b. W18 桌面 Web 测试版

2026-12-12。本机 Edge 159、Metal，[桌面记录](qa/w18-desktop.json)。`index-DU6f13aN.js`，五项检查通过。类型检查无误，52 文件共 457 项测试通过，生产构建主包 1,349.54 kB，gzip 385.06 kB，仍有大分包警告。资源检查覆盖清单 3,105 项共 304.55 MiB、342 个场景、377 件场景物件、570 张纹理、702 条双编码音频。W9 章节矩阵验证入口和角色绑定。

| 检查 | 观察结果 | 验证范围 |
|---|---|---|
| 普通游戏 | 标题新建、王座、苏醒、破衣一件、角色从 y=1 跳至台阶、保存重载、切换独立档。按 F 仍步行，界面无飞行控件和诊断文字。 | 键鼠，Esc 快进对白。独立的旅行用例用 K 跳过余下教学，接取 #1、采集、进镇、返回标题后继续。 |
| 第一章冷启动 | `?chapter=1&lang=zh`，加载层消失 718 ms，FCP 40 ms，加载层消失后 1.2 s 累计 6,241,059 B、111 请求。首句 7.26 s、113 请求。 | 本机空缓存。王座单独打包坐姿，逐像素核验四张贴图。旧全量角色首载 7.01 MiB，现为 5.95 MiB，上限仍为 6 MiB、120 请求。测量不包含标题影片、用户解锁后的音乐及后续地图。 |
| 动作与渲染 | 走、跑、起跳、下落、落地、待机、攻击和回待机均从运行中混合器读到。门与壁挂微移时 WebGPU 变化像素从 29,516 降至 29。 | 游戏键鼠输入，另开 QA 读取动作。[固定机位对照](README-MODEL-LAYOUT.md)使用本轮较早的 DepSHY4T，两端共 14 组。未覆盖全部动态镜头。 |
| 音频 | 标题、影片、章节、步行、跳跃、落地和交互各自存在非零信号。 | 两次独立 Edge Web Audio 测量，第二次模拟 Opus 不可用。仅证明浏览器内信号。 |
| 任务、战斗 | #1、#2、#3、#5 交付，寝室 27 格，100 分，读档后开放 #6。另有 30 波和 4 场首领专项。 | 委托用 QA 辅助定位与瞄准。战斗预置任务和装备。146 项依赖和资源推演另见 [说明](README-WAVE18-PROGRESSION.md)。尚未用普通档实走四章。 |
| 地形 | 原生边界 512 字节、种子排列和噪声对照通过。五岛各五种比例的出生点有单测，[16 倍 Edge 检查](qa/w18-islands.json)通过。 | 第五岛使用 WebGL2，前四岛使用 WebGPU。跨区块检查显式启用 QA 飞行。洞穴等仍有近似。 |
| 平台 | 当前优先桌面横屏。安卓旧构建曾通过 ADB 在浏览器打开，测试后已移除临时转发。 | 安卓当前构建、真机手感及 iOS 尚未验证。竖屏只保留旋转提示与暂停。 |

W17 交接的完成度判断已撤回。演出缺失、实际地图衔接、临时代办事件、剩余闪烁和连续正常流程均属待验收内容。

## 3c. Historical W16 device QA (2026-12-12, measured: Edge 159 Chromium, mobile profile)

Harness: Microsoft Edge 159.0.4402.55 headless, Apple M1 Max Metal (WebGL2 fallback;
WebGPU unavailable), viewport 393×852, `isMobile/hasTouch`, Android UA, **fresh
profile per run (empty HTTP cache)**, CDP `Network` accounting. Script: `engine/qa/qa-device.mjs` (copy; re-runnable with Playwright + Edge); raw JSON
receipt in `engine/qa/w17-device-qa.json` (boot dataset `w17-boot3.json`), cutscene log
`w17-cutscene.log`, true-scale frame `w17-scale16.png`.

| # | Check | Receipt |
|---:|---|---|
| 1 | Cold local load (`?chapter=1&qa=1&fresh=1`) | **5 624 572 B = 5.36 MiB wire / 107 requests (96 unique) / loading-hidden 1 004 ms (3 runs: 966–1 130 ms) / FCP 60 ms**, `#error` hidden. Within the ≤6 MiB + ≤120 request budget; local ≈1 s on headless GPU (IAB warm baseline 208–347 ms). |
| 2 | Cold **Fast 3G** (1.6 Mbps / 750 kbps / 562.5 ms) | Same **5.36 MiB / 107 requests**; **FCP 1 208 ms (≤4 s)**; full spawn + loading hidden **36 390 ms**. The 4 s *full-load* target is arithmetically impossible at this payload (5.36 MiB @ 1.6 Mbps ≈ 28 s); recorded as the measured floor. |
| 3 | Touch layout (portrait) | `#touch-ui.active`, `stats compact`, one stats line; buttons ATK/DIG/PLACE/TALK present. |
| 4 | ATK | 4 real touch taps on earth (block 2, hp 6) → `store.getBlock` 2 → **0**; hit toasts (`hit 2`). |
| 5 | DIG | 10 taps on black rock (block 23, hp 18) → **0** (9 hits ×2 + final break); "nothing in reach" afterwards. |
| 6 | PLACE | tap on undisturbed ground → selected earth count **×45 → ×44**, toast **“placed 土”**. |
| 7 | TALK | teleport to placed NPC 8 → tap TALK opens dialogue `{speaker:汎用座標7, kind:baloon, action:ACCEPT QUEST}`, pointer lock released. |
| 8 | Stick / mode | CDP touch drag on `.stick` → player moved **1.20 blocks**; mode button toggles walk→fly (`WALK`→`FLY`). |
| 9 | Drag look | CDP touch drag 90 px on canvas → yaw **0 → −0.198** (no jump). |
| 10 | Two-finger gesture | two-touch pinch/drag on canvas → target block and hotbar count unchanged (no dig/place mis-tap). |
| 11 | Orientation 852×393 | action cluster x720–832 / hotbar y210–321 / stick x18–152: **no overlap** (both pairs false). |
| 12 | Audio after first touch | `dqbAudio.status` ready, **unlocked true**, `bgmCue BGM_DQ4_11_machi_yoru`, `_TownDaytimeBGM`, **`missingStreams: []`** after shipping the 31 gameplay SE cues (block hit/break, locate, slash, warp, footsteps). Codec = `opus` (Chromium). |
| 13 | Cutscene 3-D + VM (preview, log `engine/qa/w17-cutscene.log`) | ch1 start sceneId 14201: camera override, `bgAttachment 205 (flag)`, timeline `hum_event_flag_op`; at line 7–8 `flagAttached:true`, `lightPillar:true`; farewell skip → `farewellWalk:true`, sceneNpc 8. ch4: 2220 (weather 63/dark, timeline `mon_common_dmg`→hurt) → 2900 (weather 67, BGM id 13 → `BGM_DQ1_08_ryuou`, `missingStreams:[]`) → 2930 (choice prompt approximated) → credits **277.9 s** (337 real EN rows) → result 5 rows, **50** free-craft → `?chapter=5&level=freecraft_02_house`. |
| 14 | `?scale=16` true-scale island (preview) | **1536×1536×32**, loadRadius 2, 21/21 chunks, **38 533 tris / 10 draws**, 60 fps, **boot 855 ms**, heap 37 MB; single sea plane over 96×96 cells, no checkerboard. |
| 15 | Background/foreground | Not automatable in headless (no real lifecycle switch); remains manual. |

Footprint caveat: the harness is Chromium-with-Android-UA on desktop hardware, not
iOS Safari and not a physical phone. It verifies the touch *event path*, layout
reflow, audio unlock/codec fallback and network cold start; tap ergonomics on a
real device and iOS `decodeAudioData`/AAC fallback remain manual.

## 4. Historical gaps through W17

**W17 update (2026-12-12): cutscene residuals + true-scale island.**
The CutScene VM now has a nested `CALL_CUTSCENE` return stack (depth 8),
BGM/ME-by-id playback through `cue_map` (ch4's `BGM_DQ1_08_ryuou` stream
`bgm_6` shipped, `missingStreams:[]`), `CUT_SET_WEATHER`/`TIMEZONE`, non-205
`ATTACH_BG` (real model when shipped, labelled proxy otherwise), boss camera
13–16, a 2900 yes/no prompt (accept branch, documented no exported decline
rows), timeline motion mapping and a 277.9 s credits scroll from the real row
heights. Browser chain: 2220 → 2900 → 2930 → credits → result (50) → freecraft.
World generation gained `?world=island&scale=16`: 16 blocks per biomap cell
(1536×1536×32, native sub-block heights and cave spans, 18 432 streamed
chunks, loadRadius 2), a single merged sea mesh at `OCEAN_SURFACE_Y` with no
checkerboard, entrance-score hash selection and cliff-neighbour decoration.
Preview measured 60 fps / 38 533 tris / 10 draws / boot 855 ms. Still
approximated: the exact `GetBiomeBorder` 16-sample curve, per-block cliff/lake
headers (cell-level in the engine), the wall-clock seed (no byte-identical
playthrough), and physical-device/iOS Safari QA.

**W13 update (2026-12-12): items 1 and 3 are superseded.**
`?world=island&stage=N` now uses the transcribed game algorithm
(`engine/src/world/terrain-real.ts`, `spec/worldgen.md`): 2-D Perlin heights
from `BiomeAsset _HeightMin/_HeightMax` (BlockGrid.Generate RVA 0x7478E0),
per-column `BlockGrid.GetBlockList` strata (RVA 0x74AD90), and
`BiomeCaveJob.shave` ellipsoid caves (RVA 0x4766D0). Remaining island gaps are
listed in `spec/worldgen.md` §7 (cave routes, biome-border erosion,
lake/coast/cliff overrides, ocean surface, exact Unity permutation and a
water-only idle-frame rendering caveat). Items 1/3 below are the W10c wording
and are no longer accurate.

**W16 update (2026-12-12): gap 2's 3-D portion is now executable (see
`engine/README-WAVE16-CUTSCENE.md`).** The EventScene VM maps 42 command ids to
steps and the chapter start now runs the 3 exported `StageStartEventAsset`
camera cuts (`CinematicCamera`, real angle/distance/`CameraMove`; look-at
anchored to the level spawn because the absolute stage coordinates are not
mappable), `ATTACH_BG 205` (procedural hope banner; the curated pack has no
model), `TOWN_LIGHT_PILLAR` (additive columns at the nearest door/flag),
`TIMELINE_SELF` 662 (clip resolved through `TimelineListAsset`; the named clip
is not in the shipped GLBs, so the motion is approximated), and screen shake.
The farewell chain now walks the farewell NPC to the nearest travel door for
2 s (straight line, skippable) before the fade. A new CutScene VM
(`dqb-cutscene-scenes/1`, 18 blocks / 603 commands / 25 camera blocks /
337 credits rows) executes ch4's real ending **2220 → 2900 → 2930** (JA+EN
text, `CutSceneCameraAsset` ops, `ENDING_FIN`) followed by real
`EndCreditsStaffListAssetEN` credits; measured in the browser: credits skip →
`result` (50 free-craft recipes) → `next` navigates to
`freecraft_02_house`. Remaining approximations/no-ops are listed per command in
`README-WAVE16-CUTSCENE.md` §4 (BGM-by-id, weather/time-zone, other
`ATTACH_BG` ids, boss camera initialisers, nested `CALL_CUTSCENE` stack,
ch4 2900's choice branch, credits layout, timeline motion).

**W15 update (2026-12-12): item 2 is implemented; item 1 stays superseded.**
Chapter start (`StageStartEvent` msg0/msg1 text), StageClear farewell, and
StageResult rows now play from `real/tables/chapter_scenes.json`
(`src/game/scene.ts`, `src/game/play.ts`). The chapter-clear machine holds on
`gate:'scene'`/`gate:'result'` until the text reports done; the result applies
the decompiled `_FreeCraft == stage` recipe unlock (335/72/70/50 for ch1–4).
Fallback scope: when the optional table is missing the old W10c stub toasts
remain (logged once); ch4's farewell row is absent, so it correctly plays
nothing. Camera look-at, actor timelines, ATTACH_BG, TOWN_LIGHT_PILLAR, VFX and
the cutscene VM remain documented no-ops (text-only playback). The transparent
water pass was also stabilised: one merged transparent surface, deterministic
high renderOrder, no unstable `polygonOffset`, and `FLUID_TOP_LIFT 0.1`; the
canonical idle-frame 100 ms diff is 0.00 % on water-heavy and ground views
(`README-WAVE13.md`, `QA-W15.md`). The IAB screenshot path races the GPU while
the loop is running, so the QA pauses the loop after a completed frame.

1. **Island stand-in artifacts (W10c, superseded by W13).** The W10c wording
   below is kept for history; the floor squares and palette approximation were
   replaced by the real biomaps + transcribed terrain algorithm.
2. **EventScenes beyond the opening (W15: text-only implemented; W16:
   3-D commands implemented/approximated).** All
   playable rows are the real `_Text` in order with the authored WAITs, fades
   and `se_ev_warp`; skip ends the scene immediately. The former 3-D gap is now
   code: camera cuts/look-at (`CAMERA_AT_TO/FROM`, `StageStartEventAsset`),
   actor `TIMELINE` requests (clip names resolved; motion approximated because
   only idle/walk/run ship), `ATTACH_BG` 205 (procedural flag),
   `TOWN_LIGHT_PILLAR`, screen shake/VFX, `CALL_CUTSCENE` (block VM;
   chapter flow direct), ch4's real ending CutSceneAsset 2220/2900/2930 +
   credits, and the farewell NPC walk to the travel door. Per-command
   implemented/approximated/no-op status is in `README-WAVE16-CUTSCENE.md` §1/§4.
   The W15 wording below is kept for history.
3. **World-gen approximation (W10c wording; W16 closes the transcribed
   algorithm gaps).** `README-WAVE16-WORLDGEN.md` + `spec/worldgen.md` §7 now
   record: `MakeCave` routes/entrances/branches from real `BiomeCaveStruct`
   (`cave_routes.json`, RVA 0x657480/0x6579A0/0x6543B0), `_ErodeLevel` height
   mixing (0x7478E0), lake/sea/coast/cliff rules (`_WaterErode`, `_Coast`,
   `_LakeSurface`, `_CliffBlock*`), ocean as a 1-cell surface skin at y=2
   (`WaterManager` remains a render-layer stand-in), Unity xorshift128 RNG with
   float32 precision loss, and `cellSampleBlock()` = `x*16+8`. Still
   approximated/not representable: 16-block cave cross-sections at 1 cell =
   1 block, the wall-clock seed (no byte-identical playthrough), cliff
   decoration neighbours, and the original entrance hash pick.
4. **Physical-device touch** — W16 measured the real touch event path in
   Edge/Chromium mobile emulation (`ACCEPTANCE §3b` rows 3–12): taps dig/place/
   talk, stick moves, drag look, two-finger gesture, landscape reflow, audio
   unlock. The remaining `[unverified]` scope is narrower: **iOS Safari and
   physical tap ergonomics**. The IAB backend exposes no touch emulation, and
   no phone/emulator is attached to this machine, so those two stay manual.
5. **Chapter 1 keeps the W8 cue_map mapping.** `chapter_bgm.json` covers
   chapters 2–4 only; ch1 (and island/free-craft/debug rows) fall back to the
   `StageBGMAsset` bindings. As a result ch1 town-night is `NO_BGM` silence
   (intended), and `_TownLvMaxDaytimeBGM` is never selected because the engine
   does not track town development level.
6. **`pub03_1` has no BGM.** It resolves `chapter 0` (debug row) with no cue;
   it is a combat fixture, not a BGM/visual target.
7. **The new ch2 body is not placed in its start level.**
   `stage02_01_startpoint` has 0 placed quest owners; the 6/6 coverage is
   catalog/manifest + pure-resolver evidence, not a live NPC screenshot.
8. **Boot timing — cold measured (W17).** Cold profile + empty HTTP cache, ch1:
   **5.36 MiB wire / 107 requests / 966–1 130 ms to loading-hidden / FCP 40–64 ms**
   (§3b row 1); island warm reloads remain 208–272 ms. On emulated Fast 3G the
   FCP is **1 208 ms** and the full spawn finishes at **36.4 s**; 5.36 MiB at
   1.6 Mbps cannot finish in 4 s, so the old `≤4 s` full-load criterion is kept
   only for FCP, not for the whole asset set. The unique payload, not wall time,
   is the stable number.
9. **`bgp:levels:pub03_1` is provenance.** The renderer consumes the header
   `bgParts` + curated `bgp/index.json` (now complete); the synced level table
   makes the 36/36 claim auditable offline but is not read at runtime.
10. **Opening video needs a Range-capable host.** The 84.98 MB movie is never
    bundled; production must set `VITE_OPENING_VIDEO_URL` (CORS only for
    cross-origin). Skipping/seen state is presentation state (`dqb.engine.opening.v1`),
    not part of the system save.
