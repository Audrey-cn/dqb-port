# AGENTS.md — DQB 移植研究 SOP（强约束）

> 所有 Agent / SubAgent / 协作者进入本仓库的必读约束。
> 目标不是「跑起来」，而是**可复现、可追溯、可交接、可提炼方法论**。
> 违反记录协议 = 任务未完成。

## 0. 开工前必读

1. `README.md`
2. `HANDOFF.md`（当前可玩基线、陷阱、复测命令）
3. `HISTORY.md`（时间线与被修正的假设）
4. `docs/00-overview.md`
5. `logs/decisions.md`（决策编号 D1、D2…）
6. `methodology/SOP.md`、`methodology/GATES.md`
7. `engine/ACCEPTANCE.md`（验收口径与证据分层）

## 1. 硬约束（不可协商）

- **项目定位**：把 DQB1（Windows x86-64 / Unity 2021.3 IL2CPP）移植为纯 Web 游戏；不是重制，不是「神似」再创作。
- **原数据优先（Data over Guess）**：任何行为、数值、坐标、格式、表结构、字段语义问题，必须先查原版证据链：原镜像/原版数据包（`DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/`，含 `DQB_Data` 与 AssetBundle）、`pipeline/out/data/gop/*Asset.json`、`pipeline/out/data/runtime/`、`pipeline/out/types/il2cppdumper`、`pipeline/out/ghidra`（Ghidra RVA / decomp）、`spec/**`、`contract/**`、`manifests/game-files.md`。**禁止凭经验、记忆或网络攻略直接写启发式**。找不到证据时，必须在代码注释和对应文档标 `推测/近似 (unverified)`，并列出待核对的表、RVA、字段与样本；不得把推测写成原版事实。
- **争议先问用户**：原版行为不明确、存在多种合理方案、需要放宽校验/关闭断言、需要使用 QA 辅助（给予/瞬移/注入/预置）、或需要改原件/覆盖产物时，**先向用户提问并等待答复**，不要自行拍板。提问前先把候选方案、证据与影响写进 `logs/active/<RUN_ID>.md`。
- **协作边界**：并行 Agent 按文件域拆分（如 `engine/src/world/**`、`engine/src/ui/**`、`qa/**`），不得同时编辑同一文件。共享文件 `engine/src/game/play.ts`、`engine/src/main.ts`、`engine/public/assets/manifest.json`、`engine/ACCEPTANCE.md` 由主会话统一收口。子代理只允许跑 `npm run check` / `npm run test` 和只读分析；**不得并发 `npm run build`、不得启动预览服务或抢端口**。
- **平台**：桌面浏览器横屏优先，安卓横屏第二；iOS 暂缓。不要恢复竖屏布局。
- **IP 红线**：原版素材只进本地/私有构建产物；`engine/public/assets/real/` 被 `.gitignore` 忽略。不得提交、公开分发或把原版素材放进补丁/截图发布包。
- **原件只读**：`DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/` 只读；不得重跑 AssetRipper 覆盖 `pipeline/out` 现有产物，除非任务明确要求并已记录。
- **不发布**：仓库不含原始包/解包资产/密钥；BYOG。
- **不 commit / 不 push**：除非用户明确要求。当前成果大量在未跟踪工作区，单独 clone HEAD 不能还原。
- **禁止破坏性操作**：`git reset --hard`、`git checkout --`、`rm -rf` 未经用户确认不得执行。
- **前台窗口**：浏览器 QA 默认 headless / 后台 Playwright，**禁止占用用户前台 Edge**；不得默认打开可见窗口。需要前台调试必须先向用户申请，且脚本仅在 `DQB_FOREGROUND=1` 时才允许可见。预览服务（`127.0.0.1:4188`）是无窗口后台服务，可保留。
- **QA 辅助必须标注**：任何 `qaGiveItem`、预置任务/装备、瞬移、改包、注入状态都必须在回执、日志和验收文档中单独写明；不得混入「自然实走」列。

### 1.1 上游方案优先（Upstream-first，强制）

> 目的：不要从零硬啃已经被别人解决过的子系统；先找“同问题、同平台、已验证”的上游实现。

