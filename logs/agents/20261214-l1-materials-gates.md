# 2026-12-14 · L1 材料可达性（#10 草/树枝）与蓝图门禁链排查（只读）

- task：① 逐锚点查 1094,886 / 1093,886 运行时不可达原因（数据侧）；② 双 seed（12345 / 20261214）离线扫描出生点附近自然 坚韧的草 / 粗树枝 锚点 Top5；③ 蓝图门禁链 #15→#32 与蓝图 34 建材自然获取路径；④ 主线程可执行建议（证据分级）。
- workdir：`/Users/audrey/项目/dqb-port`（只读排查；本文件为唯一写入物）。
- inputs：
  - `logs/active/20261214-014500-step4.md`、`logs/2026-12-13-w28-q10.md`、`logs/2026-12-13-w27-mainline.md`
  - `artifacts/qa/20261214-014500-l1-final2/w27-mainline.json`（failure 字段）、`engine/qa/w27-mainline.json`、`engine/qa/w28-q10-materials.json`
  - `engine/tests/qa-grass-diagnostic.test.ts`（离线 BFS 口径，seed 12345）
  - `engine/src/game/play.ts`、`engine/src/world/{chunk-store,chunk-manager,chapter-world,chapter-wild,part-collision}.ts`、`engine/src/game/field-stream.ts`（只读）
  - 数据表：`engine/public/assets/real/{bgp/index.json,tables/{blocks,recipes,quests_all,monsters}.json}`、`pipeline/out/data/gop/{BiomeBGPartsAsset,BlueprintAsset}.json`、`pipeline/out/data/runtime/quest-blueprints.json`
- 环境：macOS darwin 27.2.0 arm64；node v26.12.1；vitest 5.1.2（engine 本地）。
- 扫描方法：只读离线扫描（/tmp/dqb-scan/scan4.test.ts，缓存目录，未改动仓库文件）。沿用 `qa-grass-diagnostic.test.ts` 的世界构建（`createWorldSource(kind:'real', stage:1, chapterSeed, level:'stage01_01_town')`）与 `cellPassable/edgePassable/bodyBlocked` 语义（与运行时 `qaCellPassable/qaEdgePassable/qaBodyBlocked` 同口径，代码逐行对照见 §1），仅将逐格全量部件遍历改为“预计算碰撞体 + 8 格桶索引”的等价优化。
- 行号口径：`engine/qa/w27-mainline.mjs` 行号为 2026-12-14 21:00 前后工作区版本（该文件正被主会话并行做 v2.3 UI 适配修改，行号可能漂移，引用以函数名 `harvestPart/walkTo/findPath/walkPathTo` 为准）。
- **回归自检**：legacy 载入口径（marker 全量 chunk + x1080-1170/z820-880 格网，与 `qa-grass-diagnostic.test.ts` 完全一致）在 seed 12345 复现出该测试的原始结论 `seen 9123 / 9 草可达 / d=[0,1,9,10,16,26,33,80,81]`，证明本扫描实现与已入库诊断口径一致（A 原数据可证）。
- 命令：`cd engine && npx vitest run --config /tmp/dqb-scan/vitest.config.mts scan4`（全程只读）；执行过程曾跑 scan2（逐格重建碰撞体，约 10 分钟未出结果，按 §7.2 两轮止损中断）→ scan3（碰撞体缓存，发现草锚点枚举 bug）→ scan4（修复枚举 + legacy 回归），失败路径如实记录于 §5。

## 0. 一句话结论

- **1094,886 / 1093,886 在世界数据上可达**（离线 BFS 同口径 d=80/81，且从 #10 时玩家位置 (1128.25,862.25) 起、在运行时流式加载半径（loadRadius=4 chunk ≈ 64 格）约束内的网格 BFS 也分别以 54/55 步可达）；运行时“不可达”的直接原因是 **QA harness 的 `harvestPart` 只做直线 `walkTo` 转向、不用网格寻路**（判定归 (d) 寻路/口径问题，非 (a) 世界数据不可达、非 (b) 生成层、非 (c) 流式边界）。
- 双 seed 扫描给出出生点 (1137.5,6,838.5) 附近未消耗的自然草/树枝锚点 Top5（§3），均可用同一 harness 在更短距离内取到；蓝图 34 建材自然路径逐项有表/RVA 级证据（§4）。

