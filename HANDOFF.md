# DQB1 桌面 Web 移植交接 · v1.0 准毕业候选

更新于 2026-12-14（上海时间） · [本机预览](http://127.0.0.1:4188/) · [五世界回执](artifacts/qa/v1-worlds/verify-all-worlds.json) · [触控回执](artifacts/qa/mobile-emul/result.json) · [最终 L1](artifacts/qa/20261214-014500-l1-final2/w27-mainline.json) · [历史验收](engine/ACCEPTANCE.md)

**当前是 v1.0 准毕业候选 + v1.5 输入/触控升级：** 四章 + 知晓岛都能进入、移动、存读档；章二–四与自由建造有真实子系统全链仿真；触控挖/放/打在真机仿真中已断言。同一 QA 冒险槽的自然链在本轮最终 L1 里完成 #5+#6+#9，#10 已接取并在料不足处按 1 次止损（3 个离线草锚点中仅 1130,838 在运行时走到，另两处 1094/1093,886 不可达）。四章连续自然通关、真机 Adreno/Vulkan 仍未验收。

**v1.5（2026-12-14）Stage 1–5 全部闭环（终版收口）：**
- **输入/触控**：横屏门非阻断；`InputMode = keyboard/touch/gamepad` 三态；Xbox 全键 + 震动；**右侧极致 3 键**（`挥击` 合并攻击+挖掘、动态 `放置/使用`、`跳跃`），拇指弧 `挥击` 右下物理缩进 + `跳跃` 正上偏右（θ77.5°）+ `放置` 左上（θ137.5°），柔边隐融质感，浮动摇杆模拟量（轻推慢走/推满奔跑）+ 世界直点 + 触发式悬浮交互胶囊 + 自定义键位编辑器。
- **主机 UI**：8 大界面全部按原版 `layouts/*.json` 9-slice 重制（126 张原版精灵 WebP + `console-skin.css`）；左上 **JRPG 单键折叠菜单**（唯一 `菜单` 徽章 + 羊皮纸抽屉 6+3 入口，5 根银条已删除），HP/饱腹温润配色，右上仅跳过 + 小地图。
- **画质**：`low/medium/high` 三档（`dqb.graphics.quality.v1` 热切换），各向异性过滤 + 昼夜光照 + TSL 动态水面 + high 软投影；`getRenderTelemetry()` 暴露 backend/DPR/FPS/drawCalls。
- **渲染预览**：近距空洞智能吸附（建造射线 ≤3.5 格、1–2.5 格近洞优先）+ 3D 幽灵方块（valid 清透青白/淡金、invalid 低透明淡珊瑚虚线 `alpha≤0.25`、禁红实心）。
- **压缩**：586 GLB 内嵌 `EXT_texture_webp` 落盘（模型 169.53→**130.95 MiB**）+ `DQB_AUDIO_PROFILE=dual|opus-only`（`opus-only` 立省 64.92 MiB，**iOS 静音须回 dual**）。dist 实测 **307.66 MiB（dual）/ 约 242.7 MiB（opus-only）**，双后端 PASS。

证据：`artifacts/qa/v1.5-stage1/stage1.json`（15/15）、`artifacts/qa/v1.5-touch/result.json`（24/24，含 `real-dig/place/attack`、单菜单钮、`toolbarClearsStick`）、`artifacts/qa/v1.5-final-visual/result.json`（13 硬门全过、0 error）；截图 `artifacts/screenshots/v1.5-ui/`（66 张，含折叠/抽屉/幽灵/双态/8 屏×三态）、`v1.5-render/`（4 张画质对比）。

```sh
# 音频 profile（sync 与 build 必须同 profile）
DQB_AUDIO_PROFILE=dual      node scripts/sync-real-assets.mjs   # 默认；iOS/全平台安全
DQB_AUDIO_PROFILE=opus-only node scripts/sync-real-assets.mjs   # 省 64.92 MiB；iOS 会静音
DQB_AUDIO_PROFILE=<p> npm run build                              # vite 已透传
```
**iOS 回退条件**：iOS Safari 不解 Ogg Opus（`contract/av/PLAYBACK.md` §9），恢复 iOS 支持前必须切回 `dual` 重新 sync+build。

**接手先做**　读 §2、复跑 §3。若继续主线，从最终 L1 的存档接着做 #10 的 2 草 + 1 树枝（`DQB_SAVE_EXPORT=/tmp/dqb-w27/v1-after-q10.json` 未写出，请先复跑一次并在 `accepted-q10` 后导出），或先把 1094/1093,886 的运行时不可达原因查清。历史 W25/W27/W28/W29 段落保留为考古记录，不再代表当前状态。

## 1. 目标、环境与当前构建

- 用户优先级为电脑浏览器横屏，随后安卓浏览器横屏。不要恢复竖屏布局，暂缓 iOS。安卓以前的临时 ADB 转发已撤，保留电脑预览。
- 目标是以用户提供的 Windows x64 原件及数据为依据，完成剧情、探索、建造、战斗、存读档和演出。原程序证据来自本机 IL2CPP 构建与表，尚缺原版实机逐帧录像对照。记录每处 Web 适配和未经验证的判断。
- 工作目录为 `/Users/audrey/项目/dqb-port`。原件在 `DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/`，可由 `DQB_GAME_DIR` 指定。原件只读，提取物、真实素材和构建仅留本机私有环境。不要提交或公开分发。
- 运行时为 TypeScript、Vite 8、three.js r187、WebGPU / TSL，支持 WebGL2 回退。本次复核使用 Node 26.12.1、npm 11.20.0、Edge 159、Playwright 1.59.1。
- 本机 `main` 当前 HEAD 为 `3947781`（本地 checkpoint；`6adbbb1` 之后有 `185e3d4`/`5883243`/`3947781`）。更早的 `c78fefb` 只含早期 JS 原型，仅作历史。**未 push**；克隆远端不能还原这些 checkpoint。不要清理未跟踪文件、恢复旧原型或擅自 push。

| v1.0 候选基线 | 实际值 |
|---|---|
| 预览入口 | `http://127.0.0.1:4188/`，由 Vite preview 读取 `engine/dist/` |
| 构建 | 入口 `index-DbJ1aOUX.js` 723.51 kB + `three-Bd0V5MFw.js` 901.40 kB；CSS `index-SdKTSTU4.css`；零 chunk 体积告警 |
| 资产清单 | 3255 项，341.10 MiB，342 张关卡。清单 SHA-256 `74ff83977bcf76662282062947a14640915c4e164bbfcb92362e9e1a90d41790` |
| 验收状态 | `npm run check` 通过；110 文件 / 937 项测试；章一 #1→#204、章二 #53、章三 #177、章四 #125、自由建造全链真子系统仿真；五世界 0 error/真实移动/回档漂移 0；Mac 无头 Mobile Emulation 真实挖/放/打 + 3 分钟 60 fps |
| 自然主线 | 最终 L1：`#5/#6/#9 completed`、`#10 active`；自然草 1/3（1130,838），1094/1093,886 运行时不可达；未使用 `qaGiveItem` |
| Git | HEAD `6adbbb1` 之后本地 checkpoint：`185e3d4`（Step 1）、`5883243`（Step 2）、`3947781`（Step 3）；未 push |

## 2. 证据阅读顺序

0. 先读 `AGENTS.md`、`HISTORY.md`、`logs/decisions.md`、`logs/runs.csv`、`logs/2026-12-13-assumption-audit.md`、`logs/2026-12-13-w29-alignment.md`。记录协议与已修正假设优先于本文件的历史段落。
1. 先读 [W27 同档主线](engine/README-WAVE27-WEB.md) 和 `engine/qa/w27-mainline.json`，再读 [W26 近战验收](engine/README-WAVE26-WEB.md) 和 [W26 JSON](engine/qa/w26-desktop.json)。核对构建名、预设条件和数值。各专项记录可能对应中间产物，最终清单以这份回执为准。
2. 再读 [W25 连续地图验收](engine/README-WAVE25-WEB.md)、[实测回执](engine/qa/w25-desktop.json) 和 [146 项委托 CSV](engine/qa/w25-quests.csv)。分别看“依赖和材料推演”“同档新游戏实走”“独立场景或预置条件下的实测”三列。
3. 按问题查原件与实现。近战看 [动作及碰撞地址](engine/README-WAVE26-HIT-NATIVE.md)、[声音与主角动作](engine/README-WAVE26-SOUND.md)、[受击与退场](engine/README-WAVE26-IMPACT.md)。章节看 [世界](engine/README-WAVE25-WORLD.md)、[剧情](engine/README-WAVE25-STORY.md)、[防守和首领](engine/README-WAVE25-COMBAT.md)。
4. 修回归前查 [移动与一格攀登](engine/README-WAVE24-MOTION.md)、[牢门与据点](engine/README-WAVE24-TUTORIAL-NATIVE.md)、[委托判据](engine/README-WAVE24-QUESTS.md)、[对白与转场](engine/README-WAVE23-WEB.md)、[物件](engine/README-WAVE22-WEB.md)、[握持](engine/README-WAVE21-GRIP.md)、[楼梯](engine/README-WAVE21-STAIRS.md)、[硬度](engine/README-WAVE20-HARDNESS.md)、[音画](engine/README-WAVE19-WEB.md)。
5. 历史依据见 [世界生成](spec/worldgen.md)、[地形](spec/terrain.md)、[事件指令](spec/event-scenes.md)、[过场](spec/cinematics.md)、[玩法](spec/gameplay.md)、[章节](spec/stages.md)、[对白](spec/dialogue.md)、[内容审计](spec/content-audit.md)、[设备测试](spec/device-qa.md) 及 `engine/README-WAVE16–18-*.md`。排查工具问题查 [.learnings/ERRORS.md](.learnings/ERRORS.md) 和 [LEARNINGS.md](.learnings/LEARNINGS.md)。

## 3. 接手复跑的五项基础检查

在同一个终端执行。以下写入新建的临时目录，避免覆盖正在提供服务的 `dist/`。仓库已有依赖和本地素材时无需重新提取。每项成功后继续，失败时保留日志并查明原因。

```sh
cd "/Users/audrey/项目/dqb-port/engine"
QA="$(mktemp -d /tmp/dqb-handoff.XXXXXX)"
echo "$QA"
npm run check
DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test
npm run build -- --outDir "$QA/release"
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
```

两项资源脚本均检查 `public/assets/real/`。要确认候选构建和线上预览分别加载了什么，再核对文件及服务响应。构建在项目外的目录时 Vite 会提示不会清空它，保持目录为本次新建即可。

```sh
cmp public/assets/real/manifest.json "$QA/release/assets/real/manifest.json"
shasum -a 256 "$QA"/release/assets/index-*.js "$QA/release/assets/real/manifest.json"
curl -fsS http://127.0.0.1:4188/ | grep -oE 'index-[[:alnum:]_-]+\.js'
node scripts/export-melee.mjs --check
node scripts/audit-progression.mjs
node scripts/audit-quest-events.mjs
```

交接时重新执行以上五项及三项专项检查。临时构建的入口 HTML、主包和清单与在用 `dist/` 逐字节一致。四章分别通过 44、38、43、21 项依赖推演。脚本检查识别 402 个入口、3228 条非空台词、77 个问答、15 次交付。

## 4. 分系统进度和证据边界

| 系统 | 已验证或已接入 | 验收仍缺 |
|---|---|---|
| 同档主线（W27/W28） | 同一 QA 冒险槽从 #1 交付续到 #9；#10 已接取、备料、按图施工 #34 并交付完成。19 步连续回执 + `qa/w27-q10.json` + `artifacts/qa/w28-q10-*.json` | 视角/路线脚本辅助；#5 床因制作点距石切台约 47 格 > 32 格检测半径用站台近似；#10 的 #15/#51 拆台后同样站台近似；#6 after 异步；#10 蓝油 1/草 2 为标注 QA 给予；#11+ 未走 |
| 新档和存档（W25/W26） | W25 普通标题可新建和继续。固定种子 12345 的脚本走过墓室教学、挖 5 格填 2 格、开门、徒步到据点、插旗、补墙 5 格、交付、刷新。保留旧槽，支持旧独立场景迁移 | 此路线用了 QA 瞄准、跳视频和快进部分对白。未传送、改包或注入任务。下一个同档验证点是 #2 |
| 大地图与随机生成（W25） | 新档使用 32 位种子，存档种子优先。W25 的种子 12345 在五个入口共放置 366 处地标。9 个种子、45 张图检查了 6588 个入口或地表站位 | 415 条位置规则没有全部落地。部分场景保留独立入口。原版随机序列、地下布局、洞穴、海岸及少数替代落点待核实 |
| 剧情与建造（W25） | 四章任务表 146 项，14 张设计图、843 个锚点、四方向。病房、彩虹往返、切章、片尾与自由建造有预设条件测试 | 推演假定地点可达、救援和战斗成功，部分使用模拟房间。T 辅助调查、自然采集、完整 NPC 演出和结局分支仍待实走 |
| 战斗（W26） | W26 关联 32 件装备、14 组连招、41 个动作、46 个效果。30 场防守加速测试和 4 场首领实时测试均到可交付状态 | 战斗测试预设任务、装备和补给。自然养成、正常难度、失败恢复及同档交付需另验 |
| 动作、物理和渲染（W24–W26） | 男女主角各导出 28 段动作。普通走 4.4、Z 慢走 1.295、Shift 冲刺 5.94 格/秒。默认能自动上一格，慢走不触发。已修部分 LOD 闪烁、握持、草阻挡和工作台占格 | 复查坡边、楼梯接缝、球形碰撞近似、换装及攻击衔接。地面树枝有两格交互范围，原表无角色阻挡，倒木另有碰撞盒 |
| 音画与性能（W19–W26） | 702 个音频条目各有两种编码。战斗核查 845 条怪物、334 条伤害、75 个音效的 150 文件。W26 隔离近战 49 次非静音，材质音效另有 69 次启动。出洞步行 1106 帧均值 60.1 FPS，P95 17.6 ms，最长 53.2 ms | 仍需实际试听和原版声画对照。上述帧率只覆盖该路线。W25 冷启动为 5.64 MiB、114 请求。W26 未验慢网、90/120 Hz 实显或安卓 |

### 4.1 最近一次用户反馈与回归条件

旧构建中持柏木棒 #310，在脚点 `(6.5, 2, 7.5)`、史莱姆距离 3 格、镜头俯视约 45° 时，平挥落空会让地面 `(6, 1, 6)` 受损 3 点并播放土块音。原因是选敌落空后沿镜头射线执行采集。W26 改为起手辅助朝向，在出手时间分别检查角色和地形。

- 普通剑攻击角色的半径 2.1 格、全角 180°、高度为脚点上方 0.5～1.3 格。地形扇心前移 0.5 格、半径 0.65 格、全角 170°、高度为脚点上方 0.4～0.8 格。其他动作各自查表。
- 回归要求为平地俯视挥空及击杀后连点五次均不伤地面。正前与侧前可同时受击，背后和墙后目标不受击。一次平挥可以同时打到墙和侧面的怪物。主动下打、斜坡高差和近处可拆物仍可能改变地形。
- 命中、落空、无效、会心、死亡和不同工具音效分开。硬度与采集 9 项、材质音效 44 项有独立回执。受击闪光、数字、消散和部分粒子由 Web 实现，临时霸体、击退边界、首领特殊碰撞与龙王最终演出仍有差距。

## 5. 预览、操作与浏览器回归

### 5.1 保护现有服务和存档

- 在原来的浏览器、用户配置和 `http://127.0.0.1:4188/` 下继续。先按 **B** 确认保存，再刷新。换端口或改用 `localhost` 会换浏览器存储来源。普通新冒险新建槽，已有槽继续保留。无需刷新用户已打开的标签进行测试。
- 本机服务由当前登录会话的 `local.dqb-port.preview-4188` 提供。先用下面的命令检查。若已注册且停止，用 `launchctl kickstart "gui/$(id -u)/local.dqb-port.preview-4188"`。若没有注册且端口空闲，在 `engine/` 用 `npm run preview -- --host 127.0.0.1 --port 4188 --strictPort` 前台启动。保留该终端。临时提交的服务在重新登录后可能需要重建。
- `npm run dev -- --host 127.0.0.1` 直接读源文件和 `public/`。预览读已构建文件。开场影片由 [vite.config.ts](engine/vite.config.ts) 从 `pipeline/out/av/video/680c9cb3.mp4` 提供，单拷 `dist/` 不含影片。

```sh
curl -fsSI http://127.0.0.1:4188/
curl -fsSI http://127.0.0.1:4188/opening.mp4
lsof -nP -iTCP:4188 -sTCP:LISTEN
launchctl print "gui/$(id -u)/local.dqb-port.preview-4188"
```

### 5.2 正常游戏按键

| 操作 | 效果 |
|---|---|
| WASD、Z、Shift、空格 | 行走、慢走、冲刺、跳跃。T 菜单可关闭自动攀登 |
| 首次点击、Esc | 获取或释放鼠标。标题音乐受浏览器限制时点击或回车 |
| E、J、M、T | 交互或插旗、委托和材料、地图、旅行与场景操作 |
| I、C、G、X、R、B | 背包、制作、装备、切换手持、检查房间、保存 |
| 左键、Q + 左键、F + 左键 | 平挥、下打、上打。开场教学保留左键精准采集。普通模式没有飞行 |
| 中键或 N、右键 | 精准采集、放置或使用。问答时 Y 确认、N 拒绝 |
| 持剑长按左键后松开 | 第一章委托 #26 习得回旋斩后可用，0.4 秒出现提示，约 1.2 秒蓄满。Y 另保留 Web 战技和首领道具操作 |

### 5.3 独立复测

沿用 §3 的 `QA` 目录。在同一终端启动候选构建，4199 仅供本次测试。Vite 8 在同项目存在预览时还会检查进程锁，因此即使端口不同也需 `--bypass-lock`。限定回环地址、独立构建目录和独立端口。

```sh
node ./node_modules/vite/bin/vite.js preview --bypass-lock --host 127.0.0.1 \
  --port 4199 --strictPort --outDir "$QA/release" > "$QA/preview.log" 2>&1 &
preview_pid=$!
export DQB_BASE=http://127.0.0.1:4199/
export DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json
export DQB_EDGE="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
curl --retry 5 --retry-connrefused -fsS "$DQB_BASE" -o "$QA/served.html"
cmp "$QA/served.html" "$QA/release/index.html"
```

确认预览启动和入口对比均成功后，再执行下一组。若临时 Playwright 依赖已被清理，可先运行 `npm install --prefix "$QA/pw" playwright@1.59.1`，再 `export DQB_PLAYWRIGHT="$QA/pw/package.json"`。这里需要能解析 Playwright 的绝对路径。显式导出 `DQB_BASE`，否则 `hardness.mjs` 默认访问 5195。

```sh
DQB_QA_OUT="$QA/verified/overlap" node qa/attack-ground.mjs
DQB_FIELD=1 DQB_FULL_ROUTE=1 DQB_QA_OUT="$QA/verified/repair-town" node qa/repair-town.mjs
# 完成这个候选构建的所有浏览器复测后，只停止本次启动的预览
kill "$preview_pid"
```

交接时这两条命令都已在独立 Edge 配置复跑。检查 `verified/overlap/attack.json`、`verified/repair-town/cave-route.json` 和 `verified/repair-town/repair-town.json` 的顶层 `ok`、`errors`、`bundle`。三者均通过且版本一致。修墙后剩 3 份土，五格读档仍在。此时房间检测为缺灯光，符合 #2 的任务条件。脚本使用临时浏览器配置，**不会留下可直接继续的玩家存档**。

- 连续图诊断用 `/?chapter=1&qa=1&field=1&flight=off&seed=12345&lang=zh`。仅加 `qa=1` 默认走独立场景并允许飞行，F 上打需 `flight=off`。强制 WebGL2 加 `webgl=1`。已有槽优先恢复保存的种子。
- `fresh=1` 会清当前世界和跨章系统进度。QA 有独立命名空间，仍请使用隔离浏览器配置。不要在用户普通存档上尝试。冷启动用空配置并开启 HTTP 缓存，关闭缓存会重复下载角色。
- 完整专项见 [W26 复核命令](engine/README-WAVE26-WEB.md#复核)。沿用独立预览时保留同一个 `QA` 目录，测试日志写入 `$QA/verified/tests.log`，音频审计写入 `$QA/audio-final.log`。汇总器 `node scripts/report-melee.mjs "$QA" "$QA/release"` **会覆盖** `qa/w26-desktop.json`。仅在有意更新整套回执时运行，下一轮应保留本轮基线。
- [W25 全章专项](engine/README-WAVE25-WEB.md#构建与复测) 的 `qa/verify-campaign.mjs` 固定读取 `dist/`。不要拿候选版本的浏览器结果与另一个构建混算。不要把生成表和同步资产当作日常只读检查。

## 6. 代码、数据和排障入口

以下运行时代码相对 `engine/src/`。先找到具体入口，再决定是否改动共享文件。

| 问题 | 优先看 |
|---|---|
| 普通模式、章节选择、存档与迁移 | `main.ts`、`game/adventures.ts`、`game/save.ts`、`game/chapter-field.ts`、`game/journey.ts` |
| 地图生成、地标、水域和资源 | `world/chapter-world.ts`、`chapter-layout.ts`、`chapter-wild.ts`、`biome-border.ts`、`field-minerals.ts`、`game/field-stream.ts` |
| 剧情、任务、房间、物资 | `game/play.ts`、`quests.ts`、`quest-event.ts`、`quest-field.ts`、`quest-blueprint.ts`、`room-detector.ts`、`recipes.ts`、`field-actions.ts`、`scene.ts`、`cutscene.ts` |
| 输入、移动、动作、物件 | `player/chase-camera.ts`、`terrain-motion.ts`、`gait.ts`、`game/part-occupancy.ts`、`part-raycast.ts`、`harvest.ts`、`mining.ts`、`equipment.ts` |
| 出手、击中、受伤、战斗 | `game/play.ts`、`melee.ts`、`melee-data.ts`、`combat.ts`、`cast.ts`、`monster-motion.ts`、`monster-knockback.ts`、`fire-sword.ts`、`defence.ts`、`boss.ts` |
| 画面、声音、界面 | `render/monster-impact.ts`、`monster-death.ts`、`fire-sword.ts`、`wardrobe.ts`、`audio/combat-sounds.ts`、`system.ts`、`scene-audio.ts`、`ui/`、根目录 `ui-lab/` |

### 6.0 记录与归档入口

- `AGENTS.md`：硬约束 + 记录协议 + headless 政策（必读）。
- `HISTORY.md`：时间线与已修正假设。
- `docs/`：目标/数据/运行时/坑/路线/法务/PS 家族模板；`docs/11-ps-family-porting.md` 供未来 PSV/PS 镜像项目复用；`docs/12-assumption-register.md` 登记所有非原数据对齐的假设（G/A/U/Q）。
- `methodology/`：SOP/管线/Gate/清单。
- `logs/`：`decisions.md`、`runs.csv`、active、日期里程碑、Agent。
- `artifacts/`：QA 回执/存档、截图、原始日志、补丁、`ghidra/` 反编译证据。
- `manifests/`：环境、上游引用、哈希。

### 6.1 工具与提取物

- 在项目根用 `.venv/bin/python -I -B` 运行 `pipeline/` 下的离线脚本。UnityPy 使用 `parse_as_dict()`，容器可能是 PPtr。原数据表位于 `pipeline/out/data/gop/`，类型在 `pipeline/out/types/il2cppdumper/`。Ghidra 脚本在 `pipeline/tools/ghidra/`，项目工具为 `.tools/ghidra/` 和 `.tools/jdk/`。RVA 只对应文档记录的本地构建。
- 资产入口为 `engine/scripts/sync-real-assets.mjs`。新内容需要进入 `public/assets/real/manifest.json`，Vite 构建会裁剪未登记项。基础内容上限 308 MiB，按需装备另计 48 MiB。旧版音频曾解码失真，保留现有 clHCA 解码和双编码结果。重导前先确认提取目录、表和模型版本。
- 看 [模型布局](engine/README-MODEL-LAYOUT.md) 后再改骨骼或 LOD。方块 255 是 BGParts 占位。部分 GLB、表有 gzip 包装。图标映射按提取的 `art/icons/index.json`。原物品栏为 29 槽 × 3 行。避免覆盖 `pipeline/out/` 或直接编辑构建产物。

## 7. 并行接手方式

1. 主会话维护连续实走脚本、`main.ts`、`game/play.ts` 及最终接线。任务组负责 `quest-*`、房间和剧情，世界组负责 `world/` 与地标资源，战斗组负责动作、怪物、音频和效果。事先分配共享文件的唯一编辑者。
2. 各组提供复现、原件证据、修复和相关测试。统一由主会话同步必要资产、构建及跑浏览器回归。避免同时写入 `dist/`、清单、同一组 QA 输出或玩家档。
3. 为每项证据注明版本、种子、入口、是否预置、是否快进以及前后状态。把推演、预置场景、同档实走和原版对照分开。原始行为不明时，记录 Web 选择与可复现差异。
4. 浏览器 QA **默认 headless/后台**，不要打开可见 Edge 窗口；需要前台调试时先向用户申请，再用 `DQB_FOREGROUND=1`。回执/截图/存档复制进 `artifacts/`，规则见 `AGENTS.md`、`methodology/SOP.md`。

## 8. 下一轮优先级

### 8.1 首要任务是延长同档主线

从 [repair-town.mjs](engine/qa/repair-town.mjs) 及 [逐项委托表](engine/qa/w25-quests.csv) 接手。

**同档续跑的可执行机制（W27 起）**：`qa/repair-town.mjs` 支持 `DQB_SAVE_EXPORT=<path>`，在 #1 交付并重载后把 `localStorage` 中所有 `dqb.*` 键导出为 JSON；`qa/w27-mainline.mjs` 读取该文件，用 Playwright `addInitScript` 注入到全新的 Edge 配置（QA 命名空间），从标题「继续冒险」进入同一条冒险槽。脚本使用 `?qa=1` 只为读取状态和复用隔离档，移动、交谈、制作、放置仍走真实键鼠；不使用 K、瞬移、改包、注入任务或预置装备。没有存档文件时先跑 repair-town 生成：

```sh
cd engine
DQB_FIELD=1 DQB_FULL_ROUTE=1 DQB_SAVE_EXPORT=/tmp/dqb-w27/after-q1.json \
  DQB_QA_OUT=/tmp/dqb-w27/repair node qa/repair-town.mjs
DQB_SAVE=/tmp/dqb-w27/after-q1.json DQB_QA_OUT=/tmp/dqb-w27/mainline \
  node qa/w27-mainline.mjs
```

脚本默认 headless；不要打开可见 Edge。需要前台调试先申请，再用 `DQB_FOREGROUND=1`。

另用普通标题做一次对照。不要假定用户的 Edge 存档正停在 #2。

**W27 首段结果**：同一槽已从 #1 续到 #9，并接取 #10、勘测蓝图 #34；细节与连续回执见 [W27 同档主线](engine/README-WAVE27-WEB.md)。其中最关键的四个坑：房门口只能走 W25 那条 `15.5,14.5 → 10.5,15.5 → 10.5,9.5 → 6.5,9.5` 走廊；床 part 97 的 dir 0 朝 −z；#6 的完成场景 after 脚本异步跑完才 `turnIn`，面板行会保持 `ready`，必须读 `qaChapterQuests()` 实时 phase；采集/挥击后 HUD 点击前要 `Escape` 释放鼠标锁。#10 已完成：拆镇内石切台、采树枝/草、挖 45 土、找平地并按图施工 #34；蓝油 1 与最后 2 草为标注 QA 给予。下一步 #11 营救罗隆多。

| 顺序 | 需要实际完成的行为 | 验收证据 |
|---|---|---|
| #2 → #3 → #5 → #6（W27 已完成） | 接取材料、制作火把、放置照明、建两处睡铺、交付果实 | 检查实际耗材、房间识别、NPC 对话与重载。#2 的配方为 #4，接取给蓝油和粗树枝各 1 |
| #10（W28 已完成）→ #11 → #181 | 工作室设计图、营救罗隆多、奇美拉之羽 | 核对材料自然来源、施工落点、营救坐标、回城与安置 |
| #13 → #14 → #7 → #36 → #15 | 厨房、香菇料理、升至据点 2 级（1700 分）、第一场防守、旅行门 | 正常速度战斗，记录消耗、失败重试、胜利、交付、门的制作放置及往返后重载 |

走这条路线时不用 K 跳教学、瞬移、写背包、注入任务、预置装备或 T 辅助调查补材料。保留正常旅行和交互。若某材料只能靠辅助取得，记下第一个卡点、地标、目标物、所持工具、掉落和存档前后差异，修完从自然获得材料的步骤重测。现有 `qa/first-defence.mjs --field` 会预置前置任务和装备，仅适合单独排查战斗。

### 8.2 同步核对战斗与世界

- 用相同装备、距离、相机角度和地形，对照 Windows 原版与 Web 的出手、命中、音效起点、受击、击退、死亡。优先侧身或贴墙攻击、楼梯高差、连打、空中攻击、霸体及首领。保留 §4.1 的误挖回归。
- 沿 [世界生成历史记录](engine/README-WAVE18-WORLDGEN.md) 及 [W25 选址记录](engine/README-WAVE25-WORLD.md) 继续验证地下通路、预制场景覆盖、旅行门、宝箱与资源归属。复核 66 类仍按方格近似的球形碰撞。作物、浇水、流体、天气、同伴寻路和攻城仍有简化。

### 8.3 完整版验收条件

继续到第一章首领 #203 与结算 #204，再串起第二章病房 #77 和结算、第三章、终章彩虹与龙王 #125、片尾、自由建造。沿同一冒险槽记录每章继承的系统解锁和独立背包。另核任务分支、拒绝、死亡、恢复、旧档迁移及支线。对齐开场、过场镜头、区域音乐、步幅和装备，记录真实画面与声音偏差。

桌面分别验证 WebGPU 与 WebGL2、全新配置冷启动、移动和密集战斗。历史冷启动预算为 6 MiB、120 请求、FCP 4 秒，注明采样窗口。90/120 Hz 需实际高刷屏测量。电脑稳定后再测安卓横屏，测试结束撤掉临时转发并保留电脑预览。

### 8.4 残差索引（按专项文档逐条收口）

上一版交接只列了“临时霸体、击退边界、首领特殊碰撞、龙王演出”。以下是 W25/W26 专项里更具体的残差，下一轮应逐条勾销或标注为 Web 适配：

| 残差 | 影响 | 依据 |
|---|---|---|
| 投射物按 0.05 格细分的连续碰撞、物件 AccessTarget 优先级、斜坡边界、首领特殊碰撞体 | 侧身/贴墙/楼梯高差/空中攻击的命中判定 | [W26 近战](engine/README-WAVE26-WEB.md)、[原程序判定](engine/README-WAVE26-HIT-NATIVE.md) |
| 临时动作霸体与状态霸体、速度屏蔽位、动态碰撞倍率、特殊防御反弹 | 受击中断、击退、首领阶段 | [W26 受击](engine/README-WAVE26-IMPACT.md) |
| 首领专属粒子、镜头震动、龙王的完整终局演出；受击数字/淡出为 Web 实现 | 战斗观感与终局验收 | [W26 受击](engine/README-WAVE26-IMPACT.md)、[W25 战斗](engine/README-WAVE25-COMBAT.md) |
| 原生空间声源、强制死亡与假死分支；扬声器端到端延迟未测 | 声音对齐 | [W26 声音](engine/README-WAVE26-SOUND.md) |
| 口型与专属剧情动作（起身、坐下、专属说话）仍缺 | 剧情演出 | [W25 剧情](engine/README-WAVE25-STORY.md) |
| 95 条宝物未逐个开箱；钓鱼缺完整钓怪战 | 内容验收 | [W25 连续地图](engine/README-WAVE25-WEB.md) |
| **11 个原始场景缺少露天地面**，普通模式临时补地 | 直接影响 §8.1 主线实走，需先修或记录替代 | [W25 世界](engine/README-WAVE25-WORLD.md) |
| 66 类球体碰撞仍用方格近似；作物/浇水/流体/天气/同伴寻路/攻城简化 | 探索与据点行为 | [W25 连续地图](engine/README-WAVE25-WEB.md) |
| 分区 BGM、步幅/装备/遮挡光影偏差；90/120 Hz 实显、慢网未验 | 表现与性能 | [W25 剧情](engine/README-WAVE25-STORY.md)、[W25 连续地图](engine/README-WAVE25-WEB.md) |
| 洞穴分支、海岸、预制场景覆盖、整岛一致性；原版随机序列不可复现 | 世界生成 | [W18 世界生成](engine/README-WAVE18-WORLDGEN.md)、[W25 世界](engine/README-WAVE25-WORLD.md) |
| 安卓横屏与 iOS 未测；本轮只保桌面 | 平台验收 | [W25 连续地图](engine/README-WAVE25-WEB.md) |
| 历史 W27/W28 证据中 #5 床、#10 #15/#51 使用过「便携制作」；**W29 已把站台判定改为 part footprint（`craft-station.ts`，907 测试）**，mainline 默认禁用 stationless。干净重跑 #5 目前 5/6 草（`1125,836` 不可达）；#10 自然蓝油/草重跑未开始。 | 同档主线验收 | [W27](engine/README-WAVE27-WEB.md)、`logs/2026-12-13-w28-q10.md`、`logs/2026-12-13-w29-alignment.md` |

## 9. 可直接交给下一位开发者

> 读根目录 HANDOFF.md 的 §2，复跑 §3，保留 4188 和用户存档。按 §7 拆分，以 §8.1 的同档实走为主线，从 #1 重载接 #2，连续推进到 #36 和 #15，并继续后续章节。并行验证 §4.1 的战斗反馈和 §8.2 的地图资源。遇到卡点先复现、对照本机原件、修复再从前置步骤复测。按 §8.3 验收，分别记录真实路线、辅助步骤和未验证项。
