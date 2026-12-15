# logs/agents/20261214-asset-compression.md — Stage 4B 极致资产压缩管线

- **Agent**：Subagent C（Stage 4B）
- **RUN_ID**：20261214-asset-compression（承接 `logs/active/20261214-053434-v15.md`）
- **工作目录**：`/Users/audrey/项目/dqb-port`（只读原件 `DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/` 未触碰）
- **范围**：只写 `pipeline/tools/compress_web_assets.py`、`pipeline/tools/webopt_gate.mjs`、
  `engine/scripts/audit-dist-size.mjs`、`docs/13-v15-compression-and-render.md`、
  `pipeline/out/web-opt/**`（唯一优化缓存）、本文件。
- **未越权**：`engine/src/**`、`engine/dist/`、`engine/public/assets/real/manifest.json`、
  `engine/scripts/sync-real-assets.mjs`、`pipeline/out/` 原始产物 —— **全部只读**。
- **未 commit / 未 push**；原版素材零入库（`pipeline/out/web-opt/` 在 `.gitignore` 覆盖范围外，
  但内容是**转换后的 WebP/GLB**，不含原版素材原件；仍不建议入库，见 §6）。

## 1. 任务 / 目标

`dist` 437 MiB（du）→ ≤190 MiB，减重 >55%。重点吃掉 170.2 MiB GLB 肥肉：
GLB 内嵌 PNG → 高质量 WebP（`EXT_texture_webp`），其余 `.glb.gz` 重打包，
大 PNG → WebP，音频 `DQB_AUDIO_PROFILE` 双 profile，体积审计脚本 + 文档。

## 2. 环境

- macOS darwin 27.2.0 arm64；Node 26.12.1；three r187.0；Playwright 1.59.1（`/tmp/dqb-cold/package.json`）
- Python：`.venv/bin/python` 3.14.7 + **Pillow 13.0.0**（`-I -B` 隔离）
- 浏览器：`/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`，**headless only**
  （`headless: true` + `--headless=new`），未开前台窗口、未启 AVD、未连 ADB。

## 2.9 原数据对齐检查表（AGENTS.md §2.9，本轮触及资产编码格式）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| GLB 内嵌图片 | `pipeline/out` art 导出产物 + `manifest.json` `kind=model` | `images[i].bufferView` + `mimeType`；`textures[i].extensions.EXT_texture_webp.source` | `equipment/body_96.glb` img0 PNG 699,774 B → WebP 150,652 B，PSNR 37.80 | **已证实**：PNG→WebP q90 可行，扩展写法与仓内已有 96 个 WebP 模型一致 | 有损视觉等价未逐像素 diff |
| `EXT_texture_webp` 扩展契约 | Khronos `EXT_texture_webp/README.md`；glTF 2.0 `texture.schema.json` | 无回退图时 `extensionsUsed`+`extensionsRequired` 必须含该扩展；core `source` 非必填 | `monster_m508_e001.glb.gz`：`extensionsUsed:['EXT_texture_webp']`、`extensionsRequired:['EXT_texture_webp']`、`textures=[{extensions:{EXT_texture_webp:{source:0}}}]` | **已证实**（A 原数据，仓内既有写法 + 规范双证） | 无 |
| `.glb.gz` 运行时解码 | `engine/src/assets/loaders/model.ts:17` | gzip 魔数 `1f 8b` → `DecompressionStream('gzip')` | `characters/monster_m508_e001.glb.gz` 头 `1f8b 0800` | **已证实**：同名 gzip 直接可用，loader 零改动 | 无 |
| 音频双轨 | `contract/av/PLAYBACK.md` §9；`engine/src/audio/codec.ts:1-11`；`sync-real-assets.mjs:1266-1297` | `audio:<stem>`（`meta.codecFallback`）+ `audio:<stem>_m4a`（`meta.mirror:true`） | `audio:bgm_0` opus 1,226,672 B；`audio:bgm_0_m4a` 1,234,333 B | **已证实**：`opus-only` 省 64.92 MiB；iOS Safari 不解 Ogg Opus，须回 `dual` | iOS 真机未复测 |
| `block_atlas` 方块图集 | `manifest.json` `meta.lossless:true` / `meta.mae:0`；源 `pipeline/out/art/textures-webp/block_atlas.webp` | `enginePath: real/blocks/atlas.png`，出包为 lossless `.webp` | `real/blocks/atlas.webp` 1,175,490 B（PNG 1,845,860 B，64%） | **已证实**：方块图集必须逐像素，禁止有损重编码（防呆门 #2） | 无 |
| Pillow WebP 编码器 | 本仓实测（Pillow 13.0.0） | `exact=True` 必填 | 不传 → 512×1024 RGBA 输出 6,548 B 全透明垃圾；传 → 413,762 B PSNR 99 | **已证实**（踩坑固化为断言） | 其它 Pillow 版本未验 |

