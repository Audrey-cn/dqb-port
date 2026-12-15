# W26 本机原程序的近战与方块命中

一次普通挥击可同时打到怪物、方块和物件。**起手时选敌只调整方向，出手时分别判定角色与地形。** 平地平视的普通剑不会挖脚下，手动下打才会触及下一层。回旋斩也能采集。第一章委托 26 的 `EventScene1` 第 12746、12747 行说明这招可用来收集素材并提示蓄力后松开，12748 执行命令 22 `GET_SKILL`。

本文只记录本机 Windows x64 构建的静态证据。所有地址均为 `GameAssembly.dll` RVA，SHA-256 为 `c76156db3f45a13712da6e9118729579f747ec5873eff90a9b3e0633c588e6cb`。下文的 Y 表示移植版蓄力操作，原程序在这里读取逻辑输入编号。没有据此推断原版的物理键绑定，也未用原版逐帧录像或实机游玩验证。

## 起手、朝向和镜头

1. `DefaultState.Update`（`0x3E7770`）和 `UpdateAttack`（`0x3E3D80`）处理逻辑输入 1。按下时可开始蓄力计时，同帧也会调用 `ComboAttackModule.Update`（`0x3D3F80`）。`Player.GetComboId`（`0x665850`）读当前装备的 `ItemWeapon._Combo`，空手为 0。站立选择普通动作序列，空中另取 `_JumpAction`。
2. `CollisionInternal.Update`（`0x3BECB0`）以脚点上方 0.5 为中心，按角色朝向放置搜索扇形 #25。半径 1、全角 160°、全高 1。经 `CheckAttackableEnemy`（`0x3BBFD0`）筛选异阵营，`OnResultFindAttackableEnemy`（`0x3BE6E0`）取脚点三维距离最小且距离非零的对象。这里没有墙体射线。搜索范围与真正的攻击范围分开。
3. 起手若 `GetAttackableEnemyId`（`0x665700`）非零，按双方坐标差调用 `Player.SetTurn`（`0x66D030`，继承实现 `0x3A8DA0`），时间 0 即转身。正在强制转身时可拒绝。若未选中敌人，调用 `GetTargetBlockInfo(aimType=2)`（`0x666A80`、`0x3BD4E0`），读取 `TargetBlockInfo.isAimed`（+0x1D）。平视且没有锁定正前方时，前格空、上格非空可自动上打。此路径没有向下搜索地板。两条路径随后都调用 `PlayAction`。
4. `DefaultState.UpdateLock`（`0x3E4E60`）在允许朝向调整时读取 `LOOKUP/LOOKDOWN`（8/9）和 `IsKeepUp/IsKeepDown`，写 `Player.m_faceDir`（+0x24C）及正前方锁定标志（+0x279）。`ActionEffectBase.GetLookAtOffsetY`（`0x470420`）把平、上、下换算为 0、+1、−1。当前技能动作通常不加该偏移，659 至 666 仍允许上、下。
5. `DefaultState.UpdateMove`（`0x3E56D0`）在第一人称模式有单独同步相机水平角的分支。第三人称移动可经镜头方向改变角色朝向。普通挥击的几何中心、旋转和高低判定均来自角色和动作，未见按空闲相机俯仰、鼠标指向或准星远处交点直接改动这些量的路径。远程建造、远程敲击另走专用输入。

## 独立执行的两类效果

`ActionEntity.PlayAction`（`0x5461E0`）、`Update`（`0x549A00`）、`UpdateEffect`（`0x549600`）依次处理五个定时槽。普通更新命中条件是 `前次时间 ≤ 效果时间 < 当前时间`，另有强制执行参数。`ActionEffectSelector`（初始化 `0x470640`）按效果类型派发。两个同时间槽均可执行。单个效果使用 `ActionEffect._Params[0]` 指向 Damage 表。

