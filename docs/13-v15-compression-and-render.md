# docs/13 — v1.5 极致资产压缩与渲染验证（Stage 4B）

> 状态：**部分闭环**（GLB 内嵌 PNG→WebP 已批量落 `pipeline/out/web-opt/`，小样门禁双后端通过；
> 独立 PNG→WebP 与 `DQB_AUDIO_PROFILE` 仍需主会话落盘引用/构建参数）。
> 运行记录：`logs/agents/20261214-asset-compression.md` · 工具：`pipeline/tools/compress_web_assets.py`、
> `pipeline/tools/webopt_gate.mjs` · 审计：`engine/scripts/audit-dist-size.mjs`
>
> 证据等级标注（沿用 `AGENTS.md` §7.3）：`A 原数据证实` / `A− 强推断` / `B 网页或QA适配` / `C 禁止合入`。

## 0. 一句话结论

`engine/dist/` 基线 **345.16 MiB（apparent）/ 426.48 MiB（allocated，即 `du`）/ 3611 文件**
（任务书 437 MiB 是开工时的 `du` 读数；APFS 延迟分配稳定后为 426.48，见 §1 注）。
本管线把 GLB 内嵌 PNG 换成 `EXT_texture_webp`（模型类 169.53 → **130.95 MiB**，省 38.6 MiB），
再叠加音频 `opus-only`（省 **64.92 MiB**）与独立 PNG→WebP（省 **2.63 MiB**）。
**三项全落盘投影：345.16 → 243.64 MiB（apparent）/ 426.48 → 265.30 MiB（allocated），
减重 29.4% / 37.8%，未达「≤190 MiB / >55%」目标。** 剩余压缩空间与待拍板项见 §6。

## 1. 口径说明（先对齐再看数）

同一棵树有两种合法体积口径，本文件**两者都报**，目标值按 `du`：

| 口径 | 定义 | 基线 dist |
|---|---|---|
| `apparent` | `fs.stat.size` 之和（文件逻辑字节） | **345.16 MiB** |
| `allocated` | `fs.stat.blocks × 512`（磁盘分配，`du -sh` 口径） | **426.48 MiB** |

差值 81.3 MiB 全是 APFS 分配开销（3611 文件，其中 1400+ 个音频小块）。
任务书里的「437 MiB」= 开工时 `du -sh dist` 读数（447,900 KiB）；收板时同一命令读数为
**436,712 KiB = 426.48 MiB**，`apparent` 两次一致。差 10.9 MiB 推测为 APFS 延迟分配
稳定化（C 未验证），故本文件以收板读数为准并保留双读数。
「170.2 MiB GLB 肥肉」= apparent（模型类 66.99 + 102.54）。

```sh
cd engine && node scripts/audit-dist-size.mjs --root dist --label dist
```

## 2. 压缩前分类（A 实测）

| 类别 | 文件数 | apparent MiB | allocated MiB | 占比 |
|---|---:|---:|---:|---:|
| GLB (gzip) | 474 | 102.54 | 130.02 | 29.7% |
| GLB | 113 | 66.99 | 93.91 | 19.4% |
| 音频 M4A（AAC 镜像） | 702 | 64.92 | 78.35 | 18.8% |
| 音频 Opus | 702 | 61.31 | 74.67 | 17.8% |
| WebP 贴图 | 572 | 33.92 | 40.43 | 9.8% |
| PNG 贴图 | 313 | 5.35 | 7.02 | 1.5% |
| JSON 表 | 373 | 5.10 | 6.61 | 1.5% |
| 世界 .bin | 342 | 2.71 | 4.01 | 0.8% |
| JS | 3 | 1.57 | 1.58 | 0.5% |
| JSON (gzip) / CSS / 其它 | 17 | 0.75 | 0.79 | 0.2% |
| **合计** | **3611** | **345.16** | **437.40** | **100%** |

### 2.1 GLB 内嵌贴图构成（A 实测，586 个 model 条目）

解压后 glTF 字节 **200.16 MiB**，其中内嵌图片 **140.36 MiB**：

| 内嵌图片类型 | 张数 | 字节 | 说明 |
|---|---:|---:|---|
| `image/webp`（已带 `EXT_texture_webp`） | 281 | 85.00 MiB | 96 个模型已用 WebP；`extensionsUsed`+`extensionsRequired` 已齐 |
| `image/png`（无 `EXT_texture_webp`） | 274 | 55.36 MiB | 112 个模型，**本轮压缩对象** |
| 外部 `uri` 图（`textures/*.png` 等） | 763 | — | 由 `real/bgp/textures/*.webp` 等外链提供，不进 GLB |