- **触发**：IL2CPP/AssetBundle 解析、Unity 资源转换、渲染/材质、动画、音频、输入、性能优化，或任何“工作量明显超出预期”的方案。
- **顺序**：本项目 `pipeline/out` 的 Il2CppDumper/Ghidra 产物与 contracts → 同级/上游参考仓库（Il2CppDumper、AssetRipper、同类 DQB/Unity Web 重实现）→ 上游 issue/PR/commit → 社区实现。
- **记录**：在 `logs/active/<RUN_ID>.md` 或 `logs/agents/` 写：问题、上游仓库+`file:line`+commit/URL、做法、许可证、工作量/风险对比、结论（采用/缩放后采用/不采用）。
- **裁决**：原版数据/证据链 > 上游已验证实现 > 自研。上游做法只有在本作数据上复测通过，才可标 `A 原数据可证`；否则只能标 `B 近似/适配` 或 `C`，不得写成原版行为。
- **只读/适配**：上游默认只读；不直接搬常量/表结构/启发式而不标注来源；上游与本作数据冲突时以本作数据为准。

## 2. 记录协议（边做边写，禁止会话末尾补记）

### 2.1 开工：active 日志

在 `logs/active/<RUN_ID>.md` 写：

- 目标（一句话）
- 输入（版本、路径、hash）
- 环境（`manifests/env-versions.txt`）
- 计划命令
- 预期证据
- 原数据对齐检查表（涉及行为/数值/坐标/格式/表结构时，按 §2.9 填写）
- 当前 `git status` / `git diff --stat`

`RUN_ID` 格式：`YYYYMMDD-HHMMSS`（本地时间）。重跑用新 ID，不覆盖旧文件。

### 2.2 命令：原始日志

- 构建/运行/QA 命令输出用 `tee` 或重定向到 `artifacts/logs/<RUN_ID>-<name>.log`。
- 记录命令原文、exit code、时间、环境；**失败也要保留**。
- **尝试路径全记录**：每次尝试单独一行，含成功、失败、放弃的路径、错误信息与失败命令原文；不得只留最后成功的一次。
- `/tmp` 只作缓存；关键日志/回执/截图/存档复制进 `artifacts/`。

### 2.3 产物：立刻入库

- 截图 → `artifacts/screenshots/<RUN_ID>-<what>.png`
- QA 回执 → `artifacts/qa/<RUN_ID>-<what>.json`
- QA 存档 → `artifacts/qa/saves/<RUN_ID>-<what>.json`
- 原始 stdout → `artifacts/logs/`
- 补丁 → `artifacts/patches/`

### 2.4 代码：改动记录

- 改动前记录起始状态；改动后写文件、函数、行为、验证方式。
- 工作区未跟踪文件多，`git diff` 可能为空；用 `manifests/repo-files.sha256` 或逐文件 diff 作为补充。
- **禁止静默改动**。

### 2.5 Agent / SubAgent：独立日志

每个 Agent 在 `logs/agents/<date>-<role>.md` 写：

- 任务 / 范围 / 输入
- 工作目录（必须是副本，不是原件）
- 命令与结果
- 改动文件 / diff stat
- 证据路径
- 未验证项（必须诚实标注）
- 下一步 / 风险

### 2.6 Gate / 路线：同步更新

Gate 或里程碑变化时，同步更新：

- `README.md` 状态
- `docs/05-roadmap.md`
- 最近的 `logs/YYYY-MM-DD-*.md`
- 必要时 `logs/decisions.md`（新决策编号）

### 2.7 完成定义（DoD）

一个任务「完成」= 代码/命令 + 回执 + 原始日志 + 证据截图/JSON + 文档/路线更新，缺一不算完成。涉及行为、数值、坐标、格式或表结构的任务，还必须附本文件 §2.9 的「原数据对齐检查表」；QA 相关任务必须按 §2.8 标注证据层级。仅有「看起来能跑」或聊天记录不算证据。

### 2.8 证据分层（不得混写）

每条验收、回执和汇总必须按以下层级单独标注，禁止混入同一列或同一计数：

| 层级 | 定义 | 允许的输入 | 不得声称 |
|---|---|---|---|
| L0 原版对照 | GOP 表、IL2CPP/Ghidra RVA、bundle、现有 spec/contract 的原始证据 | 只读原数据/反编译/离线提取 | 不等于已在本移植实走 |
| L1 自然实走 | 真实键鼠、正常游戏输入，从合法存档/标题进入 | 无 QA 给予、无瞬移、无注入、无预置任务/装备 | 不得混入任何辅助 |
| L2 预置条件 | 合法存档、已解锁进度、预置场景/时间/天气等；操作仍为自然输入 | 条件须写明来源与键值 | 不得冒充 L1 |
| L3 模拟推演 | 单测、桩、脚本直接改状态/调用内部 API、离线复算 | 须写清脚本与输入 | 不得当作实走通过 |

