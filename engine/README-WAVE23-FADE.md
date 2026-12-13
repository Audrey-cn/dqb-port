# W23 剧情、地图转场与章节巡览

## 原件与结论

核查了用户提供的本地 `GameAssembly.dll`、`pipeline/out/types/il2cppdumper/dump.cs`、`pipeline/out/data/gop/{CutScene,EventScene*}AssetCH.json` 和已同步的两张剧情表。下列地址均为原 DLL 的 RVA。剧情和镜头使用脚本时间，实际墙钟还包括加载、按键以及文字显示所花时间。

| 动作 | 原版条件 | 证据 |
| --- | --- | --- |
| 8 黑幕渐亮、9 渐黑 | 默认各 1 秒，正值 Arg0 / 100 秒 | ScreenEffectCommand.OnExecute `0x458750` 和 OnUpdate `0x458A90` |
| 10 白幕渐亮、11 渐白 | 默认各 1 秒、3 秒，正值 Arg0 / 100 秒 | 颜色来自 ColorHDR 静态偏移 8，黑色偏移 0 |
| 10 白幕渐亮的等待 | 传给画面的时间仍是参数值，脚本计时器重新置为 1 秒 | `0x458A90` 调 FadeIn 后将 0x3F800000 写回计时器 |
| 渐亮开始条件 | World.IsCreateRenderGrid 返回 false，原版还停止现有屏幕特效 | `0x458A90` |
| 透明度 | 线性插值，渐黑结束后保持遮挡直到收到新命令 | GraphicsManager.FadeIn / FadeOut `0x5BDBA0` / `0x5BDC50`，FadeManager.Update `0x47E510` |
| WAIT | Arg0 / 100 秒 | WaitCommand `0x459E60` 和 `0x459EA0` |

检查各个地图事件在调用 GraphicsManager 时的参数。黑色来自 R9 = 0 的默认颜色，时长来自 XMM2 = 1.0，常量 RVA `0x2270C00`。旅行门由 XMM7 传值，Warp 由 XMM10 传值。下表的两段动画之间可能还有地图加载、事件或等待。

| 事件 | 渐黑调用 | 渐亮调用 | 时长 |
| --- | --- | --- | --- |
| TravelDoorAreaEvent | 0x4668DD | 0x466A58 | 各 1 秒 |
| WarpEvent | 0x46AFE3 | 0x46B621 | 各 1 秒 |
| FreeCraftWarpEvent | 0x44DA3C | 0x44DD5D | 各 1 秒 |
| MapRebuildEvent | 0x454545 | 0x4546FD | 各 1 秒 |
| StageClearEvent 告别 | 0x45DFA5 | 该处无回亮 | 1 秒 |

## 首次开场时间轴

- EventScene1 的 14011 锁定相机，14012 调用 CutScene 1。王座画面先保持黑色 1.5 秒，随后指令 4 启动相机块 24，5 播放 BGM 13，6 用 3.5 秒渐亮。7 再等 1.5 秒，8 请求演员 166 的动作 588。首句 9 在第 6.5 秒出现。
- 读完 16 后，17 用 2.5 秒渐黑，18 等 4.5 秒。19 至 24 女声在黑幕上方显示，末行结束时画面仍为黑色。
- 返回墓室后 14013 请求环境声 133，14014 等 1 秒，14015 请求动作 8。14016 用 5 秒渐亮，之后依次等待 1、2、2 秒，期间保留动作 9、3。首句 14022 在恢复后的第 11 秒出现。
- 出洞 14168 先发出 SE 10，14169 用 1 秒渐黑，14171 至 14190 是黑底叙述。该脚本末尾没有写入 FADEIN。
- 桌面按 Esc 跳过王座时，宿主可调用 `parent.player.resume({ toNextLine: true, fadeMs: 300 })`，跳过墓室首句之前的 WAIT，保留声音和动作，请求 300 毫秒渐亮。14022 之后恢复原时序。此处为桌面交互适配。原件的 EventManager.get_IsSkipEvent 在 `0x3264F0` 返回 false，setter `0x310F40` 无操作，CutscenePlayer.OnEndCutscene `0x434E50` 只复位状态。没有查到原件对应的 300 毫秒指令。

## 章节镜头

