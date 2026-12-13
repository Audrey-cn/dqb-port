# DQB Web 移植研究

把《勇者斗恶龙 建造者》（DQB1，Windows x86-64，Unity 2021.3.4f1 + IL2CPP）移植为纯 Web 游戏。仓库同时保存**移植考古记录**：每次尝试的路径、失败原因、证据与可复用方法论。

> 运行时说明见 [`engine/README.md`](engine/README.md)；当前可玩基线、陷阱与复测命令见 [`HANDOFF.md`](HANDOFF.md)；时间线见 [`HISTORY.md`](HISTORY.md)。所有 Agent 必读 [`AGENTS.md`](AGENTS.md)。

## 当前状态（2026-12-13，W29 + Stage 0–4 + A–D + 1–3）

- 构建 `index-NjP7SClQ.js`；`npm run check` 通过；104 文件 / 922 测试通过；资产 3255 项 / 341.10 MiB。
- 同一 QA 冒险槽已连续实走：修墙 #1 → 火把 #2 → 空房间 #3 → 卧室 #5 → 桃柿果实 #6 → 收纳箱 #9 → 工作室 #10。
- #10 的蓝油与最后 2 份坚韧的草使用了标注的 QA 给予；蓝图施工/交付走正常输入。
- Stage 1：`findPath/talkToPippa` 已补 `targetY` 并离线找到匹玲同层邻格；两次定向 L1 分别卡 q9 站台与 q10 面板，两轮止损，干净 #5+#10 未闭环。
- Stage 2/3：毒沼/大炮/轨道/圣水模块 + 章二–四机制测试；`GameManager+0x12=m_uStageId/5=FREE_CRAFT`；Mac 无头 Mobile Emulation 2400×1080 HUD 零重叠、触控面板/摇杆/音频解锁、3 分钟 60 fps。
- 四章完整自然通关仍未验收。

## 目录

| 路径 | 内容 |
|---|---|
| `engine/` | TypeScript + Vite + three.js r187 运行时；`src/`、`tests/`、`qa/`、`scripts/` |
| `pipeline/` | Python 离线提取/导出（UnityPy、Ghidra、ffmpeg、AssetRipper GLB） |
| `spec/` | 世界生成、玩法、章节、对话、内容审计、移动端、打包等规格 |
| `contract/` | 数据/美术/音频/UI/世界接口契约 |
| `ui-lab/` | 原版 UI 布局/图集提取与试验产物 |
| `docs/` | 目标、数据、运行时、坑、路线、可复用资产、法务、假设登记、PS 家族移植考古 |
| `methodology/` | SOP、管线、Gate、检查清单 |
| `logs/` | 决策、runs.csv、active 任务、日期里程碑、Agent 日志 |
| `artifacts/` | 日志、QA 回执/存档、截图、补丁 |
| `manifests/` | 环境、上游引用、文件哈希 |
| `.learnings/` | 工具链/逆向错误与经验（历史） |

## 记录规则（摘要）

- 每个有意义步骤立即写 `logs/active/<RUN_ID>.md`；命令输出进 `artifacts/logs/`。
- QA 回执/存档/截图复制进 `artifacts/`，不留在 `/tmp`。
- 失败必须保留；重跑用新 `RUN_ID`，不覆盖旧记录。
- 代码改动必须有说明与验证；近似算法必须在注释 + 文档标注。
- **默认 headless/后台 Playwright，不打开可见 Edge 窗口**；需要前台调试先向用户申请（脚本用 `DQB_FOREGROUND=1` 才可见）。
- 不 commit/push、不发布、不提交原版素材；原件只读。

## 许可与素材

本项目为研究/移植用途。原版游戏素材、提取物、构建产物只保留在本地私有环境，不随仓库分发。BYOG。详见 [`docs/09-legal-provenance.md`](docs/09-legal-provenance.md)。
