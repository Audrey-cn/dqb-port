# 2026-12-13 · 近期修改盲猜审计

> 只读审计（Explore 子代理）；对照 GOP 表、`bgp/index.json`、`stage01_01_town.header.json`、`stations.json`、`recipes.json`、spec/RVA 文档。
> 结论：**大部分 ID/掉落/配方/任务条件有原数据支撑；风险集中在站台归因、#10 证据链、蓝图落点公式/镇界。**

## 1. 最高风险

### P1 · “镇上无匹配站台”归因错误

- 原数据：`stage01_01_town.header.json` 有 `bgPartsId=147`（石切台，local `(23,3,21)`）；`bgp/index.json` part 147 → `item 1347`；`stations.json` 3/83/84 均可用 item 1347。
- 实际：W27 制床位置约 `(1098.6,7,839.4)`，距石切台约 47 格，超出引擎 `hasStation` 的 32 格半径（`play.ts:5741-5746`），因此触发「便携制作」。
- 修正：文档/日志应写「站台存在，但制作点距它 47 格，超出检测半径」；不要写「镇上无匹配站台」。
- 可选复测：回镇到石切台 32 格内重做配方 #44（记录 `stationless=false`）。

### P1 · #10 柴火/干草门也用了站台绕过，未标注

- 流程先拆掉全城唯一 part 147（`w27-mainline.mjs:1124`），随后 `craft(15)`/`craft(51)`（`:1172-1174`）。
- `q10-built-ready.json` 的 `crafted` 含 `[15,1],[51,1]`；拆台后城中无站台实体，只能走便携制作。
- 修正：在回执/验收中为 #15/#51 加 `stationless=true`；或先放回石工作台再制作。

### P1 · #10 证据链不闭合

- `w28-q10-materials.json`：失败（`craft button still disabled ... 柴火`），未到 campfire/door。
- `w28-q10-build.json`：失败（`TimeoutError ... 委托 J`），但 `last.bgpPlaced=7` 证明施工已发生；初始状态已含 soil48/workbench1/campfire1/door1，来自未提交的 `/tmp/.../after-q10.json`。
- `w28-q10-deliver.json`：`ok:true`，但从「已建好」存档起跑。
- 修正：补一份 `ok:true` 的「备料→制作→施工→交付」连续回执，或明确分成「备料（含 QA 给予）」/「施工」/「交付」三份并标注每段起点。

### P1 · 蓝图落点公式/镇界未对齐

- 计划 cells 有原数据（`quest-blueprints.json`：52 格、8×7×2、土48 + 4 件）。
- `quest-blueprint.ts:67` 的 `offset = rotate(-minX - floor(size.x/2), -maxZ - 2, dir)`、偶数宽居中、朝向映射无 RVA/spec 证据；只有 in-game 文本「底边在正前方第二格」。
- `play.ts:3316-3327` 的 `blocked` 允许建到 32×32 镇外；`findPlot` 也显式允许伸出镇外。
- 需反编译原版蓝图预览/施工 + 建筑区域规则；在有结论前，回执必须标「落点公式未验证」。

### P1 · 文档数字与回执不一致

- W28 日志写「树枝 6」「镇内立体草只 2 份」；实际 `w28-q10-materials.json`：`branchHarvest=3`（初始 2 +1）、`strawHarvest2=1`。
- 施工回执是 failure，不能作为「施工成功」证据；只能引用 `last.bgpPlaced=7` 并注明。
- 修正：日志以回执为准；失败回执单列。

## 2. 文档声称 vs 证据

