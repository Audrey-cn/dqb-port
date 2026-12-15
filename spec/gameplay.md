# spec/gameplay — 玩法规则规格（房间 / 合成 / 放置破坏 / 背包）

状态：2026-12-12，第三轮（SPEC round 4）。**数据侧事实全部经逐表核实**（见
`contract/data`、`dqb-gameplay-data-facts`）；**算法侧**房间判定主链（§4）、
合成消费路径（§3）、攻击/破坏时序（§2）已反编译，证据在
`pipeline/out/spec/gameplay/*.c`（RVA 见 §7 与各节内联）。其余小项仍标
`[algorithm unread]`/`[unread]`。IL2CPP 代码折叠会把被调函数名字贴错，本文引用的
调用一律按参数形状校验过（同 `spec/terrain.md` §4 的告诫）。

## 1. 通用：表结构与语言

- `pipeline/out/data/gop/*.json` 是 `{bRestoreClass, assetList:[...]}`（不是裸数组）。
- `joined/*.jsonl` 是行数组，`_key` 连接本地化变体；日文在 `_jlabel`，显示名在
  `ItemNameAsset*` 的 `_Name`（**设计标签 ≠ 显示名**，见 contract/data §7.9）。
- 语言枚举 `BOX.Const+Language`：JP0 KR1 TW2 **CH3(简体)** EN4 DE5 FR6 ES7 IT8 PB9 LE10。
- 没有物品堆叠上限字段（`_MaxStack` 不存在于本构建）。

## 2. 放置与破坏（数据已全部核实）

**破坏**
- 权威血量 `BlockParamAsset._HP`；`_HP == 255` 为 **破壊不可能** 哨兵
  （param 行 0 及另 5 行使用它，共 140 个方块的 `_Param` 指向行 0）。
- 每击伤害：`GameConfigAsset` 行 95「素手のブロック攻撃力 = 2」（行 94 = 攻击等级）。
- 攻击间隔/破坏模型（已读）：
  - **行 626 = `BLD_GAMECONFIG_BOX_REMOTE_BREAK_INTERVAL`，单位毫秒**
    （`ContinuousHammerModule$$InitializeParameterFromExcel` 0x492070：
    `value/1000.0f` → 秒），即锤子**远隔破坏**（瞄准后按住）每 **50 ms**
    一次 `DamageToBlock(damageId=10)`（`UpdateRemoteBreakPlayer` 0x492EA0：
    dt 累计 ≥ 周期且准星下有目标才打，周期余量结转；松键清零）。
  - **近战是按挥砍、不是按住连发**：`ComboAttackModule$$Update` 0x3D3F80
    在窗口 `[startComboTime, endComboTime]`（来自 `PlayerComboAsset`）内
    每次触发播一个 action（一次挥砍 = 一次命中事件），连段在窗口外重置；
    伤害落地在 `DamageRuleBase`（每次 action 一次 `DamageToBlockMany`/单块）。
  - → 引擎"一次点击 = 一次命中"对近战成立；锤子远隔破坏是按住每 50 ms
    连续伤害，未实现（Wave 4 战斗补）。
- 掉落链：`_DropItems/_DropCounts`（有则按表）→ `_Item` → 方块 id 本身若是道具 id。
- `_DamageConditionDropItem` / `_LevelConditionDropItem` 是条件掉落，引擎尚未实现
  `[unread]`。

**放置**
- 放置什么取决于 **道具**：`ItemAsset._ItemUse → ItemUseAsset._Block`（方块）
  或 `._BGParts`（家具/工作台）。114/255 方块能解析到道具，且一一对应、无重复。
- 落点门禁：`_PutEnableTop`（法线朝上的面）与 `_PutEnableSide`（其余面）；
  256/256 方块可解析 param，仅方块 18（雪板）两旗皆 0。
  其他门禁 `_PutDependency` / `_PutReaction` 尚未消费 `[unread]`。
- 0 = 空气（不可放），255 = bgPart 占位格（不是 BlockAsset，不可放）。
- 引擎现状：`engine/src/game/edit-rules.ts` 已实现上述 HP/哨兵/两旗/掉落链；
  未实现条件掉落、依赖/反应、距离远程破坏。

## 3. 合成（数据已核实，消费路径已反编译）

- 配方表 `CraftRecipeAsset`：`_Item/_ItemCount` 产物，`_Materials[6]/_MaterialCounts[6]`，
  `_Category`、`_CraftEventType`、`_SortNo`、`_StageLevels[4]`、`_FreeCraft`。
- **章节门禁**：`_StageLevels[0]` 是第一章列，`0` = 可用，`99` = 锁；
  第一章开放 91/736 条配方（引擎按此过滤）。
