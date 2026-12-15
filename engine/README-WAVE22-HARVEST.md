# W22 采集、残留与支撑

依据用户本机提供的 GameAssembly.dll、IL2CPP 类型和 GOP 表。下列地址均为 RVA。原始游戏文件只读。应用层的手感、存档与拾取时机仍需分别验证。

## 砍树和采矿

`DamageRuleBase.RemoveBGPartsInternal` (0x3E05C0) 在非撤销分支按 BGParts 键选择替换物，`WorldGridAccessor.ExchangeBGParts` (0x7BFAC0) 复用旧锚点和朝向。树桩有独立耐久和第二次掉落。

| 原 BGParts | HP | 第一次掉落 | 残留 BGParts | 再破坏掉落 |
|---|---:|---|---|---|
| 29、31 | 24、36 | 1043 ×3、×4 | 30 | 1227 ×1 |
| 34 | 24 | 1073 ×2 | 35 | 1232 ×1 |
| 38、40 | 24 | 1074 ×2 | 39 | 1236 ×1 |

这五种树与三个树桩都要求破坏等级 40，弱点属性为 2。大木锤 316 和石斧 326 等级 50，单击威力 3，命中弱点翻倍。树要 4 或 6 击，树桩 HP 为 6，再打 1 击即可。空手等级 20、柏木棍 310 等级 30、园艺铲 395 等级 15，均无法砍倒这些树。幼树 28、33、37 和樱树 249 未进入树桩分支。普通方块经 `RemoveBlockInternal` (0x3E08A0) 清空。矿脉 62 至 70 各产 1 个对应物品，67 要求等级 70，70 要求 120，其余要求 50，均无石头残留。

## 放置与连带破坏

`World.CanAddDetailInternal` (0x7ADBA0) 和 `CanAddPartsDetail` (0x7AE450) 按旋转后的逻辑占格检查支撑。条件取自 BlockParam 的 `_PutDependency`，支撑能力取自邻居的 `_PutEnableTop` 和 `_PutEnableSide`。

- 0 检查占地外的上下或侧面支撑。顶部的雪 18 不算支撑，本次被覆盖的物件也不算。
- 1 和 2 要求整个底面有支撑，3 和 4 要求背面有完整墙体。朝向 0、1、2、3 依次检查 −Z、−X、+Z、+X。
- 5 还允许放在桌面，BGParts 的 `_SubModelType` 为 2。6 跳过通用支撑检查。
- `World.CanMountBlockParts` (0x7AEE10) 对有碰撞的放置物允许覆盖雪或可覆盖的物件。原表有 21 个 `_IsOverwrite` 标记。城镇保护 189 至 192 来自 `TownManager.IsTownBGParts` (0x55EA20)。无碰撞的新物件不能覆盖已有非空格。
- `DamageRuleBase.BreakBlock` (0x3D93C0) 检查被移除物的顶面和锚点四周。上方依赖 1 或 5、侧面依赖 3 且朝向吻合的物件按锚点去重，直接连带移除。没有递归坍塌，也没有第二道硬度判定。偏移和朝向表来自构造器 0x3E1470。

## 拾取仍有差异

原作 `GetBreakBlockDropItemData` (0x405960) 依次考虑生长阶段、攻击类型、等级条件、普通掉落。`DropBreakBlock` (0x403480) 对同一物品少于 10 个逐个生成，达到 10 个时堆叠。初始上抛速度为 12，水平速度按玩家到目标的方向乘 6，再随机旋转 ±90°。对应配置号为 145 和 114。

`DropItemEntity.SetupItemObject` (0x402B70) 普通单件和堆叠的半径分别为 0.25 和 0.5。物品 1460 另有数量 25 的分支。`CollisionInternal.Update` (0x3BECB0) 在普通角色移动时按速度比例乘 1.25 并夹至 0.5 到 1.25，静止时通常不发起拾取检测。检测中心高于脚底 1.5 倍角色半径。玩家半径为 0.25 (0x666550)。`CollisionAtSphere` (0x401CE0) 与 `IntersectSphereSphere` (0x3C9B70) 比较球心距离和半径之和。`OnResultDropItemCollision` (0x3BDF60) 普通分支先入包再移除地面物品。

本次保留 Web 版的即时入包，以免改变教学和任务的计数时机。地面抛物、移动拾取、生长模拟和特殊剧情拾取分支尚未移植。

## 岛屿地标中的物件

原先导出的 `dioramas.json` 注释误把章节当作生态区。实际 `BiomeMap.GetDioramaId` (0x6552E0) 对照 DioramaStruct+0x54 的 `_Stage` 与 BiomeMap+0x10 的 `m_nStage`。`MakeDiorama` (0x6582A0) 还检查 `_LevelArea`、`_ErodeLevel` 和已占用区域。`stage02_01_imitation01` 的三个地标 866、867、868 均仅属第五章。新岛按现有 `stages_all` 的原表 ID 分章。没有 `journey.islandStamps` 标记的旧档继续使用原有地形及空标记，避免破坏既有建筑或使角色陷入地面。

`BlockGrid.GetBlockMaxHeight` (0x74B550) 返回最高有效格的 Y 加一。`DioramaBlockJob.generate` (0x47B810) 对地标范围内的地层整体升降，保留底岩，地表场景仅跳过列首的空气，249 至 255 在覆盖时留空。`DioramaPartsJob.generate` (0x47C5E0) 取 `DioramaDataUnityResource.GetBGPartsNum/GetBGParts` (0x576580、0x5765B0)，这两个地址也被头文件的 NPC 方法共用。经 `ConvertPosition` (0x3F8690) 变换锚点和朝向，再由 `World.CanAddParts` (0x7AE9B0) 排除海域和非空占格。Web 版另对压缩地图做支撑和出生点检查，避免物件悬空或卡住玩家。

现有 41 行均为地表、非洞穴场景，只有 897 的方向固定为 2。五岛在比例 16 时分别使用 1、0、11、4、25 个地标，添加 33、0、3、56、157 个有效物件。第二章在这份小型地标子集中没有记录。原作完整地标分布、外围高差过渡、随机方位、机关容量和地标以外的生态散布仍未在此处还原。

## 回归

在 engine 下运行 `npm run check` 和 `npm run test -- tests/harvest.test.ts tests/hardness.test.ts tests/edit-rules.test.ts tests/island-stamps.test.ts`。覆盖 65536 个候选键、495 条 BlockParam、378 条 BGParts、五种树桩转换、九种矿脉、五岛五档比例的实际区块和旧包兼容。旧包测试在内存中移除新增字段并重新解析，不修改玩家存档。
