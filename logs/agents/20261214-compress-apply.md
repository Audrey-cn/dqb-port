# logs/agents/20261214-compress-apply.md — Subagent I：web-opt 压缩产物落盘 + DQB_AUDIO_PROFILE

- **Agent**：Subagent I（v1.5 定稿收口第 4 项：把 Subagent C 的压缩产物正式落盘）
- **RUN_ID**：20261214-compress-apply（命令原始日志 `artifacts/logs/20261214-compress-apply-*.log`）
- **工作目录**：`/Users/audrey/项目/dqb-port`（只读原件 `DRAGON QUEST BUILDERS/` 未触碰）
- **用户拍板**：采纳 243–265 MiB 投影，**不再为硬凑 190 MiB 冒改 loader**；本轮落盘
  GLB 内嵌 PNG→WebP 压缩件 + `DQB_AUDIO_PROFILE` 双 profile 构建开关。
- **范围/写域**（独占权）：`engine/scripts/sync-real-assets.mjs`（只加 `DQB_AUDIO_PROFILE`
  开关与 web-opt 覆盖读取）、`engine/vite.config.ts`（只加 `DQB_AUDIO_PROFILE` 透传）、
  `engine/scripts/audit-dist-size.mjs`（微调报告双 profile）、`.gitignore`、本文件、
  `docs/13-v15-compression-and-render.md`（只追加收口段）、`artifacts/logs/**`（命令原始日志）。
  `pipeline/out/web-opt/**` 只读消费。
- **未越权**：`engine/src/**`、`engine/dist/`、`engine/public/assets/real/manifest.json`（由
  sync 脚本生成，不手改）、`engine/qa/**`、`pipeline/out/` 原始产物、G/H 子代理的触控/HUD 文件。
  **不跑 `npm run build`**（dist 由主会话统一构建）；**不重解码/重编码 HCA 音频**；不 commit/push。

## 1. 目标（一句话）

把 C 的 586 个压缩 GLB（`pipeline/out/web-opt/real/`，169.53 → 130.95 MiB）落盘到
`engine/public/assets/real/`，sync 脚本加 `DQB_AUDIO_PROFILE=opus-only|dual` 开关
（dual 默认，opus-only 省 64.92 MiB .m4a 镜像），跑双 profile 体积审计与 wave8/9 防假绿门禁。

## 2. 输入与环境

- C 产物：`pipeline/out/web-opt/real/` 613 文件 = 586 模型（378 `bgp/*.glb.gz` + 46
  `characters/*.glb` + 96 `characters/*.glb.gz` + 66 `equipment/*.glb`）+ 27 独立
  PNG→WebP（`ui/`、`vfx/`、`bgp/fire.webp`，**本轮按 docs/13 §5.2 暂缓**，不落盘）。
  报告：`pipeline/out/web-opt/batch-report.json`（586 行，112 行 changed）。
- 落盘前 manifest：3255 条 / 341.10 MiB（model 586 = 169.53 MiB；audio 1404 条 =
  opus 702 × 61.31 + m4a 702 × 64.92）。
- 环境：macOS darwin 27.2.0 arm64；Node 26.12.1；rsync（macOS 自带）。
- 验证口径：`AGENTS.md` §2.8 L0 原版对照（web-opt 产物与 batch-report 交叉核对）+
  L3 模拟推演（sync/审计/verify 脚本实测）；本轮无浏览器 QA（不跑 build）。