- 类型 13 的 `OtherEffect.OnExecute`（`0x624170`）为玩家近战创建掩码 `0x40000` 的角色碰撞，`DamageManager.AddDamageCollision`（`0x3D7D20`）注册。`DamageCollisionEntity.Update`（`0x3D7260`）在正时间步先扣剩余寿命，过期的该步仍做一次查询。因此 `_CollisionLife=0` 也能命中，40 代表约 0.4 秒。期间沿用激活时的形状。
- 类型 12 的 `BlockDamageEffect.OnExecute`（`0x746B10`）通常当场查询 `0x30000`，把命中格列表交给 `DamageToBlockMany`（`0x3D7FB0` → `0x3DB390`）。它没有读取角色命中数，也不因附近有怪而返回。两类效果若同帧触发，地形可在角色碰撞回调前变化。
- 铲的效果 #21 直接 `GetBreakBlockInfo` 后走单格。其余效果若当前装备槽为 5 且 `Player.m_isChageAction`（原字段拼写，+0x27E）为假，优先取 `ActionEntity.TargetBlockPos`，否则同样取单格。该特例基于当前槽位与蓄力标志。只在背包持有锤不会触发它。
- `Player.GetBreakBlockInfo`（`0x6657C0` → `0x3BD240`）普通近处交互先看有效 AccessTarget 0，否则用 `getFrontBlockPos`（`0x3BF770`）。方向按加 22.5° 后分为八个 45° 区间，斜向还按格内位置选择正交相邻格或对角格。敲击会检查玩家所在格及相对格心的方向。高度从脚点 +0.5 取格，手动上、下偏移一格。平视的目标格为空时只尝试上面一格。

## 形状、单位和逐格相交

这些玩家近战效果均未开启 `_IsScale`。中心为当前角色位置加按水平角旋转后的 `(Offset.x, Offset.y + 0.1, Offset.z)`，再加朝向高度偏移。`CollisionShapeInfo.Initialize`（`0x3CBC30`）的扇形参数为半径、全角度数、全高。球用半径，轴对齐盒使用三个完整边长。以下数值已含额外 0.1 高度，以格为单位，省略横向零偏移。

| 主动作 | 时刻（秒） | 角色效果、形状及中心 | 地形效果、形状及中心 |
| --- | --- | --- | --- |
| 徒手 51 | 0.15 | 26，扇 #29，2.1 / 70° / 0.8，高 0.9 | 17，球 #31，半径 0.3，前 0.7 高 0.6 |
| 普通剑 52、53，初期武器 114、115 | 0.10 | 23，扇 #33，2.1 / 180° / 0.8，高 0.9 | 18，扇 #35，0.65 / 170° / 0.4，前 0.5 高 0.6 |
| 锤 54、斧 56 | 0.20 | 25、24，扇 #37、41，2.1 / 180° / 1.6，高 0.9 | 20、19，球 #39、43，半径 0.3，前 0.7 高 0.6，槽 5 普通挥击改走单格 |
| 铲 70 | 1.73 | 29，扇 #48，1.1 / 80° / 1.2，前 0.4 高 0.7 | 21，单格，Damage 387 |
| 普通剑回旋 43、117 | 0.30 / 0.40 | 13，扇 #45，3 / 360° / 0.8，高 0.6，持续 0.4 秒 | 16，扇 #46，1.2 / 360° / 0.4，高 0.6 |
| 锤斧蓄力 659、660、661 | 0.50 / 0.55 | 530、531、532，盒 #281，3³，前 2 高 1.6，持续 0.4 秒 | 533、534，盒 #346，2³，前 2 高 1.6 |

平视普通剑的角色高度区间为脚点 +0.5 至 +1.3，地形为 +0.4 至 +0.8。球形普通敲击的地形高度为 +0.3 至 +0.9。在整数高度站立时均不接触下层，手动下打的剑形地形区间为 −0.6 至 −0.2。在台阶或空中，按实际脚点与几何区间求交。

**站在格心沿轴向下打时，剑可以打中脚下支撑。** 例取脚点 (0.5, 1, 0.5) 面向 +Z，扇心在 (0.5, 0.6, 1.0)，同时属于脚下及正前方两格的闭区间。下述盒内检测两格都通过。普通块效果调用时 `isExcludeCasterBlock=false`，即便打开，`0x3DB390` 排除的也是脚点所在格，并未向下减一。命中后还要看支撑物硬度。