## 1. 运行时口径 vs 离线口径（逐行对照，A 原数据可证）

| 维度 | 离线诊断 `engine/tests/qa-grass-diagnostic.test.ts` | 运行时 | 结论 |
|---|---|---|---|
| cell 口径 | `cellPassable`：block/no-floor/no-headroom/fluid/body 五判（tests/qa-grass-diagnostic.test.ts:47-59） | `qaCellPassable`（`engine/src/game/play.ts:3999-4012`）逐行同语义（255=部件掩码非实体、未载入 chunk 视作无地板） | 一致 |
| edge 口径 | `edgePassable`：目标格 + 起点身位 + 6 点扫掠（同上 :40-46） | `qaEdgePassable`（play.ts:4014-4032）：`steps=max(2,ceil(hypot*6))`=6 + 起点身位，同 7 次采样 | 一致 |
| 部件碰撞 | `createPartCollider+intersectsPartBody`（同上 :34-38） | `qaBodyBlocked`（play.ts:4034-4052）同一对函数 | 一致 |
| 部件集合 | 仅 `source.markers`（站点 diorama 全量 3234 个 bgpart，构造期一次性注册 `play.ts:477-481`） | `partAtCell` = 构造期全量 site markers + FieldStream 野外部件（`field-stream.ts:50-71`，仅玩家 ±2 个 biomap 格 ≈32 格内注册/回收） | 近镇一致（该区域无野外散生，见 §3） |
| 载入范围 | marker 全量 chunk + x1080-1170/z820-880 格网（tests :23-27） | ChunkManager 圆盘 `dx²+dz²≤loadRadius²`；章节场 `loadRadius=max(4,config.chunkLoadRadius)=4` chunk ≈64 格（`chapter-world.ts:221`、`chunk-manager.ts:288-307`），`warmup` 预算 24 chunk（play.ts:595），其余异步泵入 | 离线是超集；运行时流式随玩家移动补齐 |
| 距离口径 | 全域 BFS（cap 250000，seen 9123） | harness `findPath` 网格 BFS cap **24000**（`engine/qa/w27-mainline.mjs:473`）——但 **`harvestPart` 根本没用它**，见下 | 见 (d) |

**关键差异（真正的故障点）**：`harvestPart`（w27-mainline.mjs:579-626）采集部件时只把玩家**直线**驶向目标的 8 个 ±1.15/±0.8 落点（:608-610），每个落点调用 `walkTo`（:140-170，W 键 + yaw 转向，1.5 秒无位移进展即返回 `blocked`），**从不调用** `walkPathTo/findPath` 的网格 BFS（:440-532，该 BFS 只被找站台/找 NPC/史莱姆使用）。因此任何“需要绕行”的锚点都会被判 `unreachable`，与世界数据是否可达无关。回执形态可证：两次运行所有失败行都是 `walk:{status:"blocked",distance:...}`（walkTo 的返回形状），而非 BFS 的 `error:'no path'`。

## 2. 逐锚点判定（1094,886 / 1093,886）

> 扫描明细见 /tmp/dqb-scan/scan3.out / scan4.out（detail 字段）；以下为摘录。方块 id 释义：2=土、3=草原的土、7=石、45=草（地面覆被）、255=部件掩码（DQBW part mask，非实体）。

### 2.1 (1094, 6, 886) — 判定：数据可达；运行时失败 = 直线寻路 (d)

