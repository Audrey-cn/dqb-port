<p align="center">
  <a href="https://github.com/Audrey-cn">
    <img src="https://github.com/Audrey-cn.png?size=128" width="76" height="76" style="border-radius: 50%;" alt="Audrey-cn" />
  </a>
</p>

<h1 align="center">Dragon Quest Builders — WebGL / Three.js Port Research</h1>

<p align="center">
  <strong>《勇者斗恶龙 建造者》（DQB1）Web 端 Three.js 移植与主机级交互/渲染研究（v2.4）</strong><br/>
  <sub>Maintained by <a href="https://github.com/Audrey-cn">@Audrey-cn</a> · Non-Commercial Educational &amp; Preservation Research · Strict BYOG</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Engine-Three.js%20r187%20%2F%20TSL-2b4c7e?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js" />
  <img src="https://img.shields.io/badge/Input-Touch%20%7C%20Gamepad%20%7C%20Keyboard-5a4b81?style=flat-square" alt="3-Mode Input" />
  <a href="https://github.com/Audrey-cn/dqb-port/blob/a06a9b7f89cdb0d41c2ee170e80e1c447e3d7954/logs/STATUS.md#L6"><img src="https://img.shields.io/badge/Vitest-122%20Files%20%2F%201018%20PASS-2e7d32?style=flat-square" alt="v2.4 本机 Vitest 摘要" /></a>
  <img src="https://img.shields.io/badge/Asset%20Model-Strict%20BYOG-1f6f54?style=flat-square" alt="BYOG" />
</p>

<p align="center">
  <img src="docs/showcase/00_hero_daylight_3d.webp" alt="DQB1 Web Port 3D Voxel Town & Bevel Lighting" width="92%" />
</p>

---

> [!IMPORTANT]
> **开源学习与研究声明（Open-Source Study & Research Disclaimer）**
> - 本项目仅为**非商业性的 WebGL / Three.js 体素建造引擎、TSL 后处理与斜面光照、三态跨平台操控与主机级 UI 还原技术研究项目**。
> - **本仓库不包含任何原版游戏资产、模型、贴图、音频、字库或二进制可执行文件，也不提供任何原版游戏数据包的下载链接。**
> - 《勇者斗恶龙 建造者》（*Dragon Quest Builders*）及相关商标、角色、美术与音视频内容之全部知识产权均归 **SQUARE ENIX / ARMOR PROJECT / BIRD STUDIO** 所有。
> - 运行本项目必须遵循 **BYOG（Bring Your Own Game）** 原则：仅限使用者从**本人合法拥有的正版 PC 版**中通过本仓 `pipeline/` 脚本自行提取资产并在本地浏览器运行。详见 [`docs/09-legal-provenance.md`](docs/09-legal-provenance.md)。

---

## 实机视觉画廊（Visual Showcase · Real BYOG）

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/showcase/01_craft_desktop.webp" alt="Desktop Parchment Workbench" width="100%" /><br/>
      <sub><strong>桌面端单层羊皮纸制作工坊</strong> · 高对比深棕墨 + 金缘选中印章 + 零网页多层嵌套框</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/showcase/02_craft_mobile.webp" alt="Mobile Touch Workbench" width="100%" /><br/>
      <sub><strong>手机端 2 列重排制作工坊</strong> · 触屏态零 PC 键帽泄露 + 清晰触控热区</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/showcase/03_dq_command_window.webp" alt="Classic DQ Command Window" width="100%" /><br/>
      <sub><strong>经典 DQ 深蓝金框命令窗口</strong> · 290px 紧凑无框双列主命令 + 古金线稿 SVG 图标</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/showcase/04_journey_panel.webp" alt="Journey & Quality Panel" width="100%" /><br/>
      <sub><strong>旅途与系统设定面板</strong> · 三档画质热切 + 手柄震动 + 视角与自定义键位</sub>
    </td>
  </tr>
</table>

---

## 核心技术特性（v2.4 Highlights）