非图片数据（几何/蒙皮/动画）：200.16 − 140.36 = **59.80 MiB**。
`.glb.gz` 组 gzip 比 0.770（133.18 → 102.54 MiB）—— 说明该组大部分是已压缩的 WebP/几何，
PNG 主要集中在 **未压缩的 113 个 `.glb`**（`characters/human_*`、`equipment/body_*`、`hand_*`）。

**结论（A）**：`human_c001_e001_e001.glb` 2,256,004 B 里内嵌 PNG 1,063,317 B（47%），
`equipment/body_96.glb` 1,456,152 B 里内嵌 PNG 1,320,616 B（91%）—— 与任务书「73.8% 是原始
image/png」同构，实测区间 47%–91%。

## 3. 压缩方案与产物

### 3.1 GLB 内嵌 PNG → WebP（`EXT_texture_webp`）

- 编码：RGBA 用 **lossy q90 + `alpha_quality=100` + `method=6` + `exact=True`**；
  无 alpha 用 lossy q90。**质量地板 PSNR ≥ 30 dB**（只统计 alpha>0 的可见像素，`ImageStat` 加权），
  不达标自动沿阶梯 `q90 → q95 → q98 → 真无损` 抬档，取第一个达标者。
  实测 274 张：238 张 q90 达标、35 张抬到 q98、其余（`c001_h001`/`c002_h001` 头发噪声图等
  33 张）q98 仍只有 19.5–29.9 dB，**退真无损**（体积回退约 25%，仍比 PNG 小）。
- 扩展写法（**与仓内已有 96 个 WebP 模型完全一致**，A 原数据可证）：
  `textures[i] = { "extensions": { "EXT_texture_webp": { "source": <img> } } }`，
  **不写 core `source` 回退**；`extensionsUsed` + `extensionsRequired` 同时含 `EXT_texture_webp`。
  依据：Khronos `EXT_texture_webp/README.md` —— 无回退图时该扩展**必须**进 `extensionsRequired`；
  glTF 2.0 core `texture.schema.json` 的 `source` 非必填。
- BIN 块整体重排（bufferView 4 字节对齐），`buffers[0].byteLength` 同步更新；
  几何/动画/蒙皮字节**逐字节不变**（只换图片区）。
- `.glb.gz` 条目保持同名 gzip（`compresslevel=9, mtime=0`，可复现）。

### 3.2 小样门禁（必须先过，已过）

3 个代表模型：`human_c001_e001_e001.glb`（主角蒙皮 + 28 段动画）、
`monster_m508_e001.glb.gz`（已 WebP，作回归对照）、`equipment/body_96.glb`（高 PNG 占比）。

| 门禁项 | 结果 | 证据 |
|---|---|---|
| glTF 结构完整 + 扩展正确 | PASS（3/3 均 `extensionsRequired:['EXT_texture_webp']`） | `pipeline/out/web-opt/samples/gate-python.json` |
| Three.js r187 `GLTFLoader` 解析 | PASS（3/3，`parsed:true`，动画 28/6/0） | `samples/gate-browser.json` |
| **WebGL2** 渲染非黑 | PASS：nonDarkRatio 0.9862–1.0，色彩层次 21–105 桶，luma 32.1–34.9 | 同上 + `samples/gate-webgl2-*.png` |
| **WebGPU** 渲染非黑 | PASS：nonDarkRatio 0.9865–1.0，色彩层次 17–108 桶，luma 32.1–34.9 | 同上 + `samples/gate-webgpu-*.png` |
| 压缩件 vs 原件渲染对照 | PASS：nonDarkRatio 漂移 0.0000，色彩层次比 0.93–1.05 | `gate-browser.json` 每条 `vsOriginal` |
| 零报错 | PASS（唯一 console error 是 favicon 404，已在 harness 吞掉） | 同上 |
| alpha 通道逐字节一致（防呆门） | PASS（274/274 张） | `batch-report.json` 每张 `alpha_exact:true` |

命令（headless only，不开前台窗口）：

```sh
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --sample   # Python 侧小样 + PSNR
DQB_CHROME="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
  node pipeline/tools/webopt_gate.mjs                                    # 浏览器侧双后端渲染
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py             # 批量（门禁过后）
```

### 3.3 ⚠ Pillow 13 WebP 编码器防呆门（踩坑记录，必读）

