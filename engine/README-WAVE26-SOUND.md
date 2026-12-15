# W26　近战音效与主角动作

## 已核实的本机数据

本轮从用户提供的 Windows 构建、Chara 包的 `TimeArchive.asset`、`pipeline/out/data/gop/*Asset.json`、发布目录的 `audio/cue_map.json` 和两套主角模型取证。下列 RVA 相对该构建的 GameAssembly，其他构建需重新核对。

| 路径 | 原始证据 | 移植层处理 |
| --- | --- | --- |
| 挥击 | `PlayerCombo._Actions/_SkillAction/_JumpAction → Action._Timeline → TimelineList._File`。Chara 用 `m_Key` 连接时间轴，`m_Name` 与文件名交叉校验。`SEClip.ClipStart`（0x69B6E0）在类型 13 的片段起点，用 `m_Id` 调 `PlaySE` | 动作开始调用 `CombatSounds.timeline(timelineId)`。击空、采集、打怪走同一轨，命中时另行结算。每个时间点按 30 Hz 的整数帧保存 |
| 受击 | `DamageRuleBase.NormalDamage`（0x3DD330）读 Damage 的 +0x6C 和 +0x78，区分普通及会心。 `ResultAttackDamage`（0x3E0A80）在实际伤害为 0 且无状态时改取反应 41。`PlayHitReaction`（0x3DF160）读 `HitReaction._SE`（+0x60） | 碰撞结算后调用 `hit(damageId, damage, deadMonsterId, critical)`。第一个参数是 Damage 表号。仍存活时第三个参数为 0。方块走自身材质音 |
| 击败 | `EnemyStateDead.Setup`（0x429C40）一般读取 `Monster._DeadTimeline`（+0x148），`Start`（0x429D80）启动轨道 | 在致命一击时启动，怪物实体即刻离场不会抹掉后续音效。没有声音片段的轨道保持静默 |
| 最终形态 | `Dragonlord2DeadEvent.Update`（0x437690）状态 2 在淡变完成后让事件角色播放 0x262，即 610。Monster 120 的表值 151 为空轨 | 目前没有完整的同名事件演出，故在最终形态致命一击时启动 610。原事件状态 1 的长音 481 和状态 3 经过 7 秒的 477 尚未接入 |

`src/audio/combat-sounds.ts` 用游戏更新的秒数累加时间，暂停时无需推进。一个模拟步内相同音效只请求一次，避免多目标叠加削波。不同音效保持独立。取消动作时 `cancelAttack()` 仅移除待播的挥击音，换区和销毁时 `clear()` 丢弃全部待播事件。已经送达声音系统的请求受原有解码、静音及并发上限约束。原生空间声源、强制死亡和假死分支尚未完整移植，零伤害时的异常状态取 Damage 表的 `_StatusAliment`，不能还原目标实际抵抗后的所有分支。

进入游戏且声音已解锁后，`SoundSystem.prepareMovement` 优先预热脚步等移动音，再预热近战 SE 14、15、17、18、19、142、295、41、233、181、182、220。12 个 Opus 合计 105,233 字节，含此前已预热的 14。仍使用原有双路并发和缓存。短挥击及命中音的解码若超过 120 毫秒，保留缓冲但跳过本次播放，避免上一击叠到下一击。击败和法术音效（例如 173、175）不受这一门限影响。测试以模拟音频时钟分别覆盖 121 毫秒迟到、119 毫秒复用及未解锁时不请求音频的路径。

## 时间轴、动作和音效

帧号从 0 开始。按 `AnimationKindAsset._Path` 找到原控制器，再按其引用的 AnimationClip 取长度，避免同名动作误配。以下人形近战动作的原控制器均为 30 fps、速度 1、非循环，除 761 的第二段外都在 0 帧触发。

| 时间轴 | 动作编号和片段 | 源长度（帧） | 音效及触发帧 |
| --- | --- | ---: | --- |
| 17、677 | 12　`cbbm_atk1` | 30 | `se_slash` 2 |
| 18、678 | 13　`cbbm_atk2` | 35 | `se_slash` 4 |
| 19、27 | 15　`cbbm_pick1` | 14 | `se_blow` 0 |
| 21、683 | 21　`cbbm_jatk` | 13 | `se_slash` 3 |
| 22、28 | 22　`cbbm_jpick` | 25 | `se_blow` 3 |
| 25、29 | 26　`cbbm_sht_carve2` | 47 | 25 为 `se_charge_atk`，29 为 `se_charge_atk2`，均 10 |
| 26 | 47　`cbbm_shovel` | 86 | `se_shovel` 0 |
| 57 | 27　`cbnm_atk1` | 32 | `se_slash` 3 |
| 58 | 28　`cbnm_jatk` | 13 | `se_slash` 2 |
| 761 | 165　`cbbm_dokkan_1`，第 10 帧切 167　`cbbm_dokkan_2` | 9、45 | `se_quake_S` 15 |

18、678 的片段轨道写明结束在 30 帧，源片段保留完整的 35 帧。761 第一段 `m_IsPlayEndTimeline=1`。时间轴自身 `m_Time` 在 17、18、677、678 为 31 帧，57 为 33 帧，761 为 30 帧，其余上表各项为 10 帧。多数 `m_EndTime` 只登记触发点，不能据此截短源片段。音效表还保留坐骑用的 745、746、747 三轨，并未单独接入坐骑玩法。

普通受击例如 Damage 1、2、3、4、6 分别指向 `se_slash_hit_S`、`se_slash_hit_L`、`se_blow_hit_L`、`se_blow_hit_S`、`se_slash_hit_S`。1、2、3、6 会心改播 `se_kaishin`，4 会心仍用原声。无状态的零伤害改播 `se_hit_invincible`。