- **地形扇形。** `WorldCollisionResolver.CollisionAtFan`（`0x7BC600`）按 X、Z、Y 顺序枚举相邻格，忽略 0，1 至 248 用位 `0x10000`，249 至 255 用 `0x20000`。每个候选格按完整单位盒检测。`IntersectFanAABB`（`0x3C2AE0` → `0x3C1090`）检查垂直区间相交和水平点到盒距离，含等号。扇心在盒内可直接命中。其余使用矩形四边上的最近点与扇形测试（`0x3C7C00`），还要看扇形两条边界半径与矩形边的相交。只测格心会漏掉擦边和斜角。
- **球和盒。** `CollisionAtSphere`（`0x7BD950` → `0x39C610` → `0x39C360`）使用三维点到单位盒的最小距离平方 ≤ 半径平方。轴对齐盒（`0x7BBCD0`）将最小和最大端点各自取格，包含双端。`World.ConvertWorldToBlockPos`（`0x7AF590`）先减 X、Z 地图原点，对 Y 额外加 0.0001，再截断为整数。2³ 是边长，坐标落在格心附近时可涉及 3×3×3 格。
- **地形数量。** `CollisionResult.AddHitBlock`（`0x3CAD50`）使用可扩容列表，16 是初始容量。`DamageRuleBase.DamageToBlockMany`（`0x3DB390`）共享 `LargeBgPartsDamageLog`，避免同一大型物件按占地多次受损。实际是否打动还要经过 `DamageToBlockInternal`（`0x3DB060`）与 `BlockDamage`（`0x3D8880`）的材质、工具、保护和掉落判断。

## 角色命中、墙体与受击无敌

- `CharacterCollisionResolver.CollisionAtFan`（`0x3AEE20`）对未列出专用 EID 碰撞体的角色使用直立圆柱。`IntersectPillarFan`（`0x3C7680`）要求高度区间重叠、水平距离 ≤ 扇半径加角色半径、扇朝向与目标中心方向夹角 ≤ 半角。三个比较都包含相等，角度没有按角色半径额外扩张。有 EID 数据时 `0x3B0200` 另查各碰撞球（`0x3C93F0`）。这里没有调用 `IntersectCapsuleFan`。
- `Monster.Initialize`（`0x6053B0`）读取 `MonsterAsset` 高、半径、悬浮高度、模型缩放。`GetHeight`（`0x3A4A40`）与 `NpcBase.GetCollisionRadius`（`0x617300`）均将原值乘模型缩放，再乘对应动态倍率，后者在 `0x3A5700` 初始化为 1。圆柱底部加 `GetFloatingOffset`（`0x3A49F0`）返回的悬浮高度乘缩放。普通 #1 史莱姆的 0.5 高、0.25 半径乘 1.2 后为 0.6 与 0.3，能接触平挥的 0.5 下沿。
- 地狱兀鹫 #90 击落后，`BossHellCondor.BossActionDown.Update`（`0xA32E60`）进入地面状态 2，启动状态 45、时间线 522，解除战斗事件无敌，同时把 +0xF8、+0xFC 的半径和高度倍率改为 0.5。起身和 `Cancel`（`0xA32DB0`）恢复为 1。`SetBossCollisionAndGravity`（`0x8563C0`）仅改碰撞、重力标志，未见此处或倒地状态将 +0x20 清零。`GetFloatingOffset` 也不检测离地状态。所以按普通圆柱计算，倒地时半径为 1.5×2.5×0.5=1.875，高 3×2.5×0.5=3.75，悬浮偏移仍为 0.1×2.5=0.25。若站得低一格，普通剑回旋上沿仅 +1.0，改为靠近后上打可越过该高度差。
- `DamageCollisionEntity.OnCheckCollisionTarget`（`0x3D6AF0`）过滤阵营和本次已记录的实体 ID，`OnCollisionResult`（`0x3D6C20`）排除自己。每个角色碰撞至多记录 8 个不同实体，持续 0.4 秒的同一碰撞不能对同一个敌人每帧重复伤害。不同效果各自建碰撞。
- `OnCollisionResult` 在目标 `IsCheckDamagedRaycast` 启用时，以攻击者身体中点再向其前方平移 0.5 为起点，以目标身体中点为终点，双方均含悬浮偏移。调用 `CollisionTerrain.IntersectSegment`（`0x3CF850`，条件 0，准星模式关闭），遇遮挡跳过。经 `0x3CE4E0`、`0x3D2030`、`0x3D1640` 至 `FindCandidateShape`（`0x3CD2C0`），筛掉空气、无碰撞格及默认条件下的 18 号块，249 以上还需查询 BGParts 形状。怪物读取 +0x339（`0x6059A0`），初始化时仅 #115 变身前龙王禁用。
- `DamageRuleBase.DamageToCharacter`（`0x3DB950`）和 `GetDamagedPriority`（`0x3A4780`）在仅有普通受击无敌时，要求新优先级大于旧值，另有 25 号活塞特例。其他无敌返回 255，直接挡掉。`ResultAttackDamage`（`0x3E0A80`）在优先级 128 时清除本次 `ReceiveDamageInfo.isInvincibleTimer`。`CharacterBase.OnReceiveDamage`（`0x3A6670`）据此决定是否设置计时，普通怪物 0.35 秒、玩家 1.4 秒，分别取 `GameConfig` 87、83。

