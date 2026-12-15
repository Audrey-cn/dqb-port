# W24 第一章牢门、出洞与插旗

## 牢门前为什么停住

教学最后一步要求玩家走进出口标记周围半径 1.2 格的球体。牢门在标记前一格，关着时会挡住玩家。旧版 `PlaySession.updateDoors` 用 `!this.tutorial` 禁止了教学全程的自动开门，E 又被 `tutorialAction` 先接走。之前的通路检查把体素 255 视为可通行，漏掉了同坐标的独立门碰撞。站在门前看到箭头和“3 格”时，继续放土无法解决这两个输入问题。

核查使用了本地 `DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/GameAssembly.dll`、`pipeline/out/types/il2cppdumper/dump.cs`、`pipeline/out/data/gop` 原表、`pipeline/out/spec/{opening,scenes}` 和 `pipeline/out/world` 的地图。下文地址为该程序的 RVA。坐标以导出地图局部原点为准，原作世界位置另加地图片段的偏移和朝向。

## 教学的几个坐标

`stage01_01_tutorial01.header.json` 的 `npcs` 数组也包含通用位置。DioramaTutorialModule.GetGeneralPos `0x513590` 对一般位置在 X、Z 各加半格，Y 取脚底。只有 10 号使用 (x+1, y+0.5, z)。

| 位置号 | 原始格与方向 | 局部坐标 | 用途 |
| --- | --- | --- | --- |
| 9 | (16,1,15) d3 | (16.5,1,15.5) | 初始位置 |
| 4 | (6,5,5) d0 | (6.5,5,5.5) | 教学掉落点 |
| 10 | (2,5,6) d3 | (3,5.5,6) | 树墩工作台 |
| 5 | (26,3,21) d3 | (26.5,3,21.5) | 第一处缺口 |
| 6 | (3,12,22) d0 | (3.5,12,22.5) | 第二处缺口 |
| 7 | (5,18,7) d0 | (5.5,18,7.5) | 离开教学的唯一距离目标 |
| 8 | (16,18,4) d2 | (16.5,18,4.5) | 教学结束后章节开场站位 |

`stage01_01_tutorial01.blocks.bin` 为 30×28×31，字节偏移为 `32 + x + 30 * (z + 31 * y)`。门格 (x=5,z=8) 从 y=17 到 20 为 10、255、0、26。两边 x=4、6 在 y=18、19 都是墙。z=9 和 10 的 255 是草丛 1，z=8 的 255 是单扇牢门 71。出口 (5,7) 与地表站位 (16,4) 的 y=17 分别是 3、2，y=18 至 22 都为空。

### 教学状态与交互

- TutorialAsset 0 的 HP 为 15，初始饱腹度 10000，步行门槛 20 格。StageAsset 1 的初始 HP 为 50。
- ProcessSequence `0x514DE0` 状态 52 等待土 1001 达到 5 个，53 建立引导标记。54–59 依次执行 14160、等待、PlayCamera(5)、14165、等待、结束镜头。60–61 开启提示 25 和放置引导。62 是 SEQ_WAIT_LEAVE，此时移植版记录的下一条事件为 14168。
- 状态 62 调用点 `0x517524` 传入位置 7 和浮点数 0x3F99999A。CheckWithinRange `0x512950` 在玩家可用时比较 `(x-5.5)² + (y-18)² + (z-7.5)² ≤ 1.2²`。正对门从 +Z 走向 −Z，x=5.5、y=18 时进入范围的边界约为 z=8.7。门外 z=9.5 距离仍有 2 格。脚底 y=17 时水平容差约 0.663 格，y≤16 无法触发。通过判定会自动推进，无需再次按键。
- 5、6 号格的 `GetBlockIdNoCheck != 0` 控制引导显隐，6 号格还控制提示 25 与土的快捷栏提示。最终距离比较不要求两格都填上指定方块。OnPutBlock `0x514010` 在两处均播放特效 384，第一处另开提示 65。
- BGPartsAsset 71 → BlockParamAsset 185 → BlockGimmickAsset 32，类型 6，单扇门。方向 0，宽高深 1×2×1，中心 (5.5,19,8.5)。地图内没有 74 号锁，无需钥匙。DoorGimmick.CanCollision `0x3FF8F0` 与 OpenDoorByPlayerStatic `0x401320` 在教学状态非零且小于 53 时限制开门。状态 62 已可开门，碰撞随开门状态立即解除。
- DefaultState.UpdateMove `0x3E56D0` 的自动开门检查要求输入强度大于 0.75。查找半径 1 格，左右各 45°，此门的垂直条件为 `abs(脚底Y + 1 - 19) ≤ 1.25`。慢走可用手动入口 OnCollision `0x401040` → OpenDoorByPlayer `0x4014B0`。移植版映射为 E，键盘方向和提示距离属于桌面适配。

