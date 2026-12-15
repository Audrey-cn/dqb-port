# PIPELINE · 从原件到 Web 构建

## 0. 环境

- Python：`.venv/bin/python -I -B script.py`
- Node：`engine/` 下 `npm`；校验器 `node scripts/*.mjs`
- 浏览器：Playwright + 系统 Edge；默认 headless
- 预览：`127.0.0.1:4188`（`npm run preview`，后台服务）

## 1. 数据提取（只读输入）

```sh
pipeline/common/game.py        # UnityPy bundle → GOP
pipeline/data/*                # 表 join / runtime
pipeline/world/export_*.py     # Diorama → .blocks.bin/.header.json
pipeline/art/*                 # GLB/贴图/图标/UI
pipeline/av/*                  # HCA/ACB/USM → Opus/AAC/MP4
```

产物进 `pipeline/out/`；不覆盖既有产物，除非任务明确要求。

## 2. 资产同步

```sh
cd engine
node scripts/sync-real-assets.mjs   # 唯一入库入口；写 manifest
```

- 新增资产必须登记；Vite build 按 manifest 裁剪。
- 预算：基础 308 MiB + 装备 48 MiB（两处校验脚本同步改）。

## 3. 构建与检查

```sh
cd engine
npm run check
DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test
npm run build
node scripts/verify-wave8-assets.mjs
node scripts/verify-wave9-matrix.mjs
node scripts/audit-progression.mjs
node scripts/audit-quest-events.mjs
```

## 4. 浏览器 QA

```sh
DQB_BASE=http://127.0.0.1:4188/ \
DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json \
DQB_HEADLESS=1 DQB_QA_OUT=/tmp/dqb-run \
node qa/<suite>.mjs
```

- 默认 headless；需要前台窗口先申请。
- 回执/截图复制到 `artifacts/`。
- 同档主线：`qa/repair-town.mjs` 导出 → `qa/w27-mainline.mjs` 注入/续跑。

## 5. 归档

- `artifacts/qa/`：回执、存档。
- `artifacts/screenshots/`：关键状态。
- `artifacts/logs/`：原始 stdout。
- 更新 `HISTORY.md`、`docs/05-roadmap.md`、`logs/`。

## 6. 发布（研究/方法论）

- 清理原版素材/截图/本地路径/用户名。
- BYOG；不提供可直接复原原版内容的补丁。
