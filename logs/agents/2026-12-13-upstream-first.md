# 2026-12-13 · 上游方案优先规则同步

- **task**：把 `月之民` 的 “Upstream-first / 证据优先” 行为守则增量同步到本仓库 `AGENTS.md`
- **workdir**：`/Users/audrey/项目/dqb-port`（只改文档）
- **input**：`月之民/AGENTS.md` §1.6、`docs/12-android-memory-layout.md`、本仓库「原数据优先（Data over Guess）」
- **change**：
  - 在 `AGENTS.md` §1 硬约束之后新增「1.1 上游方案优先（Upstream-first，强制）」
  - 规则：先查本仓库 `pipeline/out` 证据链、同级/上游参考（Il2CppDumper/AssetRipper/同类重实现）、issue；记录 `file:line`+commit、许可证、工作量/风险对比；结论三选一（采用/缩放后采用/不采用）
  - 裁决：原版数据/证据链 > 上游已验证实现 > 自研；上游做法未在本作数据复测前只能标 B/C，不得写成原版行为
- **verification**：`grep -n "上游方案优先" AGENTS.md`；未改代码、未碰原件/`pipeline/out`
- **evidence**：`AGENTS.md` diff
- **not verified**：本仓库尚无具体上游方案案例；规则本身未经过一次实战
- **next**：遇到资源解析/渲染/性能大改时按此规则先写 upstream survey