## 走出墓室以后

状态 63 启动 14168，64 等待，65 经 ModuleFinalize `0x513910` 复位 HUD、玩家控制、教学标志和事件音乐与环境声。EventScene1Asset 的 14168 发 SE 10，14169 渐黑 1 秒，14170 是 HP_HEAL，14171 至 14190 为黑幕对白与等待。该段结束仍保持黑幕。

GameSequence.OnTutorial `0x590830` 等到 StageManager.Notify(38) 返回 0，经 OnTutorialEnd `0x5907A0` 转 OnStageStart `0x590480`。此处调用 GameManager.SetPlayerPos(7,8) `0xB75F00`，重置相机，再启动 StageStartEvent(1,0)。位置 8 位于教学地图地表。StageAsset 1 指向起始地块 7 和据点地块 38。DioramaAsset 中两者均为第一章、区域 0，资源 107 与 192，Fixed 分别为 (75,0,52) d3 和 (70,0,52) d0。原版在同一世界中引导玩家前往光柱。分片加载版在两份关卡间的衔接是移植适配。

StageStartEvent.Update `0x463710` 的三镜巡览与回到玩家的 2 秒下移见 [W23](README-WAVE23-FADE.md)。第一章状态 17 同时启动 5 秒旗台追焦和事件 0x3779（14201）。追焦目标为 GetTownFlagPosition 上方 5 格。14210 挂载手持旗 205，14211 播放自身时间轴 662，14213 请求光柱。状态 18 等待镜头和首段剧情，状态 19 启动 0x378D（14221）。14225 发放希望旗帜 1403 ×1。状态 21 恢复相机并解除手持道具。

## 插旗与建城演出

`stage01_01_town` 的 189 号旗台原点 (18,3,16) d1，BGPartsCell 27 为 3×4×3，覆盖格 x=16–18、z=14–16。TownManager.FindBGParts `0x55CD10` 取占地中间格与底面高度，GetTownFlagPosition `0x55DAC0` 取 (17.5,3,15.5)。BlockParam 303 → Gimmick 1。TownGimmick.CanExecItemTrigger `0x6B8A80` 在旗帜等级为零时接受 1403、1452、1453、1454。第一章给出的物品是 1403。ExecItemTrigger `0x6B8C80` 调 StartTownGenerationEvent。

TownGenerationEvent.Start `0x465190` 进入事件并发出 Notify(2)。Update `0x465240` 和 ShowMessage `0x464F90` 对应下表。时间以开始演出计，末两项以读完第二句计。

| 名义时间 | 原程序动作 | 移植回调 |
| --- | --- | --- |
| 0 秒 | 镜头 7 秒，台中心 VFX 52，SE 141 | onCamera、onEffect、onSe |
| 0.3 秒 | VFX 53 | onEffect |
| 4.3 秒 | 渐白 1 秒 | onFade |
| 5.3 秒 | 遮挡完成，等级为零时 ExecFlagLevelUp 和 GameBGMManager.OnCreateTown。白幕渐亮 1 秒，同时起算 3 秒 | onFounded、onFade |
| 8.3 秒 | 第一章 5000、5001，逐句等待输入 | onLine，索引 0、1，首句无打字音，第二句女声 |
| 对白后 0 秒 | 渐黑 1 秒 | onFade |
| 对白后 1 秒 | 结束镜头并渐亮 1 秒 | onCameraEnd、onFade |
| 对白后 2 秒 | Notify(10) 后结束事件，Stage1Internal.Notify `0x533720` 打开据点提示 26 | onDone |

