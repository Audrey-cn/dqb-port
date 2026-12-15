# 12 · 假设登记册（Assumption Register）

> 目的：把「不是直接从原数据/原镜像对齐出来」的做法单独登记，避免它们被当成原版事实。
> 规则：新增任何坐标/阈值/ID/路线/放宽校验前，先在此表加一行；有争议先问用户。模板见 `AGENTS.md` §2.9。

状态定义：

- **G** grounded：有原表/RVA/bundle/既有 spec 证据。
- **A** approximation：Web 适配/近似，已在注释与文档标注。
- **U** unverified：只有本机实测或脚本经验，待原数据复核。
- **Q** QA-assisted：使用了 QA 给予/瞬移/注入/预置，必须单列。

| ID | 做法/假设 | 位置 | 状态 | 证据/对齐计划 |
|---|---|---|---|---|
| A01 | 房门口走廊 `15.5,14.5→10.5,15.5→10.5,9.5→6.5,9.5` | `qa/w27-mainline.mjs`、`qa/repair-town.mjs` | G | W25 修墙实走 + 门锚点/房间扫描；仍仅种子 12345 |
| A02 | 交互站位偏移 1.15/1.3/1.4/1.5 格 | 多个 QA 脚本 | U | 需核对原版 AccessTarget/交互半径与角色宽度；当前为本机可跑值 |
| A03 | 平地扫描固定 8×7 | `qa/w27-mainline.mjs` | U | 蓝图 #34 实测 8×7；应改为从 plan cells 动态推导，核对 DioramaAsset/BuildingArea |
| A04 | 允许蓝图伸出镇外 8×7 | `qa/w27-mainline.mjs` | U | 原版建筑区域/据点边界待核；可能只在镇内允许 |
| A05 | 土 48/已有 3 → 挖 45 | `logs/2026-12-13-w28-q10.md` | G | 蓝图预览 cost（runtime 表） |
| A06 | 蓝油 1、坚韧的草 2 用 QA 给予 | `qa/w27-mainline.mjs` | Q | 已标注；自然路径待补（史莱姆游走/栅栏） |
| A07 | 床配方站台判定 | `play.ts hasStation`、`craft-station.ts` | A→已改 | 原版 `CraftStationGimmick.OnCollision`（0x3d6470）是碰撞/交互；已用 `CollisionShapeAsset` 107 精确盒（2×0.75×2）+ 玩家圆柱替代 32 格（`craft-station.test.ts`）；1.5m 交互裕量为近似 |
| A17 | #10 柴火/干草门制作顺序 | `qa/w27-mainline.mjs` | 已改 | 先 `gotoStation` 在 part 147 旁 craft(15)/craft(51)，再拆台；mainline 不再用 stationless（`DQB_ALLOW_STATIONLESS` 仅 QA 显式开启） |
| A18 | 蓝图落点公式 | `quest-blueprint.ts` | 已改/U | 已实现 `centeringOffsetBlock`（RVA 0x7a93b0）并接入 `previewBlueprint`；5 项单测（含真实 #34 四方向 preview→commit→find）；cursor = 玩家前 2 格仍待原版 caller 复核 |
| A19 | 蓝图允许伸出镇外 32×32 | `qa/w27-mainline.mjs findPlot`、`play.ts blocked` | G/部分 | 已接入 `CanPutGimmick` 的最低高度、四角地面、海面格、重复设计图检查；`GameManager+0x12=m_uStageId`，仅 `STAGE_ID_FREE_CRAFT=5` 查 `CheckOthersArea`（`dump.cs` TypeDefIndex 4613），故事章节不查 |
| A20 | #10 备料/施工/交付证据链 | `artifacts/qa/w28-q10-*` | Q/U | materials/build 回执为 failure；build 的 `last.bgpPlaced=7` 可证施工发生。需干净 `ok:true` 连续回执或分三段标注 |
| A21 | 门扫描 Y 窗口 `±10` | `room-detector.ts:547` | U | spec 写 `y-6..y+7`；需对齐并回归 |
| A22 | QA 寻路 walkable 含 part 123（2×2×2 岩） | `w27-mainline.mjs:288` | U | 可能穿岩；改用 footprint/碰撞派生 |
| A23 | #6 交付等待 45s | `w27-mainline.mjs` | A | QA 超时，不是原版数值；异步 after 脚本 |
| A24 | 章二毒沼持续伤害/解毒 | `game/status-aliment.ts` + `play.ts poisonTick/curePoison` | B/A− | 已接入 PlaySession：踩 15/16/121 中毒、每秒 `_Value` 扣血、item 6/7 解除、复活清零；HUD toast | 原生 tick/免疫装备未接；中毒状态未持久化 |
| A25 | 章三大炮炮击 | `game/cannon.ts` + `play.ts fireCannon/updateCannon` | A− | 已接 PlaySession：1369 交互点火、3D 球体、≤0.2m 扫掠、Damage 5 半径 2.5 爆炸、破坏入 EditJournal、怪物/Boss 走 hitEnemy、se_bomb_explosion | 原版 projectile 预制体/速度/弹道未导出 |
| A26 | 章三矿车/轨道 | `game/rail.ts` + `play.ts toggleRide/updateRide` | B/A− | 已接 PlaySession：187/188 交互上车、最近轨格起点→最远端点、RailCart 平滑插值、E/空格下车、parts 已随存档 | 原生 TramController 轨道图/坡度/相机未导出，6 邻接 BFS 为 B |
| A27 | 章四圣水净化 | `game/holy-water.ts` + `play.ts holyWaterSpread` | A | 已按 Ghidra 0x5C3FA0 实现：ConvertIndex=ItemUse 9 `_Params[0]`=0，`_HolyWaters[0]`/暴露顶面用 `_HolyWaterTops[0]`；runtime blocks.json 已写入列（灰岩 15→2/4、骨岩 88→62）；半径 3.55±2 | 16/121 无 index0 映射，保留 29 旧适配（A−）；`_ShapeType 5` 体积未精确解码 |
| A08 | #6 完成等待 45 s / 读实时 phase | `qa/w27-mainline.mjs` | A | after 脚本异步；原始 WAIT 时长可查 quest event rows |
| A09 | 采集后 Escape 释放鼠标锁 | QA 脚本 | A | UI 行为，不是原版逻辑；必须保留 |
| A10 | 近战角色/地形体积数值 | `game/melee-data.ts` | G | W26 RVA 文档 + GOP 表；已逐项核对 |
| A11 | 房间光源默认 249 / BGParts light 近似 | `game/room-detector.ts` | A | 注释已标 QA 近似；原版灯 rank 需继续核 |
| A12 | 蓝图 `levelName === townLevel` 才检查 | `game/play.ts` | U | 原版建筑区域/场景归属待核 |
| A13 | 击退每步 0.06 格/禁止上整格 | `game/monster-knockback.ts` | A | 连续地图安全策略；与原版全物理解算有差异 |
| A14 | part 147/221/2/123/137、item 1347/405/701 | QA/文档 | G | `bgp/index.json` 的 drops + `items.json` 名称 |
| A15 | 桃柿野外点仅种子 12345 | `logs/2026-12-13-w27-mainline.md` | U | 其他种子/方向未测 |
| A16 | 史莱姆 #150 初始 `(1146,6,806)` | q10 日志 | U | 怪物会游走；位置非稳定常量 |

