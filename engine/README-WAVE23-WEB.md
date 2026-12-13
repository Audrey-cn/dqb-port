# W23 桌面 Web 对话、镜头和声音复核

2026-12-13，构建 `index-B_3EcQ_n.js`。[测试记录](qa/w23-desktop.json) · [文字与演员声音](README-WAVE23-DIALOGUE.md) · [过场和镜头](README-WAVE23-FADE.md) · [敲击与物件声音](README-WAVE23-IMPACTS.md)

## 电脑操作

从标题进入游戏，等文字出现。正在逐字显示时，左键、E、空格、Enter 先补全本页，再按才翻页。委托接受和交付仍要点明确的操作按钮。剧情可以用右键或跳过按钮略过。Esc 跳过时也会释放鼠标，再单击画面恢复控制。浏览器拒绝锁定时，鼠标在画面内移动也能转向。切到别的窗口或按 Esc 会停止转向。

## 回归范围

- 上版把剧情、背包和对话统一拦截。画布上的翻页点击被丢弃，锁定失败又会长期滞留在拖动模式。这次分开处理世界、对话和菜单。回到世界时等浏览器处理完上次释放再申请锁定。锁定成功的那次点击不会同时挖掘或放置。焦点在按钮上按 Enter 不再额外翻页。拖动、取消、切走窗口和按 Esc 均有独立测试。
- 普通模式从标题开档并测试行动、保存和重新进入，教学进度到 14051。另用 QA 只读状态观察开场 17 页，逐句点击，检查黑幕、字幕、声音、视角和 Esc。使用独立档定位到匹玲附近，检查 12 页开场对白、接受委托、重载和后续 6 页。用测试物件验证锁、梯子、支撑和开关。用全新临时配置的 Edge 桌面主窗口运行 17 页开场和 NPC 交谈。第一次进入墓室时原生锁定成功，鼠标移动使水平角由 0.620 变为 0.395 弧度。NPC 对话时先解锁再恢复，水平角由 0 变为 0.458 弧度。两次 Esc 后视角均不再跟随鼠标，未收到锁定错误。无头窗口和手动模拟拒绝锁定两项也能正常转向。
- 默认按每字约 57.14 ms、提示音约 76 ms 计算。开场首句实测 17 个字符，12 次普通打字声。通过 Web Audio 节点实测对白、快进和确认共 53 次非零输出。原表的男声、女声、老人声及对应快进音均已接入，浏览器重点验证了开场和匹玲。纯键盘翻页和按钮的 Enter 不会同时触发。
- 第一镜保持黑色 1.5 s，再用 3.5 s 逐渐显示。对白 16 后 2.5 s 渐黑，19、20、21、22、24 保持黑幕，墓室用 5 s 渐亮。从城镇旅行回教学地图时出入各 1 s，按目的地传递一次黑幕。人为延迟墓室模型并提前跳过，确认 143 个实例全部就绪后才恢复行动。
- 普通命中、弱点、工具等级不足、终击、放置和支撑连带损毁改为查原始反应表。44 组实际操作中捕获到 69 次音源启动，涉及 25 种声音。Opus 和模拟探测失败后的 AAC 都完成标题、王座、墓室、野外及城镇五段音乐检查。声音记录来自浏览器混音图，无法确认特定扬声器上的听感。

## 画面节奏

保持 60 Hz 固定仿真。每次浏览器绘制按剩余时间对当前镜头轨迹和幕布透明度求值。修正连续变焦丢失前一镜目标距离的问题。火焰只在图集帧变化时更新矩阵，渲染时复用近灯列表并只保留着色器可用的 6 盏，排序使用距离平方。对话以外的固定提示避免重复写入 DOM。

同机 Edge 159，Apple Metal，WebGPU，非软件适配器。普通模式没有更改帧率限制。走跳及横移两次分别采了 454 和 455 个帧间隔，约 7.6 秒，均为 60 FPS，帧间隔 p99 为 16.8 ms，无大于 25 ms 的间隔。此测量不包含加载和换场。

