# HISTORY · DQB 移植研究

> 给后来者「考古」的总时间线。详细规范见 `docs/10-history.md`，可复用知识见 `docs/07-reusable-assets.md` 与 `docs/11-ps-family-porting.md`。

## 阶段 0 · 原始构建与数据调查（2026-12-12）

- 输入：`DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/`（Windows x86-64，Unity 2021.3.4f1 + IL2CPP）。
- 结论：54k 方法；GOP 表可提取；地形来自 Biomemap + 程序化生成；方块 chip→图集映射（32×32 网格/材质页）；`m_blocks` 列式 RLE 已破解。
- 产出：`pipeline/out/data/gop`、`world`、`types`、`spec`、`contract`。

## 阶段 1 · Web 瘦骨架（W1–W2）

- 证明运行时脊柱：WebGPU/TSL + WebGL2、chunk store、worker meshing、流式加载、输入。
- 资产用 fixture，无玩法；`README-WAVE2.md` 记录真实数据播放与角色 demo。

## 阶段 2 · 真实数据上屏（W3–W9）

- 真实方块表/图集、角色 GLB、图标、BGParts、音频/视频、章节与任务表。
- 关键修正：图标不是 `item._Icon`，而是 `art/icons/index.json` 的 item→icon→png；GLB 逆绑定矩阵旧版需转置；255 = bgPart 格。
- 产出：`engine/public/assets/real/manifest.json`、运行时表、`data/runtime`。

## 阶段 3 · 世界/过场/物件（W10–W18）

- 章节连续地图、种子生成、洞穴/海岸/湖泊/悬崖、EventScene 命令流、CutScene、LOD/顶点遮蔽。
- 世界生成 RVA 与数据证据见 `engine/README-WAVE16/17-WORLDGEN.md`；过场见 `README-WAVE16/17-CUTSCENE.md`。
- 关键修正：不能把 fixture DQBW 与真实 DQBW 混用（同 magic 不同布局）。

## 阶段 4 · 音画/移动/教学（W19–W24）

- HCA→Opus/AAC 双编码、U2M/MP4、BGM 章节绑定、脚步/战斗音。
- 移动 4.4 / 慢走 1.295 / 冲刺 5.94 格/秒；自动上一格与慢走不触发；牢门/据点/首项委托。
- 关键修正：旧版音频解码失真，勿覆盖新版；WebGL2 回退；pointer lock 与 HUD 点击。

## 阶段 5 · 连续地图与剧情（W25）

- 同档新游戏从王座/墓室教学走到据点、插旗、修墙 #1、交付重载 #2 可接。
- 四章任务 146 项、402 入口、3228 页；种子 12345 共 366 地标。
- 冷启动 5.64 MiB / 114 请求；出洞步行 60.2 FPS。
- 证据：`engine/README-WAVE25-WEB.md`、`qa/w25-desktop.json`、`qa/w25-quests.csv`。

## 阶段 6 · 近战对齐（W26）

- 出手时独立判定角色与地形；平挥不再误挖脚下；Q/F 上下打、N 单格采集、蓄力 0.4/1.2 秒。
- 受击/抵挡/死亡时间轴、击退、死亡淡出、火剑 444/445、78 个 cue。
- 证据：`README-WAVE26-*.md`、`qa/w26-desktop.json`；98 文件 / 904 测试。

## 阶段 7 · 同档续跑（W27）

- 机制：`repair-town.mjs` 导出 #1 后 localStorage；`w27-mainline.mjs` 注入全新 Edge 配置，从标题「继续冒险」继续同一条 QA 槽。
- 连续一次会话 19 步：`#2 火把 → #3 空房间 → #5 卧室 → #6 桃柿果实 → #9 收纳箱`。
- 关键坑：房门口走廊、床 part 97 dir0 朝 −z、#6 完成 after 脚本异步、HUD 点击前释放鼠标锁。
- 证据：`engine/qa/w27-mainline.json`、`README-WAVE27-WEB.md`、`artifacts/screenshots/`。