## 2.9 原数据对齐检查表（AGENTS.md §2.9，触及资产编码格式与音频打包口径）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| GLB 内嵌图片（586 模型） | C `pipeline/out/web-opt/batch-report.json`；docs/13 §3.1 | `textures[i].extensions.EXT_texture_webp.source`；`extensionsUsed`+`extensionsRequired` | `equipment/body_96.glb` 1,456,152 B → 454 KiB 级（PNG 1,320,616 B → WebP）；`human_c001_e001_e001.glb` 2,256,004 → 1,409 KiB 级 | **已证实**（A，C 双后端门禁 + 本轮回读 manifest 字节一致） | 逐像素视觉 diff 未做（沿 C 未验证项） |
| `.glb.gz` 运行时解码 | `engine/src/assets/loaders/model.ts:17` | gzip 魔数 `1f 8b` → `DecompressionStream('gzip')` | `characters/monster_m508_e001.glb.gz` | **已证实**：loader 零改动，落盘后 verify-wave8 真解析 GLB 头通过 | 无 |
| 音频双轨 manifest | `sync-real-assets.mjs` 音频段；`contract/av/PLAYBACK.md` §9 | `audio:<stem>`（`meta.codecFallback`）+ `audio:<stem>_m4a`（`meta.mirror:true`） | dual：`audio:bgm_0` opus 1,226,672 B + `audio:bgm_0_m4a` 1,234,333 B | **已证实**：`opus-only` 不打包 .m4a 省 64.92 MiB；dual 输出与改前逐字节一致 | iOS 真机未复测（恢复 iOS 必须回 dual） |
| `real/audio/index.json` 流字段 | `engine/src/audio/cues.ts:334-382`（parseAudioIndex）；`codec.ts:24-26`（otherCodec） | 流记录必须含 `aac` 字符串（`''`=无镜像）；`otherCodec` 对 `''` 返回 null | opus-only 设计值：`aac:''`、`aacBytes:0`，probe `aac:''` | **已证实**（A− 读码推断）：`''` 保 parseAudioIndex 不丢流、运行时不做无镜像回退；dual 路径不变 | opus-only 运行时静音仅 iOS 语义确认，未真机 |
| web-opt 覆盖读取 | docs/13 §5.4；本轮回读 613 名对照 | `pipeline/out/web-opt/real/<rel>` 与 `engine/public/assets/real/<rel>` 同构 | 586 个模型目标存在（`--existing` 覆盖）、27 个独立 .webp 无目标（跳过） | **已证实**（A 实测 dry-run） | 无 |
| `block_atlas` 方块图集（防呆门） | docs/13 §3.4；manifest `meta.lossless:true` | `real/blocks/atlas.webp` lossless、`mae:0` | web-opt **不含** `blocks/` 路径 | **已证实**：本轮 rsync/sync 均不触碰方块图集 | 无 |

## 3. 计划命令（原始日志 → `artifacts/logs/20261214-compress-apply-*.log`）

1. `rsync -a --existing -n --itemize-changes pipeline/out/web-opt/real/ engine/public/assets/real/`（dry-run 统计）
2. `rsync -a --existing pipeline/out/web-opt/real/ engine/public/assets/real/`（真跑）
3. `cd engine && DQB_AUDIO_PROFILE=dual node scripts/sync-real-assets.mjs`
4. `node scripts/audit-dist-size.mjs`（基线 dist + `--overlay ../pipeline/out/web-opt` 双 profile 投影）
5. `node scripts/verify-wave8-assets.mjs`、`node scripts/verify-wave9-matrix.mjs`
6. `DQB_AUDIO_PROFILE=opus-only node scripts/sync-real-assets.mjs`（体积测量）→ **拨回 dual 再 sync**
7. 交叉核对 manifest ↔ `batch-report.json`；回读 613 文件 hash 一致。

预期证据：dry-run itemize 行数/字节、manifest 前后条目与总字节、双 profile 体积表
（apparent + allocated 双口径）、verify 全 PASS、web-opt↔public hash 一致清单。

## 4. 执行记录（边做边写）