**QA 辅助**：`qaGiveItem`、瞬移、改包、注入任务/装备/状态、直接写存档等，必须在回执、日志、验收文档中单列「QA 辅助」行，附命令与回执路径；不得计入 L1。汇总统计至少同时给出「自然通过」与「含辅助通过」两列。

### 2.9 原数据对齐检查表（强制模板）

凡触及行为、数值、坐标、格式、表结构或字段语义的改动，开工日志 `logs/active/<RUN_ID>.md` 与对应 `spec/*.md` / `contract/*/README.md` 必须附下表；一行一个可核对的结论，缺行视为未验证。模板：

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| 例：`QuestAsset` | `0x677A40`（`_QuestType` 分派，见 `spec/content-audit.md` §3） | `_QuestType` + `_CompleteArgs` | q7 `[x,0,0]`；q36 `(0,0,0)` | type 6/8 事件闩锁；type 5 为 `[itemId,count]` | type 1 是否 RoomAsset 形状，待 Ghidra 复核 |

填写规则：

- **表名/资源**：GOP 表写 `*Asset` 名与 `pipeline/out/data/gop/` 相对路径；bundle/资源写 container 名与来源包。
- **RVA / 证据位置**：IL2CPP/Ghidra 函数或字段偏移；无 RVA 时写 `n/a` 并注明依据（如 JSON 观察、bundle 内 typetree）。
- **字段/结构**：字段名、类型、偏移、数组形状或 FK 关系；不要写「大概是」。
- **样本**：至少给 1 个真实 ID 与原值，禁止只有描述没有样本。
- **结论**：明确区分「已证实」「推测/近似」「未验证」；推测项必须同时出现在下一列。
- **未验证项**：列出待跑脚本、待查 RVA、待比对 bundle/字段；确认无则显式写「无」。

检查表随代码改动一起更新；结论变化时同步 `HISTORY.md` 或 `logs/decisions.md`，不得只改代码。

## 3. 防回滚 / 防返工

- **证据先于实现**：没有原数据证据（表/RVA/bundle/spec）的行为实现不得合入；先登记 §2.9 检查表，再改代码。
- **先快照后改动**：复制工作区、记录 hash；避免不可逆操作。
- **不覆盖历史**：日志/回执/补丁/存档只增不删；失败记录保留；新 run 用新 `RUN_ID`，不覆盖旧结果。
- **不依赖 /tmp**：关键产物进 `artifacts/`；`/tmp` 只作缓存。
- **原件只读**：`pipeline/out`、原版目录不改；需要新产物时先记录来源与版本。
- **失败留证**：失败先写日志与状态，再修复；禁止「删掉重来」而不记录。
- **启发式必须标注**：任何近似/不可复现的算法，代码注释 + README/spec 都要写清；禁止把启发式冒充原版算法。
- **共享文件单写者**：`engine/src/game/play.ts`、`engine/src/main.ts`、`engine/public/assets/manifest.json`、`engine/ACCEPTANCE.md` 只由主会话修改；子代理不并发 build/预览。

## 4. 标准流程（简版）

1. 读 `HANDOFF.md` §2/§3，复跑五项检查；读 `engine/ACCEPTANCE.md` 确认验收口径。
2. 开工日志 → 计划命令；先查原数据证据，登记 §2.9 检查表。
3. 表/RVA/bundle/spec 对不齐时，按 §1「争议先问用户」停手提问，不写猜测实现。
4. 改代码/资产（资产必须走 `engine/scripts/sync-real-assets.mjs`）。
5. `npm run check`、`DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`。
6. 浏览器 QA 默认 headless/后台；需要可见窗口先申请（脚本仅在 `DQB_FOREGROUND=1` 时可见）。
7. 按 §2.8 分层记录；QA 辅助单列；回执/截图/日志/存档落盘到 `artifacts/`。
8. 更新 `HISTORY.md`、`docs/05-roadmap.md`、最近 log；不 commit、不 push。