## 阶段 8 · 工作室 #10（W28）

- 蓝图 #34（8×7，两层）：土 48、柴火 1、收纳箱 1、石工作台 1、干草门 1。
- 自然取得：拆镇内石切台（part 147→1347）、采树枝/坚韧的草、挖 45 土、野外找平 8×7 空地。
- 受限：史莱姆 #150 游走出可达区域；最后 2 份坚韧的草在栅栏内。**蓝油 ×1 与坚韧的草 ×2 使用明确标注的 QA 给予**。
- 蓝图「按图施工」一次提交，随后交付 #10 完成，#11 可接。
- 证据：`engine/qa/w27-q10.json`、`artifacts/qa/w28-q10-*.json`、`artifacts/screenshots/w27-built-q10.png`。

## 阶段 9 · 盲猜审计与记录规范（2026-12-13）

- 按用户要求对照原表/原数据审计近期修改，发现 5 个 P1：站台归因错误（石切台存在，制作点距 47 格 > 32 格检测半径）、#10 #15/#51 未标注 stationless、#10 证据链用失败回执、蓝图落点/镇界未验证、文档数字与回执不一致。
- 新增 `docs/12-assumption-register.md`（G/A/U/Q 状态）与 `docs/13-blueprint-and-station-native.md`（RVA 0x7a93b0 CenteringOffsetBlock、0x753b40 CanPutGimmick、0x3d6470 站台碰撞）。
- `AGENTS.md` 增加「原数据优先」「争议先问用户」「证据分层 L0–L3」「原数据对齐检查表」。
- 浏览器 QA 默认 headless；`DQB_FOREGROUND=1` 才可见。
- **站台判定已改**：`play.ts hasStation` 从 32 格半径改为站台 part footprint + 玩家圆柱（`craft-station.ts`，测试 3 项）；原版证据 `CraftStationGimmick.OnCollision` 0x3d6470 / `GetCollisionShape` 0x3d5ec0。
- mainline 不再使用 stationless；`DQB_ALLOW_STATIONLESS=1` 仅 QA 显式开启。
- 证据：`logs/2026-12-13-assumption-audit.md`、`artifacts/ghidra/`、`engine/tests/craft-station.test.ts`。
- **主线逻辑转无浏览器集成测试**：`tests/chapter-one.test.ts` 扩展到 #1→#11（#6 交易、#9 收纳箱、#10 蓝图 52 格/cost/制作/交付），全量 100 文件 / 909 项。

## 阶段 10 · Stage 0–4：守卫、真实仿真与止损（2026-12-13）

- **Stage 0**：`assertFreshBuild()` 三查（dist mtime、服务文件名、SHA-256）；`DQB_GUARD_ONLY` 自检；蓝图 `centeringOffsetBlock` 四方向真实 #34 52 格 preview→commit→find；修正四角 `maxZ` 重复 bug；`logs/STATUS.md` 建立。
- **Stage 1**：`tests/chapter-one-simulation.test.ts` 用真实 `ChunkStore/PartOccupancy`、`detectDoorRoom`、`preview/commit/find`、`Defence/normalDamage/rollDrops`、`BossFight(80)`、`fieldTasks`、`SaveStore` 跑通 #1→#203→#204；主线任务全完成。
- **Stage 2**：发现并修正 QA 把 DQBW 255 part mask 当实心方块的 bug；新增 `qaEdgePassable` 与 5 行 `EDGE-DIAG`。两次 headless 均在 `gotoStation no path`（草屋→工作台）失败，按两轮止损停手，未跑第 3 次 Playwright。
- **Stage 3**：`tests/campaign-simulation.test.ts` 跑全章审计（Ch2 38/38、Ch3 43/43、Ch4 21/21），30 条 wave 真 `Defence`，Boss 90/102/120 真 `BossFight`，四章 world save + `chaptersCleared` 回读。
- **Stage 4**：K90 Pro Max `adb reverse tcp:4188`，横屏 2608×1200，WebGL2 fallback + 触摸 HUD 实机加载；截图在 `artifacts/screenshots/k90-stage4*/`（gitignore 本地证据）。
- 基线：`index-DbyTc4HY.js`，104 文件 / 922 测试。

