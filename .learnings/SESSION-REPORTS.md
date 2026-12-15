# 后台任务回收（自动）

机制说明：

- **Agent 子代理**：完成时由宿主自动通知主会话（无需轮询）。
- **独立会话（CreateSession）**：结束时不推送事件，必须轮询 `ListSessions` / `WaitSessions`。
- 为解决后者，配置了一个每 10 分钟运行一次的定时任务：它列出 DQB 会话、读取刚结束会话的结论、核对产物是否存在，并**覆盖写本文件的状态区**（`## 当前状态` 之后）。人工（主会话）在下一轮直接读这里即可回收。

## 当前状态

检查时间：2026-12-12 13:35 (+0800)　总览：4 个会话 idle（其中 2 个产物未完成）；1 个 Agent 运行中（不在会话列表）

### 会话
- [idle] **DQB · spec-R4（MiMo Pro）** — 当前任务 W9-DIALOGUE（actor 对白表 + owner→体模映射）。**产物缺失**：`pipeline/out/data/runtime/actor_dialogue.json`、`town_npc_bodies.json`、`spec/dialogue.md` 均不存在 → 可能处于回合间隙，下轮复查；若持续缺失则 BLOCKED。
- [idle] **DQB · ui-lab（MiMo Pro）** — 当前任务 W8-TEX（WebP 转换）。产物 `pipeline/out/art/bgp/textures-webp/` 已有 **113 个 .webp**，但 `index.json` 尚未生成 → 进行中/回合间隙。
- [idle] **DQB · W3-engine（ARK Flash）** — 无新结论；其产物（README-WAVE3/4/5/6/7、215→217 测试）已在早前回收。
- [pinned, idle] **每10分钟回收 DQB 后台会话状态** — 本巡检自身。

### Agent（自动通知，无需轮询）
- **W8-ENGINE（ARK）** — 运行中：`engine/dist/index.html` 于 13:34:15 重建；`engine/public/assets/real` 已增至 **202M**（sync 正在重写，切 `pack/ch1` + 补 ch2–4 起步关）。`engine/README-WAVE8.md` 尚未生成。

### 产物存在性（只读核对）
- `engine/README-WAVE2..7.md`：存在（7 份）；`README-WAVE8.md`：缺失（任务未完成）
- `spec/`：terrain / gameplay / stages / mobile / pack / content-audit / cinematics 共 7 份，均存在；`spec/dialogue.md` 缺失
- `contract/`：art / av / data / world / ui（+ `ui/ENGINE-INTEGRATION.md`）均存在
- `pipeline/out/pack/ch1`（28.95MiB，校验 PASS）、`pipeline/out/data/runtime/{stages,quests_all,content_index,audit}.json`、`pipeline/out/av/{cue_map,video/usage}.json` 均存在
- 最近 60 分钟新增：`pipeline/out/art/bgp/textures-webp/*.webp`（W8-TEX）；`engine/dist`（W8-ENGINE 重建）

### 需人工/主会话关注
- `BLOCKED(暂定)` spec-R4：W9-DIALOGUE 产物未落盘（等下一巡检确认是否真阻塞）
- `BLOCKED(暂定)` ui-lab：W8-TEX 的 `index.json` 未落盘
- 已知清理项（等用户决定）：`engine/public/assets/real` 中约 12.3MB 旧命名/未引用文件；`.tools` 与 `pipeline/out` 可在项目完成后整体回收