常用命令见 `HANDOFF.md` §3/§5；资产清单 3255 项 / 341.10 MiB（W26 基线）。

## 5. 当前基线（2026-12-13）

- 构建 `index-DbyTc4HY.js` + `index-SdKTSTU4.css`（Stage A–D + 1–3）；104 文件 / 922 测试；类型检查通过。`tests/chapter-one.test.ts` 覆盖 #1→#15；`tests/chapter-one-simulation.test.ts` 真实子系统覆盖 #1→#203→#204；`tests/campaign-simulation.test.ts` 覆盖章二/三/四与跨章存档；`tests/chapter-mechanics.test.ts` 覆盖病患/毒沼/大炮/轨道/温泉房/圣水/龙王。
- 同一 QA 冒险槽已实走 #1 修墙 → #2 火把 → #3 空房间 → #5 卧室 → #6 桃柿果实 → #9 收纳箱 → #10 工作室。
- #10 的蓝油与最后 2 份坚韧的草使用了**明确标注的 QA 给予**；蓝图施工与交付走正常输入。详见 `logs/2026-12-13-w28-q10.md`。
- Stage 1 定向 L1：两次分别卡在 q9 站台与 q10 面板 `interrupted`，已按两轮止损停手；干净 #5+#10 未闭环。
- Mac 无头 Mobile Emulation：`isMobile/hasTouch`、2400×1080、HUD 零重叠、触控面板/摇杆/音频解锁、3 分钟 60 fps；截图在 `artifacts/screenshots/mobile-emul/`（`.gitignore`，本地证据）。
- 证据：`engine/qa/w27-mainline.json`、`engine/qa/w27-q10.json`、`artifacts/qa/`、`artifacts/screenshots/`。

## 6. 遇到不确定时

- 先写 active 日志（含已查证据与候选方案），再问；不要先做不可逆操作。
- 原版行为不明确、存在多种合理方案、需要放宽校验/关闭断言、使用 QA 辅助、改原件或覆盖产物时，停手向用户确认。
- 不得用网络攻略、记忆或「别的游戏也这样」替代 GOP/RVA/bundle/spec 证据。
- 任何「看起来能跑」的结论都必须有日志/回执/截图；没有证据就标「未验证」。
- 需要前台窗口、改原件、覆盖产物、发布内容时，先向用户申请；不 commit、不 push。

## 7. 执行透明度、防跑偏红线与标准收板汇报协议（三仓统一强约束）

> **目的**：消除 ZCodeDesktop 平台的「黑箱执行」与「收板不汇报」问题，建立三仓（月之民 / DQB / ODI）统一的工程纪律、止损机制与标准交接格式。**违反本节同样视为任务未完成。**

### 7.1 破除黑箱：双轨过程可见性（强制）

1. **实时状态信标（`logs/STATUS.md`，覆写式维护）**：
   - 每当切换子阶段、启动耗时 >30 秒的命令/子代理、遇到阻塞、或收板前，**必须立即更新 `logs/STATUS.md`**（固定 10 行以内）：
     ```markdown
     - updated: YYYY-MM-DD HH:MM:SS
     - stage: <当前阶段与目标一句话>
     - state: RUNNING | BLOCKED | READY_FOR_REVIEW
     - active_job: <正在跑的命令或子代理 + 启动时间，无则写 none>
     - retry_count: <当前同一卡点连续重试次数，>=2 触发止损>
     - last_truth: <最近一次真值验证结果 + 关键指标/回执路径>
     - blocker: <当前阻塞点，无则写 none>
     - next: <下一步计划>
     ```
2. **对话内心跳播报**：
   - 启动长任务（>2 分钟）、完成关键子阶段、切换技术路线、或连续无输出工具调用达 **10 轮**时，**必须在对话中输出 2–4 行简明进展**（已完成 / 正在跑 / 预计耗时 / 有无阻塞）。**严禁静默连续操作 15 分钟以上不向用户同步。**

### 7.2 防跑偏与止损红线（强制）