**Pillow 13.0.0 的 WebP 编码器不传 `exact=True` 会静默产出全透明坏文件**：
512×1024 RGBA 只写 6.5 KiB，解码后 97.7% 像素是 `0,0,0,0`，`lossless=True` 与 lossy 两条路径都中招。
本管线在 `webp_encode()` 里**强制 `exact=True`** 并在回读时对 alpha 通道做逐字节断言，
任何不一致直接抛错。已复现命令见 `logs/agents/20261214-asset-compression.md` §4。

### 3.4 ⚠ 已有 lossless WebP 不可被有损重编码顶掉（防呆门 #2）

`block_atlas` 的 manifest 条目是 `real/blocks/atlas.webp`，`meta.lossless: true`、`meta.mae: 0`，
源 `pipeline/out/art/textures-webp/block_atlas.webp`（W16 **lossless** WebP atlas），
`meta.enginePath: real/blocks/atlas.png` 保留了 PNG 源。
**方块贴图图集要求与 PNG 逐像素一致（`mae: 0`），否则方块面接缝会露出来。**

本轮首轮 `--standalone-png` 误扫 `public/assets/real/blocks/atlas.png`（1,802 KiB），
产出 319 KiB 的 q90 有损 `blocks/atlas.webp` —— 若被 rsync 上去会**静默破坏 `mae: 0`**。
已删除该产物，并在脚本里加防呆门：跳过 `meta.lossless === true` 条目的 `enginePath` PNG 源。
（这也是 §2.9「原数据对齐检查表」的用意：动任何贴图前先查 manifest 的 `meta`。）

## 4. 压缩前后体积（A 实测）

### 4.1 模型类（586 文件）

| | apparent MiB | 备注 |
|---|---:|---|
| 压缩前 | 169.53 | `.glb` 66.99 + `.glb.gz` 102.54 |
| 压缩后 | **125.94** | `-25.71%`，省 43.59 MiB |
| 内嵌 PNG → WebP | 55.36 → 12.6 | 274 张，保留约 22.8%（q90 基线；含质量地板抬档） |

逐文件报告：`pipeline/out/web-opt/batch-report.json`（586 行，含每张 `psnr_db` / `alpha_exact` / `chosen_quality`）。

### 4.2 独立大 PNG（manifest 内 `kind=texture` 的 `.png`）

范围：**manifest 内 `kind=texture` 且 ≥16 KiB 的 `.png`**（`public/assets/real/` 里还有
289 张 `bgp/textures/*.png` 等**未出包遗留件**，已被 `vite.config.ts` 的
`ship-only-curated-real-assets` 按 manifest 修剪，不计入收益）。

`pipeline/out/web-opt/standalone-png-report.json`：32 文件 **3.76 MiB → 1.12 MiB（省 2.63 MiB）**，
PSNR 32.2–45.0 dB。代表条目：

| 文件 | before | after | PSNR |
|---|---:|---:|---:|
| `ui/title-bg.png` | 1,317 KiB | 203 KiB | 40.8 |
| `ui/title.png` | 627 KiB | 200 KiB | 33.3 |
| `bgp/fire.png` | 617 KiB | 246 KiB | 39.3 |
| `ui/sprites/Craft_Frame_material__*.png` | 241 KiB | 62 KiB | 44.2 |
| `vfx/fire_hit.png` | 154 KiB | 69 KiB | 35.7 |

**输出为同名 `.webp`（改扩展名）**，因为 `.png` 路径被 `styles.css:1164`、`real/ui/ui.json.gz`、
manifest 引用，脚本无权改这些文件 —— 补丁见 §5。
剩下约 280 张 <16 KiB 的 UI 精灵（合计约 1.6 MiB）**不转换**：逐张改引用的补丁成本远超收益。

### 4.3 音频双轨（严禁重编 HCA / 音频，只做构建参数口径）

清单实测：`audio:*.opus` 702 条 **61.31 MiB** + `audio:*_m4a` 镜像 702 条 **64.92 MiB** = **126.23 MiB**。

| `DQB_AUDIO_PROFILE` | 出包 | dist 体积 | 相对 dual 省 |
|---|---|---:|---:|
| `dual`（默认，兼容全量） | `.opus` + `.m4a` | 126.23 MiB | — |
| `opus-only` | 只 `.opus` | 61.31 MiB | **64.92 MiB（51.4%）** |

依据（A 原数据）：`engine/src/audio/codec.ts` 注释 + `contract/av/PLAYBACK.md` §9 ——
**iOS Safari 无法用 `decodeAudioData` 解 Ogg Opus**，所以才有 m4a 镜像与开机探针（`se_148` 354 B）。
当前平台口径（`AGENTS.md` §1：桌面横屏优先、安卓第二、**iOS 暂缓**）下，桌面/安卓现代浏览器
（Edge 159 / Chrome / Firefox / Safari 17+）原生支持 Opus in Ogg，`opus-only` 安全。
**恢复 iOS 时必须切回 `dual`**（B 适配，需真机复测）。

