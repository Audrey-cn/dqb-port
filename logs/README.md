# Logs

约定：

- `logs/decisions.md` — 编号决策（D1、D2…），含理由与状态。
- `logs/active/<RUN_ID>.md` — 开工记录：目标/输入/计划/预期证据。
- `logs/YYYY-MM-DD-<topic>.md` — 里程碑叙事：命令、结果、失败、未验证项。
- `logs/agents/<date>-<role>.md` — 子代理/并行任务汇总。
- `logs/runs.csv` — 轮次索引：run_id、尝试、结果、证据、备注（失败也保留）。
- `artifacts/logs/` — 原始 stdout/构建日志。
- `artifacts/screenshots/` — 内部证据截图。
- `artifacts/qa/` — QA 回执；`artifacts/qa/saves/` — QA 存档。
- `artifacts/patches/` — 补丁（如可生成）。

规则：

1. 每个有意义步骤立即落盘；禁止会话末尾补记。
2. 记录命令、环境、exit、结果；失败保留。
3. 不覆盖历史；重跑用新 `RUN_ID`。
4. `/tmp` 只作缓存；关键产物进 `artifacts/`。
5. 不提交原版素材/密钥；截图仅内部证据。
