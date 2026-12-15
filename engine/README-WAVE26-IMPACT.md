# W26 怪物受击、击退与退场

核对对象为用户提供的 Windows 构建，包括 `GameAssembly.dll`、`pipeline/out/types/il2cppdumper`、`pipeline/out/data/gop`、原始 Chara 包中的 `TimeArchive.asset` 及工程已导出的角色 GLB。下列地址均为该构建的 RVA。这里记录怪物端，出手时序、玩家攻击体积与音效另见 [原始判定](README-WAVE26-HIT-NATIVE.md) 和 [声音](README-WAVE26-SOUND.md)。

## 接线与纠正

原先 `Cast.damageMonster` 在死亡当帧隐藏模型，战斗目标随后由 `dismissEvent` 立即销毁。非致命伤借用了无敌计时循环播放受伤动作，怪物仍可追人和反击。现在 `Cast` 的受伤、无敌、击退和死亡时序各自推进。

- `damageMonster(m, damage, damageId, critical, from?)` 处理正伤害，只有击杀的那次返回 true。最后一个参数可传火球落点。缺省使用最近一次 `Cast.update` 的玩家位置。第三个参数是 Damage 行号。
- `blockedMonster(m, damageId, from?)` 播放抵挡与零伤数字，保留 HP，不产生击退。抵挡的无敌时间和优先级由 PlaySession 决定。
- `NpcAnimation.once` 在真实动画混合器上从零播放一次，保留最后一帧。硬直结束再切回寻路、待机或攻击。首领剧情冻结仍由事件控制。
- 角色死亡立即失去目标资格，血条关闭，固定地图目标登记死亡键，事件目标不写入死亡键。事件可立即退出战斗列表。独立的 `dying` 集合只推进剩余动作、位移和退场效果，不会再次判伤、给掉落或完成任务。界面冻结战斗时可由 `updateAnimations` 继续播放。卸载区域和销毁 Cast 会还原材质、释放混合器与临时贴图。

## 原件证据

| 原始实现 | 核对与处理 |
| --- | --- |
| `Monster.InitializeParameterFromExcel` 0x605180、`Monster.Initialize` 0x6053B0 | 将 Monster 的 `_RegisterKnockback` 从 +0x7C 写到实体 +0x252，将 `_IsSuperArmor` 从 +0xC8 写入永久霸体位。全 845 行中 193 行带永久霸体。 |
| `CharacterBase.GetHeight` 0x3A4A40、`NpcBase.GetRadius` 0x6174A0、`GetFloatingOffset` 0x3A49F0 | 实体尺寸和浮空均乘 `_ModelScale`。GLB 未预乘这项，多个 ID 还会共用同一份模型。渲染根节点、血条和命中位置按 BODIES 表计算。#1 高 0.6、半径 0.3，#7 浮空 0.72，#90 常态浮空 0.25。 |
| `DamageRuleBase.ResultAttackDamage` 0x3E0A80、`Const.ReceiveDamageInfo..ctor` 0x41A170、`CharacterBase.OnReceiveDamage` 0x3A6670 | +9 控制中断，+10 控制无敌。GameConfig 86 和 87 均为 35，按百分之一秒计。无伤无状态附加时命中反馈改为 41，仍发送中断标志。霸体跳过中断。隼剑 43、45 的优先级 128 跳过无敌赋值，44、46 的第二段浮字加高 0.5 格。 |
| `DamageRuleBase.Knockback` 0x3DD1D0、`NpcBase.GetRegisterKnockback` 0x6174B0、`CharacterBase.SetVelocity` 0x3A8EA0 | 正伤、非霸体才产生推力。水平初速为 `max(0, Damage._Params[2] - Monster._RegisterKnockback) / 10`，方向由攻击源指向目标。非霸体中只有 452、494 的抗力非零，分别为 50、255。 |
| `MoveResolver.UpdateVelocity` 0x610E00 | 水平速度先扣 `20 * dt`，再乘 dt 移动。速度平方减本步衰减量的平方小于等于 0.010000001 时归零。60 Hz 平地普通剑推开约 0.46944 格。 |
| `PlayHitReaction` 0x3DF160、`DamagePopup` 0x3DAC30、`UIManager.DamagePop` 0x71BBF0、`UIDamagePop.SetParameter` 0x78D2D0 | 命中点选目标朝攻击源一侧，水平偏移不超目标半径，垂直参考较矮角色半高。数字在 0 到 999 间显示，不改变伤害结算。GameConfig 140 的 2500 用于 25 格显示范围。 |
| `EnemyStateDead.Setup` 0x429C40、`Start` 0x429D80、`DitherFadeOutClip.ClipStart` 0x3FF640 | 退场时间独立于动作文件长度。类型 17 以起止差调用 SetHideFlag，类型 1 触发角色特效。音效使用同一时间轴上的类型 13。 |