| # | 命令（原始日志 `artifacts/logs/20261214-compress-apply-*.log`） | exit | 结果 |
|---|---|---:|---|
| 1 | `rsync -a --existing -n --itemize-changes …`（dry-run） | 0 | **586 文件将覆盖**（378 bgp + 142 characters + 66 equipment），8 行目录时间戳，**0 删除**；27 个独立 `.webp`（暂缓项）无目标被跳过。覆盖前后 169.53 → 130.95 MiB（−38.58） |
| 2 | `rsync -a --existing …`（真跑） | 0 | 静默成功；删除 0 |
| 3 | `DQB_AUDIO_PROFILE=dual node scripts/sync-real-assets.mjs`（首轮） | 0 | 3382 条 / 303.45 MiB；模型 586 条 = 130.95 MiB；web-opt↔public 核验 491 一致 / **95 gzip 帧差异**（`compressFieldCast` 把 `.glb` 改名重打包为 `.glb.gz`，写入处覆盖未命中改名后路径） |
| 3b | 95 差异根因定位：`compress-field-cast.mjs`（`.glb`→`.glb.gz` 改名重打包，路径在写入后才定） | — | gunzip 对比证明 **95/95 解压内容逐字节一致**，纯 gzip 帧差（合计 2,918 B）；无压缩损失 |
| 3c | `sync-real-assets.mjs` 加「web-opt 收口 pass」（`compressFieldCast` 之后按最终路径覆盖）后重跑 dual sync | 0 | **586/586 sha256 与 web-opt 逐字节一致**；manifest 与 `batch-report.json` 字节 586/586 对齐；帧差归零（318,190,582 → 318,187,664 B） |
| 4 | `node scripts/audit-dist-size.mjs --root dist`（基线） | 0 | **345.25 apparent / 417.11 allocated**，3611 文件（C 记录 345.16 / 426.48–437.40；allocated APFS 漂移） |
| 4b | `audit-dist-size.mjs --root dist --overlay ../pipeline/out/web-opt --audio-profile both` | 0 | dual 312.40/340.48、opus-only 247.48/267.99（该口径含 27 暂缓 .webp + C 的 samples/报告 54 个新增项，见 §6-注） |
| 4c | `audit-dist-size.mjs … --overlay-drop-swapped-ext --audio-profile both`（C 同口径复现） | 0 | **opus-only 243.72 apparent / 263.21 allocated**（C 记录 243.64/265.30 ✓ 对齐）；dual 308.64/335.71 |
| 5 | `node scripts/verify-wave8-assets.mjs`（落盘后 ×2：收口前后各一次） | 0 | **QA PASSED**：3382 条逐条字节核对、audio 702 双编码 hash、bgp 378 GLB 结构 + 763 图引闭合、342 关卡、chapter bgm 3/3、pub03_1 36/36 |
| 6 | `node scripts/verify-wave9-matrix.mjs`（×2） | 0 | **W9 MATRIX PASSED**（四章 44/38/43/21 依赖推演口径不变） |
| 7 | `DQB_AUDIO_PROFILE=opus-only node scripts/sync-real-assets.mjs`（体积测量） | 0 | **2680 条 / 238.52 MiB**（−702 条 / −64.93 MiB）；`audio: 702 cues x opus-only`；manifest 0 个 `.m4a`、0 个 `meta.codecFallback`；`index.json` 流 `aac:''`/`aacBytes:0`、probe `aac:''`、无 `codecFallback` 块 |
| 8 | `DQB_AUDIO_PROFILE=dual node scripts/sync-real-assets.mjs`（拨回默认） | 0 | **manifest.json 与 audio/index.json sha256 与拨回前逐字节一致**（RESTORE_BYTE_IDENTICAL）；3382 条 / 303.45 MiB 复原 |
| 9 | `npm run check` | 0 | tsc --noEmit PASS |
| 10 | `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test` | 1 | **1057/1058 PASS**；唯一失败 `tests/qa-edge-diagnostic.test.ts` 30s 超时（`skipIf` 依赖 `/tmp/dqb-w27/after-q3.json` 的 W27 QA 诊断，整套并发负载下超时）；**隔离重跑 PASS（16.5s）**，输入数据核验与旧构建一致（§6-3）→ 判定并行负载下既有测试时限敏感，**非本轮数据回归** |
| 11 | web-opt↔public 全量 sha256 + manifest↔batch-report 交叉核对 | 0 | **586/586 一致 / 0 不一致 / 27 暂缓无目标**；batch-report 586/586 字节吻合 |

失败路径与止损（§7.2）：步骤 3 的 95 字节差属 1 轮内定位根因（`compressFieldCast` 改名写入），
1 轮内以收口 pass 修复；未出现同类第 2 次失败，未触发两轮止损。其余命令零失败。

## 5. 改动文件（全部在独占权内）