`StageStartEvent.Start 0x463340`、`Update 0x463710` 的状态 3–7 逐镜设置相机，等候画面就绪，渐亮 1 秒，运镜 3 秒，渐黑 1 秒。状态 6 判断从零开始的索引是否小于 2，三镜共播放一次。此结论修正 W18 报告里“两遍”的判断。状态 9–11 用 2 秒下移 3 格，与最后 1 秒渐亮同时开始。第一章标题巡览从首镜到对白共 17 秒。

- `StageStartEventCamera.Update 0x3995A0` 累加秒数，`PostUpdate 0x398BC0` 把秒数传给插值函数。前三镜 `0x467780` 取 `(0.1 * t)^2`，表中 40 格在 3 秒内实际移动 3.6 格。最后下移 `0x467790` 取 `1 - cos²(clamp(t/2, 0, 1) * π/2)`。相机在渐亮前切到新构图，首秒不移动。
- 第四章分区 0 走状态 22 → 8，跳过三镜。现有合并表的 3540、3560 先显示，分区 1 的 3580 之前才渐黑并播放三镜。未改动关卡选择和分区推进方式。
- 第一章和第四章分区 1 在最后下移后进入对话。其他章节在原件状态 13–16 还有隐藏主角、VFX 150、SE 287、三个各 3 秒的登场阶段。本次未接这段演出，也未空等这 9 秒。独立关卡沿用本地锚点和取景距离，下降以当前构图为目标。状态 17 对城镇旗帜或第四章指定 NPC 的 5 秒追焦未在本次实现。

## 接口与边界

`src/game/scene-fade.ts` 的 `SceneFade.start(out,ms,color)` 新建一次转场，`tick(dtSeconds)` 更新仿真，`sample(aheadSeconds)` 在渲染帧采样未来透明度，不推进时钟。状态为 `opacity`、`active` 和 `color`。地图用 `MAP_FADE_MS`。两个剧情解析器复用 `fadeCommand` 和 `fadeWaitMs`，`ScenePlayer` 回调为 `onFade(out,ms,color)`、`isFadeReady()`、`onCameraShot(shot)`、`onStageReveal()`。暂停的父场景不会在子场景期间计时。开幕准备超过 10 秒后允许继续，保留缺失舞台时的退出能力。

统计原始 CutScene 37 个黑色淡入淡出行，现有 18 个打包入口去重后覆盖 36 个。缺少的 900 是 2 秒渐黑，901 为 CUT_END 324，未在五张 EventScene 表找到指向 900 的 CALL_CUTSCENE。没有为它创建新入口。五张 EventScene 原表共有 40 条淡入淡出，现有章节表只包含 14016 和 14169。白幕参数来自第四章 2016 和 2173，当前测试用合成脚本覆盖两种命令，不代表对应支线已接通。屏幕漩涡、震屏、原件 UI 优先级与所有地图切换调用点没有在本次纯播放器测试中验证。

## 高刷新率下的相机采样

`CinematicCamera.sample(aheadSeconds)` 直接对当前运镜的曲线求值。传入固定步进循环的 `alpha / simulationHz`，不修改相机状态和剧情等待条件。采样受当前镜头终点限制，不预先混入下一镜。镜头 253 结束后紧接的 257 只包含 ZOOM，需沿用上一段最后的眼点和目标位置，避免目标距离退回到 1 格。

用真实舞台 660 的第 253 号镜头做数值回归。对 60 Hz 固定仿真，3 秒运镜在 90 / 120 Hz 下直接读固定更新位姿分别出现 90 / 180 次相邻重复。改为按余量采样后两组没有重复帧，纵深和俯仰角与原减速曲线的误差均低于 `1e-10`。257 完成后，眼点回到 Z = 25.5，俯仰角回到 atan2(-1, 9)。这些数字是计算结果，实际显示刷新率和帧耗时未在此测量。

## 复跑

在 `engine/` 运行下列命令。类型检查及六个文件共 69 项通过。这组测试针对本地脚本、渲染相机和 60 Hz 仿真，不包含浏览器端的视觉验收。

```sh
npm run check
npm run test -- tests/scene-fade.test.ts tests/tutorial.test.ts tests/scene.test.ts tests/cutscene.test.ts tests/cutscene-camera.test.ts tests/cutscene-stage.test.ts
```
