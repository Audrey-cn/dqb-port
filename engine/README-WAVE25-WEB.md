# W25 桌面 Web 连续地图验收

2026-12-13 · [本机预览](http://127.0.0.1:4188/) · [测试回执](qa/w25-desktop.json) · [逐条委托验收表](qa/w25-quests.csv) · [大地图](README-WAVE25-WORLD.md) · [剧情](README-WAVE25-STORY.md) · [战斗](README-WAVE25-COMBAT.md)

**可以从新档游玩。完整移植验收仍未通过。** 同档实走证据到首个委托交付、重载并开放第二项。四章终局、四场首领、30 场防守和部分物资操作有单独的测试条件。将它们相加无法证明从空档可以自然打穿四章。

## 进入游戏

在已经打开的旧版里按 B，看到保存成功再刷新。继续冒险沿用原存档槽。新的冒险保留旧槽。普通入口没有调试飞行。桌面横屏为主，这轮没有连接手机。

- 出洞后持希望旗帜，按方向和距离走到据点，在台座按 E 插旗。地图上方朝北，M 可缩放、平移、定位、标记和选择已到过的目的地。右侧委托按钮会把目标移到地图中央。T 提供旅行和当前场景操作。
- J 看委托和材料，E 交谈或操作对准的物品。Y 确认，N 拒绝。I 查看物品，右键放置或使用。C 制作，G 装备，X 切换工具，R 检查房间。战斗时左键攻击，按住 Y 蓄力，H 治疗。B 手动保存。
- 原版默认走上一格。Z 慢走，空格跳跃。T 可关闭自动攀登。普通旅行门需要取得并放置。终章首次防守在 #601，后续据点在 #600。接取 #125 后使用彩虹之露抵达 #606，按 M 定位龙王城 #658。

## 三类证据

| 验收项 | 观测结果 | 条件和范围 |
| --- | --- | --- |
| 普通标题及存档 | 开场王座、醒来、起步、刷新、另开冒险并保留旧档。普通 F 无飞行 | 隔离的 Edge 用户目录，首次随机种子。另用独立 QA 检查动作 |
| 新档连续流程 | 16 段事件、工作台两次、挖土五格和补两格、开门、出洞、持旗步行 81.60 格、插旗、三页初遇、12 页委托、进屋补五格、交付、刷新 | 种子 12345，允许脚本调整视角、键鼠输入和快进对白。未用 K 跳教学、传送、改背包或写任务进度。补墙前有 8 份土，用完剩 3 份。读档后 #1 已完成，#2 可接 |
| 四章和自由建造 | 五个入口分别有 48、68、88、63、99 处地标。存后用不同种子请求仍恢复同一地图和位置 | 每章直接进入，对比 WebGPU 和强制 WebGL2 请求。另一组测试用 9 个种子构建 45 张图，验 6588 个入口或地表站位、36 条首区静态通路 |
| 剧情和结算 | 原表 146 项委托、402 个事件入口、3228 页、77 个问答、15 次交付。四章结算、片尾、自由建造均可触发。系统档累计解锁配方 335、407、477、527，分章背包独立 | 数据和控制器对照。切章测试预设每章终局任务、已制物品或最终首领击败标记，使用 K 或 Esc 快进。没有从新档逐项游玩 146 条 |
| 建造和物资 | 14 张设计图、843 个锚点、四方向。材料推演逐张扣料，病房实际扣除 17 份治疗物资。各章通过 44、38、43、21 条依赖检查 | 运行真实背包、配方、工具门槛和委托条件，模拟房间，假定地点可达、调查成功、建筑落地及战斗获胜。物资依赖仍可用 T 辅助调查 |
| 防卫和首领 | 四场首领含龙王两形态均用实际输入达成交付条件。#77 三名病人、失败重试、重载和次日结算通过 | 使用预设任务、装备和药品。30 场普通防卫全部通过，使用 20 Hz 批次加速，不能推断正常战斗难度 |
| 物品和旧档 | 宝箱重复操作和刷新只领取一次，收纳箱跨刷新存取 7 份，睡眠过夜，进食饱食度从 3000 到 5000。池塘和海岸各取水并钓获。耕地、彩虹往返、任务标记与恢复通过 | 站位及工具按场景预置，后续通过正式交互。另用两个旧关卡档核对旋转坐标、地形、朝向、箱子与仓库，旧记录保持原样 |

## 实现和限制

- 新角色使用随机 32 位种子。每章单独保留种子、地图探索、上次安全地点、标记、地形编辑、已拆物件、门、灯、储物和生存状态。岩层和矿脉来自本机表，地图布局仍为近似。种子 12345 在 415 条放置规则中落地 366 处。不能直接落地的独立场景保留原入口。已探索按地点 ID 保存，同名副本分开计数。旧版同名独立场景导入一份，归入主实例。
- 宝箱通过地标内容、角色标记和原奖励行绑定。仍有地图专用的事件奖励和辅助采集。95 条宝物索引没有逐个开箱游验。钓鱼有水域、鱼池、等待、咬钩窗口和落空，尚无完整钓怪战。作物生长、浇水、流体、天气、同伴寻路和攻城行为仍有简化。
- 手动犁田使用本机 RakeEffect.OnExecute（0x67FC50）的七项土壤列表、方块 5 与 SE 31。Web 按所在据点场景及保护范围检查，要求上表面空闲。设计图施工可持耙子将土折成相同数量的旱田。原版城镇边界仍需逐格比对。
- 彩虹之露使用 ItemUse 37、WarpEvent.GetTargetPosition（0x4683F0）、ConsumeItem（0x467D60）、TextAssetCH 3452/3453 和 EventScene4 2050–2056。到达与返回选取对应地标的安全入口，使用通用渐变和原音效。按第 4 章接取与击败标志映射开放时段。尚未复原时间轴 474 全部镜头和特效。
- 角色按需加载，95 个模型经无损纹理重封装和 gzip 后约 96.62 MiB。仍有共用 NPC 模型、缺少的动作、海面和专属物件表现，球体碰撞有 66 类仍使用方格近似。结局部分分支采用替代处理。90/120 Hz 实显、慢网、安卓和 iOS 未在本版验收。

## 构建与复测

在 engine 目录执行。生成器只使用本机提供的原件和 pipeline/out。构建包只用于本地。

```sh
node src/world/generate-chapter-rules.mjs --check
node scripts/generate-field-rules.mjs
node scripts/export-battle.mjs
node scripts/sync-real-assets.mjs
npm run check
DQB_WORLD_SEEDS=1 DQB_RECOVERY=1 npm run test
npm run build
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs
node scripts/audit-quest-events.mjs
node scripts/audit-parity.mjs --json
node scripts/audit-part-interactions.mjs --out /tmp/dqb-parts
```

生产构建 index-9Zn6Skn2.js。实测 94 个测试文件，扩展 856 项通过。3253 个清单条目，340.61 MiB，342 张关卡。构建目录与完整再同步后的清单相同。Edge 159，第一章加载遮罩消失 1.2 秒后累计 5.64 MiB，114 个请求，首句对白时为 7.20 MiB。1440×810 户外步行 1100 帧，平均 60.2 FPS，P95 为 17.5 ms，最长 36.6 ms。开发版另一次相同路径曾出现 126.5 ms 单帧。场景切换、多人战斗和低性能设备不能套用这一段的结果。

本机 4188 在线时可复测。测试使用独立的 Edge 临时档。命令示例中的 DQB_PLAYWRIGHT 指向这台电脑已有的 Playwright 依赖入口。

```sh
export DQB_BASE=http://127.0.0.1:4188/ DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json
receipts=$(mktemp -d)
run_desktop_suite() {
  suite_name=$1
  shift
  DQB_QA_OUT="$receipts/$suite_name" node "qa/$suite_name.mjs" "$@"
}
for suite in desktop cold-desktop chapter-fields field-actions field-water field-goals field-migration quest-events rainbow zombie chapter-events; do
  run_desktop_suite "$suite" || break
done
DQB_WEBGL=1 DQB_QA_OUT="$receipts/webgl" node qa/chapter-fields.mjs
DQB_FIELD=1 DQB_FULL_ROUTE=1 DQB_QA_OUT="$receipts/route" node qa/repair-town.mjs
DQB_QA_OUT="$receipts/bosses" node qa/encounters.mjs --field --bosses
DQB_QA_OUT="$receipts/waves" node qa/encounters.mjs --field --waves --fast-waves
node qa/verify-campaign.mjs "$receipts" "$receipts/quests.csv"
```

汇总器检查实际回执、当前构建和资产指纹。验收表逐条列出 146 项委托，单列有预设条件的 44 项局部实测。该列只记录观察到的动作，例如 #26 确认的是音乐提示启动。全流程验收还需要同一新档逐章通过主线，确认自然获取物资、任务地点、分支、胜负及读档，并记录支线逐项结果。