## 3. 计划命令与结果

| # | 命令 | exit | 结果 |
|---|---|---:|---|
| 1 | `.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --analyze` | 0 | 586 models，解压 200.16 MiB，内嵌 PNG 55.36 MiB（27.7%） |
| 2 | `… --sample` | 0 | 3 模型小样 Python 侧 PASS（PSNR 30.21–37.75，alpha 逐字节一致） |
| 3 | `DQB_CHROME=… node pipeline/tools/webopt_gate.mjs` | 0 | **WebGL2 + WebGPU 双后端 PASS**，6/6 渲染非黑，零报错 |
| 4 | `… （批量，3 轮：q90 → +质量地板 → +lossless 兜底）` | 0 | **586 文件 169.53 → 130.95 MiB（−22.76%），309 s**；274 张内嵌图 238 q90 + 2 q98 + 1 q95 + **33 lossless**，min PSNR **30.01**，alpha 全 exact |
| 5 | `… --standalone-png` | 0 | manifest 内 ≥16 KiB 的 32 张 PNG：3.76 → 1.12 MiB（省 2.63） |
| 6 | `… --audio-profiles` | 0 | dual 126.23 MiB / opus-only 61.31 MiB（省 64.92） |
| 7 | `cd engine && node scripts/audit-dist-size.mjs --root dist --json …` | 0 | 345.16 apparent / 437.40 allocated，14 类 |
| 8 | `cd engine && node scripts/audit-dist-size.mjs --root ../pipeline/out/web-opt --compare dist` | 0 | 对比表（§5） |

## 4. 失败路径与止损记录（§7.2 两轮止损）

1. **`--sample` 首跑 ValueError**：`Path(info["dst"]).relative_to(OUT_ROOT/"real")` 把相对路径当绝对路径比。
   修：直接取 `Path(info["dst"]).name`。**1 轮内修，未堆补丁。**
2. **Pillow WebP 编码器静默出坏文件（重大踩坑，已固化为防呆门）**：
   `im.save(buf,'WEBP',lossless=True,method=6)` 产出 6,548 B 全透明垃圾（解码 97.7% 像素 = 0,0,0,0）；
   lossy 不传 `exact=True` 同样中招。**必须 `exact=True`**。已复现：

   ```python
   im.save(b,'WEBP',lossless=True,method=6)        # → 6548 B，坏
   im.save(b,'WEBP',lossless=True,method=6,exact=True)  # → 413762 B，PSNR 99
   ```

   修：`webp_encode()` 强制 `exact=True` + 回读 alpha 逐字节断言，不一致直接抛 `GlbError`。
   **这是 §7.4 要求的「踩过的坑固化成自动防呆门」。**
3. **WebGPU 读回全黑（首轮）**：`drawImage(webgpuCanvas)` 在 `await requestAnimationFrame` 之后执行，
   WebGPU canvas 已 present、纹理已清空 → 全黑。WebGL2 靠 `preserveDrawingBuffer:true` 不受影响。
   修：渲染后**立刻**（同一微任务）`drawImage`，不插 rAF；再加 `readRenderTargetPixelsAsync` 兜底。
   **1 轮内修。**
4. **`readRenderTargetPixels` 在 WebGPURenderer 不存在**（第二轮尝试 RT 读回时）：
   三 r187 的 WebGPU 侧只有 `readRenderTargetPixelsAsync`。修：按 `typeof` 分支 + canvas 优先。
   **2 轮内解决，未进第 3 轮同类微调。**