1. **两轮止损律（2-Strike Stop-Loss）**：同一类报错、同一类机器人导航撞墙、或同一方向试错**连续失败 2 次**，**严禁继续做第 3 次同类微调**（禁止在 QA 脚本中继续手工堆叠第 N 段硬编码绕路坐标）。必须立刻停下来：① 核查构建新鲜度与底层寻路/碰撞逻辑；② 改为通用寻路器（A\*/BFS）或转成无浏览器 TS 确定性集成测试；③ 仍无解则按 §7.3 汇报并请用户裁决。
2. **长任务与子代理熔断**：单个后台命令或子代理运行超过 **15 分钟**无实质新进展，必须主动中断止损、清理遗留进程并汇报，严禁放任空转。
3. **测试分层防慢循环**：玩法规则、任务链、配方、站台、蓝图校验、存读档逻辑优先在 `engine/tests/` 用**无浏览器 Vitest 仿真**秒级闭环；Playwright 仅用通用寻路做渲染/输入/UI 关键路径冒烟，禁止用上千行硬编码坐标脚本做高频日常回归。
4. **防「假绿」铁律（本仓专属必检项）**：
   - **构建新鲜度校验**：跑任何浏览器 QA 前，必须先执行 `npm run build` 并核验 `engine/dist/assets/index-*.js` 的修改时间晚于 `engine/src/`（或显式连接 `vite dev`），**严禁对着数小时前的旧 `dist/` 跑验收**。
   - **先查仓内已有，禁重复造轮子**：写近似碰撞/数据结构前，必须先查 `pipeline/out/data/gop/` 与 `engine/src/world/`（如已导出的 `part-shapes.ts`、`part-collision.ts`），不得把已有表误报为「未导出」。
   - **分层不混写**：严格遵守 §2.8（L0–L3），任何 `stationless`、`qaGiveItem`、瞬移必须单列，不得混入 L1 自然实走。
5. **进程与仓库卫生**：收板前清理多余的 headless 浏览器/挂起 QA 进程；当未提交改动累积过多时，在 §7.3 主动提示用户确认是否执行本地 checkpoint commit（严守原版素材零入库、不 push）。

### 7.3 强制收板汇报格式（严禁静默收板）

**每次完成阶段工作、准备停手等待用户、或触发止损阻塞时，必须按以下 7 段固定中文模板输出最终汇报**（禁止只写一句“已完成”，禁止省略任意段落；除 §2.8 的 L0–L3 验收分层外，代码/数据结论同步标 `A 原数据证实` / `A− 强推断` / `B 网页或QA适配` / `C 禁止合入`）：

```markdown
## 1. 一句话结论与状态
- 状态：✅ 已闭环 | 🟡 部分完成 | 🔴 阻塞待决策
- 结论：<1–2 句说清本轮实际达成的客观结果>

## 2. 本轮改动清单
- `<path>:<symbol/section>` — <改动原因>（证据等级：A / A− / B；出处：<GOP表/RVA/spec/日志>）

## 3. 真值验证与防假绿自查
- 命令与结果：`npm run check` / `npm run test` / `npm run build` / QA 命令 → exit `<code>` + 通过数
- 关键真值原文：<摘录 `dist` 构建产物名与时间戳、回执关键字段、L1 自然通过 vs 含辅助通过分列>
- 防假绿自查：`dist` 晚于 `src` [✅/❌] · 无未标注 QA 辅助混入 L1 [✅/❌] · 回执/截图已进 `artifacts/` [✅/❌]

## 4. 失败路径与止损记录
- <列出本轮失败 run（含 `logs/runs.csv` 行号/ID）、报错摘要与是否触发两轮止损；无则写“本轮无失败路径”>

## 5. 偏差与未覆盖项（必填，禁止留空）
- <诚实列出未验证项、近似/降级项与已知风险；确无须写“无”>

## 6. 仓库与进程卫生
- 补丁与文档：<已更新文档/假设登记册/回执归档路径>
- 卫生自检：原版素材零入库 [✅] · 遗留进程已清理 [✅] · `logs/STATUS.md` 已更新 [✅] · 未擅自 commit/push [✅]

## 7. 下一步与需用户拍板项
- 下一步：<下一阶段具体动作与验收门槛>
- 需拍板：<无则写“无”；若有争议/本地 checkpoint commit 建议，必须给「选项 + 证据等级 + 风险/工期 + 推荐项」>
```

### 7.4 自动化 Harness 与高质量工程逻辑（用工具兜底，提升质量与效率）