### 4.4 三杠杆合计

| 杠杆 | apparent 省 | 证据 |
|---|---:|---|
| GLB 内嵌 PNG→WebP（含质量地板抬档 + 33 张退无损） | 38.58 MiB | A 实测（`batch-report.json`：169.53 → 130.95） |
| 独立 PNG→WebP（27 张，**建议暂缓**，需改 497 处引用） | 2.63 MiB | A 实测（`standalone-png-report.json`：3.76 → 1.12） |
| 音频 `opus-only` | 64.92 MiB | A 实测（清单字节） |
| **合计** | **约 106.1 MiB** | |
| **投影 dist（apparent）** | **345.16 → 243.64 MiB（−29.4%）** | A 实测（`audit-dist-size.mjs --overlay`） |
| **投影 dist（allocated/du）** | **426.48 → 265.30 MiB（−37.8%）** | 同上 |
| 若只落 GLB + opus-only（**推荐先做**） | 267.9 MiB apparent / 约 288 MiB allocated | A 实测 |

## 5. 需主会话落盘的精确最小补丁

> 越权禁区：`engine/src/**`、`engine/dist/`、`engine/public/assets/real/manifest.json`、
> `engine/scripts/sync-real-assets.mjs`、`pipeline/out/` 原始产物 —— 本 Subagent 一律未改。

### 5.1 Loader 已支持 `.glb.gz` 与 `EXT_texture_webp`，**无需改**

- `engine/src/assets/loaders/model.ts:17` 已识别 gzip 魔数 `1f 8b` 并 `DecompressionStream('gzip')`。
- three r187 `GLTFLoader` 内置 `GLTFTextureWebPExtension`（`node_modules/three/examples/jsm/loaders/GLTFLoader.js:1556`），
  无条件注册（`:173`），直接用 `extensions.EXT_texture_webp.source`，**不要求 core `source` 回退**。
- `engine/src/assets/model-layout.ts` 的 `selectLegacyParts` 只动 `meshes`/`materials`，与贴图扩展无冲突。
- 仓库已有 96 个模型就是这个写法（A 原数据可证）。

### 5.2 独立 PNG→WebP：**不是 drop-in，建议暂缓**（成本 > 收益）

产物已生成（`pipeline/out/web-opt/real/**.webp`，32 张 ≥16 KiB，3.76 → 1.12 MiB），
但 `.png` 路径被**四层**引用，任何一层没同步改都会 404 或渲染破图：

| # | 位置 | 数量 | 改法 |
|---|---|---:|---|
| 1 | `engine/src/styles.css:1164` | 1 | `url(/assets/real/ui/title-bg.png)` → `.webp` |
| 2 | `engine/src/styles.css:1168`、`:1173` | 2 | `url(/assets/real/ui/title.png)` → `.webp` |
| 3 | `engine/src/render/lamps.ts:51` | 1 | `const file=candle?'candle.png':'fire.png'` → `.webp` |
| 4 | `real/ui/ui.json.gz`（生成物） | 181 条 `.png` 路径 | 导出脚本重出 |
| 5 | `manifest.json` 的 `kind=texture` 条目 | 312 条（icons 164 / ui 144 / bgp 2 / vfx 2） | `sync-real-assets.mjs` 重出 |

```diff
--- a/engine/src/styles.css
+++ b/engine/src/styles.css
@@ -1164 +1164 @@
-  background:#65c7ec url(/assets/real/ui/title-bg.png) center center/cover;
+  background:#65c7ec url(/assets/real/ui/title-bg.webp) center center/cover;
@@ -1168 +1168 @@
-  background:url(/assets/real/ui/title.png) 18% 100%/123.6% auto no-repeat;
+  background:url(/assets/real/ui/title.webp) 18% 100%/123.6% auto no-repeat;
@@ -1173 +1173 @@
-  background:url(/assets/real/ui/title.png) 0 0/216% auto no-repeat;
+  background:url(/assets/real/ui/title.webp) 0 0/216% auto no-repeat;

--- a/engine/src/render/lamps.ts
+++ b/engine/src/render/lamps.ts
@@ -51 +51 @@
-    const file=candle?'candle.png':'fire.png';
+    const file=candle?'candle.webp':'fire.webp';
```