## 阶段 12 · Stage 1–3：匹玲高度差、A24–A27、移动 Emulation（2026-12-13）

- **Stage 1**：`findPath` 增加 `targetY`，`talkToPippa` 读取 `n.y`，离线 BFS 同层到 `1137,8,845`；定向 L1 第一次 q9 站台、第二次 q10 面板 `interrupted`，两轮止损，未跑第 3 次。
- **Stage 2**：新增 `status-aliment.ts`（毒 tick/解毒）、`cannon.ts`（弹道/爆炸）、`rail.ts`（轨道/台车）、`holy-water.ts`（`_HolyWaters` tier）；`chapter-mechanics` 4 项真实 GOP 测试。
- **Stage 3**：按用户要求不再操作 ADB；Mac Edge headless `isMobile/hasTouch` 960×432@2.5 → 2400×1080；HUD 零重叠、动作按钮/四面板、摇杆位移、opus 解锁、3 分钟 60 fps/heap 稳定；截图 gitignore。

## 阶段 11 · Stage A–D：两处根因、移动 HUD、章二–四机制（2026-12-13）

- **Stage A**：蓝图 `rotDir=partDir` 与 `centeringOffsetBlock` 同帧，4 方向精确 AABB 单测；`qaEdgePassable` 台阶改 `max(y0,y1)` 扫掠；离线真实 chapter-world BFS 从 `no path` 变 `found`；L1 run1 完成 #5 并走到工作台，run2 仍卡匹玲交互，两轮止损。
- **Stage B**：移动端默认隐藏调试条（`?debug=1` 呼出）；按钮/教学/对话/旅行/背包/关闭文案去 PC 键位；K90 2608×1200 WebGL2 实测摇杆、挖掘目标、制作/委托/旅行/背包面板；2 分钟 PSS 718320→718091、Jank 0.04%。
- **Stage C**：`chapter-mechanics.test.ts` 覆盖章二病患用药、章三大炮/轨道/台车制作 + 温泉房匹配、章四圣水 `_HolyWaters[1]=29` 与龙王双形态；`GameManager+0x12=m_uStageId, 5=STAGE_ID_FREE_CRAFT` 由 `dump.cs` 证实。
- **Stage D**：`npm run check`、104 文件 / 921 测试、`index-B2woITPQ.js`、`fresh-build guard` 全绿；Stage A 的 #10 干净 L1 仍为已知未闭环项。

## 阶段 13 · v1.0 准毕业候选：Step 1–4（2026-12-14）

- **Step 1**：Ghidra 复核 `HolyWaterEffect.ConvertObject` 0x5C3FA0 / `OnCollisionResult` 0x5C4620 / `Player.DoUseAction` 0x664F10，确认 ConvertIndex=ItemUse 9 `_Params[0]`=0、暴露顶面用 `_HolyWaterTops`；runtime `blocks.json` 写入 12 行圣水列；大炮 1369 点火/扫掠弹道/爆炸/怪物伤害、矿车 187/188 上车/行驶/下车接入 `play.ts`；新增 4 项真实 ChunkStore 集成测试。
- **Step 2**：共享 `tests/sim/chapter-harness.ts`，章二 38→#53、章三 43→#177、章四 21→#125、自由建造继承/解锁/边界三套；全量 110 文件 / 937 项。
- **Step 3**：入口拆包 1,625 kB → 723.51 kB + three 901.40 kB（零告警）；`qa/verify-all-worlds.mjs` 五世界 0 error/移动/回档 0 漂移；`qa/mobile-emulation.mjs` 真实触控挖 1 格/放 1 格/怪物 23→17 HP，3 分钟 60 fps。
- **Step 4**：离线 `qa-grass-diagnostic` 找到 #10 三个未消耗草锚点（1130,838 / 1094,886 / 1093,886）；最终 L1 仅 1130,838 在运行时可达，#5/#6/#9 completed、#10 active（草 1/3），按 1 次止损；全门禁（check/test/build/guard/wave8/wave9/progression/quest-events/五世界/移动）全绿。
- 剩余：四章连续自然通关、#10 2 草+1 树枝、真机 Adreno/Vulkan 终验。