| A28 | 章二电池/传动零件等宝箱来源 | `tests/sim/chapter-harness.ts` | B | TreasureAsset `_Items/_Nums` 按 `ステージN` 标签计入可达来源（超げきとつマシン 1364 的 568 来自 `ステージ3_レ3_敵城2`） | 未逐个校验宝箱可达坐标；浏览器走查待补 |
| A29 | 事件驱动力任务（q77/q67 等 manualStart） | `tests/sim/chapter-harness.ts` | B | 无浏览器仿真把 authored EventScene 触发视为已发生，q77 仍按 zombieBattle 三只 88 | EventScene VM 未重放；`manualStartAllowed` 仅仿真用 |
| A30 | 自由建造区域边界 | `world/building-area.ts` + `play.ts allowCell` | B | 故事章 1–4 不检查；stage 5 限定在 active ChapterSite.bounds（BuildingAreaManager 0x556A30 仅 stage5 查 CheckOthersArea） | 原生 BuildingArea 矩形是运行时放置，未导出；边界=站点 bounds 为 B |

## 使用方式

- 每次审计/修复后更新状态；**状态变化要写进 `HISTORY.md` 或 `logs/decisions.md`**。
- 发现新的盲猜：先加行，再决定「查原数据」还是「问用户」。
- 发布/交接时，U/A/Q 行必须保留，不得删。