**建议（需拍板）**：这 3–5 MiB 收益要动 497 条路径引用 + 2 个生成物，性价比明显低于
GLB WebP（43.8 MiB，0 引用改动）与 `opus-only`（64.92 MiB，1 个构建参数）。
**本轮不做，产物先放在 `pipeline/out/web-opt/real/**.webp` 备用**；
若后续要做，建议在 `sync-real-assets.mjs` 里加一个 `DQB_TEXTURE_PROFILE=webp|png` 开关，
一次性把 manifest / ui.json / 静态引用全转，而不是手工改 497 处。

### 5.3 `DQB_AUDIO_PROFILE`（`opus-only` | `dual`）

**口径已定义**（§4.3），实现出补丁如下（**只写说明，不越权改**）：

```diff
--- a/engine/scripts/sync-real-assets.mjs
+++ b/engine/scripts/sync-real-assets.mjs
@@ -1266,6 +1266,10 @@   // audio 条目写入处
   const stem = stream.path.split('/').pop().replace(/\.opus$/, '');
   const mirror = aacStreamByPath.get(stream.path);
+  // DQB_AUDIO_PROFILE=opus-only：只出 .opus，跳过 m4a 镜像与 mirror 条目。
+  // 依据 contract/av/PLAYBACK.md §9 —— iOS Safari 不解 Ogg Opus，故 iOS 必须保持 dual。
+  const audioProfile = process.env.DQB_AUDIO_PROFILE ?? 'dual';
+  const emitMirror = audioProfile !== 'opus-only';
   if (stream.decoder !== 'clHCA' || mirror?.sha256 !== stream.sha256 || !mirror?.aacSha256) {
     …
   const opusRel = `real/audio/${stem}.opus`;
   const m4aRel = `real/audio/${stem}.m4a`;
   const opusBytes = await copySource(join(pipelineOut, 'av', 'audio', `${stem}.opus`), opusRel);
-  const m4aBytes = await copySource(join(pipelineOut, 'av', 'audio-aac', `${stem}.m4a`), m4aRel);
+  const m4aBytes = emitMirror
+    ? await copySource(join(pipelineOut, 'av', 'audio-aac', `${stem}.m4a`), m4aRel)
+    : 0;
@@ -1284,8 +1288,8 @@
     meta: {
       format: 'opus',
-      codecFallback: m4aRel,
-      codecFallbackBytes: m4aBytes,
+      ...(emitMirror ? { codecFallback: m4aRel, codecFallbackBytes: m4aBytes } : {}),
       …
     },
   });
+  if (!emitMirror) return;   // 跳过 `audio:<stem>_m4a` mirror 条目
   // …原有 audio:<stem>_m4a 条目写入…
```

配套（同文件，manifest 条目）：`emitMirror === false` 时不追加 `id: \`audio:${stem}_m4a\`` 的条目。
运行时 `engine/src/audio/codec.ts:otherCodec()` 已能处理 `aac.length === 0 → null`（无镜像即不回退），
**运行时无需改**。`vite.config.ts` 的 `ship-only-curated-real-assets` 按 manifest 修剪，
m4a 不进 manifest 即自动不出包，**无需改**。

### 5.4 压缩产物落盘方式

`pipeline/out/web-opt/real/**` 与 `engine/public/assets/real/**` 同构（同名同路径），
可整树替换后再 `npm run build`：

```sh
rsync -a --existing pipeline/out/web-opt/real/ engine/public/assets/real/
cd engine && npm run build && node scripts/audit-dist-size.mjs --root dist --compare ../pipeline/out/web-opt
```

（只覆盖同名文件，不删 `public/assets/real/` 里未出包的遗留件 —— 那些本来就被
`ship-only-curated-real-assets` 修剪掉，不影响 dist。）

## 6. 偏差与未覆盖项（诚实标注）