## 模型和时间轴

同步清单包含 79 个怪物 GLB，其中 74 个有 `cbbm_dmg`，77 个有 `cbbm_ded`。m032_e001 与 m503_e001_seated 都没有这两个普通战斗片段，三只魔人手部模型只有死亡片段。逐行关联 `tables/monsters.json` 得到 223 行、68 份模型，所有 223 行均有可播放的死亡片段，222 行有受伤片段。#445 对应手部，原表带永久霸体。另检查 10 条首领数据及特殊僵尸行的非空动作引用。

`src/render/monster-death.ts` 按 `deathTimeline` 取原始轨道。41 条轨道中 39 条有淡出，合计 44 个角色 VFX 触发点。每行分别记录淡出起止帧、触发帧、特效 ID、局部 xyz 和 xy 缩放。读取方法与 `scripts/audit-combat-sounds.mjs` 中 `TimeArchive.asset` 相同，按 `m_Key` 对应 TimelineList，筛选 `m_Type` 为 17 和 1，秒数乘 30 取整，局部参数取 `m_shorts[0..2]` 和 `[6..7]`。这些触发点的局部旋转均为零，Z 缩放等于 X 缩放。

- #1 的 `cbbm_dmg` 长 2/3 秒，普通中断计时为 0.35 秒。死亡片段长 2 秒，轨道 163 第 40 帧触发 VFX 500，第 40 到 44 帧淡出。
- #80 使用 491，第 50、145 帧分别触发 664、663，第 168 到 178 帧淡出。#120 沿用事件轨道 610 的帧号。
- 151 和 549 未定义淡出，取死亡片段长度与最末触发时间中的较晚值。没有可用片段或轨道时保底 0.35 秒。部分轨道的 `m_Time` 短于最后一个触发点，不能直接当作回收时刻。

## 验证

在 engine 目录执行以下命令。

```sh
npm run check
npm run test -- monster-impact monster-motion cast-snap battle boss combat melee fire-sword
```

本次 9 文件 90 项通过，包含新增的 19 项。全表检查读取本机 GOP，逐个比较 845 行的永久霸体、浮空与击退抗力，并核对 33 条已接入 Damage 的普通及会心反应。GLB 检查读取实际动画通道及输入访问器时长。缺少本地原表或同步清单时，对应源数据检查会跳过。另覆盖连续击中、血条、正常及提前卸载、死亡过滤、材质隔离、楼梯、墙、未加载边界、无支撑地面和火球方向。

用 Edge 159.0.4402.55 无档独立页，从 5196 导入工程渲染器、Cast、原表和两只实际 #1。768×432 下分别使用 WebGPU 和强制 WebGL2，记录 26 个状态样本，无页面或控制台错误。直接触发普通受伤、抵挡、双击及会心击杀，检查未命中者材质始终不变、命中者约 0.1 秒后还原、42 帧见抖动淡出、44 帧后模型消失以及残余特效释放。此项只验角色和渲染器，不覆盖玩家按键、全部关卡或移动设备。

## 边界

- 原 Unity 粒子系统、UI 数字图集与抖动着色器未随角色 GLB 导出。使用深度测试的动态画布精灵、克隆材质的短暂亮色及 Three 的 alphaHash 重现反馈。亮色持续 95 毫秒，命中图案 0.2 秒，数字 0.66 秒，消散 0.48 秒。这些绘制参数、近地抬高与双击文字左右错开均为网页适配值。首领独特粒子、镜头震动和最终事件演员的完整演出仍待还原。
- 霸体只覆盖 Monster 的永久位。临时动作和状态霸体，速度屏蔽位、动态碰撞倍率以及特殊防御反弹尚未完整接入。首领飞行沿用战斗逻辑的 2 格覆盖。
- 击退沿用 MonsterMotion 地面查询，再将每步限制到 0.06 格，检查圆柱、实体、脚下支撑及区块已加载状态。禁止被推上一整格、跌落悬崖或进入未加载区域。这是连续地图的安全策略。高低落差、怪物互相挤压与原版全物理解算仍有差异。