- **工作台关系不在配方侧**：`CraftStationAsset` 的 `_Recipes` / `_RecipeExs`
  （配方 key 列表）是唯一来源。实测 717/717 被引配方可解析、325 配方多台共享、
  56 配方无台（如配方 136/524 就是造工作台本身）、0 悬空引用。
- **所有 CraftStationAsset 的 `_ItemId` 只映射到 BGParts**，不映射到可放置方块 →
  在 bgParts 模型导出前，严格按工作台门禁会把 station 配方全锁死。引擎因此提供
  「忽略工作台要求（approx.）」开关；这是数据缺口，不是实现偷懒。
- **扣料路径已读**（`UICommon$$CanCraft` 0x712D30、`CraftEvent$$Update`
  0x4201F0、`ItemStorage$$CountItem` 0x5E1520 / `$$SubItem` 0x5E4A60）：
  - **门禁** `CanCraft(recipeId)`：6 个材料槽逐一
    `GetNofHoldItems(快捷栏) + GetNofStoreItems(仓库, includeCabinet=true)`
    ≥ `_MaterialCounts[i]`；**不查工作台**（工作台过滤发生在配方列表构建时
    `UICommon.ms_bUsableStations/ms_bUsableRecipe`，合成执行不再复查）。
  - **扣料顺序**（CraftEvent 状态机第 6 相，动画播完后执行）：对每个材料，
    `HasInfinityTicket` 的活动物品免扣；需扣 = `_MaterialCounts[i] ×
    m_craftCount`；快捷栏够 → `SubItem` 只扣快捷栏；不够 → 快捷栏全扣
    （`SubItem` 遍历 24 个 use-item 格）→ 逐柜 `SubCabinetItem` → 余量
    `SubStoreItem`。**优先级 = 快捷栏 → 柜（Cabinet）→ 仓库（Store）**。
  - **产出**：`_ItemCount × m_craftCount`，逐件 `AddItem`（快捷栏）；满则
    `m_bStore` 置位时 `AddStoreItem`；仍装不下 → 溢出掉落在玩家脚下
    （`DropNewItem`，不会丢失）+ `LogItemFull` 提示。
  - **原子性**：先扣后给、无回滚；执行时不做二次充足性校验（`SubStoreItem`
    的余量返回被丢弃）——若 UI 打开后材料被挪走，会**欠扣但仍然产出**
    （近似即可，不必复刻）。失败形态只有 UI 门禁"材料不足"和产出满
    （掉落+日志）。
  - 合成完成后：`ParameterStorage.OnMakeRecipe`（配方已做标记）、
    `QuestManager.OnCraft`、`AchievementManager.OnCraftRecipe`、
    `Player.GetNewRecipe`（新配方解锁）。
  - 折叠名提示：`CraftEvent$$Update` 里 `WavePhaseStruct$$GetMonster0..5` /
    `CraftRecipeStruct$$get_Material5` 实为 `_Materials[i]` 访问器、
    `UnityAdsIdentifier$$get_UserId` 实为 `GetUseItemEmptySlotNum` 一类泛型
    助手（按参数形状校验）。
- 引擎现状：`recipes.ts` 完成门禁/扣料/产出；材料不足与章节锁定的 UI 状态齐全。

## 4. 房间判定（原版算法已反编译，可实现）

证据 = `pipeline/out/spec/gameplay/rva_*.c`（类 `BOX.TownRoomManager` /
`BOX.TownRoom`，dump.cs TypeDefIndex 1420/1430）。以下 RVA 全部实读。

**结论速览**：种子是**门**（door BGParts），不是玩家或任意空气格；房间是
**2D 足迹**（在门的 Y 高度带判定，室内高度不影响任何规则）；**必须有光源**
才算房间；评分 = 行 162-165 系数加权 + `RoomAsset._Score`。

### 4.1 触发与种子（谁让检测跑起来）

1. 世界改动 → `OnUpdated(AABBI)`（RVA 0x56D060）：把改动 AABB 与
   `ParameterStorage` 里的脏区做并集、夹到 [0,1536]×y×[0,1536]，写回存档。
2. `Update` 驱动状态机 `PHASE_CHECK_UPDATE(0)→DESTROY(1)→CREATE(2)→
   CHECK_ROOM(3)→LINK(4)→REVIEW(5)→RESULT(6)`；每帧推进一步。