1. **未达「≤190 MiB / >55%」目标**：三杠杆全落盘投影 **243.64 MiB（apparent）/ 265.30 MiB（allocated）**，
   减重 29.4% / 37.8%，距 190 MiB 缺口 53–75 MiB。**剩余最大杠杆（需拍板）**：
   - **`real/bgp/textures/*.webp` 571 张（32.90 MiB）重编码 q80**：估省 8–10 MiB。
     **同名同扩展名，是真正的 drop-in**（bgp GLB 用外部 `uri` 引用，路径不变）。
     风险：源已是 WebP，再编一次 = 二次有损；**必须先测原质量**（若源是 q95/无损则安全）。
   - **`.glb.gz` 组几何/动画 约 48 MiB**：需 `KHR_mesh_quantization`/meshopt + `MeshoptDecoder`
     （loader 改动，**未做**）。
   - **JSON 表 5.48 MiB / 世界 .bin 2.71 MiB gzip**：估省约 5 MiB（`table.ts` 已支持 `.json.gz`）。
   - 以上三项全做，理论下限约 **220 MiB（apparent）**，仍难达 190 MiB。
   剩余压缩空间与代价（需要改 loader / 需要拍板）：
   - **已内嵌的 85 MiB WebP 重编码 q80**：估省约 10–25 MiB（B 未验证），本轮不动已有 WebP。
   - **`.glb.gz` 组的几何/动画 48 MiB**：需 `KHR_mesh_quantization` / meshopt，three 要挂
     `MeshoptDecoder`，属 loader 改动（**未做，需拍板**）。
   - **JSON 表 5.10 MiB / 世界 .bin 2.71 MiB**：可 gzip（`table.ts` 已支持 `.json.gz`），
     估省约 5 MiB（B 未验证）。
2. **质量地板 30 dB（B 适配）**：274 张里 33 张（`c001_h001`/`c002_h001` 头发噪声图、
   `hand_*`/`body_62/63/64/83/85` 等）q98 仍只有 19.5–29.9 dB，已退**真无损**（PSNR 99）；
   其余 241 张走 q90/q95/q98（PSNR 30.0–45+ dB）。视觉等价性只做了「渲染非黑 + 色彩层次
   + alpha 逐字节一致」，**未做逐像素原图/压缩图截图 diff**（C 未验证）。
3. **`monster_m508_e001.glb.gz` 本身已是 WebP**：96 个模型历史上已走 `EXT_texture_webp`，
   本轮未重编码它们（避免二次有损）。
4. **`public/assets/real/real/**`（643 文件 / 46 MiB）是未出包遗留件**（`vite.config.ts:35` 说明），
   不进 dist；`--standalone-png` 已按 manifest 限定范围，不会把它算进收益。
5. **iOS 未验**：`opus-only` 在 iOS Safari 会静音（`codec.ts` 明说不支持 Ogg Opus），
   恢复 iOS 前必须切 `dual`。**真机 Adreno/Vulkan 终验仍未做**（沿用 AGENTS §7.5）。
6. **加载耗时未实测**：§7 的传输量/耗时表是**估**（C），未跑慢网/冷启动基准。

## 7. 冷启动首屏传输量与加载耗时（C 未验证，估）

W25 基线实测冷启动 5.64 MiB / 114 请求（`HANDOFF.md` §4）。
压缩后首屏仍按需拉取，理论上首屏传输量变化不大（首屏不拉 170 MiB 模型）；
变化主要在**进入世界/切换场景时的模型拉取**：

| 场景 | 压缩前 | 压缩后（GLB WebP） | 备注 |
|---|---:|---:|---|
| 拉 1 个 `body_96.glb` | 1,456 KiB | 454 KiB | A 实测 |
| 拉 1 个 `human_c001_e001_e001.glb` | 2,256 KiB | 1,409 KiB | A 实测 |
| 32 玩家/怪物模型集（估） | ~34 MiB | ~26 MiB | B 外推 |
| 全模型（`characters`+`equipment`） | 169.5 MiB | 125.9 MiB | A 实测 |

加载耗时按 10 Mbps 估：169.5 MiB ≈ 136 s → 125.9 MiB ≈ 101 s（省约 35 s）；
配合 `opus-only` 再省 64.9 MiB ≈ 52 s。**未在真实网络实测（C）**。

## 8. 复测命令

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --analyze     # 内嵌 PNG 盘点
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --sample      # 小样门禁（Python 侧）
DQB_CHROME="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
  node pipeline/tools/webopt_gate.mjs                                     # 小样门禁（WebGL2+WebGPU）
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py              # 批量
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --standalone-png
.venv/bin/python -I -B pipeline/tools/compress_web_assets.py --audio-profiles

# 体积审计（三种口径）
cd engine
node scripts/audit-dist-size.mjs --root dist --label dist                       # 压缩前基线
node scripts/audit-dist-size.mjs --root ../pipeline/out/web-opt --label web-opt  # 优化缓存自身
# 投影：把 web-opt 叠加到 dist 上（同名覆盖 + .png 被 .webp 顶掉 + opus-only 剔 m4a）
node scripts/audit-dist-size.mjs --root dist --label dist-projected \
  --overlay ../pipeline/out/web-opt --overlay-drop-swapped-ext \
  --audio-profile opus-only --json ../artifacts/audit-dist-projected.json