- **归属**：`chapterMap.at(1094.5,886.5).level = "stage1_guidestone_02"`（镇外西南的引导石 diorama 的**作者锚点**，非野外散生、非随机生成）→ (b) 生成层排除。
- **立柱**（seed 12345）：y2-5 为 2/2/2/45 实心，y6=255（部件掩码=草锚点本体），y7+ 空气。锚点 y=6 处 `cellPassable=null`（可站立：脚下 y5=45 实心、无流体、body=false）；y=7 亦可站立（脚下 255 按掩码规则视作地板）→ **无高差/水/岩壁问题**，(a) 排除。（seed 20261214 下该 diorama 盖在略低的原野地形上，锚点整体下移一格为 y=5/6，站立判定与 d 值不变。）
- **直线障碍**：从出生点 (1137.5,838.5) 到锚点的直线 160 采样中 122 点身位被挡，首个挡点 t=0.156 @ (1130.8, 6, 846)（cellBlock=2：镇西侧土坡/地形隆起）；从 #10 失败位 (1128.25,862.25) 出发的直线 9/160 点被挡。即**直线必撞地形/部件，walkTo 的滑移动作绕不过**。
- **流式边界**：锚点 chunk (68,55) 与出生点 chunk (71,52) 的 dx²+dz²=18 > 4²=16 —— 站在出生点时该 chunk 在加载圆盘外（运行时 `getBlock` 对未载入 chunk 返回 0=无地板，`chunk-store.ts:74-82`）；但与 #10 采集时玩家位 (1128.25,862.25)（chunk 70,53）的 dx²+dz²=8 ≤ 16 → **采集时刻在加载盘内**，(c) 流式边界排除（是“走过去就会加载”，不是“永远不可达”）。
- **运行时网格 BFS 可达性**：以 (1128.25,862.25) 为圆心、按运行时 loadRadius=4 chunk 圆盘约束的 BFS（= 运行时 `findPath` 能看到的范围）**54 步可达**。即只要 `harvestPart` 改走 `walkPathTo`，无需分段加载即可到。
- **世界数据路径**：seed 12345 从 (1145.5,853.5) BFS d=80（qa-grass-diagnostic 原始结论，本次 legacy 回归一致）；从出生点全载入区 BFS d=87，路径绕镇西走廊：`(1136,838)→(1126,840)→(1117,843)→(1105,843)→(1096,846)→(1096,858)→(1096,870)→(1096,882)→(1096,884)`。

### 2.2 (1093, 7, 886) — 判定：数据可达；运行时失败 = 直线寻路 (d)

- **归属**：同上 `stage1_guidestone_02` 作者锚点 → (b) 排除。
- **立柱**：y2-5=2/2/2/2，y6=7（石），y7=255（草锚点），y8+ 空气；y=7 `cellPassable=null`（脚下 y6=7 实心、body=false）→ 无高差/水/岩壁 → (a) 排除。
- **直线障碍**：从出生点直线 160 采样仅 5 点被挡，首挡点 t=0.237 @ (1127, 7, 849.9)（cellBlock=0、cellBelow=3：身位被**部件碰撞体**挡住——镇西南栅栏/墙角段；w28 日志“部分被栅栏围住”与此吻合）。薄障碍一挡，walkTo 的“1.5s 无进展即 blocked”（w27-mainline.mjs:154）就把整条路判死。
- **流式边界**：与 2.1 同（d²=8 ≤ 16，采集时刻在加载盘内）→ (c) 排除。
- **运行时网格 BFS**：同圆盘约束下 **55 步可达**。
- **世界数据路径**：legacy 口径 d=81（与 qa-grass-diagnostic 一致）。

### 2.3 旁证：同规则下其它“直线不可达但数据可达”的锚点

`engine/qa/w27-mainline.json`（12-13 旧跑）`strawHarvest.rows` 中，`1136,8,853`（BFS d=9）、`1135,8,855`（d=10）、`1125,7,836`（d=33）同样被 walkTo 判 `unreachable`（blocked distance 9.06/10.99/5.95）；甚至最终成功采到的 `1130,7,838` 在旧跑也一度 `blocked distance 0.95`。**直线 walkTo 的成败取决于接近角度**，与锚点可达性无关——这是 (d) 口径问题的直接实证（A：回执字段）。

### 2.4 假设裁决表

