# Agent 日志

并行/子代理任务在此落盘：

`logs/agents/<date>-<role>.md`

模板：

```markdown
# <date> · <role>
- task:
- workdir: (副本，不是原件)
- inputs:
- changes: (文件/函数)
- commands/results:
- evidence:
- not verified:
- risks:
- next:
```

规则：子代理只跑 `npm run check` / `npm run test`，不要并发 `npm run build`；共享文件由主会话收口。
