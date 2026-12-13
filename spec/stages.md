# spec/stages — 章节/存档/开局（chapter / stage / save-flow）

状态：2026-12-12，W7-PREP 第一轮反编译。证据 = `pipeline/out/spec/stages/rva_*.c`
（21 个函数）+ `pipeline/out/data/{joined,gop}` 表 + `dump.cs` 字段位。
约定同 `spec/gameplay.md`：结论给 RVA/字段引用，推断标 `[unverified]`，
IL2CPP 折叠名按参数形状校验（如 `WavePhaseStruct$$GetMonster*` 实为
`CraftRecipeStruct` 材料访问器）。

**一句话总览**：章节 = StageAsset 行 1..4（4 章）+ 5（自由建造）；每章一份
独立存档（`bdata_chapter{章}_{槽}.bbs` = 加密 ZIP，内含 `data_h/i/p/w*` 七个
二进制块），跨章持久的只有 SystemSaveData（tips/成就/やりこみ/设置）；
章节推进 = `StageClearEvent` 状态机（送行 → 旗标 → 系统存档 → 结算屏 →
TitleSequence）。

## 1. 章节/关卡结构

### 1.1 StageAsset 行定义（`StageStruct`，dump.cs 276738；joined/stage.jsonl 7 行）

| 字段 | 位 | 含义（实读/数据） |
|---|---|---|
| `_SelfId` | +0x50 | 0=调试 1..4=四章 5=自由建造 6=diorama 编辑器 |
| `_HP/_Strength/_Defence` | +0x60/62/63 | 玩家初始数值（全章 50/5/2；0/6 调试行 35） |
| `_BiomeMap` | +0x68 | biomap 文件名（'stage1'..'stage5'） |
| `_StartDiorama` | +0x54 | 开场 diorama（仅章 1 = 7「チュートリアル」） |
| `_Town` | +0x70 | 拠点 diorama id：38/201/401/600(章4真)/601/801 |
| `_WaveDiorama/_WaveCenter` | +0x80/0x90 | 波次战 diorama/中心（章 4：601；自由：834） |
| `_StageStartEvent` | +0xA0 | 开场演出行（StageStartEventAsset 1..3=章1 切镜） |
| `_StageResult` | +0xB4 | 结算行（StageResultAsset：文本 + `_Recipes[8]` 解锁配方） |
| `_Items[10]/_ItemNums[10]` | +0xC0/0xD0 | 初始物品（如章 1：355×1） |
| `_PopLevels[5]/_BossXs/_BossZs/_FatalEnemys` | +0xD8.. | 刷怪等级、boss 格坐标 |

顺序无意义（GOP 键值表）；`_StageStartEvent/_StageResult` 等是行 id 外键。

### 1.2 章 = 阶段；启动映射（`BOX.DQB1.GameManager$$NewGame` 0xB73E30）

`GameManager`（dump.cs 310177）常量：`STAGE_ID 1..4=四章 5=FREE_CRAFT`；
`STARTUP_ID 0..4=各章 5=LOAD 7=STAGE1_START 11+=调试`。NewGame(startupId,
stageId) 的 switch 把 startupId 映射到 `m_uStageId(+0x12)`：
0/7/8/15→1，1/10/16→2，2/9/17→3，3/18/19→4，4/11→5（且
`Const.SetMaxBlockHeight(1)` 自由建造更高），12→参数指定。然后
`BiomeMap.SetSeed(PTimer.GetNowTicksU32())` —— **世界生成种子 = 启动时刻**，
`World.Generate(stageId)` 进入 STATE_WORLD_GENERATE。跨章不是"续关"而是
**整世界重开**（新存档文件 + 新种子）。

### 1.3 章节推进触发（`StageClearEvent$$Update` 0x45D300，16 相状态机）

触发自任务链终点（旅行之门场景，`StageClearEvent.Start(x,y,z)` 0x45CEF0）：

1. seq0/1：YesNo 确认框（TextAsset 0x5a）。
2. seq2-8：停门 SE、清怪、相机对准旅行门 → 按章找送行 NPC
   （章1/4=0x2713=10003，章2=0x271e，章3=0x272b）与送行场景 id
   （章1/4=0x30a2=12450，章2=0x746，章3=0x97）→ NPC 走向门
   （`UpdateNpcMove`）→ `EventScenePlayer.StartEventScene` 播送行对白。