| 假设 | 裁决 | 证据 |
|---|---|---|
| (a) 世界数据不可达（高差/水/岩壁/出界） | **否** | 两锚点 y6/y7 均可站立（cellPassable=null，脚下实心、无流体）；世界 BFS d=80/81 存在完整路径 |
| (b) 生成层（草不在表面/Biomemap range） | **否** | 两锚点是 `stage1_guidestone_02` diorama 作者 marker（source.markers 固定数据，双 seed 完全一致）；且站在表面（脚下 45/7 实心）。野外散生（`chapter-wild.ts` createScatter，源自 GOP BiomeBGPartsAsset 0x475550 系）只作用于未被站点覆盖的 cell（chapter-world.ts `!byCell.has(k)`），本区域 cell 无散生（§3 wildCounts 有量但不在镇周） |
| (c) 流式加载边界 | **否（采集时刻）** | loadRadius=4 chunk（chapter-world.ts:221）；锚点 chunk 与采集位 (1128,862) 的 dx²+dz²=8≤16 在盘内；盘内 BFS 54/55 步可达。注意：chunk 未载入时 `getBlock` 返回 0（chunk-store.ts:74-82）→ 离线诊断预载区域比运行时宽，属口径差异但不构成这两锚点的失败原因 |
| (d) 寻路/碰撞口径 | **是（主因）** | `harvestPart` 仅直线 walkTo×8 落点（w27-mainline.mjs:608-613），不调用已有的 `walkPathTo` 网格 BFS；walkTo 的 blocked 判定（:154，1.5s 无进展）把“直线撞障碍”误报成“unreachable”。两锚点直线 122/160、5/160 采样被地形/部件挡死，但网格路径存在 |

## 3. 自然草/树枝锚点扫描（seed 12345 与 20261214）

> 方法：`createWorldSource` + marker 全量部件 + 野外散生（`chapterMap.wild`）+ 全载入区（x1000-1260 / z760-960）网格 BFS（与 §1 同口径），出生点 `source.spawn=(1137.5,6,838.5)`（双 seed 相同）。已消耗锚点（回执实证）从候选剔除：1143,835 / 1125,836 / 1146,850 / 1147,852 / 1136,853 / 1135,855 / 1098,840 / 1130,838。部件→掉落映射（bgp/index.json drops + mining.ts `DropItemManager.GetBreakBlockDropItemData` 0x405960）：part 2 立体草 hp1 → 405 坚韧的草×1；part 221 木枝 hp6 → 438 粗树枝×1。

### 3.1 世界数据摘要

| 口径 | seed 12345 | seed 20261214 | 备注 |
|---|---|---|---|
| spawn | (1137.5,6,838.5) | 同 | 站点固定，与 seed 无关 |
| 区域体素 slabHash | 201900465 | 556368114 | **地形随 seed 变化**（ScaledTerrain(seed)），但站点 diorama 盖章区不变 |
| site markers（作者锚点） | 3397 个 bgpart（130 草 / 121 木枝） | 同 | 与 seed 无关（diorama 数据） |
| 野外散生（region 内） | 166 cell / 3148 markers（草 45 / 木枝 365） | 162 cell / 3159（草 42 / 木枝 351） | `chapter-wild.ts` createScatter（seed 相关）；**均不在镇周站点覆盖格**，散布于外围原野 |
| BFS 可达区（全载入） | 37202 格 | 37495 格 | 两 seed 网格连通域略有差异（地形 seed 相关） |

### 3.2 Top 锚点（自然、未消耗、按出生点 BFS 距离 d_spawn 升序；euc=到出生点直线距离；wild=野外散生，否则为站点作者锚点）

**seed 12345（主口径，L1 存档 seed）**

| # | 坐标 (x,y,z) | 部件 | d_spawn | euc | d_station | d_w28last | 来源 |
|---|---|---|---|---|---|---|---|
| 草1 | (1095,7,831) | 2 立体草 | 45 | 42.6 | 68 | 60 | wild |
| 草2 | (1094,7,830) | 2 立体草 | 47 | 43.7 | 70 | 62 | wild |
| 草3 | (1088,6,842) | 2 立体草 | 51 | 49.2 | 64 | 56 | wild |
| 草4 | (1134,7,889) | 2 立体草 | 56 | 51.1 | **43** | **29** | wild |
| 草5 | (1095,9,819) | 2 立体草 | 57 | 46.1 | 80 | 72 | wild |
| 枝1 | (1147,7,840) | 221 木枝 | **8** | 10.2 | 11 | 37 | site |
| 枝2 | (1135,8,852) | 221 木枝 | **12** | 14.1 | 11 | 13 | site |
| 枝3 | (1132,7,825) | 221 木枝 | 14 | 13.9 | 37 | 45 | wild |
| 枝4 | (1131,7,824) | 221 木枝 | 16 | 15.2 | 39 | 45 | wild |
| 枝5 | (1140,9,856) | 221 木枝 | 17 | 18.2 | **5** | 14 | site |