3. `CheckCreate`（0x566F70）在**扫描窗**内逐 32×32 `WorldGrid` 遍历 BGParts
   单元：扫描窗 = 脏区 ∪ `GetPlayerAABB`（0x56B070：玩家 ±(widthMax+5) 的
   x/z、y-6..y+7）。`IsDoorParts(partsId)`（0x56C5E0：部件资源 `_Kind`
   （+0x10）== 6 或 10）判门；找到门 → `StartCheckRoom(returnPhase=2, 门坐标,
   doorReverse, ignoreRoom)`，**每帧至多检查一扇门**（先 reverse=false 再
   true），遍历预算 1000 次/帧。
4. `StartCheckRoom`（0x570DC0）：门部件的旋转 `rot = 部件实例字节+0x15 & 3`；
   门宽 `width = BGPartsCellAsset[cellId].SizeX`（cellId = `BGPartsAsset`
   行 +0x64）。方向表（`.ctor` 0x572300 实读）：
   | rot | dir (沿门宽) | perp (法线) |
   |---|---|---|
   | 0 | (1,0) | (0,1) |
   | 1 | (0,-1) | (1,0) |
   | 2 | (-1,0) | (0,-1) |
   | 3 | (0,1) | (-1,0) |
   房间侧 = `doorPos + i·dir + s·perp`，s = −1（doorReverse 时 +1）。
   若任一通道格已落在既有房间内 → 中止并回报该房间（交给 LINK 阶段处理，
   ReturnRoomCheck 语义 `[unverified]`）。

### 4.2 封闭判定 `CheckRoom`（0x5679B0，5 相状态机，m_nRoomPhase）

- **相 0（初始化+种子）**：门框两柱 `IsWall(doorPos − dir)` 与
  `IsWall(doorPos + width·dir)` 必须都是墙；再沿线找第一个通道格
  （i∈[0,width)，s 侧），其列 (x, doorY+0..1, z) 含透明块 → 该格为种子
  （m_nRoomBaseX/Z），清两张 101×101 位表（±50 偏移），`SetRoomCell(种子,
  interior)`，进相 1。
- **相 1（泛洪）**：从队列弹出已标记格，对 **8 邻域**（3×3 去自身）未访问格
  做列分类：y ∈ {doorY, doorY+1} **两块都实心**（wall-like）→ 标墙格（只记
  位、不入队）；**任一块透明** → 标内格并入队。透明集 = {0(空气), 18,
  249-251, 254, 255}（255=bgPart 占位、家具不挡）；**252/253 计为墙**（门/
  窗/贴墙部件格，`IsWall` 0x56CB00 同一谓词）。→ 墙就是"门 Y 带 2 格实心列"，
  窗/贴墙件封房间，家具不封，楼梯无影响。
- **相 2（尺寸/周界/重叠）**：
  1. 内格数（队列长）≥ 行 168 `ROOM_AREA_MIN`(4)。
  2. 内格包围盒 w,d：行 166 `ROOM_WIDTH_MIN` ≤ w,d ≤ 行 167
     `ROOM_WIDTH_MAX`（两个维度都查）。
  3. 门周界（房间侧线 i=−1..width）：每格必须是内格或墙；通道格
     i∈[0,width) 必须是内格（已标记且非墙）。
  4. 与既有房间（≤50 个，跳过 ignoreRoom）逐格 `IsValidCell` 查重叠
     （Y 方向 ±2 内算相交）→ 重叠即败并带 hitRoom。
  5. 展开盒（四边 −1..+2）不得与已下载的 type-1 `BuildingArea` 相交
     （最多查 128 个）。
- **相 3（光源）**：逐内格扫 y ∈ {doorY−1, doorY+1}：块 id ≥ 249 的格取
  BGParts，若部件资源 flag +0x1f ≠ 0（灯）→ 进相 4 = 成功
  `ReturnRoomCheck(true)`。**全屋无灯 → 判定失败。**
- `SetRoomCell`（0x570830）硬限制：|dx|,|dz| ≤ min(50, widthMax)（超出即
  败，不是裁剪）；内格数 > min(200, 行 169 `ROOM_AREA_MAX`=100) 或队列 >
  199 即败；相 1 另有 ~1000 操作预算防卡死。**面积 = 内格计数**（L 形按格
  数算，不是包围盒面积）。

### 4.3 对象计数与评分 `Review`（0x56F930，3 相）

对每个脏/新建房间（先查 `TownManager.IsInTown` 两角定 `m_bTownRoom`，
只影响居住资格，不影响计分）：

