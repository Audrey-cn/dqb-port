# W26 桌面 Web 近战验收

2026-12-13 · [本机预览](http://127.0.0.1:4188/) · [验收回执](qa/w26-desktop.json) · [原程序判定与地址](README-WAVE26-HIT-NATIVE.md) · [声音与主角动作](README-WAVE26-SOUND.md) · [怪物受击与死亡](README-WAVE26-IMPACT.md)

## 直接操作

| 输入 | 结果 |
| --- | --- |
| 左键 | 默认平挥，按当前手持装备分别查询角色和地形。俯视不改变出手高度。 |
| Q 或 F 加左键 | 低一格或高一格攻击。下打可能挖掉脚下支撑。F 上打用于正式版，诊断页需要加 flight=off。 |
| 鼠标中键或 N | 精确采集准星指向的单个目标，保留工具、耐久、保护区、收获和音效判定。右键仍放置。 |
| G、X | 选择装备、切换手持装备。普通锤斧长按可连续敲击，工具槽普通敲击只选一格。 |
| 习得回旋斩后持剑按住左键 | 先发普通攻击，0.4 秒出现蓄力提示，1.2 秒蓄满，松开发动。第一章野外由委托 26 解锁。 |
| 按住 Y | 保留 Web 版重复战技和首领专用道具操作。锤斧使用前方重击。 |

首次点击只获取鼠标控制。浏览器拒绝锁定时，静止按住约 0.1 秒开始识别长按，拖动仍可转镜头。开场教学左键保留准星采集，横屏触控的“挖掘”和“攻击”已分开。

## 改动和证据

旧构建 index-9Zn6Skn2.js 在玩家脚点 (6.5,2,7.5)、史莱姆距离 3 格、俯角约 45° 时，左键按一次会给 (6,1,6) 记 3 点损伤并播放 se_hit_soil。旧路径先用固定角度选最近一只怪，落空后把相机射线当成采集目标。新路径在动作时间点独立执行角色碰撞和方块碰撞。普通剑的角色半径 2.1 格，全角 180°，触及高度为脚点上方 0.5 至 1.3 格。普通剑的方块扇心在前方 0.5 格，半径 0.65 格，全角 170°，触及高度为脚点上方 0.4 至 0.8 格。对角色还需计入敌方半径、朝向、高度与地形遮挡。

本地 GOP 用物品键关联出 32 件装备、14 组玩家连招、41 个动作和 46 个不同的角色或地形效果。手动下打、站在高低差上、击中墙或附近可拆物时仍可能修改地形。隼剑的两段、王者剑的回旋半径、铲的地面延迟与空中无采集槽、锤斧的蓄力范围分别取表。火焰剑 103 在 0.4 秒产生 444，速度每秒 30 格，碰撞或到期触发 445，爆炸伤害 373 为 20 至 25 点。使用原贴图的 4×4 主粒子，火抗取 Monster._FireEfficacy。

用同一构建 index-CEAflAFM.js 在独立 Edge 配置执行下列检查。站位、装备和任务条件可预置，攻击与精确采集使用浏览器实际按键。声音记录匹配已启动的 AudioBufferSourceNode，并在各声部增益后检查非零波形。由此可确认播出和时间顺序，听感与外接设备延迟仍需另测。

- 复现站位和击杀后继续点五次均未损伤地面。一次平挥命中正前与侧前两只，身后目标无伤。新放置的土块和侧面史莱姆同时受损，土块后的史莱姆无伤。按 Q 下打有损伤，中键单格采集能拆除该格。
- 实测木棒、锤、斧和隼剑双击，火焰剑蓄力释放后打中回旋范围外的目标。硬度与采集 9 项、材质音效 44 项。原轨道审计覆盖 845 条怪物数据、334 条伤害数据、75 个音效的 150 个音频文件，蓄力与火球另核对 3 个音效。
- 新档固定种子 12345，跳过视频及部分快进对话，预设视角，在连续地图徒步完成挖 5 格、填 2 格、出门、插旗、接取与修复第一间房、交付和读档。出洞至城镇段记录 1106 帧，平均 60.1 FPS，P95 为 17.6 ms，有 1 帧超过 50 ms。这里只覆盖该路线。
- 30 场防御用加速模拟，四场首领战按真实时间测试。每场预设装备、任务与补给，验证达到可交付状态。四章共 146 项任务的数据可达性检查独立于实玩。全章节仍缺单存档从开场到结局连续实玩。

## 复核

在 engine 目录执行。浏览器脚本通过 DQB_BASE 指定本机服务，DQB_PLAYWRIGHT 指向安装了 Playwright 的 package.json，DQB_EDGE 可指定 Edge 可执行文件。报告汇总器接受 QA 根目录与构建目录，会拒绝未完成或构建不一致的直接交互回执。

```sh
set -e
set -o pipefail
QA="$(mktemp -d)"
mkdir -p "$QA/verified"
node scripts/export-melee.mjs --check
node scripts/audit-combat-sounds.mjs --native --decode | tee "$QA/audio-final.log"
npm run check
DQB_WORLD_SEEDS=1 DQB_RECOVERY=1 npm run test 2>&1 | tee "$QA/verified/tests.log"
npm run build
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs
DQB_QA_OUT="$QA/verified/overlap" node qa/attack-ground.mjs
DQB_QA_OUT="$QA/verified/hardness" node qa/hardness.mjs
DQB_QA_OUT="$QA/verified/impacts" node qa/impacts.mjs
DQB_FIELD=1 DQB_FULL_ROUTE=1 DQB_QA_OUT="$QA/verified/repair-town" node qa/repair-town.mjs
DQB_QA_OUT="$QA/final/waves-release" node qa/encounters.mjs --field --waves --fast-waves
DQB_QA_OUT="$QA/final/bosses-release" node qa/encounters.mjs --field --bosses
node scripts/report-melee.mjs "$QA" dist
```

## 仍有边界

依据来自本机构建的静态分析与本地素材。尚未用 Windows 原版逐帧并排录制。第三人称使用 Web 镜头水平朝向再做近身转向辅助。物件访问优先级、投射物按 0.05 格细分的碰撞、斜坡边界和首领的特殊碰撞仍有近似。部分粒子、数字、死亡淡出与龙王最终演出仍由 Web 实现，完整状态组合和特殊强化战技尚未逐一验证。本次没有测试安卓或 iOS。