3. seq9-0xd：VFX(150)+SE(287)、隐玩家、淡出、特效。
4. seq0xe：**持久化步**：读 `m_save.stageId(+0xEA)/difficulty(+0xF9)`；
   `IsStageClear` → 记录"首次通关"（+0xA4）；`ParameterStorage$$OnStageClear`
   （0x62AD40）置旗；やりこみ旗标 pre/cur 互拷（见 §4.4）；
   `OnAcquireFreeCraftRecipeStageResult`（按 StageResultAsset._Recipes 解锁）。
5. seq0xf/0x10：`UISystemSaveManager.RequestSave()`（**先落系统存档**）→
   `UIAgentStageResult` 结算屏。
6. seq0x12：`SequenceManager.SetNextSequence(TitleSequence,
   SequenceParameter(1, stageId, isFirstClear))` —— **经标题序列转场到下一章**
   （下一章由标题/章节菜单以 STARTUP_ID_STAGE{n} 进入）。

`SaveDataManager` 的 `m_chapter/m_section/m_paragraph`（+0x54/58/5C）只参与
**存档文件命名与分组**（每章 5 槽+auto），不是运行时进度三元组 `[unverified:
setters 未逐个追]`。

### 1.4 任务/内容的章节门禁

- `QuestManager$$Setup`（0x67F1C0）：遍历 QuestAsset，`row._Stage(+0x54) ==
  stageId` 才 `QuestHandler.Initialize` → **每章任务集 = `_Stage` 列过滤**
  （数据：章1=44 章2=38 章3=43 章4=21 调试=4；quest.jsonl）。
- diorama→章节/区域映射（表字段实读）：
  - `DioramaAsset._Stage`(0..5) + `._LevelArea`(0..17) + `._Biome`（多为 0）；
    拠点/教程 diorama 有 `Fixed` 世界坐标（如 7=教程 (75,0,52)、38=章1 拠点
    (70,0,52)），其余 (-1,0,-1) 按 biome 随机落点（同 terrain.md §2）。
  - `LevelAreaAsset`（20 行）：`Color.rgba` = biomap 调色板色
    （= terrain.md 的 level-area id↔PNG 色恢复依据），`_FreeCraftCreateStage`
    （0..4）与 `_StageLevelAreas[6]`（按 stage 0..5 索引 → StageLevelAreaAsset
    id；0=该章不用此区域）。
  - `StageLevelAreaAsset`（51 行）：`_Resources/_BiomeCave/_Weather/
    _MonsterPop/_Name/_Area/Map{x,y}` —— 同一 LevelArea 在不同章的资源/
    天气/刷怪/地图坐标配置。`_Area`(0..4) 语义 `[unverified]`（疑为区域分组）。
  - biomap 高字节 = level-area id（terrain.md §1）→ 用 `Color.rgba` 反查
    LevelAreaAsset 行 → `_StageLevelAreas[stageId]` 取本章配置。
  - `DioramaContentsStage1..4Asset`：diorama 内容事件行（`_DioramaContents`
    外键，如 10000=教程、10090=章1 拠点）。

## 2. 存档格式（最高价值节）

### 2.1 容器（`SaveDataManager$$saveGameData` 0x80D880 / `loadGameData` 0x809910）

保存流程：`DataStorageManager.Save`（live→m_save 同步：玩家状态、13 个
TownNpc 状态、`GrowupSimulator.Save`、`FluidSimulator.Save`，`ParameterStorage$$Save`
0x62C0C0）→ `TownRoomManager.Save`（房间脏区回写）→ 临时目录逐文件
`BinaryWriter` 写块 → `ZipFile.CreateFromDirectory` 打包 → **`encryptFile`
加密**输出；加载为 `decryptFile` → `ZipFile.Open` → 逐条目
`readOverrideBinary<T>`（类型化迁移读取器）。任一步失败 `m_nError(+0x80)=10`。

ZIP 条目（StringLiteral 1-based 映射 ScriptString[N-1]，Il2CppLabel.java
`index=1`）：