1. **扫描**（相 1）：遍历 (sizeX+2)×(sizeZ+2) 的外扩圈，凡 3×3 邻域触到
   足迹的格，扫 y ∈ {doorY−1, doorY, doorY+1}：
   - **内格**（足迹内）：块 id ≥ 249 → `BGPartsAsset._RoomObject`（+0x98）；
     普通块 → BlockAsset 行 +0x64 的 `_RoomObject`（仅 **category 3** 的块
     对象计入，如水 80/温泉 61）。category ∉ {4,5} 且（部件格或 cat 3）→
     进**对象表**（id 去重计数，≤600 项）。部件 id 0xE0/0xE1（男/女看板）
     → 置标志（存房间 +0x50/+0x51，影响命名/奖励）。
     地面子判定（`FUN_1803caba0` 谓词 `[unverified]`）：命中 → 取该块映射
     对象，category ∉ {3,4} 且（块 <249 或 cat 5）→ `floorScore +=
     RoomObjectStruct._Score`（+0x5C）。
   - **外圈格**（足迹外 1 环）：仅 y ∈ {doorY, doorY+1}，仅 wall-like 块
     （同 4.2 透明集取反；252/253 携带部件时按 BGParts 映射）→ category ∉
     {3,5} → `wallScore += _Score`。即**壁面分只来自墙上的块/贴墙件**。
2. **匹配**（`GetRoomId` 静态重载，0x56B390）：对 roomId 2..N（**跳过
   `_Type`(RoomStruct+0x94)==0 的行**）逐个比 `RoomAsset._Objects[10]/
   _Nums[10]`：
   - 具体 id（1..550 或 >600）：在对象表精确找，扣数量（共享扣减）；
   - **聚合伪对象（id 551..600）**：同 `_Category` 且 `_Rank`(+0x64) ≥ 要求
     的任一对象都可充当，跨多个对象凑数（部分转移），不足则升一档 `_Rank`
     重试；仍不满 → 该房型出局。
   - 全部满足者里取 `RoomAsset._Score`(+0x90) **最高**（同分取小 id）；都不
     满足 → 返回 1（空き部屋）。`ConvertConditionToRoomObject`（0x569110）
     把聚合 id 映射到"满足条件且 `_Score` 最低"的具体对象（UI 图标用）。
3. **分数**（相 2）：
   ```
   objTerm = Σ_objects [ _Score×100 + (count−1)×_Score×行163(重复率) ]
   roomScore = 行165(地面率)×floorScore/100
             + 行164(壁率)×wallScore/100
             + 行162(家具率)×(objTerm/100)/100
             + RoomAsset._Score
   ```
   写入 `TownRoom.m_uRoomId`/`m_uRoomScore`。

### 4.4 引擎 stand-in（`room-detector.ts`+`rooms.ts`）与原版的偏差

| # | 引擎现状 | 原版 | 影响 |
|---|---|---|---|
| 1 | 玩家处空气种子、3D 六向泛洪 | **门种子**、2D 八向泛洪（门 Y 带） | 判定入口完全不同 |
| 2 | 有体积/高度上限 | **无高度概念**，足迹 + 门 Y 带 | 高房/地窖误判 |
| 3 | 流体可穿过、家具(255)挡路 | 透明集 {0,18,249-251,254,255}；**252/253 封闭**（门/窗） | 封闭语义错 |
| 4 | 面积 = 包围盒 | **面积 = 内格计数**（min 查计数、max 在 SetRoomCell） | L 形房间误判 |
| 5 | 宽度只查包围盒 | 另有种子 Chebyshev ≤ widthMax 硬限 | 边界案例不同 |
| 6 | 无灯光要求 | **无灯即失败**（相 3） | 大量假阳性 |
| 7 | 匹配只按精确 id+数量 | 聚合 id 551..600 按 (category, rank≥) 凑数；跳过 `_Type==0`；取 `_Score` 最高 | 房型匹配不全 |
| 8 | `_Score` 只做排序 | 行 162-165 全量评分公式 | 评级/城镇成长缺失 |
| 9 | 任意封闭气室即房间 | **必须有门**；重叠检查、BuildingArea 冲突、50 房上限、城镇范围 | 房间语义偏差 |
| 10 | 内格非空气块按 BlockAsset `_RoomObject` 计 | 部件格走 BGParts 映射 + cat 3/4/5 三路规则（壁/地/家具） | 计数全不对 |

### 4.5 可实现规格（normative）