| 模块 | 工程与体验亮点 |
| :--- | :--- |
| **主机级原生 UI（PR #2）** | 单层木纹羊皮纸制作工坊（桌面 4 列 / 手机 2 列真实重排 + 动态列数方向导航 + 触屏零 PC 键帽泄露）；经典 DQ 深蓝金框 290px 紧凑命令窗与全套古金线稿 SVG 图标；对白独立操作轨；顶层弹窗焦点栈精确还原 |
| **体素建造与三态操控（PR #3）** | 绿预览/落块/精准挖掘统一只读落块计划（含旋转占地、雪草替换与空腔防前景抢命中）；键盘 / Xbox 手柄 / 触屏三态单一设备所有权（绝不跨设备叠加移动轴）；合并攻击/挖掘与浮动摇杆 |
| **渲染画质与帧时间（PR #4）** | Three.js r187 + TSL `v2fx` 后处理动态热切挂卸载与 `Pass / Bloom / Blur` 显式释放（20 轮零泄漏）；斜面光照衰减修复；未截顶原始 RAF `p95 / p99` 真实帧时间遥测 |
| **存档安全与发版门禁（PR #1）** | 正式版隔离 URL 清档入口，区分坏档、无档与读档异常，通关后复核写入结果。[v2.4 本机验收摘要](https://github.com/Audrey-cn/dqb-port/blob/a06a9b7f89cdb0d41c2ee170e80e1c447e3d7954/logs/STATUS.md#L6)记录 122 个文件、1,018 项 Vitest 通过。 |

**为什么有的日志只通过了 6 项？** [较早的逐项日志](https://github.com/Audrey-cn/dqb-port/blob/a06a9b7f89cdb0d41c2ee170e80e1c447e3d7954/artifacts/logs/20261214-193250-v23-ui-fixes.log#L2-L11)中，菜单标题 `menuTitle` 和旅程详情 `journeyDetail` 未通过。[后续复测摘要](https://github.com/Audrey-cn/dqb-port/blob/a06a9b7f89cdb0d41c2ee170e80e1c447e3d7954/logs/active/20261214-193250.md#L48-L53)记录 UI 与音频断言 8/8 通过。读者可核对[八项判定条件](https://github.com/Audrey-cn/dqb-port/blob/a06a9b7f89cdb0d41c2ee170e80e1c447e3d7954/engine/qa/v23-ui-fixes.mjs#L258-L267)。最后一轮的逐项 JSON 未随仓公开，无法从早期日志复算这次 8/8。

---

## BYOG 本地快速启动

> 运行前请确保已将个人合法提取的本地资产置于 `engine/public/assets/`（仓库不包含任何原版游戏资产）。

```bash
cd engine
npm install
npm run build
npx vite preview --host 127.0.0.1 --port 4188
# 打开浏览器访问：http://127.0.0.1:4188/
```

---

## 工程复盘与可复用 AI 技能（Engineering & Reusable Skills）

- **深度工程复盘**：[`docs/engineering/porting-retrospective.md`](docs/engineering/porting-retrospective.md) — 收录 v1→v2.4 架构演进、6 个真实排障案例（坏档保护、羊皮纸墨色对比、DQ 命令窗定稿、落块计划统一、后处理释放与防假绿端口陷阱）。
- **开箱即用 Agent Skills（3 套）**（可直接放入 Claude Code / Codex / Antigravity 技能目录）：
  - [`skills/retro-console-ui-craft/SKILL.md`](skills/retro-console-ui-craft/SKILL.md) — **原生主机菜单复刻与做旧融合技能**
  - [`skills/console-to-touch-ux/SKILL.md`](skills/console-to-touch-ux/SKILL.md) — **主机移植移动端三态触控与单一所有权技能**
  - [`skills/game-port-perf-visual-compression/SKILL.md`](skills/game-port-perf-visual-compression/SKILL.md) — **帧率稳帧、动态后处理生命周期与极限压缩技能**

---

## 技术交流与联系（Contact）

欢迎对 **WebGL / Three.js 体素建造引擎、TSL 渲染管线、主机级 UI 复刻与三态交互工程** 感兴趣的同好通过 [GitHub Issues](https://github.com/Audrey-cn/dqb-port/issues) 或 GitHub 主页 [@Audrey-cn](https://github.com/Audrey-cn) 交流讨论。

<p align="center">
  <sub>Crafted by <a href="https://github.com/Audrey-cn">Audrey-cn</a> · For technical research, preservation study, and personal educational use only.</sub>
</p>