```

`--overlay` 口径：以 `dist` 的文件集为准，凡 overlay 里有同相对路径（自动对齐 `assets/` 前缀）
的文件一律用 overlay 字节数覆盖；`--overlay-drop-swapped-ext` 把被 `.webp` 顶掉的 `.png` 删掉；
`--audio-profile opus-only` 把 `.m4a` 镜像从统计剔除。三者合计即 §4.4 的「三杠杆全落盘」投影。

---

## 9. 落盘收口（Subagent I，2026-12-14；只追加，不改 §0–§8）

> 用户拍板：**采纳 243–265 MiB 投影，不再为硬凑 190 MiB 冒改 loader**。本轮把 C 的
> 586 个压缩 GLB 正式落盘并落 `DQB_AUDIO_PROFILE` 双 profile 开关。
> 运行记录：`logs/agents/20261214-compress-apply.md`（原始命令日志 `artifacts/logs/20261214-compress-apply-*.log`）。

### 9.1 落盘执行（A 实测）

| 步骤 | 结果 |
|---|---|
| `rsync -a --existing -n --itemize-changes`（dry-run） | **586 文件将被覆盖**（378 `bgp/*.glb.gz` + 142 `characters/*` + 66 `equipment/*`），8 行目录时间戳，**0 删除**；27 个独立 `.webp`（§5.2 暂缓项）无同名目标被 `--existing` 正确跳过 |
| 真跑 rsync | 169.53 → **130.95 MiB**（省 38.58），与 C `batch-report.json` 逐字节一致 |
| `DQB_AUDIO_PROFILE=dual node scripts/sync-real-assets.mjs` | manifest 3255→**3382 条** / 341.10→**303.45 MiB**（差异说明见 §9.4）；模型类 586 条 = **130.95 MiB** |
| web-opt 收口核验 | **586/586 文件 sha256 与 `pipeline/out/web-opt/real/` 逐字节一致**；27 暂缓 `.webp` 未落盘；manifest 字节与 `batch-report.json` 586/586 对得上 |

落盘机制（`sync-real-assets.mjs` 新增「web-opt 覆盖读取」）：凡 `pipeline/out/web-opt/real/`
有同名产物的写入路径（`copyPack`/`copySource`/`writeFileRecorded` + `compressFieldCast` 改名后
的收口 pass），一律以 web-opt 产物字节为准，保证重跑 sync 不会把压缩件顶回原件，且 gzip 帧
可复现（首轮曾有 95 个 `compressFieldCast` 改名产物差 gzip 帧 2,918 B，收口 pass 后归零）。

### 9.2 `DQB_AUDIO_PROFILE` 用法与 iOS 回退条件（B 适配，需真机复测）

```sh
# dual（默认，兼容全量 + 既有音频测试；iOS/全平台安全）
DQB_AUDIO_PROFILE=dual node scripts/sync-real-assets.mjs
# opus-only（省 64.92 MiB .m4a 镜像；桌面/安卓现代浏览器安全）
DQB_AUDIO_PROFILE=opus-only node scripts/sync-real-assets.mjs
# 构建侧透传同一 profile（vite.config.ts 已 define import.meta.env.VITE_AUDIO_PROFILE）
DQB_AUDIO_PROFILE=<p> npm run build
```

- `dual`：702 `.opus` + 702 `.m4a`（126.23 MiB），`manifest.meta.codecFallback` 与
  `audio:<stem>_m4a` 镜像条目齐全；`real/audio/index.json` 流记录 `aac:<stem>.m4a`。
- `opus-only`：只 702 `.opus`（61.31 MiB）；manifest 无 `.m4a` 条目、无 `codecFallback`；
  `index.json` 流记录 `aac:''`/`aacBytes:0`（`cues.ts:parseAudioIndex` 保流不丢，
  `codec.ts:otherCodec` 判无镜像不回退），`codecFallback` 块不写。
- **iOS 回退条件（必须写进 HANDOFF）**：iOS Safari 无法用 `decodeAudioData` 解 Ogg Opus
  （`contract/av/PLAYBACK.md` §9；`engine/src/audio/codec.ts` 开机探针 `se_148`）。
  `opus-only` 出包在 iOS Safari **静音**；恢复 iOS 支持前必须切回 `dual` 重新 sync+build。
  桌面（Edge 159/Chrome/Firefox/Safari 17+）与安卓现代浏览器原生支持 Opus in Ogg，opus-only 安全。
- **防呆**：同一构建的 sync 与 build 必须用同一 profile（manifest 是唯一出包口径，
  `vite.config.ts` 的 `ship-only-curated-real-assets` 按 manifest 修剪，m4a 不进 manifest 即不出包）。

### 9.3 体积收口（apparent / allocated 双口径；A 实测 + 投影）

| 口径 | apparent MiB | allocated MiB | 说明 |
|---|---:|---:|---|
| 压缩前基线 dist | 345.25 | 417.11 | 本轮实测（C 记录 345.16 / 426.48–437.40；allocated 随 APFS 分配漂移） |
| **落盘后 dual（默认）投影** | **≈307.6** | **≈339.6** | = 345.25 − 38.58（GLB）+ 0.93（§9.4 清单漂移）；manifest 303.45 + 非清单 ~4.2 |
| **落盘后 opus-only 投影** | **≈242.7** | **≈267.1** | = dual − 64.92（702 个 .m4a） |
| 三杠杆全落盘投影（含 §5.2 暂缓的独立 PNG→WebP，C 同口径复现） | **243.72** | **263.21** | 与 C 记录 243.64 / 265.30 对齐（±0.08 / 2.1，APFS + JS 漂移）；opus-only 口径 |
| （同上，dual 音频） | 308.64 | 335.71 | `--audio-profile both` 新口径 |

用户采纳的 **243–265 MiB** 目标带对应「opus-only + 三杠杆（含暂缓项）」投影 243.72/263.21 ✓。
**本轮实际已落盘**（GLB 压缩，音频默认 dual）≈307.6 apparent；若同时采用 opus-only ≈242.7。
冷启动首屏传输量不变（首屏不拉模型）；进世界模型拉取按 §7 口径 169.5 → 130.95 MiB。

### 9.4 防假绿与偏差（诚实标注）

1. **manifest 3255 → 3382 条（+127）不是本轮引入**：+126 `ui:console/*.webp`（W15 主机 UI
   精灵，`pipeline/ui/export_console_ui.py` 落在 `public/assets/real/ui/console/` 后由 sync
   现有逻辑登记）+ 1 `ui:console-index` 表，合计 +0.93 MiB。上一份 manifest 生成早于该批
   产物入库，属**存量漂移纠正**（本轮 dual/opus-only 双跑复现同一 3382 条，且 opus-only→dual
   回滚后 manifest.json 与 audio/index.json sha256 逐字节还原）。
2. verify-wave8 / verify-wave9：**全项真校验 PASS**（3382 条逐条字节核对、audio 702 双编码
   hash 核对、bgp 378 个 GLB 结构/763 图引闭合、342 关卡、四章矩阵），**未改两个 verify 脚本**。
   口径说明：两脚本验收的是 **dual（默认）清单**；opus-only 清单按设计不含 `.m4a`，
   `verify-wave8` 的双编码检查只适用 dual（已实测 opus-only 形态：0 m4a 条目、index `aac:''`）。
3. `npm run check` PASS；`npm run test` 1057/1058 PASS —— 唯一失败是
   `tests/qa-edge-diagnostic.test.ts`（`skipIf` 依赖 `/tmp/dqb-w27/after-q3.json` 的 W27 QA
   诊断用例）在整套并发负载下 30s 超时；**隔离重跑 PASS（16.5s）**，且其输入（config/
   blocks/stages_all/room_parts/世界 bin 342 个）与旧构建逐字节一致（bgp/index.json 仅
   `bytes` 字段随压缩件变化，拓扑 378 键一致）→ 判定为并行负载下的既有测试时限敏感，
   非本轮数据回归。
4. **未跑 `npm run build`**：dist 由主会话统一构建；上表 dist 行为投影（以当前 dist 为底，
   overlay 实测口径 + manifest 真值校准），下一次构建后应用 `audit-dist-size.mjs --root dist`
   复核实测值。
5. 独立 PNG→WebP（§5.2，27 张 / 省 2.63 MiB）**仍暂缓**：产物留在 `pipeline/out/web-opt/real/`，
   未落盘、未改任何引用；要做需 `DQB_TEXTURE_PROFILE` 级联改造（497 处引用 + 2 生成物）。
6. 剩余压缩杠杆（已内嵌 85 MiB WebP 重编码 q80 ~10 MiB、`.glb.gz` 几何量化 ~48 MiB、
   JSON/bin gzip ~5 MiB）维持 §6 结论：**需拍板/改 loader，本轮不做**。
7. iOS 真机、真机 Adreno/Vulkan、慢网冷启动耗时：未验（沿 §6.5/§6.6）。