## 阶段 14 · v1.5 跨端输入/主机 UI + v2.0 探索增强（2026-12-14）

- **v1.5**（详见 `logs/active/20261214-053434-v15.md`）：三态输入（键盘/触屏/手柄）、非阻塞横屏、扇形触控+浮动摇杆+自定义布局编辑器、Xbox 全键映射+震动静音、JRPG 单折叠菜单、拇指弧三键、3D 幽灵预览、126 原版精灵 9-slice 主机皮肤、压缩定稿（GLB 内嵌 WebP 169.53→130.95 MiB、dist 307.66 dual/≈242.7 opus-only）。
- **v2.0 Stage 0**：v1.5 复核 3 处微瑕清零——HP 数字裁切（簇定宽 232s→272s + 横屏旧基线 98px 压扁移除）、制作面板（分类日文→官方简中 TextAssetCH 译名、跳过钮 z42 穿透模态防穿、详情栏「制作」钮高对比）、标题页（触屏移除右缘「点确认 点关闭 点菜单」、桌面/手柄底部深色单行提示条）。
- **v2.0 Stage 1**：高档 TSL 画质四件套（`?v2fx=0|1` A/B、low/medium 零开销）——方块微法线+边缘倒角、角隅 AO 加深（复用 mesher 逐顶点 AO）、选择性 Bloom（MRT emissive：火焰 SpriteNodeMaterial + 希望之旗徽记）、移轴景深（`?v2fxdof` 独立关）；8 组同机位 A/B 实证 60fps 稳定、高档 +17 draws/帧、无过曝无破损。
- **v2.0 Stage 2**：Meshopt PoC（safe 11/11 结构零变化、动画角色 gzip −18%、BGP agg −38%、**未接入引擎**）、dist 审计（307.66 MiB 构成 Top15 + opus-only/WebP/清理三杠杆）、批处理阈值 PoC（87→86 不采用回退）；报告 `docs/v2.0-*.md`。
- 门禁：check PASS、119 文件 / 1072 测试、v15-stage1/touch/final-visual 与基线逐项一致、`index-CKEhaMyA.js`。

## 阶段 15 · v2.1 主机原生 UI 全 8 屏矢量重制（2026-12-14）