高刷测试使用独立浏览器配置，以墙钟驱动相同游戏循环，等待本帧的 WebGPU 队列完成。每个组合先预热 24 帧再测 300 帧，场景内转动视角。下表是游戏更新、渲染提交、GPU 工作及回调合计耗时，取第 95 百分位。

| 场景 | 画布 | 90 Hz，预算 11.11 ms | 120 Hz，预算 8.33 ms |
| --- | --- | ---: | ---: |
| 墓室 | 1440 × 900 | 3.5 ms | 1.5 ms |
| 墓室 | 2880 × 1800 | 4.8 ms | 5.6 ms |
| 城镇 | 1440 × 900 | 3.2 ms | 1.4 ms |
| 城镇 | 2880 × 1800 | 2.2 ms | 2.8 ms |

共 2,400 帧，工作超时、错过截止和跳过的时隙均为零。每档 90 Hz 完成 200 次仿真，120 Hz 完成 150 次。两种节奏下每个渲染帧包含的仿真工作量不同。未量到屏幕最终显示时间，未实测高刷屏同步、大规模战斗和长时间稳定性。

## 全局复核仍有差异

1. 物品 1,073、带产出的配方 736、制作台 50、房间 84、物件 378 的主键与提供的原表一致。342 张打包地图与原字节吻合，原数据另有 148 张未打包。包含所有章节所引用的 334 个不同地图名。仍有 12 个起点需要补地等处理，动态物件、宝箱内容和独立触发事件还需逐项验证。
2. 556 个模型都能解析。男女各 151 段主角动作只导出 24 段。演员替身和仅有标记的 NPC 仍存在。当前 18 个剪辑入口覆盖原表 37 条黑色淡入淡出中的 36 条，五张剧情事件表的 40 条转场只有两条进入现有章节脚本。部分登场演出、注音、选项和完整分支未还原。
3. 四章任务按 44、38、43、21 项完成材料和依赖推演。推演假设地点可达、事件成功。本轮没有从头通关四章。战斗解析涉及的 103 种波次怪物里 98 种生命值与原表不同。四个剧情首领的生命值仍按四分之一处理。尚需一起核实玩家伤害、动作时序和敌人行为。
4. 真实拾取的弹出及接近过程尚未实现。普通破坏仍立即按批入包。制作有连续音效的并发上限，见[声音复核](README-WAVE23-IMPACTS.md)。本次仅跑电脑横屏，未连接手机。

## 复跑

在 `engine/`，使用本机已有的真实资源和 4188 生产预览。设置 `DQB_PLAYWRIGHT` 为已有 Playwright 工程内的 package.json 路径。可用 `DQB_EDGE` 覆盖浏览器路径。各脚本默认写入独立临时输出目录。重跑性能项目请依次执行。

```sh
npm run check
npm run test
npm run build
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs
node scripts/audit-parity.mjs --json
node scripts/audit-player-clips.mjs --native
node scripts/audit-part-interactions.mjs --out /tmp/dqb-parts
export DQB_BASE=http://127.0.0.1:4188/
node qa/desktop.mjs
node qa/cold-desktop.mjs
node qa/skip-tomb.mjs
node qa/dialogue-flow.mjs
DQB_QA_OUT=/tmp/dqb-native node qa/dialogue-flow.mjs --headed --expect-lock
DQB_QA_OUT=/tmp/dqb-denied node qa/dialogue-flow.mjs --npc-only --deny-lock
node qa/quest-dialogue.mjs
node qa/impacts.mjs
node qa/counts.mjs
node qa/access.mjs
node qa/objects.mjs
DQB_WEBGL=1 DQB_QA_OUT=/tmp/dqb-gl-objects node qa/objects.mjs
node qa/scene-audio.mjs
node qa/scene-audio.mjs --aac
node qa/desktop-frames.mjs
node qa/high-refresh.mjs
DQB_QA_OUT=/tmp/dqb-town-hz node qa/high-refresh.mjs --town
```