原件按更新帧切换状态，第二个特效之后比较的是严格大于 4 秒。纯播放器合并同一时刻的命令，使用表内名义时长并保留帧间余量，未模拟各状态额外的一帧调度。SEAsset 141 的 `se_base2` 对应 cue_map 的 SE 流 19，非循环，约 7.4 秒。已检查同步的 Opus 和 AAC 两份文件。

第一章 EventScene 的 5000、5001 均为 TALK，分别带 `<nose>` 和 `<off><woman>`。中、英、日原表去除指令、保留换行后与演出文本逐字比对通过。居民 10005 首次进场的 10030–10032 属于后续事件。中英原表与 `pippaLines` 去掉说话人前缀和行首缩进后相符。10030 另有 TALK_ACTION 97，当前纯建城播放器不调度该居民动作。

### 演出、镜头和旗台接口

- `src/game/town-ceremony.ts` 为首章单次演出。宿主已接收插旗操作之后调用 `start()`，用 `tick(dtSeconds)` 推进，`advance()` 只处理对白。跳过时补齐一次建城、恢复相机、清除遮挡并通知结束。回调执行前先提交进度，重复操作和回调内再次跳过都不重复建城。
- `checkpoint` 将未建城、已建城、已结束区分为 `pending`、`founded`、`done`。道具扣除由宿主负责，读档恢复 pending 不应再扣。读档 `start('founded')` 从 5000 开始，可能重读两句，不再插旗或重播音效。`start('done')` 静默结束。此恢复策略及手动跳过属于移植适配。
- TownGenerationEventCamera.Start `0x399C00`、GetTargetPos `0x3997C0` 从整数锚点偏移 (−20,20,20)，按 PartsUnit.get_unityDirectionType `0x6377B0` 的 [2,1,0,3] 绕 Y 轴旋转相应个数的 90°。本图 `townCameraEye` 终点为 (38,23,36)。PostUpdate `0x3999D0` 用 cos² 从目标往起始位置插值，等价于正向 sin²。保留初始注视点，视场角渐变至 45°。GameConfig 99 为 10，碰撞半径 0.1 格，碰撞时保留上次安全眼位。End `0x3996B0` 恢复原相机和视场角。
- `sampleTownCamera(startEye,lookAt,anchor,seconds,startFov,collision)` 返回眼位、yaw、pitch 和 fov。可选 collision 的 blocked 接收当前候选眼位和目标眼位，lastEye 由宿主保存。渲染可加上仿真余量，不改变固定步状态。移植版以玩家眼高为注视点，主循环应用视场角。当前碰撞回调只查候选眼位半径内的实心地形，未完整模拟 CameraUtil.isCollide 对方向与障碍物的处理。
- `BgPartRenderer.setFlagRaised(false)` 显示 189 号空台，原 GLB 第 0 槽，2316 个索引，最高约 0.418 格。true 显示第 1、2 槽，共 732+2514 个索引，最高约 3.086 格。两组都含台面，互斥绘制。渲染器默认 true，支持等待模型期间设置。只有 189 请求额外槽位并独立绘制。普通 `decodeModel` 及其他章节保留原有选择。这里覆盖从空台到一级的变化，后续等级另有模型槽位。

## 局部复跑

在 `engine/` 运行以下命令，类型检查及 9 个文件共 64 项通过。测试覆盖每段时长、文本原表和音频文件、跳过与恢复、多帧镜头采样、四向旋转、实际 GLB 顶点及台面切换、移除和异步加载。Node 测试对私有内存副本去掉图像引用，未改动本机原件。此处未做浏览器游玩和视觉验收。

```sh
npm run check
npm run test -- tests/town-ceremony.test.ts tests/tree-props.test.ts tests/model-layout.test.ts tests/bgparts.test.ts tests/part-batches.test.ts tests/tutorial.test.ts tests/door-motion.test.ts tests/cutscene-stage.test.ts tests/scene-audio.test.ts
```
