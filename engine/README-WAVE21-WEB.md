# W21 桌面 Web 对照与试玩

2026-12-12 · [本机预览](http://127.0.0.1:4188/) · [实测摘要](qa/w21-desktop.json) · [逐系统核对](README-WAVE21-PARITY.md)

这是横屏桌面测试版。核查依据为工作区的 Windows Unity 游戏、IL2CPP 反编译结果、原始资源包与数据表。没有完整 C# 工程，未让原生客户端和网页执行同一整段输入做逐帧比对。以下分别记录静态规则、浏览器执行和离线推演。

## 先试什么

已有网页在游戏中可按 B 存档，再刷新。直接打开根网址进入标题。浏览器限制自动播放时，点击或按回车进入有音乐的菜单。已有存档选「继续冒险」，想重看开场选「新的冒险」，旧档保留。

| 按键 | 作用 |
|---|---|
| WASD | 普通移动，在空旷平地进入跑动动作 |
| 按住 Z + 方向 | 慢走。原版左右 Ctrl 也已映射，浏览器可能抢占 Ctrl+W 等组合键，建议用 Z |
| 按住 Shift + 方向 | 冲刺 |
| 空格、E | 跳跃、交谈或翻页。委托的接取或交付按钮在最后一页出现 |
| G、X | 选择装备部位后选择物品。退格卸下，X 切换武器与工具 |
| C、I、M | 制作、背包、时钟与指南针。M 显示章节、朝向和进行中的委托，尚无完整地形图 |
| J、T、B | 委托、旅行和行囊、手动保存。普通模式没有飞行开关 |

## 速度与坡面

原版默认键位来自 StandaloneWindows64 的 `bd3e6c281b8d5ef03a17c255116a182d.bundle`，InputActionAsset 6723299170984821925。核查 [本地移动分析](../pipeline/out/spec/w21-move) 与 [前一轮移动分析](../pipeline/out/spec/w20-move)。此前把表第 7 行的 1.30 当成了普通键盘速度，并让 Shift 仅到达 4.4。

1. `ISKeyboardManager.OnUpdate`（0x88DC70）归一化方向键，Walk 把输入幅度减半。普通按键幅度为 1，慢走为 0.5。
2. `CalcMoveMagnitude`（0x613130）按 GameConfig 615、616、617 把幅度从 0.22–0.95 映射为 0–1 并套用第 3 种曲线。设归一化值为 t，前半段用 2t²，后半段用 1−2(1−t)²。
3. `Player.InitializeParameterFromExcel`（0x666F50）、`GetMaxMoveSpeed`（0x665FE0）、`DefaultState.UpdateMove`（0x3E56D0）及第 8、618 行给出基础 4.4、冲刺倍率 1.35。第 6 行的 0.6 用于步态分界。上述数值限常规移动，状态、地形等特殊倍率另计。

| 输入 | 按原版计算的格/秒 | Edge 实测峰值 |
|---|---:|---:|
| 慢走 | 1.294652 | 1.294652 |
| 普通 | 4.4 | 4.4 |
| 冲刺 | 5.94 | 5.94 |

`checkAutoClimb`（0x3E7FD0）接收曲线后的强度。慢走约 0.294，低于 0.89，不能自动翻过一格高的直墙，仍能走有连续坡面的台阶。[楼梯报告](README-WAVE21-STAIRS.md) 记录了脚印跨列时被相邻底座挡住的原因。WebGPU 和 WebGL2 各 78 趟往返，实测没有回退或卡停。另有 122 次并排接缝和 19 次中心接缝受上方原始实体限制，尚需在原作同坐标核对。鞋底可能被阶沿局部遮住，未做逐脚贴地。

## 手持与数量

- [动作与装备](README-WAVE21-GRIP.md) 追到搬方块与持装备动作重名的问题。读取原版 705 条时间轴，核对 25 个物品和空手的地面与跳起首击。男女主角各 21 个片段，18 个由当前移动和动作逻辑直接调度。源主角动作 151 个，缺口集中在事件、制作及专用动作。握持检查覆盖 23 件右手模型和 7 款盾，共 170,838 次姿态采样。没有逐一穷举每一对左右手组合。
- [材料与数目](README-WAVE21-COUNTS.md) 记录瞄准、配方、行囊及交付的规则差异。瞄准信息分别列产量、持有、当前追踪目标需求和受损耐久。736 条有效配方逐条扣料，15 项交付型委托实际扣料，8 项持有型只检查。原作分箱、设计图逐格统计仍未实现。
- [任务与场景](README-WAVE21-PARITY.md) 按 402 个阶段入口统计，已从 402 页扩至 2982 页。原表按入口累计 3228 条对白，包含互斥路径。尚未实现全部确认分支与恢复效果。16 个居民的 48 句闲谈已按原章节和谈话序列逐句还原中文。匹玲首个委托在 12 页后可接取，重载再读 6 页未重复发奖。
- [战斗核查](README-WAVE21-BATTLE-AUDIT.md) 记录基础表正确但运行时数值变化的原因。简化战斗、地点触发器、居民日程与演出仍限制整章体验。146 项材料及依赖推演假设能到达地点并获胜，不是四章连续通关记录。

## 音乐与音效

原版 `UIAgentTitle.InitializeTitleMenu`（0x6EC5C0）经 `UISoundManager.PlayBGM`（0x720820）传入 BGMAsset 第 14 项。之前播放第 20 项一次性序曲。现在按第 14 项播放 bgm_2，循环 1.909–34.777 秒，使用原表非 PSG 的 0.44 音量并保留总线设置。验证菜单未移动光标前已有输出，跨 35 秒只有一个播放源，开场视频接管音频，返回后恢复。第一章标题、王座、墓室、洞外、城镇夜间依次为 2、6、18、3、22，Opus 和强制 AAC 回退均实测。计时以浏览器启动音源为准，不含音箱延时。

[全库校验](../pipeline/av/audit_audio_bank.py) 使用本地 AWB 原始 HCA，经 clHCA 解码为参考 PCM。用 FFmpeg 在相同采样率还原 Web 文件，按原顺序比较全部通道，不调整开头、相位或峰值。702 条源音频共 5795.524 秒，两个编码共 1404 份文件。针对低相关片段调整转码，AAC 低于 0.85 的条目从 7 变为 0。se_148、se_150 的源数据即静音，单独检查。以下为非静音波形的余弦相似度，不能代表听感、音量、整套混音或游戏还原率。

| 类别 | Opus 中位 / 最低 | AAC 中位 / 最低 |
|---|---:|---:|
| 60 首音乐 | 0.99566 / 0.94436 | 0.99598 / 0.96163 |
| 640 个有声效果 | 0.98930 / 0.91268 | 0.99217 / 0.94026 |

## 解码和性能的边界

[骨架审计](scripts/audit-player-bindings.py) 对男女两套主角的全部 151 个源片段逐一解码。每套共 24,957 条变换绑定，23,991 条能直接找到骨骼。其余 966 条在各自片段中为常量，涉及 6 个用途尚未确认的节点哈希。未观察到丢失的动态变换。31 个片段关联隐藏装备指令，8 个关联场景道具，不能直接给所有片段套同一套握持规则。

本机 Edge 159.0.4402.55 最终构建 `index-BIS1n_vu.js`。普通档第一章从加载界面关闭到再过 1.2 秒共 5.78 MiB、110 次请求。WebGPU 洞穴走跳约 7.6 秒，1440×900 与 2880×1800 均为 60 FPS，帧间隔 P99 均 16.8 ms。另在独立 QA 档逐帧等待 GPU 队列完成，两档各 180 次，P95 分别 2.3 与 2.7 ms。该项仅测渲染提交与完成，未计入整套模拟和合成。关闭浏览器帧率限制的结果只反映回调频率，不据此推算显示器实际刷新率。未验证持续战斗和高刷屏上的稳定表现。

## 复验

下列命令在 engine 运行。原始数据、模型与音频仅用于本地构建。同步后主清单中部分表、场景物件及首场角色使用 gzip，构建时为主清单另生成压缩文件。界面同步已纳入主流程。加载器检查 gzip 文件头，兼容托管服务预先解压。测试使用单独的浏览器档案。

```sh
node scripts/sync-real-assets.mjs
npm run check && npm run test && npm run build
node scripts/verify-wave8-assets.mjs && node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs
node scripts/audit-parity.mjs
node scripts/audit-player-clips.mjs --native
../.venv/bin/python -I scripts/audit-player-bindings.py
../.venv/bin/python -I ../pipeline/av/audit_audio_bank.py --out /tmp/dqb-w21-audio.json
# 4188 已有预览时无需另启服务
export DQB_BASE=http://127.0.0.1:4188/
export DQB_PLAYWRIGHT=/tmp/dqb-cold/test.cjs
node qa/desktop.mjs
node qa/cold-desktop.mjs
node qa/desktop-frames.mjs
node qa/gpu-headroom.mjs
node qa/edge-motion.mjs
node qa/stairs.mjs
DQB_WEBGL=1 node qa/stairs.mjs
node qa/grip.mjs --strikes --gallery
node qa/equipment.mjs
node qa/counts.mjs
node qa/hardness.mjs
node qa/quest-dialogue.mjs
node qa/audio-desktop.mjs --loop
node qa/audio-desktop.mjs --keyboard --aac --title-only
node qa/scene-audio.mjs && node qa/scene-audio.mjs --aac
node qa/desktop-walk.mjs --gear
node qa/desktop-walk.mjs --stairs
```

两段有声录像分别预设装备与城镇起点、洞穴楼梯边线起点，其后通过实际按键移动。录像输出为 30 fps，帧时间独立测量。开场视频经本机预览服务读取，未复制进分发目录。没有改动用户存档、手机设置和原始游戏目录。