- 定稿依据：`dqb-ui-concepts.html`（body.theme-AB + body.mobile）+ `dqb-ui-final-AB-{desktop,mobile}.png` 1:1 落地。
- **废除变形光栅 9-slice 壳**：SP_Button70 / BS_Craft_Make_Button / BS_Craft_TitleWindow / BS_TypeColumn_Now/_around 全部下岗；新建 `console-vector.css/ts` 矢量设计系统（`--dq-shell-*` 令牌、2px 金线 + 双 inset 内金丝、SVG 四角浮雕 + 菱形、三态键帽）。
- 8 屏重制：制作工坊 1:1 theme-AB（单行顶栏 crest/便携制作/筛选/Esc、单行分类页签 Q/E、58% 4 列可制作优先格阵 + 持有/可作 + 金角准星、42% 象牙羊皮详情卡 + 徽章座/标签/素材行 + `− ×N +` 步进器 + 黄金制作钮）；背包 3 银胶囊→矢量钮 + ×N 角标 z 序修复；装备压扁标题牌→矢量纹章 + 双金丝对齐；对话大白三角金属胶囊→深蓝金边胶囊 + 呼吸箭头；委托/旅途/抽屉/标题统一令牌。
- 三态输入严格隔离：keyboard 键帽 / gamepad 徽 / touch 零字母大热区（hints.ts 唯一文案面 + `:empty` 隐藏）；手机旅途帮助文案自动切触屏措辞。
- 批量步进器为 **B 新增行为**（`onCraft(id,count)` 逐批扣料，上限 min(9, 材料可作数)）；页签「半成品材料」显示缩短为「材料」（B 适配）。
- 废弃 9-slice 排除**仅评估未合入**：72 文件 460.7 KiB（9 个已断链 var + 63 个从未挂 var），模拟 dist 307.66→307.21 MiB；测试契约钉 var 双向 + 留档参考，待拍板。
- 证据：`artifacts/screenshots/v2.1-console-ui/` 12 张（桌面 1280×720 + 手机 852×393 × 6 屏，自检 0 拉伸椭圆/0 灰边/0 裁切/0 重叠）、`artifacts/qa/v2.1-console-ui/result.json`。
- 门禁：check PASS、119 文件 / 1072 测试、v15-stage1/touch/final-visual false 集合与基线完全一致（0 退化）、`index-Rxh39l1A.js`。

## 被推翻 / 修正的假设（供考古）