5. **WebGL2 走 `THREE.RenderTarget` 读回全黑**：通用 `RenderTarget` 在 WebGLRenderer 上拿不到
   `__webglFramebuffer`。**放弃该路径**，回到已验证的 canvas `drawImage`（WebGL2 侧）。
6. **harness favicon 404 触发「零报错」判定失败**：服务端返回 204 吞掉。非应用错误。
7. **`new URL(import.meta.url).pathname` 在含中文的仓库路径下是百分号编码**，
   导致 `existsSync` 全 false。修：`fileURLToPath(import.meta.url)`。**已写进 harness 注释。**
8. **PSNR 逐像素 Python 循环太慢**（`--standalone-png` 跑 >300 s）：
   改 `ImageChops.difference` + `ImageStat.Stat(image, mask)`（C 速度），并把 PSNR 改为
   **只算 alpha>0 的可见像素**（更符合视觉意义）。

## 5. 关键数字

### 5.1 基线 dist（A 实测）

3611 文件 · **345.16 MiB apparent / 426.48 MiB allocated（= `du`）**
（开工时 `du -sk dist` = 447,900 KiB = 437.40 MiB；收板时 = 436,712 KiB = 426.48 MiB。
`apparent` 两次一致，allocated 差 10.9 MiB 疑为 APFS 延迟分配稳定化，**C 未验证**）
· GLB+GLB.gz 169.53 · 音频 126.23 · WebP 33.92 · PNG 5.35 · JSON 5.10 · bin 2.71 · JS 1.57

### 5.2 GLB 内嵌图片（A 实测）

| 类型 | 张数 | 字节 |
|---|---:|---:|
| `image/webp`（96 模型已带 `EXT_texture_webp`） | 281 | 85.00 MiB |
| `image/png`（112 模型，本轮对象） | 274 | 55.36 MiB |
| 外部 `uri` 图 | 763 | 不进 GLB |

非图片数据（几何/蒙皮/动画）59.80 MiB。`.glb.gz` 组 gzip 比 0.770。

### 5.3 小样门禁（3 模型 × 2 后端 × 压缩件/原件 = 12 次渲染）

| 模型 | WebGL2 nonDark / 桶 / luma | WebGPU nonDark / 桶 / luma | PSNR(压缩) |
|---|---|---|---:|
| `human_c001_e001_e001.glb` | 0.9862 / 105 / 33.05 | 0.9865 / 108 / 33.08 | 31.06 |
| `monster_m508_e001.glb.gz`（已 WebP 对照） | 1.0000 / 21 / 32.10 | 1.0000 / 17 / 32.12 | n/a |
| `equipment/body_96.glb` | 0.9991 / 78 / 34.85 | 0.9991 / 77 / 34.94 | 30.21 |

**压缩件 vs 原件**：nonDarkRatio 漂移 0.0000，色彩层次比 0.93–1.05，`extensionsRequired` 均含
`EXT_texture_webp`。截图：`pipeline/out/web-opt/samples/gate-{webgl2,webgpu}-{compressed,original}-*.png`。

### 5.4 批量（586 文件，最终轮）

169.53 → **130.95 MiB apparent（−22.76%，省 38.58 MiB）**，112 文件被改写，309 s。
分组：`.glb` 66.98 → **28.63 MiB（−57%）**；`.glb.gz` 102.54 → **102.32 MiB（−0.2%）**。
质量地板 PSNR ≥ 30 dB（只算 alpha>0 的可见像素）+ 阶梯 `q90 → q95 → q98 → 真无损`：
274 张内嵌 PNG 中 238 张 q90、2 张 q98、1 张 q95、**33 张（`c001_h001`/`c002_h001` 头发噪声图、
`hand_*`/`body_62/63/64/83/85`）q98 仍只有 19.5–29.9 dB → 退真无损（PSNR 99）**。
**最终 min PSNR 30.01 / median 38.96 / 0 张低于地板 / alpha 逐字节一致 274/274**。
报告：`pipeline/out/web-opt/batch-report.json`。

### 5.4b 独立 PNG（manifest 内 ≥16 KiB，**27 文件**）

3.76 → **1.12 MiB（省 2.63 MiB）**，PSNR 32.2–45.0 dB。
`ui/title-bg.png` 1,317→203 KiB（40.8 dB）、`ui/title.png` 627→200 KiB、`bgp/fire.png` 617→246 KiB。
剩下约 280 张 <16 KiB UI 精灵（约 1.6 MiB）不转换（补丁成本 > 收益）。
报告：`pipeline/out/web-opt/standalone-png-report.json`。