| 条目 | 内容（读取器类型） | 目标字段 |
|---|---|---|
| `data_h` | 清单：4×header 字符 + 版本 + (名字,大小) 表 | `readHeaderData` 校验 |
| `data_p` | `ParameterStorage.SaveData` | ParameterStorage.m_save(+0x18) |
| `data_i` | `ItemStorage.SaveData` | ItemStorage.m_save(+0x10) |
| `data_w` | `World.SaveData` 标量（网格映射/尺寸） | SaveDataManager.m_worldSaveData(+0x48) |
| `data_w2` | `ushort[]` m_physicalGrid | 同上 +0x10 |
| `data_w3` | `SerializeArray<byte>[]` m_blockMemory | 同上 +0x28 |
| `data_w4` | `SerializeArray<byte>[]` m_fluidBlockMemory | 同上 +0x30 |
| `data_w5` | `PartsGridData[]` m_partsGridData | 同上 +0x38 |

（`SerializeArray<T>` 只是 `[SerializeField] T[]` 包装，dump.cs 111250；
中间打包名 `arc`、目录 `tmp_save2`；`data_h` 里的大小表 + nameHashMap
是完整性/内容哈希辅助，移植可略。）

### 2.2 版本与命名（`GetDataVersion` 0x8050E0、`.cctor` 0x807F90）

- 版本打包 = `major<<16 | minor<<8 | debug`；`GAME_DATA_VERSION =
  SYSTEM_DATA_VERSION = SCREENSHOT_VERSION = 0x10000`（v1.0.0）。
  `readOverrideBinary<T>` 按类型做字段级迁移（迁移分支体未逐一读
  `[unverified]`；移植只需自带 schema 版本号）。
- 文件名（`getSaveDataFilename` 0x809340 + .cctor 字面量）：
  - 手动存档：`bdata_chapter{章:D}_{槽:D}.bbs`（`GAME_CHAPTER_SAVE_DATA_NAME_FORMAT`）
  - 自动存档：`bdata_auto_{章:D}_{情形:D}.bbs`（情形 = `UISaveMenu.SAVE_SITUATION` 枚举，9=手动点）
  - 系统：`bsys.bbs`；本地系统：`bloc.bbs`；截图 `bscreenshot_*`；
    调试：`json` 后缀（`BOXGAME{槽}.json`、`BOXGAME_ITEM{槽}.json`、
    `BOXGAME_WORLD_{章}_{槽}.json`、`BOXSYSTEM*.json` —— 调试版明文 JSON！
    对逆向友好，字段名即 ParameterStorage.SaveData 结构）。
  - 存档槽：`GetSaveSlotData`（0x805730）每章 **5 手动槽 + 1 auto 槽**
    （auto 按情形 0..8 找最新）；`SaveDataSlotMax=8`（调试）。

### 2.3 保存内容（`ParameterStorage.SaveData`，dump.cs 65020）

**游戏存档（每章一份，NewGame 重置）**：

- 世界编辑（§2.4）、biomap 编辑 `biomeMapInfoTable`、`diorama/dioramaContentsDelayEvent`、
  `blueprint[20]`（NewGame 按 `BlueprintAsset._Stage0..5` 布尔列播种 ≤20 条）、
  `cabinet/leadBall/travelGate(travelGateArea)/lifeGimmick/breath/signBoard/
  othersSignBoard`（GimmickData 各组）。
- 任务：`quest[]`（每任务 `QuestData`：id、`sequence`、`markerIndex`、
  `param[8]`，§4）；`town`（`uScore/uLowScore/uTownLevel/uFlagLevel` +
  净化格）；`townNpc[]`（13 个）、`townRoom[]`（房间持久化）、
  `privateRoom[]`、`statusAliment[]`、`growupInfo[]`、`floodDatas[]`、
  `yoshi`。
- 玩家：position/deadPosition/rotY、elapsedDays、maxHp/hp、maxSatiety/
  satiety、strength、vitality（**来自 StageAsset 行**，NewGame 0x629F10
  写入）、stageId(+0xEA)、difficulty(+0xF9)、playerState、deadCount、
  blockBreakCount、monsterKillCount[]、craftCount、daytime、weather、
  shoulderTownNpcId、freeCraftNpcPopDay。
- 历史/图鉴（章内）：`itemGetHistory[]`、`acquireDropItem[]`、
  `makeRecipeHistory[]`、`acquireRecipeHistory[]`、
  `isUiDisplayedRecipeHistory[]/isUiDisplayedItemHistory[]`、
  `defeatFatalEnemy[]`、`acquireAttackSkill/acquireUseHammer`、
  `isEntitlementRecipeHistory[]`（NewGame 按 `_Category==9` 播种）。