**seed 20261214（渲染 QA 固定口径，`?seed=20261214`）**

| # | 坐标 (x,y,z) | 部件 | d_spawn | euc | d_station | d_w28last | 来源 |
|---|---|---|---|---|---|---|---|
| 草1 | (1116,7,848) | 2 立体草 | **27** | 23.3 | 34 | **22** | wild |
| 草2 | (1155,7,856) | 2 立体草 | 32 | 25.5 | **9** | 31 | wild |
| 草3 | (1168,8,843) | 2 立体草 | 32 | 31.4 | 29 | 55 | wild |
| 草4 | (1173,9,840) | 2 立体草 | 34 | 36.1 | 37 | 63 | wild |
| 草5 | (1175,7,823) | 2 立体草 | 49 | 40.9 | 56 | 82 | wild |
| 枝1 | (1147,7,840) | 221 木枝 | **8** | 10.2 | 11 | 37 | site |
| 枝2 | (1135,8,852) | 221 木枝 | **12** | 14.1 | 11 | 13 | site |
| 枝3 | (1140,9,856) | 221 木枝 | 17 | 18.2 | **5** | 14 | site |
| 枝4 | (1119,7,837) | 221 木枝 | 19 | 18.0 | 38 | 30 | wild |
| 枝5 | (1135,8,860) | 221 木枝 | 20 | 22.1 | 13 | **6** | site |

> **最高优先更正项（比上表更近）**：`1136,8,853`（d_station=9）、`1135,8,855`（d_station=10）、`1125,7,836`（d_station=33）在离线诊断的“已消耗”集合里，但回执证明它们**从未被采走**（final2 `strawHarvest.rows` 里三者均 `result:"unreachable"`，仍留在世界里）——它们是网格可达（legacy BFS d=9/10/33）、仅直线走不到的**最近**草锚点；修好 harvestPart 寻路（建议 1）后应优先采这 3 个，其次才是上表 wild 点。（A：`artifacts/qa/20261214-014500-l1-final2/w27-mainline.json` strawHarvest.rows + legacy BFS）

### 3.3 双 seed 结论

- **站点作者锚点与 seed 无关**：两 seed 的 3397 个 bgpart 作者标记（草 130 / 木枝 121）完全一致；legacy 回归两 seed 都复现同一 9 点列表（d=0/1/9/10/16/26/33/80/81）。唯一差别是 (1094,886)/(1093,886) 的**锚点高度**随原野地形走（seed 20261214 为 y=5/6，seed 12345 为 y=6/7，d 值不变）。
- **野外散生随 seed 变**（`chapter-wild.ts` makeStateRandom(seed)）：区域（x1000-1260/z760-960）内 seed 12345 有 166 格 3148 个散生标记（草 45/枝 365），seed 20261214 为 162 格 3159（草 42/枝 351）；Top 表草类候选几乎全是散生点，坐标两 seed 不同。**换 seed 重跑 L1 时草类 Top5 需重扫**；木枝 Top 两 seed 重合度高（站点锚点为主）。
- **供给充裕度**（全载入 BFS 可达计数，含散生）：seed 12345 草 39 / 枝 382；seed 20261214 草 38 / 枝 365。跑 #1→#10 需 405×9、438×4（§4.2）——**供给远大于需求，问题纯在“怎么走到”，不在“有没有”**。
- 体素 slabHash 两 seed 不同（201900465 / 556368114）：原野地形随 seed 生成（`ScaledTerrain(seed)`，chapter-world.ts:148），但站点盖章区（镇、guidestone）内容固定；连通域 37202 / 37495 格，路径走廊（镇西出城 → x≈1096 南下）两 seed 相同。

## 4. 蓝图门禁链与蓝图 34 建材自然获取路径

### 4.1 阶段 1 委托链（数据源 `engine/public/assets/real/tables/quests_all.json`，语义注记含 Ghidra RVA `QuestHandler$$CanComplete 0x677A40`、`$$CanActivate 0x677800`，见 `spec/content-audit.md:142-143`）

