# 10 · 历史与考古（详细）

## 1. 初始问题

1. 只有 Windows x64 Unity/IL2CPP 构建，能否在纯 Web 保留逻辑与内容？
2. 数据/资产的大头是什么？如何分工？
3. 哪些「看起来能跑」的假设后来被推翻？

## 2. 体量与分工

- 逻辑/文本占比很小，媒体/美术是大头；因此先做**数据/资产管线 + 垂直切片**，不是先写玩法框架。
- 数据表（GOP）与 AssetRipper GLB 可并行；UI 用布局/图集数据驱动。
- 渲染先证明 WebGPU/TSL + WebGL2 回退，再逐波补内容。

## 3. 路线矩阵（Web）

| 路线 | 做法 | 结果 |
|---|---|---|
| R1 | 引擎重实现 | 可控但重建逻辑，不符合「移植」 |
| **R2** | **真表/真资产 + 自研 Web 运行时** | **采用** |
| R3 | 云游戏/串流 | 不现实，且非本地 |
| R4 | 模拟器/容器 | 不可行，无 Web 执行层 |

## 4. 被修正的假设（防返工）

| 假设 | 实际 | 证据 |
|---|---|---|
| `Item._Icon` 可当图标 | 实际 `art/icons/index.json` item→icon→png | `spec/content-audit.md` |
| BGParts 模型可无材质直接上屏 | 需换 MeshBasicMaterial/保留材质 | `README-WAVE2/6` |
| 255 是普通方块 | 255 = bgPart 占位 | `HANDOFF.md` §6.5 |
| 旧 GLB 逆绑定矩阵可直接用 | 行主序需转置 | `README-MODEL-LAYOUT.md` |
| fixture DQBW 与真实 DQBW 同布局 | 20 字节头 vs 32 字节头 | `contract/world/README.md` |
| 同档 QA 脚本跑完能续跑 | 临时 profile 关闭即丢 | W27 存档导出/注入 |
| 蓝图必须手工摆 843 锚点 | 每张图有「按图施工」 | `README-WAVE27-WEB.md` |
| 史莱姆可稳定取蓝油 | 会游走出可达区 | `logs/2026-12-13-w28-q10.md` |
| 可见 Edge 才算验证 | headless 可完成 | `AGENTS.md` |

## 5. 关键证据索引

- 构建：`engine/dist/assets/index-CEAflAFM.js`；清单 3255/341.10 MiB。
- 测试：99 文件 / 907 项（`artifacts/logs/` 可补）。
- 同档主线：`engine/qa/w27-mainline.json`（19 步）、`w27-q10.json`（#10 接取/勘测）。
- #10：`artifacts/qa/w28-q10-materials.json`、`w28-q10-build.json`、`w28-q10-deliver.json`。
- 截图：`artifacts/screenshots/`。
- 决策：`logs/decisions.md`。
- 规范：`methodology/SOP.md`、`GATES.md`、`CHECKLIST.md`。

## 6. 未完成 / 未验证

- 四章自然连续通关。
- 11 个缺露天地面场景、95 宝箱逐个、钓鱼完整战斗、66 类球碰撞。
- 安卓真机、慢网、90/120 Hz 实显。
- #10 的蓝油/最后 2 草为标注 QA 给予；需后续用自然路径替换。