- **全局旗标 `m_gameFlag`（32 字节 = 256 bit）** + `townRoomUpdate*`（房间
  脏区）。

**系统存档（跨章持久，`SystemSaveData` dump.cs 65099）**：name、
`m_systemFlag[32]`、发瞳肤色/性别、相机与音量/按键 `keyConfig[]`、
`tipsHistory[]`（tips 已读，§3）、`makeRoomRecipeHistory[]`（跨章"做过"）、
`acquireFreeCraftRecipe[]`（自由建造配方解锁）、`achievementWork[]`、
lang、`purchasedDLCContent[]`、terms/privacy 版本。本地系统（`bloc`）=
窗口/指针模式等机器相关项。

**ItemStorage.SaveData**（+0x10，dump.cs 59xxx 常量）：use-item 24 格
（`USE_ITEM_COUNT`）+ 装备 6 槽 + store 600 + cabinet 32×36 + item/equip
stand + latest 历史 41 —— 即 `MAX_STORE_ITEM_COUNT=1816` 的连续存储。

### 2.4 世界编辑：**按物理网格（32×32 chunk）存**，不是按区域

`World.SaveData`（dump.cs 95474）：`m_physicalGrid`（ushort[]，逻辑网格
槽→物理存储索引，65535=空）、`m_usePhysicalGridCount/m_useVirtualGridCount`、
`m_sizeX/m_sizeZ`、`m_blockMemory[]`/`m_fluidBlockMemory[]`
（`SerializeArray<byte>` 每物理格 32×32 列原始字节）、`m_partsGridData[]`
（`PartsGridData`：PartsUnit[] + 每格索引表，dump.cs 66356）。
虚拟网格 = 在线工作集（`World.m_pVirtualGrids`），卸载/保存时落物理格。
→ **答案：per-chunk（32×32），块+流体+部件三种并列**；biomap 编辑另存
（`biomeMapInfoTable`）。流式卸载的驱逐策略 `[unverified]`。

### 2.5 移植：可跳过 vs 必须对齐

**可跳过**：ZIP+加密容器（换 JSON）、`data_h` 大小表/nameHashMap、
`readOverrideBinary` 二进制布局（自定 schema+版本号即可）、截图、云
上传/下载名、调试 JSON 命名、`m_section/m_paragraph`。
**必须镜像**（语义级）：
1. **双层存档**：每章独立进度（5 槽+auto）+ 跨章系统层（tipsHistory、
   makeRoomRecipeHistory、acquireFreeCraftRecipe、achievementWork、
   yarikomi-pre 旗标、设置/头像）。
2. 每章重置语义（NewGame）：game flags、town（分→0 级→1）、townNpc、
   townRoom、玩家数值（StageAsset 行）、blueprint 播种、daytime/weather
   归零、difficulty 保留自系统选择。
3. 世界编辑 **按 chunk** 三张表（block/fluid/parts），或等价的可重放
   日志（引擎现用稀疏日志可行，但要补流体与网格尺寸语义）。
4. `QuestData.param[8]`/`sequence`/`markerIndex`、game-flag 位空间、
   OnStageClear 的 per-stage×per-difficulty 旗标位（表值在
   PrivateImplementationDetails 常量块，需从数据或运行时抄
   `[unverified 具体位号]`）。

## 3. 教学/开局（onboarding）

- **Tips 系统**（真正的教程 UI）：`TipsAsset` 92 行（`_Priority/_Delay/
  _Time/_IsReplay/_IsStop` + 手柄/键鼠/触屏三套 `_Path*`图与 `_Text*/_Title*`
  文本 id）。`TipsController`（0x6B83A0 `Open`、0x6B7E80 `IsPlayedTips`）
  由游戏事件按需触发（如装备锤子时 tips 0x52/0x53，见 gameplay.md §2）；
  **已读状态 = `SystemSaveData.tipsHistory[tipsId]`（跨章持久，≤0x67=103 项）**
  （`ParameterStorage$$IsTips` 0x629B80）。
- `TutorialAsset` 仅 1 行参数（非教程列表）：`_HP=15`（低血提醒阈值）、
  `_Satiety=10000`、`_MoveDistance=20`、引导线偏移/箭头样式 —— 上下文
  提示参数，消费点 `[unverified]`。