| 假设 | 实际 | 记录 |
|---|---|---|
| 物品图标取 `Item._Icon` | 实际用 `art/icons/index.json` 的 item→icon→png | `spec/content-audit.md` |
| 255 是普通方块 | 255 = bgPart 占位，不渲染为方块 | `HANDOFF.md` §6.5 |
| 角色 GLB 逆绑定矩阵可直接用 | 旧版需转置，引擎副本已处理 | `README-MODEL-LAYOUT.md` |
| 同 magic 的 DQBW 可直接互读 | fixture 与真实导出布局不同 | `contract/world/README.md` |
| 修墙后脚本能直接续跑 | 临时 profile 关闭即丢；需导出/注入存档 | W27 机制 |
| 蓝图需手工摆 843 锚点 | 每张图有「按图施工」自动提交 | `README-WAVE27-WEB.md` |
| 史莱姆可稳定击杀取蓝油 | 会游走出可达区；#10 用了标注 QA 给予 | `logs/2026-12-13-w28-q10.md` |
| 测试必须开可见 Edge 才可靠 | headless 可完成；前台窗口改为需申请 | `AGENTS.md` |
| `.touch-editor` 应随模态隐藏 `.touch-ui` 防教学浮条穿透 | 触控编辑器要在原位拖球，隐藏吞指针事件（v15-touch 回归实测）；只隐藏 `.quest-line`+跳过钮 | `logs/active/20261214-125116-v20-explore.md` §9.3 |
| `renderer.info.render.calls` 可作每帧 draw 口径 | 该字段是自启动累计；每帧用 `render.drawCalls` | 同上 §10.3 |
| `?fresh=1` 多次加载可作同机位 A/B | 世界种子每次随机（seed 949… vs 119…）；须 `?seed=` 固定 | 同上 §10.3 |
| 批处理门槛 4→2 能显著降 draw | 村庄实测仅省 1 draw（重复刚体已被 101 组实例吸收），已回退 | `docs/v2.0-stage2-report.md` §3.2 |
| border-image 9-slice 可作主机 UI 壳 | 拉伸产生压扁椭圆/灰边（制作/背包/装备/对话实拍确认）；定稿要求矢量，全部废除换 SVG + CSS 令牌 | `logs/active/20261214-144000-v21-console-ui.md` |
| `.dq-shell` 的 `display:flex` 不影响 `[hidden]` | flex 覆盖 UA `[hidden]`，制作/委托面板从加载即可见；须显式 `.dq-shell[hidden]{display:none}` | v2.1 run1 回执 |
| `.dq-sel-brk` 默认 box-sizing 尺寸正确 | content-box 把 10px 角标撑成 12.5px 与 ×N 角标重叠；须 `border-box` | v2.1 run2 回执 |
| `body.layout-ui` 旧样式不会干扰新面板 | (1,1,1) 特异度压过 (0,1,0)：白搜索框 / 25px 关闭钮穿透；须逐条中和 | v2.1 run1 回执 |
| gltf-transform 压缩 GLB 可直接替换 shipped BGP | `asset.generator` 被改写为 `glTF-Transform vX` → 引擎 `selectLegacyParts` 门控失败，槽位/材质/Z 镜像全旁路（199 噴水消失）；须原样回填源 asset 元数据 | `pipeline/tools/v22-meshopt-bgp.mjs`、`logs/active/20261214-161904.md` |
| BGP POSITION 可随意量化（agg 14-bit） | `mirrorLegacyGeometry` 只对 Float32Array 做 Z 取反；量化成 Int16Array 后镜像丢失 → 189 旗帜平台内翻与地形 z-fight。v2.2 一律保 float POSITION（safe 变体） | 同上 §Stage2-3 |
| gltf-transform doc 层可判断 POSITION 存储类型 | readJSON 会把 normalized int 反量化成 Float32Array（doc 恒显 float）；须手工解析 GLB JSON chunk 的 componentType | `pipeline/tools/v22-meshopt-bgp.mjs` positionQuantizable |
| quantize 即使 pattern 不含 POSITION 也保顶点布局 | quantize 对 render<upload/2 的共享 accessor primitive 无条件 compactPrimitive（顶点压紧重排）；裸 float 字节对照测试须读 pipeline 原件 | `engine/tests/{tree-props,model-layout}.test.ts` |
| 废旧 9-slice 光栅排除只是「留档参考」 | D18 已拍板执行：72 件 460.7 KiB 排除 + 7 名单永久回归；dist 实收 −0.45 MiB | `engine/tests/console-ui-sprites.test.ts`、`artifacts/qa/v2.2-ui-cleanup/` |
| 远程 site（>200 格）可用直线/单次 BFS 步行到达 | 流式世界盘外格全不可通行；`goToSite` 只对未发现 site 标记路线点，设计内走法=沿标记路线分段推进触发载入；run12/13 两轮止损 | `logs/active/20261214-193250.md`、链地图 `logs/agents/20261214-l1-chain-map.md` |
| 手推出镇走廊坐标可复用 | run13 五点全 blocked——手推格与真实可通行格不一致；走廊/路线须从引擎 `isPassablePart`/标记路线现算，不得硬编码记忆坐标 | `engine/qa/w27-mainline.mjs` q11Exit |
| 蓝图落点可用 findPlot 手推足迹判定 | 引擎 `previewBlueprint` 边界比手推盒大一格（障碍(1153,7,852) 在盒外）；正确真值=「按图施工」对话框 enabled，用对话框自证候选循环 | `engine/qa/w27-mainline.mjs` buildBlueprintSmart、D25 |
| NPC 名字扫描可定位任务主 | diorama NPC name 字段为空；须按 `actorId`（罗隆多=201 / ActorNameAssetCH `_jlabel`）扫，且 NPC 随流式 cast roster 生成 | run7–13 回执 |
| v2.1 银条「制作 C」/`.craft-row` 仍在 harness | 旧构建断言超时；真实键 KeyC/KeyJ/KeyT + `.dq-slot[data-recipe]` + `.craft-detail .craft-btn` | `engine/qa/w27-mainline.mjs` craft() |

## 2026-12-15 · 公开验收记录

[核对早期 6/8 日志和后续 8/8 摘要](logs/active/20261215-221542.md)。本次只更新证据索引。