| 严重度 | 位置 | 断言 | 证据状态 | 对齐建议 |
|---|---|---|---|---|
| P1 | `README-WAVE27-WEB.md`、`ACCEPTANCE.md`、`HANDOFF.md` | 镇上无匹配站台 | 与原数据不符 | 改为「站台存在但距离 47 格 > 32 格检测半径」 |
| P1 | `w27-mainline.mjs:1124,1172-1174` | 柴火/干草门普通制作 | 未验证/未标注 | 记录 stationless；或放回石工作台 |
| P1 | `w27-mainline.mjs` ASSIST 逻辑 | 文档称「仅补缺口，不替代施工/交付」 | 代码原本无条件给予 | 已改为 `ASSIST_Q10` 才给予 |
| P1 | `logs/2026-12-13-w28-q10.md` | 把 build failure 当施工证据 | 失败回执 | 只引用 `last.bgpPlaced=7`；补干净回执 |
| P1 | `quest-blueprint.ts:67`、`play.ts:3316` | 居中/镇界/落点 | 推测 | 反编译 RVA + 补 spec |
| P2 | `README-WAVE27-WEB.md:38` | 「152×2 151×5 是镶木/草地面」 | 151=下草、152=立体草，无镶木依据 | 改为「草/装饰物件」 |
| P2 | `w27-mainline.mjs:216` | #6 交付 45s | 脚本超时，非原版值 | 保留为 QA 超时，不写进原版数值 |
| P2 | `HANDOFF.md`/`ACCEPTANCE.md` | 挖 45 土 | 回执只有总持有 48，无逐块 | `harvestBlocks` 记录 mined/坐标 |
| P2 | `w27-mainline.mjs:288` | walkable 含 123（2×2×2 岩） | 推测 | 用 footprint/碰撞派生 |
| P2 | `w27-mainline.mjs` 站位偏移 1.15/1.3/1.6 | QA 启发式 | 未标来源 | 常量集中并注释 |
| P2 | `room-detector.ts:547` | 门扫描 Y ±10 | spec 为 y−6..y+7 | 改 spec 常量并回归 |
| P2 | `room-detector.ts:458,239` | 默认 lamp 249 | 近似 | 严格模式默认 false；QA 壳单列 |
| P2 | `cast.ts:357` | NPC dir 0..3 → 90° | 推测（代码自述 assumed） | 查 prefab/Actor 朝向表 |
| P2 | `plant-banner.mjs` KeyK/teleport | 脚本辅助 | 已区分 `DQB_FULL_ROUTE` | 文档不要把该路径算自然 |
| P2 | 委托面板直接接受 | Web 便利，绕过 NPC | `README-WAVE21-PARITY.md` 已承认 | 与 NPC 对话复测一次 |

## 3. 已核实有原数据支撑

- 委托 #10 `completeArgs=34`；item 405=坚韧的草、701=蓝油、124=桃柿果实、1347=石工作台；recipes 4/15/44/49/51 的产物/材料/站台与 `recipes.json`、`items.json`、`stations.json` 一致。
- 掉落：part 2→405、137→124、147→1347、221→438、97→1297、206→1404、210→1408、80→1280；monster 150→701。
- 形状：part 97 `1×1×2`、dir0 沿 −z；part 147 `2×1×2`；part 2/137 `1×1×1`；part 78 `roomObject=228, isLight=true`。
- 蓝图 #34：52 格，code 2×48、-80/-210/-147/-206 各 1；bbox 8×7×2。
- 房间 row 5：247×2 + 555 灯；row 1 空房间；回执 27 cells/6×6 可由 rooms.json 解释。
- 修墙五格与 `README-WAVE24-QUESTS.md` 原事件坐标一致。

## 4. 需用户拍板的分歧

1. 「便携制作」是否允许用于同档主线验收？若不允许，#5/#10 需回真实石工作台重做。
2. 原版蓝图能否建到据点 32×32 之外？当前引擎允许；是否强制镇内/建筑区？
3. #10 是否必须与匹玲对话接取？当前用委托面板。
4. 是否需要一份干净 `ok:true` 的 #10 备料回执？
5. 蓝图偶数宽居中公式是否要反编译确认？

## 5. 未验证

- 原版蓝图 RVA、镇界规则、偶数宽居中。
- 原版石工作台交互半径（当前只核实引擎 32 格）。
- #5/#9/#10 每次制作时 `#craft-stationless` 的实际勾选状态。
- 「45 土」逐块记录。