`#1 修房 → #2 火把 → #3 空房间 → #5 卧室 → #6 桃柿 → #9 收纳箱 → #10 工作室(蓝图34) → #11 救罗隆多 → #181 奇美拉之羽 → #13 厨房 → #14 香菇料理 → #7 据点Lv2 → #36 波次战 → #15 旅途之门・蓝（蓝门）→ #32 大木锤`

| 委托 | 名称（zh） | prereq | 门槛 | 完成条件 | 报酬 |
|---|---|---|---|---|---|
| #15 | 制作旅途之门！ | [36] | townLv≥2 | craft recipe **12**（旅途之门・蓝 item 1400） | 714×1 |
| #32 | 制作大木锤！ | **[15]** | townLv≥2、**conditionTravelDoor=1（需蓝门已放置）** | craft recipe **27**（大木锤 item 316） | 11×2 |

- **#15→#32 门禁链坐实**：q32.prerequisites=[15,0,0]（quests_all.json）；且 q32.conditionTravelDoor=1——引擎在 `quests.ts/chapters.ts:75,250` 解码该门字段、放置旅门部件时记账（`play.ts:785 travelDoorForPart`→`this.gates`，`travelDoorOpen: this.gates.size>0` play.ts:3583）。即 **#32 双门闩：#15 完成 + 蓝门实体放置**（A 原数据可证）。
- #15 前置链还需要 #7 据点 Lv2（prereq [14]→[13]→[181]→[11]→[10]）与 #36 波次战（prereq [7]）。

### 4.2 蓝图 34（工作室，`BlueprintAsset._key=34, _jlabel=ステージ1_作業部屋, _FileName=stage01_01_workroom`）建材清单

`pipeline/out/data/runtime/quest-blueprints.json` `plans["34"]` 共 52 格：**id 2（土）×48** + 4 个负 id 部件格（编码 = −partKey）：

| 蓝图格 | 对应部件 | 游戏内物品 | 需求（面板/配方） | 自然获取路径（数据证据） |
|---|---|---|---|---|
| id 2 ×48 | 方块 2 土 | item 1001 土 ×48 | 挖矿 | blocks.json：block 2 土 / 3 草原的土，hp 6，`drops:[{item:1001,count:1}]`，mining（BlockParamAsset._Param→ItemNameAsset，`DropItemManager.GetBreakBlockDropItemData` 0x405960 见 mining.ts:75-93）。w28 实测自然采 45+3（A）。“土 42”系任务转述疑为“土(block id 2)”或 part 42 笔误——表值是 **48**；part 42 枯れ木的用途见下行 |
| −80 | part 80 キャンプ | item 1280 柴火 ×1 | recipe **15**（freeCraft=1 便携可做） | recipes.json r15：`438 粗树枝×2 + 701 蓝油×1`。粗树枝→part 221 木枝 drops [438,1]（bgp/index.json）或 **part 42 枯れ木 drops [438,2]**（hp12，一树两枝）；蓝油→怪物 150 史莱姆 `drops:[{item:701,rate:255,min1,max1}]`（monsters.json，全表 1/150/184/258/393/511 掉 701）。w28 曾因史莱姆游走出可达区断供（QA 给予 1，已标注） |
| −210 | part 210 収納箱 | item 1408 收纳箱 ×1 | recipe **49**（stations [3]=石工作台）或 **50**（freeCraft=1） | recipes.json r49/r50：`438×3`；或直接留用 #9 交付后的富余（w28 即复用 #9 的 1 个，A 回执） |
| −147 | part 147 石切台 | item 1347 石工作台 ×1 | 拆除 | bgp/index.json part 147 石切台 hp12 `drops:[[1347,1]]`；w28 实测 8 挥拆除（A）。替代：recipe 136/137/528/529 用 404×8 打制 |
| −206 | part 206 そまつな扉 | item 1404 干草门 ×1 | recipe **51**（freeCraft=1） | recipes.json r51：`405 坚韧的草×3 + 438 粗树枝×1`。草→part 2 立体草 drops [405,1]；枝→part 221/42。**#10 卡点正是本行的 405×3+438×1** |

