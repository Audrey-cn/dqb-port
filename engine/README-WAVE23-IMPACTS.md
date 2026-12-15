# W23 方块和物件的命中、破坏、放置与拾取音效

## 取证范围

对照本地 `GameAssembly.dll` 的 IL2CPP 函数及 `pipeline/out/data/gop`，按表的 `_key` 关联。BlockParam 有 495 行，最大键 497，不能拿行号当键。导出的 255 条方块和 378 条 BGParts 共用其中 492 个参数。方块 0 是空气，255 是物件标记，实际敲到物件时读取物件自己的参数。

原先敲击与破坏按脚步材质推断，物件统一套土，放置只区分门。用旧函数和原生反应表逐行比较，结果如下。前两列只统计 `_DamageLevel != 255`，放置列只统计原表有放置声音的行。分母是表行数，包含实际操作中会被其他条件拦截的行。

| 对象 | 普通敲击选错 | 最终破坏选错 | 放置选错 |
| --- | ---: | ---: | ---: |
| 方块 | 58 / 107 | 62 / 107 | 63 / 115 |
| BGParts | 95 / 360 | 139 / 360 | 130 / 377 |

## 原版路径

* `DamageRuleBase.BlockDamage` 0x3D8880 先判断不可破坏或保护范围，再判断工具等级，分别选 HitReaction 14 和 41。两者声音均为 SE 41。可敲击时，非零 `BlockParam._WeekAttribute` 匹配工具攻击属性才走弱点分支。未击碎读取 `_DamagedReaction → BlockDamageReaction._Hit / _WeakHit`。
* `BreakBlock` 0x3D93C0 的终击读取 `_Break / _WeakBreak`，不叠加普通敲击。因支撑消失而移除的子物件各自走普通 `_Break`。0x3DEC60 根据 `HitReaction._SE` 播放，零值静音。Damage 表的三个开关分别控制命中、破坏和拒绝。普通 11、园艺小铲 387 全开，爆炸 12 全关。
* `PutItemEffect.putActionCore` 0x675320 读取 `_PutReaction → PutReaction._SE`。机关或场景回调成功时用反应 1。低位 y < 3 时，毒沼 16 上放土 2、岩浆 24 上放雪 19/20 分别转为 17、25，用反应 7、8。原液体 16/24/61/80 变为标记 251 时静音。模块只提供这些条件下的声音选择，当前普通放置没有模拟上述机关回调或液体转化。
* `ActionEntity.AlertLog(World.AddResult)` 0x543410 → 0x542FA0 播放 SE 35。另有 `PutItemEffect.putAction` 0x676190 的种植限制和 `Player.PlayItemUseAction` 0x66BA10 的使用限制走 `UICommon.PlaySeError` 0x716770，播放 SE 112。Web 对空间/支撑冲突和物品不可用分别使用这两种反馈。
* 掉落碰撞 0x3BDF60 → `Player.AddItemToInventory` 0x662420 → `UIManager.GetItem` 0x71C3B0 → `UIGetItem.InitFly` 0x73D9B0 播放 SE 130。普通拾取等待为零，初速 0.3。`UIGetItem.Fly` 0x73D060 每帧先把速度增加 5 × dt，再把进度增加速度 × dt。进度超过 1 播放 SE 30。60 Hz 下是第 35 帧，约 583 ms。目标 3 的装备另用 SE 7，制作及换装还有不同的起飞等待，均不套用普通采集。

## 实际声音示例

下表省去统一的 `se_` 前缀。弱点列表示未击碎时的反应。有的工具会一击破坏，此时只听到终击。

| 原表对象 | 普通 | 弱点 | 终击 | 放置 |
| --- | --- | --- | --- | --- |
| 土 2 | hit_soil | hit_soil_L | break_soil | locate_block |
| 白色岩 8 | hit_stone | hit_stone_L | break_stone | locate_door |
| 铜矿脉 63 | hit_stone | hit_stone_L | break_metal | locate_door |
| 小草 1 | hit_soil | 同普通 | break_grass | locate_grass |
| 山毛榉树 29 | hit_soil | hit_soil_L | break_soil | locate_grass |
| 木桶 53 | hit_soil | hit_soil_L | break_barrel | locate_block |
| 罐子 54 | hit_stone | 同普通 | break_pot | locate_block |
| 麦尔基德防壁 165 | hit_metal | hit_metal_L | break_stone | locate_shield |

## 验证与边界

运行 `node scripts/export-impact-audio.mjs` 只会重建 `src/game/impact-audio-data.ts`。测试逐字符核对导出结果，验证 495 个参数 × 52 个工具的首击及终击，覆盖 334 个 Damage 标志组合行、全部 633 个同步键，并核实 30 个音效在 ACB 映射及 Opus/AAC 双格式的文件大小。音效文件按 ACB 映射的文件路径查找，不能假定音效 ID 等于音频流编号。

```sh
npm run check
npm run test -- tests/impact-audio.test.ts tests/hardness.test.ts tests/harvest.test.ts tests/audio-cues.test.ts
DQB_BASE=http://127.0.0.1:4188/ node qa/impacts.mjs
```

本次类型检查及 4 组 35 项测试通过。桌面专项用独立 Edge 159 临时配置、WebGPU、Opus，第一章城镇 `index-B_3EcQ_n.js`。通过 QA 定位、补入材料、切换工具，实际按键选槽并用鼠标左右键放置和敲击。脚本在 WebAudio 的 `source.start()` 之后按音源身份核对 cue，并在每个声音的增益节点后测波形。44 组操作、69 次音源启动、25 种声音，峰值 0.182–0.971，无缺失流。输出默认 `/tmp/dqb-impacts/impacts.json`。这些读数证明浏览器内产生了非零波形，不涉及系统扬声器音量。

实测覆盖枚举得到的 21 种常规命中、拒绝、终击、放置声音，以及两种错误和拾取两段。另 5 种只验证数据和选择逻辑。木头敲击只属于不可破坏的 217/218，实测 217 播放拒绝。沙块 11 的 6 HP 会被最弱的弱点工具直接打空。其余三种为机关正解和两种液体转化。

前一构建在冷缓存并发解码时，吸入音可能比击碎声提前 16 ms。最终构建等击碎声的启动请求结束再请求吸入，库存同步更新。12 批实测均先启动击碎声，两次启动落在同一个 Web Audio 时间刻度，吸入到入包为 565–587 ms。Web 仍按一批即时入包，原作弹出掉落、接近后逐件拾取的物理过程尚未还原。

## 开锁、调查和制作

- LockGimmick.ExecItemTrigger 0x5F9EE0 在交钥匙成功后调用 UICommon.PlaySeOK 0x7167C0 的 SE 1，再开锁播放 249。用 QA 档实际测试没有钥匙、错误钥匙、正确钥匙和重载。只有消耗正确钥匙才启动确认和开锁两声。
- 调查采集使用一组 130 和 30。制作的 SafetyCover 0x93C7A0 播 590，移除了额外一次 HUD 确认。UIGetItem 的制作分支 0x73ED80 把第一个产物的吸入设在起点，其余每件隔 4 个计时帧，之后按各自的 35 帧播放入包。预设材料后用真实制作按钮验证了床铺和 5 支火把。
- 本地混音器仍限制每种短音同时最多 4 份。制作 5 支火把触发 5 组请求，本次连续制作实测启动了 4 声吸入、3 声入包，成品实际增加 5 支。听到的叠音数量尚未按原版混音器逐一比较。
