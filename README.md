# DQB Web 移植研究

把《勇者斗恶龙 建造者》（DQB1，Windows x86-64，Unity 2021.3.4f1 + IL2CPP）移植为纯 Web 游戏。仓库同时保存**移植考古记录**：每次尝试的路径、失败原因、证据与可复用方法论。

> 运行时说明见 [`engine/README.md`](engine/README.md)；当前可玩基线、陷阱与复测命令见 [`HANDOFF.md`](HANDOFF.md)；时间线见 [`HISTORY.md`](HISTORY.md)。所有 Agent 必读 [`AGENTS.md`](AGENTS.md)。

## 当前状态（2026-12-14，v2.1 主机 UI 重制 checkpoint）

- **v1.5（已验收）**：三态输入（键盘/触屏/手柄）、非阻塞横屏、扇形触控+浮动摇杆+自定义布局编辑器、Xbox 全键映射、JRPG 单折叠菜单、拇指弧三键、幽灵预览、主机 UI 皮肤、压缩定稿（dist 307.66 MiB dual / ≈242.7 opus-only）；详见 `logs/active/20261214-053434-v15.md`。
- **v2.0（已验收）**：Stage 0 视觉微瑕清零；Stage 1 TSL 画质跃迁高档位四件套（`?v2fx=0|1`，low/medium 零开销）；Stage 2 极限压缩调研（Meshopt safe 11/11、dist Top15、批处理阈值不采用）；报告 `docs/v2.0-{meshopt-report,dist-audit,stage2-report}.md`。
- **v2.1（本 checkpoint）**：主机原生 UI 全 8 屏视觉统一重制——废除变形光栅 9-slice 壳（SP_Button70/BS_Craft_*），落地 A+B 融合矢量设计系统（`console-vector.css/ts`：`--dq-shell-*` 令牌 + SVG 四角浮雕 + 三态键帽）；制作工坊 1:1 theme-AB（可制作优先 4 列格阵 + 羊皮详情卡 + 批量步进器）、背包矢量钮 + ×N 角标修复、装备纹章标题 + 双金丝、对话金边胶囊 + 呼吸箭头、委托/旅途/抽屉/标题统一；桌面 1280×720 + 手机 852×393 × 6 屏实拍 12 张自检 0 拉伸椭圆/0 灰边/0 裁切/0 重叠（`artifacts/screenshots/v2.1-console-ui/`）。
- 构建基线 `index-Rxh39l1A.js`（v2.1 checkpoint）；119 文件 / 1072 测试、v15-stage1/touch/final-visual 回归 0 退化（false 集合与基线一致）。废弃 9-slice 排除已评估（72 文件 460.7 KiB、模拟 dist 307.66→307.21 MiB）**未合入待拍板**；原版图标 `real/icons/*.png` 100% 保留。

- 构建入口 `index-DbJ1aOUX.js` 723.51 kB + `three-Bd0V5MFw.js` 901.40 kB（拆分前单包 1,625 kB；零 chunk 告警）；`npm run check` 通过；109 文件 / 936 测试通过；资产 3255 项 / 341.10 MiB。
- Step 1：圣水按 Ghidra `HolyWaterEffect.ConvertObject`（RVA 0x5C3FA0）实现 `_HolyWaters[0]`/顶面列全表净化；大炮 1369 点火/抛物线/爆炸/怪物伤害、矿车 1387/1388 上车/行驶/下车已接入 `play.ts`。
- Step 2：章二 38、章三 43、章四 21 任务全链真子系统仿真（真实 ChunkStore/房间/图纸/Defence/BossFight/SaveStore）；自由建造四章系统存档继承、全配方解锁、stage 5 站点边界；109 文件 / 936 项。
- Step 3：`qa/verify-all-worlds.mjs` 五世界（四章据点 + 知晓岛）0 pageerror、真实移动、存档回档漂移 0、各 1 张实景截图；`qa/mobile-emulation.mjs` 触控真实挖 1 格/放 1 格/命中怪物掉血，3 分钟 60 fps。
- 同一 QA 冒险槽已实走 #1→#9、#10 已接取；**干净自然 #5+#6+#9+#10 的最终 L1 以 `logs/STATUS.md`/`logs/active/` 最新 RUN 为准**（QA 给予一律单列）。
- 四章完整自然通关与真机 Adreno/Vulkan 仍未验收；五世界为 QA URL 直入，不是自然章节推进。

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