- 配方站台口径：freeCraft=1 的 15/51/44 支持「便携制作（省略工作台）」；49 需站台 3（石工作台，`stationInReach` 玩家柱体+1.5 格余量、贴部件碰撞体，craft-station.ts:24-46）。#15/#32 的 recipe 12/27 stations [3]（石工作台）。
- 链上粗树枝/草的**需求与回流**（recipes.json + quests_all.json 报酬）：#2 火把 r4 吃 438×1+701×1（报酬 438×1）；#5 床 r44 吃 405×3×2=6（报酬 438×2）；#9 r49 吃 438×3（报酬 438×2）；#10 再吃 405×3+438×1（+柴火 438×2+701×1）。**跑 #1→#10 至少要自然备 405×9、438×4（净）**，与 §3 的锚点供给直接挂钩。

## 5. 失败路径与止损记录

| 尝试 | 现象 | 处置 |
|---|---|---|
| scan2（逐格重建碰撞体） | 每格对 3234 部件调 `createPartCollider`，10 分钟无输出 | 按 §7.2 熔断中断；改 scan3 预计算碰撞体+AABB 预筛+8 格桶索引（语义等价） |
| scan3 | 快（BFS 3.1s/次），但草/枝锚点计数为 0 | 定位为枚举 bug：`createPartCollider` 对无碰撞体部件（立体草等可穿行矮植被）返回 undefined，锚点枚举误用碰撞体列表过滤 → scan4 改为全量 marker 枚举 |
| scan4 | legacy 口径回归通过（d 值与 qa-grass-diagnostic 逐项一致） | 成为本报告数据基础 |

## 6. 原数据对齐检查表（§2.9）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| QuestAsset | `quests_all.json`（解码语义 0x677A40/0x677800，spec/content-audit.md:142） | `prerequisites[]`、`conditionTravelDoor` | q32 `prerequisites=[15,0,0]`、`conditionTravelDoor=1`；q15 `prerequisites=[36,0,0]` | 已证实：#15 完成+蓝门放置开启 #32 | 无 |
| CraftRecipeAsset | `tables/recipes.json` | `materials[][]`、`stations[]`、`freeCraft` | r51 `[[405,3],[438,1]]`；r15 `[[438,2],[701,1]]`；r49 `[[438,3]]` | 已证实：干草门/柴火/收纳箱料单 | 无 |
| BlueprintAsset | `pipeline/out/data/runtime/quest-blueprints.json` plans.34；`gop/BlueprintAsset.json` `_key=34` | cells `[x,y,layer,id,extra]`，负 id=−partKey | 52 格：id2×48、−80、−210、−147、−206 | 已证实：蓝图 34 建材 = 土48+柴火1+收纳箱1+石工作台1+干草门1 | 负 id 编码约定为推断（与 4 件面板需求一一对应），建议后续用 Ghidra 蓝图解析复核 |
| BGParts | `bgp/index.json` | `drops`、`mining`、`hp` | 2→[405,1] hp1；221→[438,1] hp6；42→[438,2] hp12；147→[1347,1] hp12 | 已证实：部件掉落映射 | 无 |
| BlockParam | `tables/blocks.json` | `drops`、`hp`、`mining` | 2/3 土/草原的土 hp6 → 1001×1 | 已证实 | 无 |
| MonsterAsset | `tables/monsters.json` | `drops[].rate` | 150 史莱姆 hp7 → 701 rate 255（必掉） | 已证实：蓝油自然来源 | 无 |
| BiomeBGParts（野外散生） | `gop/BiomeBGPartsAsset.json`（注记 BiomeBGPartsJob.getBiomeBGPartsId 0x475550 / generate 0x472AB0 / GetRandomByBlockAndIndex 0x46C430，chapter-wild.ts:8-10） | `_BGParts/_GroupPlacementRate/_Condition/_BlockConditions` | part2 18 行、part221 69 行（如 `_key=6,_BGParts=2,_Condition=1,_BlockConditions=[3,4,0,0]`） | 已证实：野外可散生草/枝（seed 相关）；镇周站点格不散生 | 镇周 30 格外散生锚点的具体分布只抽样未全列 |
| 世界生成 | `chapter-world.ts:148` ScaledTerrain(seed)、`chapter-layout.ts:66` makeStateRandom(seed) | seed 影响地形/布局 | slabHash 12345=201900465 / 20261214=556368114 | 已证实：原野地形随 seed 变、站点 diorama 不变 | 各 seed 全图可达域差异未穷举 |
| 寻路口径 | `w27-mainline.mjs:579-626` vs `:440-532` | harvestPart 直线 walkTo×8 vs findPath 网格 BFS cap 24000 | 回执 rows 全为 walkTo 形状 `{status:"blocked",distance}` | 已证实：采集不寻路是 #10 失败主因 | 无 |