- **章 1 开局链**：`StageStartEvent`（`_StageStartEvent=1`；切镜参数在
  StageStartEventAsset 1..3「メルキド編カット１..３」：`CameraLookAtBlockPos/
  CameraMove/LookAtCameraAngle/_MonsterPop`）→ 任务链由
  `QuestManager` 激活：q1→q2→q3→q5→q6（`_ConditionQuests` 链）→q7
  （依赖 q14）；q2 起 `_ConditionTownLv=1`。任务激活即播 `_BeginScene`
  （章 1 11000+ 段，EventScene1Asset 2432 行命令脚本：`_Command/_Args/
  _Text`）。教程 diorama 7 固定在 (75,0,52)（DioramaAsset.Fixed）。
- 实现章 1 开局最少需要的旗标：quest sequence（§4.1）、`param[7]`、
  tipsHistory、game-flag 若干（具体位表 `[unverified]`）。

## 4. 旗标/条件系统

### 4.1 任务状态机（`QuestHandler$$Update` 0x67C420 + `GetEventScene` 0x6783B0）

`QuestData.sequence`（+0x12）：0=未激活 →`CheckActivate`(0x678020)→ 1
（播 `_BeginScene`）→ 2（`_ProgressScene`，边玩边 `UpdateConditionItem`
累计）→`CanComplete`→ 3（播 `_CompleteScene`、发奖励）；**3 可回退 2**
（条件可失效，如房间被拆）。`GetEventScene` 按 sequence 取
`_BeginScene(+0xA4)/_ProgressScene(+0xB0)/_CompleteScene(+0xC0)`，场景 =
`EventScene{章}Asset` 行 id（章 1：11000-17030，章 2：100-4615，章 3：
220-3795，章 4：160-4182）。

### 4.2 激活门禁（`CanActivate` 0x677800）

对 `_IsManualStart`（+0x6C）为真者永不自动激活。条件全满足才激活：
1. `_ConditionItems[2]`：`ParameterStorage.IsItemGet`（**图鉴"得到过"**，
   非背包计数）。
2. `_ConditionQuests[3]`：`QuestManager.IsQuestCompleted`。
3. `_ConditionTownLv`（+0x6D）：`TownManager.GetTownLevel() >=`。
4. `_ConditionTravelDoor`（+0x70）≠0：要求 `QuestData.param[7] != 0`
   （`START_CONDITION_INDEX=7`，由 `QuestHandler.OnPutTravelDoor` 置位 ——
   "放过旅行门"闩锁）。

### 4.3 完成条件（`CanComplete` 0x677A40：按 `_QuestType` switch，type-1）

`_CompleteArgs[3]` 的语义随 type 变（表内 type 分布：6=30 个最多）：

| type | 条件（case 0..0xd 实读） |
|---|---|
| 1 | `param[i]!=0` 对每个非 0 的 CompleteArg[i]（3 个布尔闩） |
| 2 | `param[0] >= CompleteArg0`（计数） |
| 3 | CompleteArg[i]=任务 id，全部已完成 |
| 4/5 | `param[1]!=0` |
| 6/8 | `param[0]!=0` |
| 7 | CompleteArg=房间 id 全部 `TownRoomManager.HasRoom`；全 0=任意房≥1 |
| 9 | CompleteArg=dioramaContentsId，`DioramaContentsManager.IsAchievementByDioramaId` |
| 10 | CompleteArg0=城镇 NPC id，`TownNpcManager.IsRescued` |
| 11 | `GetTownLevel() >= CompleteArg0` |
| 12 | `StageManager.Notify(0x2a)` 回值 ≥ CompleteArg0（计数器查询，语义 `[unverified]`） |
| 13 | `ParameterStorage.IsMadeRecipe(CompleteArg0)` |
| 14 | NPC `IsLayDownInSickRoom`（param[0] 闩观察过） |
| 其他 | 直接 true |

### 4.4 全局旗标

- **`m_gameFlag[32]`**：`GetSaveFlag(id)/SetSaveFlag(id,bool)`（0x6286A0/
  0x62CF70）按 bit 存取（id-1 定位）；`OnStageClear` 的 per-stage 表（章
  1..4 → flag id，PrivateImplementationDetails 常量块）落 game 或
  system 空间：id 1..256 → game flag；id 10001..10256 → `m_systemFlag`
  同 bit 位。per-difficulty（0/1/2）另有一张 4 项表逐难度置位；
  `m_systemFlag[0] |= 0x10` = "通过任一章"。
