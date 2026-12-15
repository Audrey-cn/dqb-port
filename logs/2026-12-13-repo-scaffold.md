# 2026-12-13 · 仓库脚手架与记录体系

## 目标

参照本机「月之民」的 `AGENTS.md + HISTORY.md + docs/ + methodology/ + logs/ + artifacts/ + manifests/`，把 dqb-port 变成可考古的移植研究仓库；未来 PSV/PS 系列镜像项目可直接复用模板。

## 新增

- `AGENTS.md`：硬约束、记录协议、headless 政策、DoD。
- `HISTORY.md`：DQB 时间线、修正假设。
- `docs/00–11`：目标/数据/运行时/移动/坑/路线/可复用/法务/历史/PS 家族模板。
- `methodology/SOP|PIPELINE|GATES|CHECKLIST`。
- `logs/README.md`、`logs/decisions.md`、`logs/active/`、W27/W28 叙事。
- `artifacts/qa/`（W27 19 步、#10 接取/材料/施工/交付回执与存档）、`artifacts/screenshots/`、`artifacts/logs/`。
- `manifests/env-versions.txt`、`upstream-refs.md`、`repo-files.sha256`。

## 记录原则

- 每个有意义步骤立即落盘；失败保留；新 run 新 ID。
- `/tmp` 只作缓存；回执/截图/存档进 `artifacts/`。
- 浏览器 QA 默认 headless；前台窗口需申请。
- 不 commit/push；不提交原版素材。

## 当前证据

- W27 连续回执：`engine/qa/w27-mainline.json`（19 步，#2–#9）。
- #10 接取/勘测：`engine/qa/w27-q10.json`。
- #10 材料/施工/交付：`artifacts/qa/w28-q10-materials.json`、`w28-q10-build.json`、`w28-q10-deliver.json`。
- 截图：`artifacts/screenshots/w27-*.png`、`w27-built-q10.png`、`w27-delivered-q10.png`。
- 存档：`artifacts/qa/saves/after-q1.json`、`after-q9.json`、`q10-built-ready.json`、`q10-completed.json`。

## 错误/修正

| 现象 | 原因 | 修正 |
|---|---|---|
| 替换 HANDOFF §2/目录树旧字符串失败 | HANDOFF 已被 Codex 13:54 重写，旧段落不存在 | 先读当前文件，再按现有结构插入 |
| `manifests/repo-files.sha256` 初始行号/路径笔误 | 手工复制 hash 时路径写错 | 以 `shasum` 实际输出重写 |
| 默认可见 Edge 占用前台 | 旧脚本 `headless=false` | 改为默认 headless；`DQB_FOREGROUND=1` 才可见 |

## 验证

- `node --check qa/w27-mainline.mjs`、`qa/repair-town.mjs` 通过；`npm run check` 通过。
- `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`：**98 文件 / 904 项通过**。
- 用 `q10-completed` 存档跑 `qa/w27-mainline.mjs`（无 `DQB_FOREGROUND`）：回执 `headless:true`、`ok:true`，确认默认不打开可见 Edge。回执 `artifacts/qa/20261213-headless-check.json`。

## 未完成

- 未 commit（等待用户指示）。
- #10 的蓝油/最后 2 草为标注 QA 给予；自然路径待补。
- 未跑新的全量测试（本轮仅文档/QA 脚本改动）。
