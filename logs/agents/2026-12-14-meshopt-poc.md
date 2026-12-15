# 2026-12-14 meshopt-poc（子代理）工作日志

## 任务 / 范围 / 输入

- 任务：对引擎实际加载的游戏 GLB 做 EXT_meshopt_compression 量化压缩 PoC 实测（保画质前提探索体积下限），输出可复现数据与报告。
- 范围（写域白名单）：`pipeline/tools/v2-meshopt-poc.mjs`（新建）、`docs/v2.0-meshopt-report.md`（新建）、`artifacts/logs/20261214-125116-meshopt-*.log`、`artifacts/qa/v2.0-meshopt/`、本日志。未触碰 `engine/**`、`pipeline/out`、`DRAGON QUEST BUILDERS/`、`docs/05-roadmap.md`、`HANDOFF.md`。
- 输入：`engine/public/assets/real/manifest.json`（586 model 条目 = 112×`.glb` 28.63 MiB + 474×`.glb.gz`）、`engine/public/assets/real/**`（只读 GLB 11 个样本）。
- 环境：macOS darwin 27.2.0 arm64，Node v26.12.1；工具链安装于 `/tmp/dqb-meshopt`（@gltf-transform/{core,extensions,functions}@4.5.1 + meshoptimizer@0.22.0，均 MIT，仓库内 0 新依赖）。

## 工作目录

- 仓库工作区 `/Users/audrey/项目/dqb-port`；原版目录只读未触碰；压缩产物仅写 `/tmp/dqb-meshopt-out`（缓存）与结构化回执。

## 命令与结果（尝试路径全记录，含失败）

| # | 命令/尝试 | 结果 |
|---|---|---|
| 1 | 盘点 `engine/public/assets` GLB（655 个磁盘文件）+ `real/manifest.json` | ✅ 加载口径 112×`.glb`/28.63 MiB + 474×`.glb.gz`；磁盘富余 GLB 不在加载集 |
| 2 | `npm install --prefix /tmp/dqb-meshopt @gltf-transform/{core,extensions,functions}@^4 meshoptimizer@^0.22` | ✅ 21 包，0 漏洞；4.5.1 / 0.22.0，MIT |
| 3 | 首跑 PoC（REPO 用 `new URL('../../../')`） | ❌ 全 11 文件读不到 GLB：REPO 解析多退一级到 `/Users/audrey/项目/`，产物误写仓外 → 修正为 `../..` |
| 4 | 二跑 | ❌ 仍全失败：`import.meta.url` pathname 对中文路径 `项目` 百分号编码，REPO 变成字面 `%E9%A1%B9%E7%9B%AE` 目录 → 改用 `fileURLToPath`；已清理误建的 `/Users/audrey/%E9%A1%B9%E7%9B%AE` 与 `/Users/audrey/项目/artifacts` 目录 |
| 5 | 三跑 | ❌ `io0.parseBinary is not a function`：4.x API 为 `readBinary/writeBinary`（async）→ 全量替换 |
| 6 | 四跑 | ❌ 三类错误：①缺 `EXT_texture_webp` 扩展注册（角色/装备 GLB 内嵌 webp）②bgp 外链纹理 GLB 被 `binaryToJSON` 拒绝 ③meshopt wasm 未 `MeshoptDecoder.ready` |
| 7 | 五跑（补 EXTTextureWebP、await MeshoptDecoder.ready、外链纹理 IO） | ⚠️ 8/11 通过；bgp 仍失败；另见 gltf-transform 内部 prune 日志 `Skin(1) removed`（经查为 quantize 克隆皮肤后的清理，回读 skins/IBM 计数与 hash 不变，无害） |
| 8 | 六跑（`_binaryToJSON` + 磁盘补外链资源 → readJSON；writeOut 对外链纹理改走 `.gltf+.bin`） | ❌ 全挂：`listImages is not a function`（v4 Texture 合并 Image）→ 改 `listTextures().getURI()` |
| 9 | 七跑 | ⚠️ bgp 仍挂：变体循环内二次读源还用 `readBinary` → 改 `readGLBFlexible` |
| 10 | 八跑（最终） | ✅ 11/11 全部完成，回执落盘。`npm run check/test` 未跑（子代理只读分析 + 无 engine 改动，按协作边界豁免） |

## 改动文件 / 证据路径

- `pipeline/tools/v2-meshopt-poc.mjs` — 新建 PoC（safe/agg/resample 三变体 + decode 回读结构校验 + 法线/位置/权重误差 + 解码计时 + gzip 口径）
- `docs/v2.0-meshopt-report.md` — 实测报告（工具/盘点/逐文件表/风险/建议）
- `artifacts/qa/v2.0-meshopt/result.json` — 结构化回执（rows/variants/errors/inventory/unverified）
- `artifacts/logs/20261214-125116-meshopt-run.log` — 最终一次完整运行日志（此前 7 次失败尝试记录于本日志上表）

## 关键数据（详见报告）

- safe（不动 POSITION/权重/IBM/动画）：11/11 IBM、动画轨道、蒙皮权重字节完全一致；raw 0.60–0.97（带动画角色 0.68、大 BGP 0.60），gzip 口径 0.82–1.00；<32 KB 小件膨胀（bgp/1 raw 1.83×）。
- agg（+POSITION 14-bit）：BGP 静态 gzip 0.62（净收益 ~38%，IBM/轨道零风险）；蒙皮文件 IBM 被等价补偿（monster Δ50.7、位置误差 9.45）→ 风险单列。
- resample（unverified）：14,316 帧 → 13,007（1ms）/ 10,700（10ms）。

## 未验证项（诚实标注）

1. 渲染级 0 裂纹/0 抖动（未开浏览器；仅 decode 回读静态对比，L3）。
2. iOS Safari meshopt wasm 解码兼容/性能。
3. 引擎 `decodeModel` 未注册 MeshoptDecoder，压缩产物当前**无法被引擎加载**（未改引擎，属后续接入项）。
4. agg 的 IBM 补偿与 `repairBindPose`/`needsBindRepair` 启发式交互（需引擎联测）。
5. resample 容差无原版依据（推测/近似 unverified）。
6. BGP 全量外推收益（4.33 MiB → ~2.8 MiB）为样本外推，unverified。
7. 解码耗时为 Node 环境，浏览器/移动端需另测。
8. `logs/STATUS.md` 未更新（不在本子代理写域白名单，需主会话收口）。

## 下一步 / 风险

- 下一步：主会话裁决采纳范围（报告 §7 建议：BGP agg + 动画类 safe + 装备类不采用）→ 引擎侧注册 MeshoptDecoder PoC 分支 → 浏览器渲染 QA（裂纹/抖动/蒙皮目视）→ iOS Safari wasm 抽验。
- 风险：不接 MeshoptDecoder 直接上线压缩 GLB 会黑屏（加载失败）；agg 蒙皮文件可能触发引擎 bind 修复误判。
