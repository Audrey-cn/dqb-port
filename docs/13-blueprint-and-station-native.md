# 13 · 蓝图与工作台的原程序对齐（RVA 证据）

> 构建：本机 `GameAssembly.dll`（SHA-256 `c76156db…`）。以下 RVA 只对应此构建。
> 目的：替换 W27/W28 中关于「蓝图落点」「站台半径」「便携制作」的猜测。

## 1. 蓝图范围与外框

### `BlueprintGimmick.CalcRangeAABB` RVA `0x7539a0`

读取 `BlueprintResource.GetSizeX/Y/Z`，调用：

`Utility.CenteringOffsetBlock(dir, x, z, sizeX, sizeZ, outX, outZ)` RVA `0x7a93b0`

原文公式（`iVar1 = (sizeX - 1) / 2`）：

| dir | outX | outZ |
|---:|---|---|
| 0 | `x - iVar1` | `(z - sizeZ) + 1` |
| 1 | `x` | `z - iVar1` |
| 2 | `x + 1 + (iVar1 - sizeX)` | `z` |
| 3 | `(x - sizeZ) + 1` | `z + 1 + (iVar1 - sizeX)` |

之后按 dir 交换 X/Z 尺寸（dir 1/3 用 sizeZ 作 X 轴）。**当前引擎 `previewBlueprint` 的 `-minX - floor(size.x/2)` 与 `-maxZ - 2` 不是这个公式**，属于未验证近似。

### `BlueprintGimmick.CanPutGimmick` RVA `0x753b40`

`PutResult`（`dump.cs`）：

| 值 | 含义 | 触发点 |
|---:|---|---|
| 0 | OK | — |
| 1 | OBSTACLE | 初始/无管理器分支 |
| 2 | EXIST_BLUEPRINT | `GimmickManager.IsExistBlueprintGimmick` |
| 3 | CONTENTS | `PhysicsManager.IsExistObstacle` / 相交 |
| 4 | HEIGHT | 海格 `World.IsSeaCell`、Y<0、四角高度检查 |
| 5 | EXIST_OTHER_AREA | 仅当 `GameManager.m_uStageId == 5`（`STAGE_ID_FREE_CRAFT`）时查 `BuildingAreaManager.CheckOthersArea` |
| 6 | SAME_EXIST | `ParameterStorage.IsExistSameBlueprint` |

结论：

- 原版会检查**海格/高度/障碍/重复蓝图**。
- 「本区/他区」检查是条件性的：`GameManager +0x12 = m_uStageId`，`STAGE_ID_FREE_CRAFT = 5`（`dump.cs` TypeDefIndex 4613）。即只在自由建造/知晓岛阶段查他区；故事章节 1–4 不走该分支，**不能据此断言「蓝图只能建在据点 32×32 内」**。
- 当前引擎 `blocked` 只查已加载/保护区/空格，缺少海格、高度、四角支撑与重复蓝图检查。

## 2. 工作台

### `CraftStationGimmick.OnCollision` RVA `0x3d6470`

- 事件类型 4（使用键）时调用 `CanUse`；成功后 `EventManager.StartCraftEvent(stationId, x, y, z)`。
- 事件类型 2 打开动作窗口。
- `CanUse` RVA `0x3d5e20`：可用的条件包含“非某状态（`+0x11 != 5`）”。

### `CraftStationGimmick.GetCollisionShape` RVA `0x3d5ec0`

- 从 `BGPartsAsset` 的 `_CollisionShape` 取形状；无 1 号形状时按线段/胶囊构造碰撞。
- **`CollisionShapeAsset.json` 已导出**，part-shapes.ts `define(107, [2,0.75,2,0,0,0], [145,147,…])` 即站台形状；`createPartCollider` 已按原生 `BlockRotateAABB` 0x7A9160 生成盒。
- 因此**原版工作台是碰撞/交互触发**，不是 32 格半径。

### `UICommon.GetStationFromRecipe` RVA `0x714da0`

- 遍历 `CraftStationAsset`，按 `StationRecipeInfo` 的 recipeId 匹配，并查 `ParameterStorage.IsAcquireRecipe`。

结论：

- 引擎 `play.ts` 的 `hasStation` 32 格半径是 **Web 近似**；「便携制作」在原版没有对应。
- 要对齐：按站台 part 的 footprint/碰撞范围判定玩家在旁，并走正常交互；不能再用 32 格。

## 3. 对现有实现的修正项

| 项 | 现状 | 应对齐 |
|---|---|---|
| 蓝图居中公式 | `quest-blueprint.ts` | **已改**：`centeringOffsetBlock` 按 0x7a93b0 实现，cursor = 玩家前 2 格；`quest-blueprint.test.ts` 5 项（含真实 #34 四方向 commit/find） |
| 蓝图校验 | 仅空格/保护区/已加载 | **已加** 最低高度、四角地面、海面格、重复设计图；建筑区仅在自由建造（`m_uStageId==5`）适用，故事章节不查 |
| 站台判定 | `hasStation` 32 格 | **已改**：`craft-station.ts` 用站台 part footprint + 玩家圆柱；32 格已移除。`CollisionShapeAsset` 107 已导出（2×0.75×2），用精确盒 + 1.5m 交互裕量（近似） |
| stationless | QA 便捷开关 | mainline 不使用；`DQB_ALLOW_STATIONLESS=1` 才允许，回执标注 |
| #5 床 | 47 格外制作 → stationless | 回 part 147 32→真实碰撞范围内重做 |
| #10 #15/#51 | 拆台后 stationless | 先制作再拆台，或放回工作台 |
| #10 接取 | 委托面板 | 与匹玲对话 |
| #10 证据链 | build failure + deliver ok | 干净 ok:true 连续回执 |

## 4. 未验证

- ~~`GameManager +0x12 == 5` 的准确语义~~ **已证实**：`+0x12 = m_uStageId`，`5 = STAGE_ID_FREE_CRAFT`（`pipeline/out/types/il2cppdumper/dump.cs` TypeDefIndex 4613）；故事章节不查他区。
- `BlueprintPreviewObject.Create`（0x849160）的预览位置来源；目前只证实 `CalcRangeAABB` 用于 `CanPutGimmick`。
- 站台 `_CollisionShape` 已导出（107 = 2×0.75×2）；引擎 `stationInReach` 使用精确盒 + 1.5m 交互裕量（原版动作探针的近似）。
- 原版建筑区 `BuildingAreaManager` 的启用/类型 1 规则。