> **原则**：不靠堆砌繁琐文字约束限制发挥，而是把“易错检查、慢速回归、模糊排查”**沉淀为确定性脚本、断言和快速闭环**，用工程 Harness 稳定放大产出质量。

1. **把踩过的坑固化成自动防呆门（Fail-Fast Guard）**：
   - 任何导致返工的问题（如 `vite preview` 跑着 10 小时前的旧 `dist/`、BFS 坐标解构错位、`stationInReach` 与物理碰撞零裕量死锁），修完后**必须沉淀为脚本前置断言或单元测试**，让同类失误在 1 秒内自动拦截。
   - 浏览器 QA 脚本启动时应自动校验 `engine/dist/assets/index-*.js` mtime > `engine/src/` 最新 mtime（不新鲜直接报错或先触发 build），并在失败回执 JSON 中自动附带玩家坐标、最近碰撞体、目标距离与菜单状态，杜绝盲调。
2. **核心逻辑走秒级无头仿真，浏览器只验端到端闭环**：
   - 玩法规则（任务链 #1→#204、站台碰撞、蓝图 `CenteringOffsetBlock` + `CanPutGimmick`、房间判定、配方、防卫/首领、存读档）优先沉淀到 `engine/tests/` 的**无浏览器 Vitest 集成测试**，做到 2–3 秒全量闭环；
   - Playwright 只做通用寻路（动态 A\*/BFS + 引擎 `isPassablePart`）下的渲染/UI/输入关键节点冒烟，用自动化算法替代人工维护上千行脆弱坐标。
3. **假设 → 最小单测复现 → 修复 → 永久回归**：
   - 定位任何引擎行为或交互问题，先写一个 **10–30 行 Vitest 最小复现用例**（直接加载真实 GOP 表验证边界值，如玩家贴墙站位 vs `stationInReach`、4 朝向蓝图原点）证实根因，再改实现并永久保留该用例，不靠反复跑 5 分钟浏览器试错。
4. **先盘点仓内已有，再动笔（Read-Before-Build）**：
   - 实现任何新表解析、碰撞体或寻路辅助前，先检索 `pipeline/out/data/gop/`、`engine/src/world/`（如已有的 `part-shapes.ts`、`part-collision.ts`）与 `engine/qa/`，杜绝忽略已有成果重复造轮子。
5. **重复超 2 次就写工具（Tool-Building Bias）**：
   - 凡需重复执行 ≥3 次的取证或验证（如批量核对 GOP/RVA 表、多任务状态机推进、资产校验），优先沉淀为带 `--verify` 与结构化 JSON 输出的复用脚本，换取后续长线提速。
6. **子代理清晰契约 + 小步快跑**：
   - 派发子代理必须明确**文件写域边界 + 单一目标 + 验证命令 + ≤15 分钟预算**，只回传结构化结论与文件路径；每改完一个小模块立刻跑 `npm run check && npm run test`（秒级），并在 `logs/STATUS.md` 留下精准续跑锚点，保证上下文切换零损耗。

### 7.5 测试环境分层与移动端仿真守则（三仓协同防冲突）

1. **日常禁止占用 ADB 真机或常驻 AVD**：备用 Android 真机（`marble`）日常专供「月之民」独占验证原生 Vulkan/Turnip，**本仓日常禁止私自连接/操作 ADB 真机，也不得常驻启动 Android AVD 模拟器**（空跑极耗 CPU/内存且远慢于本机浏览器仿真）。
2. **95% 日常验证在 Mac 本机闭环**：
   - **玩法规则/配方/房间/蓝图/毒沼/大炮/矿车/圣水/Boss/存档**：走秒级 **Vitest 无头仿真**（`engine/tests/`）；
   - **移动端横屏 HUD、Safe Area、按钮零重叠与触屏交互**：走 **Mac 本机无头 Chromium/Edge Mobile Emulation**（如 `engine/qa/mobile-emulation.mjs`，配置 `hasTouch: true, isMobile: true` 与 `1080×2400` / `1200×2608` 横屏视口并截屏留证）。
3. **真机抽验仅限大里程碑收官**：只有当整阶段全量单测与本机移动端仿真全绿、且获用户/总工程师明确预约批准后，才上真机做 2 分钟手感与真实 Adreno WebGL 终验；测完立即恢复手机自动旋转、关闭测试页、移除 `adb reverse` 并停掉本地 `vite preview`。