- **やりこみ（yarikomi）旗标**：每章 5 个（`GetYarikomiFlagId(stage,no)`
  0x628B10 = 表基址+no，stage 1..4）。通关时（StageClearEvent seq 0xe）
  把 cur 写入 pre 空间（`GetPreYarikomiFlagId`），下一章 `NewGame` 再把
  pre 拷回 —— **跨章延续的完成主义进度桥**。
- quests 的 `_BeginScene/_ProgressScene/_CompleteScene` 本身不落旗标，
  旗标由场景脚本命令（EventScene*Asset `_Command`）与上表事件写入；
  场景命令集语义 `[unverified]`（`_Command` 枚举未读）。

## 5. 引擎 gap 清单（engine/src/game/{stages,quests,play,save}.ts）

| # | 现状 | 原版 | 动作 |
|---|---|---|---|
| 1 | `stageIdForLevel()` 文件名规则（自注释承认 stand-in） | `DioramaAsset._Stage/_LevelArea` + `LevelAreaAsset._StageLevelAreas[stage]` + biomap 色表 join；`_StartDiorama/_Town` 定位 | 换成表 join；play.ts 126 行的取 stage 处随之改 |
| 2 | StageTable 只有 hp/str/def/startItems | 另有 `_BiomeMap/_Town/_StartDiorama/_StageStartEvent/_StageResult/_PopLevels/_BossXs/Zs/_Wave*` | 表结构补齐（开场演出/结算解锁需要） |
| 3 | 无章节推进 | StageClearEvent 16 相（送行→OnStageClear→系统存档→结算屏→TitleSequence） | 最小版：结算屏+置旗+转下一章 |
| 4 | quests：5 相字符串（locked/available/active/ready/completed）、talk-to-complete stand-in | sequence 0..3（可回退）+ `param[8]` + markerIndex + 14 型 CanComplete + 三段场景 | 按 §4.1/4.3 重做条件引擎；场景可先文本化 |
| 5 | `prerequisitesMet` 只查 `_ConditionQuests` | 另有 `_ConditionItems`(IsItemGet)、`_ConditionTownLv`、`_ConditionTravelDoor`(param[7])、`_IsManualStart` | 补 4 门禁 |
| 6 | save v3：单 localStorage 键 `dqb.save.v3:<world>` | 每章 5 槽+auto（`bdata_chapter{c}_{s}`）+ 系统存档双层 | 增加 chapter 分组与 system 层 |
| 7 | save 无 stageId/difficulty/daytime/town/flags/tips | 全有（§2.3） | 字段补齐：stageId、difficulty、town{score,level}、m_gameFlag、tipsHistory、yarikomi |
| 8 | edits = 稀疏 [x,y,z,id] 日志（重放式，可行） | per-chunk 32×32 块+流体+PartsGridData | 保留日志方案，补流体编辑与 parts 的网格语义（save v3 已有 parts[]） |
| 9 | crafted: [recipe,count] | `makeRecipeHistory`(game) + `SystemSaveData.makeRoomRecipeHistory`(跨章) + acquireRecipeHistory + StageResult._Recipes 解锁 | 拆两层历史；结算解锁入表 |
| 10 | 无蓝图/城镇/奖励 | blueprint 播种（_Stage0..5 列）、TownLevelAsset._NextScoreOfStages、StageResultAsset | 章节成长链（可后置到 Wave 8） |

## 6. 开放问题（按价值）

1. OnStageClear 旗标表的 4 组具体 id（PrivateImplementationDetails 常量
   块）—— 可从调试 JSON 存档或运行时抄 `[unverified]`。
2. `readOverrideBinary<T>` 的字段级二进制布局与迁移分支（移植用 JSON
   可不读；若要读真存档必须读）。
3. `EventScene*Asset._Command` 命令集枚举（剧情脚本执行器）。
4. `StageManager.Notify` 通知码表（type 12 任务的 0x2a 计数语义）。
5. `StageLevelAreaAsset._Area` 与 WorldMap 显示的精确关系。
6. `m_section/m_paragraph` 的写入点；`itemGetHistory` 跨章是否另有拷贝
   （当前证据看随游戏存档走）。