| 目标编号 | 击败时间轴 | 片段帧 |
| --- | --- | --- |
| 1–4 | 163 | 0 史莱姆，40 消失 |
| 71、72 | 373 | 18 巨魔，74 消失 |
| 80 | 491 | 9 石像，145 首领消失 |
| 90 | 514 | 0 巨鸟，85 首领消失 |
| 100、101 | 549 | 空轨 |
| 102 | 531 | 0 熔岩，190 首领消失 |
| 103–105 | 551 或 574 | 0 下沉，后面无首领消失音 |
| 115 | 151 | 空轨 |
| 120 | 610 | 0 `se_transf_dead`，87 `se_transf_fs` |

## 可复核步骤与结果

在 `engine/` 执行。普通检查依赖本地 GOP 导出和发布音频，`--native` 再从原始 Chara 读 705 条时间轴，`--decode` 使用项目虚拟环境中自带的 FFmpeg 解码两种编码。仅在原表或原包变更后才需要显式指定 `--native --write` 重建 `src/audio/combat-data.ts`，命令不会改写公共资源。

```sh
node scripts/audit-combat-sounds.mjs
node scripts/audit-combat-sounds.mjs --native --decode
npm run test -- tests/combat-sounds.test.ts tests/grip.test.ts tests/model-layout.test.ts tests/equipment.test.ts
npm run test -- tests/audio-system.test.ts tests/combat-sounds.test.ts tests/audio-mix.test.ts tests/impact-audio.test.ts tests/scene-audio.test.ts
npm run check
```

- 本机读取 Monster 845 行（含占位）对应 40 条死亡轨，其中 151、463、549 为空轨。Damage 334 行中 247 行有普通或会心受击音，87 行无此映射。合并玩家 19 轨及最终事件 610 后为 60 轨，92 个声音触发点。75 个 cue 在 Opus 和 AAC 各有一份，150 个文件均可解码且 PCM 非全零，无需新增音频。
- 首轮动作、模型和装备相关 4 个测试文件共 27 项通过，音频 5 个测试文件共 48 项通过，两组都含 9 项战斗音效用例。类型检查通过。声音测试记录的是请求到达音频接口的模拟时刻，未测量扬声器输出延迟，也未逐场攻略每个首领。
- 在仓库根用 `.venv/bin/python -I -B pipeline/art/export_player.py` 补导 13、26、165、167，沿用 `scripts/sync-ladders.mjs` 合成三条攀梯片段。本轮仅替换两个发布模型及其清单元数据。发布清单 3253 项，每套 127 节点、35 蒙皮关节、28 动作。c001 和 c002 分别为 2,256,004 和 2,290,932 字节，各增加 156,576 字节，无 GLB 压缩副本。与增量前备份逐字节核对网格贴图数据、绑定矩阵和旧 24 个同名动作的时间与值，并核对名称、通道目标、采样方式和节点结构。数组顺序有变化，动作按名称寻址。
- 握持回放按男女各 147,584 个样本检查，其中 115,668 个混合样本。掌心到握点最大 0.04861 格，到握柄表面采样点最大 0.07546 格。在双手铲与两段蓄力锤互切的四种合成半权重过渡中，掌心投影沿铲柄移动，使腕骨到该投影的距离达到 0.14107–0.14164 格。对此四种过渡分别锁定采样距离，其他腕骨样本保持原 0.14 格上限。所有样本仍执行原有掌心距离、网格接触位置和投影位于柄段内的检查。

## 火焰剑与蓄力补充

- `ChargeAttackModule.Initialize`（0x3B7A10）读 GameConfig 117、118 并除以 100，得到 0.4、1.2 秒，另预取 VFX 32、33。`Update`（0x3B8250）在两个门限各触发一次 SE 179、180，即 `se_charge`、`se_charge_ok`。分别接 `charge('start')`、`charge('ready')`。`ResetCharge`（0x3B7F50）只停止循环特效，取消无额外声音。
- Action 103 从起招即执行 ActionEffect 109。`SuperArmorEffect.OnExecute`（0x6A8C60）将参数 100 乘 0.01，经 `SetActionSuperArmor`（0x3A8050）置 1 秒霸体。未见额外启动音。0.4 秒时 Effect 124 生成 ActionObject 444，对应 Event 1096、1097 的 VFX 511 与 SE 128（`se_mera1`）。对象在途时使用 VFX 512。Event 1100 生成对象 445 时，1102、1103 触发 VFX 513 与 SE 129（`se_mera2`）。两次分别调用 `fireball(444)`、`fireball(445)`。实际命中的 Event 1104 走 `hit(373, ...)`，对应 HitReaction 44 与 SE 173（`se_debuff_fire`），与爆炸声分开。
- 上述五个 SE 中，128、179、180 位于时间轴和受击表之外。加上这三条后共核实 78 个 cue。另对其对应的 6 个音频文件以及 129、173 的 4 个文件做了两种编码全量解码复核。增补后 `combat-sounds`、`audio-system`、`model-layout` 三套合跑 29 项通过。
- 从 Map 包 bd3e6c28 的 `mgc_fire_b01s/bullet_fire` 和 `mgc_fire_t01s/hit_anm_fire` 追到两张原始 RGBA 图。256² 的 `anm_fire_03as` 与 512² 的 `anm_fire_02as` 都按 4×4 取帧，主粒子寿命 0.52 秒，使用源 Alpha 加法混合，关闭深度写入。分别注册为 `vfx:fire_orb`、`vfx:fire_hit`。追加两项后清单为 3255 项，两个 PNG 共 198,133 字节，开发服务器实测响应与本机源图字节一致，压缩清单解压后与 JSON 一致。尚未还原全部原生粒子和发射闪光。
