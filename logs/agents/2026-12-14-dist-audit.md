# 2026-12-14 dist-audit（子代理工作日志，AGENTS.md §2.5）

## 任务 / 范围 / 输入

- 任务：`engine/dist/` 与 `engine/public/assets/real/` 体积构成实测报告 + 纹理/UI 矢量化瘦身可行性评估（只评估+实测数据，不改引擎代码）。
- 范围：只读磁盘统计、manifest 字段统计、CSS/源码扫描、引用仓内 web-opt 实测报告；输出 5 个允许写入文件，未触碰 engine/src/**、engine/tests/**、HANDOFF.md、docs/05-roadmap.md。
- 输入：`engine/dist/`（307.66 MiB / 3738 文件）、`engine/public/assets/real/`（575.60 MiB / 5848 文件）、`engine/public/assets/real/manifest.json`（3382 项 / 303.45 MiB）、`pipeline/out/web-opt/{batch-report,standalone-png-report,audio-profiles}.json`、`engine/src/styles.css`、`engine/src/ui/*.css`、`engine/src/ui/console-theme.ts`。

## 工作目录

- 仓库工作区只读扫描；样本实测只写 `/tmp/dist-audit-samples/`（缓存，未入库）。未动原件（`DRAGON QUEST BUILDERS/`）与 `pipeline/out`。

## 命令与结果

1. `node pipeline/tools/v2-dist-audit.mjs`（新建脚本，只读）→ exit 0；输出 Top15 目录/文件、类型聚合、manifest chapter/priority/loadedBy、UI CSS 扫描计数。日志：`artifacts/logs/20261214-125116-dist-audit.log`。
2. `node pipeline/tools/v2-dist-audit.mjs --json --out …result.json` → exit 0，回执落盘。
3. python3 -I 批处理：manifest 字段分布、png/webp 同干双份 290 对实测、world stage 前缀启发式、dist png 分目录聚合。
4. `sips -s format webp atlas.png` → **失败** exit=13（macOS sips 不支持 webp 写出）；`cwebp` 不存在。→ 改用仓内 `compress_web_assets.py` 实测报告 + 同干 webp 变体实测（A 级数据已覆盖）。
5. 引用 `pipeline/out/web-opt` 三份实测报告（batch / standalone-png / audio-profiles），均为仓内既有 A 级实测。

## 改动文件 / diff stat

- 新建 `pipeline/tools/v2-dist-audit.mjs`（审计脚本，只读磁盘，`--json` 输出）
- 新建 `docs/v2.0-dist-audit.md`（报告）
- 新建 `artifacts/qa/v2.0-dist-audit/result.json`（结构化回执）
- 追加 `artifacts/logs/20261214-125116-dist-audit.log`（命令原始日志，含失败路径）
- 新建本文件
- engine/src、engine/tests、HANDOFF.md、docs/05-roadmap.md：**零改动**。

## 证据路径

- 回执：`artifacts/qa/v2.0-dist-audit/result.json`（top15_files / top15_dirs / by_type / ui_vector_candidates / lazyload / texture_candidates / errors / unverified）
- 报告：`docs/v2.0-dist-audit.md`
- 引用实测：`pipeline/out/web-opt/batch-report.json`（GLB 内嵌纹理 -22.76%）、`standalone-png-report.json`（27 png -70.2%、PSNR 逐张）、`audio-profiles.json`（opus-only -51.43%）

## 关键结论（摘要）

- dist 307.66 MiB：GLB 42.56% + 音频 41.03% + 纹理 12.99%；real 575.60 MiB：GLB 55.04% + 音频 24.04% + 纹理 17.84%。
- 建议合入（A 实测、视觉零劣化）：音频 opus-only -68.07 MiB；GLB 内嵌纹理 WebP -40.45 MiB；27 张 png→WebP -2.76 MiB；清理 `real/real/` 嵌套重复 46 MiB（需用户确认）。
- UI 矢量化：字节收益≈0（自绘已是 CSS 矢量 53/44/13 声明；126 张原版精灵契约禁替换）→ 仅归档。
- 懒加载：章 2/3/4 专属仅 7 项 6.85 MiB（字段实测）；cast 池 76.87 MiB 可按需；287 MiB 无标签。

## 未验证项（诚实标注）

1. 加载器是否已按 priority 分批懒加载（未读 engine/src 加载路径）。
2. KTX2/S3TC 实测体积与 GPU 占用（无 toktx/gltfpack/cwebp；docs ≈51.5MB 为文档估算 B 级）。
3. 287 MiB 无 chapter 标签资产的真实章归属。
4. WebP q90 低端安卓目验（仅 PSNR/alpha_exact）。
5. icons/164 张逐张 WebP PSNR（B 级外推 ≈0.5 MiB）。
6. `real/real/` 嵌套子树产生环节未回溯。

## 下一步 / 风险

- 下一步：主会话裁决 4 项「建议合入」（音频 profile 开关、GLB 纹理 WebP 切换、png→WebP 引用点改造、real/real 清理）；懒加载改造前先立 §2.9 原数据对齐表。
- 风险：音频 opus-only 需接受 Safari<17 无回退（项目口径桌面 Safari/Chrome/Edge + iOS 暂缓）；png→WebP 改引用点涉及 styles.css/ui.json/manifest 共享文件，须主会话收口；KTX2 结论在补工具链前不可作为排期依据。