### 5.5 音频双 profile（A 实测，未重编任何音频）

| profile | 出包 | 体积 | 省 |
|---|---|---:|---:|
| `dual`（默认） | `.opus` 702 + `.m4a` 702 | 126.23 MiB | — |
| `opus-only` | 仅 `.opus` | 61.31 MiB | **64.92 MiB（51.4%）** |

## 6. 仓库卫生

- 原版素材零入库：**✅**（`pipeline/out/web-opt/` 存的是转换产物；原件目录未动）
- 遗留进程清理：**✅**（Edge headless 由 `browser.close()` + `server.close()` 收尾，无常驻）
- 未擅自 commit/push：**✅**
- `logs/STATUS.md`：本 Subagent 不独占该共享文件，状态随 §7.3 汇报回传主会话统一收口。
- **建议**：`pipeline/out/web-opt/` 属构建缓存，建议主会话把它加进 `.gitignore`（本轮未改 .gitignore）。

## 7. 未验证项（诚实标注）

1. **视觉等价只做到「非黑 + 色彩层次 + alpha 逐字节一致」**，未做原图/压缩图逐像素截图 diff（C）。
2. **已内嵌 85 MiB WebP 未重编码**（避免二次有损）；q80 重编码估省 10–25 MiB（B 未验证）。
3. **几何/动画 59.80 MiB 未动**：需 `KHR_mesh_quantization`/meshopt + `MeshoptDecoder`，属 loader 改动，**未做，需拍板**。
4. **JSON 表 5.10 MiB / 世界 .bin 2.71 MiB 未 gzip**（`table.ts` 已支持 `.json.gz`，估省约 5 MiB，B 未验证）。
5. **iOS 未验**：`opus-only` 在 iOS Safari 静音（`contract/av/PLAYBACK.md` §9），恢复 iOS 必须回 `dual`。
6. **真机 Adreno/Vulkan / 慢网 / 冷启动耗时未实测**（§7 的耗时表是估，C）。
7. **≤190 MiB / >55% 目标未达成**：三杠杆全落盘投影 **243.64 MiB（apparent）/ 265.30 MiB（allocated）**，
   减重 29.4% / 37.8%，距 190 MiB 缺口 53–75 MiB。剩余最大杠杆是
   `real/bgp/textures/*.webp` 571 张（32.90 MiB）同名重编码 q80（真 drop-in，估省 8–10 MiB，
   但属二次有损，**须先测源质量，需拍板**）；其次 meshopt 几何量化（loader 改动）、
   JSON/bin gzip（约 5 MiB）。全做理论下限约 220 MiB（apparent），
   **190 MiB 在不改 loader、不重编音频的前提下基本不可达**，属需拍板项。

## 8. 下一步 / 风险

1. **独立 PNG→WebP 建议暂缓**（`docs/13` §5.2）：收益 2.63 MiB，却要动 497 条路径引用
   （`styles.css:1164/1168/1173`、`lamps.ts:51`、`ui.json.gz` 181 条、manifest 312 条）
   + 2 个生成物。产物已备在 `pipeline/out/web-opt/real/**.webp`。
   **需用户拍板**：是否值得为此在 `sync-real-assets.mjs` 加 `DQB_TEXTURE_PROFILE` 开关。
2. 主会话落 `docs/13` §5.3 的 `DQB_AUDIO_PROFILE` 补丁（**64.92 MiB，1 个构建参数，性价比最高**）。
2. `rsync -a --existing pipeline/out/web-opt/real/ engine/public/assets/real/` 后 `npm run build`，
   再跑 `node scripts/audit-dist-size.mjs --root dist --compare ../pipeline/out/web-opt` 复核。
3. 落盘后必须复跑 `npm run check && DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`（本 Subagent 无权改 src，故未跑）。
4. **风险**：q90 有损对 `hand_*` 等小贴图 PSNR 26–30 dB 已抬档；若实机观感仍有差异，
   可对 `equipment/hand_*` 单独走 `--lossless`（体积只回退约 25%，可逐目录灰度）。