| 文件 | 改动 | 证据等级 |
|---|---|---|
| `engine/scripts/sync-real-assets.mjs` | ① `webOptOverride()` + `copyPack`/`copySource`/`writeFileRecorded` 三写入处按 web-opt 产物覆盖；② `compressFieldCast` 后收口 pass（最终路径覆盖 + `written` 统计修正）；③ `DQB_AUDIO_PROFILE=dual\|opus-only` 开关（校验白名单、m4a 镜像跳过、manifest meta/index.json 流 `aac:''`、probe、`codecFallback` 块、$note、汇总行口径） | A 实测（586/586 逐字节 + 双 profile 复跑） |
| `engine/vite.config.ts` | 仅加 `define` 透传 `import.meta.env.VITE_AUDIO_PROFILE`（默认 dual）+ 注释（iOS 回退条件）；不改任何其它逻辑、不改 loader | B 适配（无运行时消费者，预留 seam） |
| `engine/scripts/audit-dist-size.mjs` | `--audio-profile both` 双 profile 同树报全（两表 + dual→opus-only 差值行 + JSON `profiles` 字段）；用法注释补一行 | A 实测 |
| `.gitignore` | 显式加 `pipeline/out/web-opt/`（已被 `pipeline/out/` 覆盖，`git check-ignore` 实证；此行仅保留意图，防未来规则调整漏掉） | A 实测 |
| `docs/13-v15-compression-and-render.md` | **仅追加** §9 落盘收口段（§0–§8 与 C 内容零改动） | A/B 分层标注 |
| 本文件 | 开工/执行/收工记录 | — |
| `artifacts/logs/20261214-compress-apply-*.{log,json}` | 全部命令原始输出 + 审计 JSON | A |

未动：`engine/src/**`、`engine/dist/`、`engine/qa/**`、`engine/tests/**`、`verify-wave8/9` 脚本
（全项真校验原样通过，无需改）、`pipeline/out/**`（web-opt 只读消费）、HCA/音频编码零触碰。

## 6. 未验证项 / 下一步（诚实标注）

1. **`npm run build` 未跑**（主会话统一构建）；§9.3 的 dist 行为**投影**（当前 dist 为底 +
   overlay 实测 + manifest 真值校准），构建后须 `node scripts/audit-dist-size.mjs --root dist` 复核实测。
2. **manifest 3255→3382（+127）为存量漂移纠正**：+126 `ui:console/*.webp`（W15 主机 UI 精灵，
   sync 现有登记逻辑）+ 1 表，+0.93 MiB。非本轮引入（双 profile 复跑同一 3382 条可证）；
   若主会话预期 3255 口径（README/ACCEPTANCE 的资产清单数），需随下次构建同步更新计数。
3. **`qa-edge-diagnostic.test.ts` 并行负载下 30s 超时**（隔离 16.5s PASS；输入与旧构建逐字节
   一致——config/room_parts 一致、blocks/stages_all 解压一致、342 世界 bin 一致、bgp/index 仅
   `bytes` 字段变化、拓扑 378 键一致）→ 建议主会话给该用例显式 timeout（如 60s）或继续容忍
   flake；**非数据回归**。
4. iOS 真机静音语义未真机复测（`opus-only`）；恢复 iOS 必须 `dual`（已在 docs/13 §9.2 写明回退条件）。
5. 独立 PNG→WebP（27 张 / 2.63 MiB）仍暂缓（产物备用在 web-opt）；剩余杠杆（内嵌 WebP q80
   ~10 MiB、meshopt 几何 ~48 MiB、JSON/bin gzip ~5 MiB）维持 C §6 结论需拍板。
6. `verify-wave8` 的 audio 双编码检查口径 = **dual 清单**；opus-only 清单按设计不含 `.m4a`，
   未做 profile 自适应（保持全项真校验、不弱化；opus-only 形态以 §4-7 实测 + 运行时
   `otherCodec('')→null` 读码为证）。
7. overlay 投影含 C 的 `web-opt/samples/` 门禁截图与报告文件（54 新增项中的非 `real/` 部分），
   与 C 的 243.64 同口径故保留；干净口径见 docs/13 §9.3「落盘后」两行（manifest 真值校准）。
