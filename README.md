<p align="center">
  <img src="https://github.com/Audrey-cn.png?size=96" width="64" height="64" style="border-radius: 50%;" alt="Audrey-cn" />
</p>

<h1 align="center">Dragon Quest Builders — WebGL / Three.js Port Research</h1>
<p align="center">
  <strong>《勇者斗恶龙 建造者》（DQB1）Web 端 Three.js 移植与主机级交互/渲染研究</strong><br/>
  <sub>Maintained by <a href="https://github.com/Audrey-cn">@Audrey-cn</a> · Non-Commercial Educational &amp; Preservation Research · Strict BYOG</sub>
</p>

---

> [!IMPORTANT]
> **开源学习与研究声明（Open-Source Study & Research Disclaimer）**
> - 本项目仅为**非商业性的 WebGL / Three.js 渲染管线、体素建造引擎、跨平台三态输入（触屏/手柄/键鼠）与主机级 UI 还原技术研究项目**。
> - **本仓库不包含任何原版游戏资产、模型、贴图、音频、字库或二进制可执行文件，也不提供任何原版游戏数据包的下载链接。**
> - 《勇者斗恶龙 建造者》（Dragon Quest Builders）及相关商标、角色、美术与音视频内容之全部知识产权均归 **SQUARE ENIX / ARMOR PROJECT / BIRD STUDIO** 所有。
> - 运行本项目必须遵循 **BYOG（Bring Your Own Game）** 原则：仅限使用者从**本人合法拥有的正版 PC 版**中通过本仓 `pipeline/` 脚本自行提取资产并在本地浏览器运行。详见 [`docs/09-legal-provenance.md`](docs/09-legal-provenance.md)。

---

## 项目亮点（v2.3 基线 · 119 文件 1,075 测试 PASS）

- **v1.5 三态输入与移动端原生操控**：键盘 / 触屏 / Xbox 手柄三态自动切换、非阻塞横屏、扇形触控 + 浮动摇杆 + 自定义布局编辑器、JRPG 左上角折叠菜单、方块幽灵预览与挖掘/放置合一。
- **v2.0–v2.2 渲染与压缩管线**：Three.js r187 + TSL 画质跃迁四件套（`?v2fx=0|1`）、斜面光照衰减修复、Opus-only 默认构建与离线压缩管线。
- **v2.1–v2.3 主机级 UI 与章节主线验证**：全 8 屏主机矢量 UI 统一重制、第一章主线 `#1→#10` 闭环验证与四章主线链地图（五世界 0 `pageerror`，119 文件 1,075 测试全绿）。

> 运行时说明见 [`engine/README.md`](engine/README.md)；当前基线与复测命令见 [`HANDOFF.md`](HANDOFF.md)；完整进度见 [`logs/STATUS.md`](logs/STATUS.md)；所有 Agent 必读 [`AGENTS.md`](AGENTS.md)。

---

## 目录结构

| 路径 | 内容 |
| :--- | :--- |
| `engine/` | TypeScript + Vite + Three.js r187 运行时；`src/`、`tests/`、`qa/`、`scripts/` |
| `pipeline/` | Python 离线提取/导出管线（UnityPy、ffmpeg、AssetRipper GLB） |
| `spec/` | 世界生成、玩法、章节、对话、内容审计、移动端、打包等规格 |
| `contract/` | 数据/美术/音频/UI/世界接口契约 |
| `ui-lab/` | 原版 UI 布局/图集分析与试验产物 |
| `docs/` | 目标、架构、坑、路线、法务（`09-legal-provenance.md`）与移植考古 |
| `methodology/` | SOP、管线、Gate、检查清单 |
| `logs/` | 决策、runs.csv、active 任务与里程碑日志 |
| `artifacts/` | 测试日志、QA 回执与验收截图 |

---

<p align="center">
  <sub>Created &amp; maintained by <a href="https://github.com/Audrey-cn">Audrey-cn</a> for technical research and preservation study only.</sub>
</p>