房间 = (门 BGParts, rot, width, reverse) 唯一决定的 2D 足迹。实现顺序：
① 收集脏区+玩家窗内的门（kind 6/10）；② 对每扇门两侧（s=±1）做 4.2 相 0
门框/种子检查；③ 8 向 2D 泛洪（列分类 y=doorY..+1，透明集与 252/253 规则
如上），越界/超面积/超 100 内格即败；④ 相 2 尺寸（行 166-169：宽 1..32 两
维、内格 4..100）+ 门周界 + 与既有房间逐格重叠 + BuildingArea 冲突；⑤ 相 3
灯光（y=doorY±1 内任一部件资源 +0x1f）；⑥ Review 按 4.3 计对象/壁/地分并
按 `GetRoomId` 语义（10 槽、具体/聚合两路、最高 `_Score`、缺省 1）定型，
套用行 162-165 公式得 `m_uRoomScore`。数据前置不变：需求 74/97 经
`BGPartsAsset._RoomObject`，2 个可由方块（水 80、温泉 61）满足，21 个聚合
伪对象现按 category/rank 语义实现即可（不再需要"逐 id 硬编码"）。

## 5. 背包与快捷栏

- 无堆叠上限：一格一种物品、计数不封顶；9 格满后新种类进 overflow 袋
  （仍可计数与合成）。9 格是引擎约定（uGUI 实际格数待 `inventory` 布局确认）。
- 物品分类 `ItemAsset._Category`；放置通过 `ItemUse`；装备/武器见 `ItemWeapon/ItemArmor`
  （Wave 4 战斗会用）。
- 真实 UI 的选中/切换语义（`BOX.BUI.InventoryController`、`ItemIconShifter`）
  `[algorithm unread]`，引擎按 1–9 + 滚轮实现。

## 6. 引擎 stand-in 与原版对照（Wave 3）

| 主题 | 引擎已做 | 与原版偏差 | 影响 |
|---|---|---|---|
| 破坏 | HP=255 哨兵、拳头伤害 2、掉落链 | 无锤子远隔破坏（50ms 连发）；条件掉落未实现 | 手感偏快；特殊掉落缺失 |
| 放置 | ItemUse→Block、两旗门禁、0/255 拒放 | 无依赖/反应；BGParts 放置缺失 | 家具/工作台放不出来 |
| 合成 | 章节列门禁、工作台关系、扣料产出 | 工作台全锁（数据缺口）→ 近似开关 | 面板可用但与原版门禁不同 |
| 房间 | 6 面封闭泛洪 + 面积/体积 + 方块计数 | 入口/封闭/灯光/匹配全不同（§4.4 十项） | 只能识别「空き部屋」类 |
| 背包 | 9 格 + overflow、无上限 | uGUI 格数/选中语义未读 | 交互细节不同 |

## 7. 已读函数索引（RVA）与下一步

**本轮已反编译**（`pipeline/out/spec/gameplay/rva_*.c`，共 21 个函数）：

- 房间判定：`TownRoomManager$$CheckRoom` 0x5679B0、`$$IsWall` 0x56CB00、
  `$$CheckCreate` 0x566F70、`$$StartCheckRoom` 0x570DC0、`$$SetRoomCell`
  0x570830、`$$Review` 0x56F930、`$$GetRoomId`(static) 0x56B390、
  `$$GetRoomObjectId` 0x56BFB0、`$$ConvertConditionToRoomObject` 0x569110、
  `$$OnUpdated` 0x56D060、`$$GetPlayerAABB` 0x56B070、`$$.ctor`（方向表）
  0x572300、`$$IsDoorParts` 0x56C5E0。
- 合成消费：`UICommon$$CanCraft` 0x712D30、`CraftEvent$$Update` 0x4201F0、
  `CraftEvent$$OnUIEvent` 0x41FDB0、`ItemStorage$$CountItem` 0x5E1520、
  `ItemStorage$$SubItem` 0x5E4A60。
- 攻击/破坏：`ContinuousHammerModule$$UpdateRemoteBreakPlayer` 0x492EA0、
  `$$InitializeParameterFromExcel` 0x492070、`ComboAttackModule$$Update`
  0x3D3F80。

**待读（按价值排序）**：

1. `Closet`/`InventoryController` → 真实格数与选中语义（§5；注意
   `ItemStorage` 常量已显示 use-item = **24 格**（`USE_ITEM_COUNT`），
   引擎"9 格"假设需要改 —— 布局与 overflow 语义待读）。
2. `DamageRuleBase$$BlockDamage`（0x3D8880）/`$$DamageToBlock`（0x3DB7A0）
   → 单次命中伤害落地与 HP 归零掉落链的精确形状（§2 现按"每次 action 一
   命中"近似）。
3. `_PutDependency`/`_PutReaction` 与条件掉落（`_DamageConditionDropItem`/
   `_LevelConditionDropItem`，§2 两条 `[unread]`）。
4. 房间 RESULT 链：`ReturnRoomCheck` 的 LINK 语义、`CalcBonus` 0x566B10、
   房间奖励/城镇成长（§4 中标 `[unverified]` 处）。
