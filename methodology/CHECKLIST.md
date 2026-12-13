# CHECKLIST

## 开工

- [ ] 读 `AGENTS.md`、`README.md`、`HANDOFF.md`、`HISTORY.md`、`logs/decisions.md`
- [ ] 建 `logs/active/<RUN_ID>.md`（目标/输入/计划/预期证据）
- [ ] 记录 `git status`、环境版本
- [ ] 确认原件只读、资产不入库、不 commit/push
- [ ] 浏览器 QA 默认 headless；前台需申请

## 改动

- [ ] 代码/资产改动有来源与验证方式
- [ ] 近似/启发式写进注释 + 文档
- [ ] 资产走 `sync-real-assets.mjs`，manifest 已更新
- [ ] 未覆盖 `pipeline/out` 既有产物（除非明确要求）

## 验证

- [ ] `npm run check`
- [ ] `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`
- [ ] `npm run build`（主会话统一）
- [ ] `verify-wave8-assets` / `verify-wave9-matrix`
- [ ] 浏览器 QA 回执 `ok:true`、`errors:[]`
- [ ] 同档：存档导出/注入可复现；自然/辅助分列

## 归档

- [ ] 回执/存档/截图/日志进 `artifacts/`
- [ ] 更新 `HISTORY.md`、`docs/05-roadmap.md`、日期日志
- [ ] 失败记录保留；新 run 新 ID

## 禁止

- [ ] 不 commit/push（除非用户明确要求）
- [ ] 不打开可见 Edge（除非批准）
- [ ] 不提交原版素材/密钥/构建
- [ ] 不做未确认的 `rm -rf`/`reset --hard`/`checkout --`
