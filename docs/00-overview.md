# 00 · 目标、约束与证据地图

## 1. 目标

把 DQB1（Windows x86-64 / Unity 2021.3 IL2CPP）移植为纯 Web 游戏，保留真数据表、真内容（4 章）、真资产上屏。呈现层按 Web 适配；不是重制、不是逐像素对齐。

## 2. 硬约束

| 约束 | 含义 |
|---|---|
| 桌面优先 | 桌面横屏先验收；安卓横屏第二；iOS 暂缓 |
| 纯 Web | TypeScript + Vite + three.js r187（WebGPU/TSL，WebGL2 回退） |
| 真数据 | 原表、原任务、原地图、原音频/模型；近似必须标注 |
| IP 红线 | 原版素材只进本地/私有构建；不提交、不公开分发 |
| 可复现 | 命令、日志、回执、截图、补丁、版本落盘 |
| 默认无头 | 浏览器 QA 用 headless/后台；前台窗口需申请 |

## 3. 当前基线（2026-12-13）

- 构建 `index-CwBvP4Yu.js`（W29 站台/蓝图对齐后）；类型检查通过；100 文件 / 909 测试。
- 资产 3255 项 / 341.10 MiB；342 关卡。
- 同一 QA 槽实走：`#1 → #2 → #3 → #5 → #6 → #9 → #10`。
- 四章自然通关未验收；#10 有标注的 QA 材料给予（蓝油 1、坚韧的草 2）。

## 4. 证据地图

| 问题 | 入口 |
|---|---|
| 当前可玩/复测/陷阱 | `HANDOFF.md` |
| 时间线与修正假设 | `HISTORY.md`、`docs/10-history.md` |
| 世界生成 | `spec/worldgen.md`、`spec/terrain.md`、`engine/README-WAVE16/17-WORLDGEN.md` |
| 过场/命令流 | `spec/event-scenes.md`、`spec/cinematics.md`、`README-WAVE16/17-CUTSCENE.md` |
| 玩法/章节/对话 | `spec/gameplay.md`、`spec/stages.md`、`spec/dialogue.md` |
| 近战/受击 | `engine/README-WAVE26-*.md` |
| 同档主线 | `engine/README-WAVE27-WEB.md`、`engine/qa/w27-*.json` |
| 移动端预算 | `spec/mobile.md` |
| 打包 | `spec/pack.md` |
| 法务/来源 | `docs/09-legal-provenance.md` |
| 假设登记（盲猜/U/A/Q） | `docs/12-assumption-register.md` |
| 蓝图/工作台原生 RVA | `docs/13-blueprint-and-station-native.md`、`artifacts/ghidra/` |
| PS 家族移植 | `docs/11-ps-family-porting.md` |

## 5. 产物地图

| 目录 | 内容 |
|---|---|
| `engine/` | 运行时、测试、QA 脚本、资产同步 |
| `pipeline/` | 离线提取/导出（只读输入） |
| `spec/` `contract/` | 规格与接口契约 |
| `docs/` | 目标/数据/运行时/坑/路线/可复用/PS 考古 |
| `methodology/` | SOP、管线、Gate、清单 |
| `logs/` | 决策、active、里程碑、Agent |
| `artifacts/` | 日志、QA 回执/存档、截图、补丁 |
| `manifests/` | 环境、上游、文件哈希 |