## 特殊装备与蓄力

- `ChargeAttackModule.StartCharge`（`0x3B8080`）检查是否习得 `acquireAttackSkill` 和动作锁。初始化 `0x3B7990` 从 `GameConfig` 117、118 读 40、120 后除以 100。按下后 0.40 秒开始演出，1.20 秒满。更新 `0x3B8250` 在蓄满、松开且可在地面发动时读 `PlayerCombo._SkillAction`。空手、铲的技能键值为 0。普通剑角色 Damage 14 为 300%，方块 Damage 11 为 100%。普通锤斧走 659，魔神锤 660，最强工具 661，角色 200%，地形 600%。旧的 44、45 号动作不能据名称直接绑定。
- `DefaultState.UpdateHammer`（`0x3E4560`）还有输入编号 27 的 `QuickChargeAction`（`0x3B7D30`）分支。状态类型 31（`StatusAliment` 107）使该快捷分支取技能编号 +5。664 至 666 分别改用前 3 高 2.6、边长 5 和 4 的轴对齐盒。该加法未出现在上述普通长按分支。
- 剑类组合 5、6、7、8、11 的地面普通挥击角色中心比普通剑前移 0.4。王者等的 153 号回旋半径 4，地形半径 1.2，未列 109 号霸体效果。火焰剑 103 号还有 124 号飞弹效果。
- 隼剑 104、105 在 0.10 和 0.34 秒各结算一对效果。角色 373、374 引用 Damage 43、44，各 75%，优先级 128、1，首击不赋受击无敌。地形 18、379 分别前移 0.5、0.7。回旋 107 在 0.30 和 0.50 秒分别以 377、378 命中角色，各 150%，两次各为零持续时间。地形 16、447 也分两次。第二次角色和地形伤害记录均关闭耐久消耗。
- 跳跃另用动作表。拳 66 在 0.16 秒，普通剑 58、锤 59、斧 60 在 0.10 秒。剑跳斩角色用半径 2.4、210°、高 0.8 的扇，中心前 0.4 高 0.5，块仍用 18。铲跳击 71 只有角色效果 29。按 `ItemWeapon` 的组合 0 至 13 去重，得到 41 个普通、跳跃和技能动作，其中 40 个含类型 12，唯一缺少地形槽的是 71。另有坐骑组合 14，未计入此数。

## 复核方法

用 `pipeline/out/types/il2cppdumper/dump.cs` 和 `script.json` 对照字段偏移、虚表槽和方法。把已有 Ghidra 工程复制到独立临时目录，从仓库根目录调用 `analyzeHeadless "$tmp/project" DQB -readOnly -process GameAssembly.dll -noanalysis -scriptPath "$PWD/pipeline/tools/ghidra" -postScript DecompileTo.java "$tmp/c" 0x3D3F80 0x549600 0x624170 0x746B10 0x3D6C20`，替换末尾 RVA 可检查其余入口。确认输出目录的 `_decompile.log` 和函数正文。IL2CPP 多个字段访问器可共享同一地址，需以实际字段偏移和原表交叉判断。

在 `engine/` 可只读复核动作覆盖。表均以 `_key` 关联，不能使用数组下标。

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const table = name => JSON.parse(readFileSync('../pipeline/out/data/gop/' + name + 'Asset.json', 'utf8')).assetList
const byKey = name => new Map(table(name).map(row => [row._key, row]))
const combos = byKey('PlayerCombo'), actions = byKey('Action'), effects = byKey('ActionEffect')
const ids = new Set()
for (const item of table('ItemWeapon')) {
  const c = combos.get(item._Combo)
  for (const id of [...c._Actions, c._JumpAction, c._SkillAction]) if (id) ids.add(id)
}
const missing = [...ids].filter(id => !actions.get(id)._Effects.some(e => effects.get(e)?._Type === 12))
console.log(ids.size, missing)
JS
```

本地输出 `41 [ 71 ]`。以上是本机构建中的数据与分支核对，未覆盖每种特殊 EID 的实时骨骼位置、远程建造交互或所有异常状态。移植版的实际命中、操作与教学进度需另行验收。
