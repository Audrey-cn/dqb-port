# W18 桌面 Web 测试版

2026-12-12，本地构建 `index-DU6f13aN.js`。当前优先做电脑端横屏。安卓浏览器列为第二平台，竖屏只暂停并提示旋转。暂不做 iOS 模拟。

## 试玩

打开 [本地标题页](http://127.0.0.1:4188/)。切回已打开的旧页面时先刷新。请保持域名和端口一致，浏览器按来源存储进度。

- 初次选择「开始冒险」。已有进度时点「新的冒险」建立独立存档。「继续冒险」保留旧进度，「读取存档」可以切换。旧版跳过开篇的存档不会自动回到王座。
- 点「开启声音」解锁浏览器音频。标题页可单独播放「开场动画」。新游戏的故事开头从王座接到墓室苏醒，两者可分别体验。
- WASD 移动，Shift 跑，空格跳。点击画面锁定鼠标，Esc 释放。V 切换视角。左键挖掘或攻击，右键放置，滚轮或 1–9 切换物品。
- E 交互或推进对话，Esc 跳过当前演出。洞穴教学时 K 会略过余下教学，第一次体验建议跟着提示做。走满 20 格后去标记处拾取花瓣，在树墩旁按 E 制作药膏，按 E 使用。拾取树枝后回树墩制作并装备，再挖五块土，按标记搭两级台阶出洞。
- J 委托，C 制作，I 行囊，R 检查房间，M 地图，T 旅行，B 保存。旅行面板可以保存并返回标题。普通存档初始只有破衣，体力 15。飞行限显式 `?qa=1` 的调试会话。

## 本机运行

已有本地资产时，在 `engine/` 执行以下命令。4188 已有服务时直接打开标题页即可。Vite preview 会读取重新构建的 dist。

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4188 --strictPort
```

本地资源来自用户提供的 Windows 游戏，保持私有。修改导出表、角色或道具后，在完整的本机 `pipeline/out` 环境中执行 `node scripts/sync-real-assets.mjs` 再构建。此命令依赖根目录的 Python 虚拟环境。只改 TypeScript 无需重导资产。完整本地清单上限为 308 MiB，首载单独计量。不要将本机原始文件、运行资源或 dist 发布到远程。

## 桌面验证

五项构建检查及附加审计可在 `engine/` 重跑。浏览器脚本使用单独的空配置，不会读写日常浏览器存档。默认使用 macOS Edge，可通过 `DQB_EDGE` 指定浏览器文件。Playwright 可以放在项目外，`DQB_PLAYWRIGHT` 指向其安装目录的 package.json。

```sh
npm run check
npm run test
npm run build
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs

export DQB_BASE=http://127.0.0.1:4188/
export DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json
DQB_QA_OUT=/tmp/dqb-start node qa/desktop.mjs
DQB_QA_OUT=/tmp/dqb-walk node qa/desktop-walk.mjs
DQB_QA_OUT=/tmp/dqb-cold-run node qa/cold-desktop.mjs
DQB_QA_OUT=/tmp/dqb-route node qa/journey.mjs
DQB_QA_OUT=/tmp/dqb-opus node qa/audio-desktop.mjs
DQB_QA_OUT=/tmp/dqb-aac node qa/audio-desktop.mjs --aac
DQB_QA_OUT=/tmp/dqb-room node qa/torch.mjs --bedroom
DQB_QA_OUT=/tmp/dqb-islands node qa/islands.mjs
DQB_QA_OUT=/tmp/dqb-combat node qa/encounters.mjs
```

录制脚本使用浏览器标签页画面及游戏自己的音频输出，无需麦克风。默认调用本机虚拟环境内的 imageio-ffmpeg，也可以设置 `DQB_FFMPEG`。录制结果只保留在本机。

[浏览器结果摘要](qa/w18-desktop.json)和[验收记录](ACCEPTANCE.md)区分实际输入、调试辅助与数据推演。

| 覆盖范围 | 实测和边界 |
|---|---|
| 普通新档 | 标题、龙王、苏醒、F 保持步行、墓室起跳、存档与切换。另一路用 K 跳过余下教学，接取委托，调查材料，旅行到城镇并读档返回。对白快进过。 |
| 模型与动作 | [模型报告](README-MODEL-LAYOUT.md)列出两个渲染后端的固定机位对照。行走、跑步按碰撞后的实际位移驱动，步距来自 c001 脚部轨迹，约 0.44 和 1.47 格。动作测试在另一个调试场景读取混合器。碰墙、斜视角、装备动作及植被细闪仍需连续录像对照。 |
| 剧情 | [过场报告](README-WAVE18-CUTSCENE.md)记录教学的 14 段事件和镜头。王座使用坐姿循环，苏醒使用待机，专属说话及起身动作尚缺。 |
| 音频 | [音频报告](README-WAVE18-AUDIO.md)记录原曲与音效索引。测得浏览器音频图的非零输出，未验证实际扬声器、所有曲目切换和混音。 |
| 任务 | [进度报告](README-WAVE18-PROGRESSION.md)覆盖 146 项的依赖和材料推演。修墙、制火把、点亮房间、摆两张床与重载用过辅助定位。战斗脚本预置任务和装备。旅行、救援、治疗和图纸仍有面板代办。 |
| 世界 | [地形报告](README-WAVE18-WORLDGEN.md)记录边界曲线、噪声和出生点验证。岛屿与独立场景尚未拼接成完整连续世界。普通模式为 11 个独立场景补了临时地面。 |

## 桌面版达到可交付状态还需要什么

1. 从新档出发，不用 K、调试传送、物品注入或状态改写，逐步走完教学、修墙、寝室、首场防御战。中途退出再进也能继续。保留路线、失败点和修复前后的截图。
2. 用同一路线对照原作的镜头、每步距离、足音、持物、光照和材质。优先处理移动中残余闪烁，补开场专属表演和事件音乐。
3. 把旅行面板中的代办事件接回实际地图和人物，核对地形、材料、制作台、战斗和章节切换。逐章从正常存档跑到结局再验收。完成这组桌面验证后再复测安卓横屏。
