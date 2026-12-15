# SOP · 记录与执行规范

本 SOP 是 `AGENTS.md` 的操作细则。目标是让后来者能从仓库复现，而不是从聊天记录猜。

## 1. 固定结构

```
logs/active/<RUN_ID>.md              # 目标/输入/计划/预期证据
artifacts/logs/<RUN_ID>-*.log        # 命令原始输出
artifacts/screenshots/<RUN_ID>-*.png # 证据截图
artifacts/qa/<RUN_ID>-*.json         # QA 回执
artifacts/qa/saves/<RUN_ID>-*.json   # QA 存档
artifacts/patches/<RUN_ID>-*.patch   # 代码补丁（如可生成）
logs/agents/<date>-<role>.md         # 子代理汇总
logs/YYYY-MM-DD-<gate>.md            # 里程碑叙事
```

## 2. RUN_ID 与时间

- 格式 `YYYYMMDD-HHMMSS`（本地时间）。
- 同一任务所有产物同一 RUN_ID；重跑换新 ID，不覆盖。
- `/tmp` 只作缓存；关键产物进 `artifacts/`。

## 3. Active 模板

```markdown
# RUN <id>
- goal:
- inputs: (paths, hashes, versions)
- env: (manifests/env-versions.txt)
- plan:
- expected evidence:
- git: (status/diff --stat)
## Steps
1. command:
   - exit:
   - log:
   - result:
## Outcome
- done:
- not verified:
- artifacts:
- next:
```

## 4. 浏览器 QA

- 默认 `DQB_HEADLESS=1` / 后台；可见窗口需用户批准。
- 记录：BASE URL、构建名、是否 headless、预设条件、真实键鼠步骤、QA 读数、错误数组。
- 回执必须包含 `bundle`、`ok`、`errors`；截图落盘。
- 同档续跑：先导出 `localStorage`，再注入新 profile；不要假定临时 profile 会保留。

## 5. 代码变更

1. 记录起始状态。
2. 改动 + 验证。
3. 如可能，生成补丁；未跟踪文件多时用文件清单/hash。
4. active 日志写文件/函数/行为/验证。
5. 构建/测试日志进 `artifacts/logs/`。

## 6. 失败处理

- 先写日志：命令、exit、错误、`git status`、环境。
- 换新 RUN_ID 重试；保留失败记录。
- 不删除旧日志/旧回执/旧补丁；回滚需记录。

## 7. Gate 更新

- Gate 变化 → 更新 `README`、`docs/05-roadmap.md`、最近的日期日志。
- Gate 证据必须是文件（截图/日志/回执/hash），不能只写「已通过」。

## 8. 数据与隐私

- 不提交原始镜像/解包资产/密钥。
- 截图含游戏画面：内部证据；公开前清理。
- 日志中的本地路径/用户名发布前 scrub。

## 9. 交接

- 新会话先读 `AGENTS.md`、`README.md`、`HANDOFF.md`、`HISTORY.md`、`logs/decisions.md`、最近 Gate 日志。
- 从 `logs/active/` 找未完成任务；从 `artifacts/qa/` 找基线回执。