## 7. 主线程可执行建议（证据分级）

1. **修 harness 采集寻路（推荐，优先做）**：`harvestPart`（w27-mainline.mjs:579-626）在 walkTo 直线失败时改用既有 `walkPathTo`（:509，网格 BFS+逐格走）路由到锚点 8 落点，BFS 失败再按 ~20-32 格分段推进（让 chunk 流式加载后重算）。证据等级 **A（代码行+回执字段）**；预期效果 **B（推断，但有 disc-BFS 54/55 步可达的离线证明支撑）**。注意 findPath 的 24000 格上限对 80 格远路径够用，但若从远位起算建议按分段推进规避。
2. **换锚点（可与 1 并行，零改码收益）**：#10 的 3 草优先采 §3.2「最高优先更正项」的 1136,8,853 / 1135,8,855 / 1125,7,836（仍在世界里、网格 d=9/10/33，只是直线走不到——一旦做了建议 1 即可入列）；若维持直线 walkTo 不改码，则退用 §3.2 Top 表 wild 点（seed 12345 为 1095,831 / 1094,830 / 1088,842，seed 20261214 为 1116,848 / 1155,856 / 1168,843）。粗树枝用 1147,7,840（d=8）/ 1135,8,852（d=12）/ 1140,9,856（d=17）任意其一。证据等级 **A（扫描数据+回执）**；需同步改 `preferred` 列表（w27-mainline.mjs:1487）：剔除真已消耗点（1147,852 / 1146,850 / 1143,835 / 1130,838 / 1098,840），保留未采走的 1136,853 / 1135,855 / 1125,836。
3. **调整 harness 路线（顺路采集）**：#5 出镇采 6 草、#6 西北采桃柿时**顺路把 #10 的 3 草+1 枝采齐**（旧跑 afterStraw 曾走到 (1098,839) 西侧草区，证明出镇走廊可走），回镇一次完成 #9/#10。证据等级 **A−（旧跑回执佐证路线可行）/B（时序推断）**。
4. **不要改引擎可达性**：`qaCellPassable/qaEdgePassable` 与离线诊断逐行同语义、legacy 回归 d 值完全一致，**引擎无“可达性 bug”可修**；唯一口径差是运行时 BFS cap=24000 与流式圆盘（若做 1 的分段推进即可覆盖）。证据等级 **A**。
5. **禁止把 QA 给予混入自然列**：若时间紧，可用 `DQB_Q10_ASSIST=1`（w27-mainline.mjs:63）走已标注 QA 辅助路径出 #10 回执，但按 §2.8 必须单列「QA 辅助」行，不能计入 L1；干净 L1 仍需 1-3 至少一项落地。证据等级 **A（harness 开关）**。

## 8. 未验证项 / 风险

- 本报告全部为 **L0 原数据对照 + L3 离线模拟推演**，未做本轮 L1 实走；§3.2 Top 锚点的运行时可达性按离线同口径推断（已知口径一致性 A，但运行时存档会带 journal 编辑/玩家放置部件——离线扫描不含这些；#1 修墙等编辑可能增减个别路径，量级应小于 2-3 格绕行）。
- 蓝图 cells 负 id=−partKey 的编码约定为推断（4 个负 id 与面板 4 件需求一一对应），未做 Ghidra 侧蓝图解析复核。
- 野外散生（chapter-wild）在镇周 30 格外的具体锚点分布只给了区域计数与样本，未逐点入 Top 表（Top5 均取自站点作者锚点，距离更近、更稳）。
- `stage1_guidestone_02` 站点与镇的相对布局随 seed 的 planChapter 可能整体平移（本区域两 seed 同位，未穷举）；若换 seed 重跑 L1，§3 表需按新 seed 重扫。
