# contract/art — Web 端美术资源契约（art workstream）

本目录描述 `pipeline/out/art/` 导出物的布局、格式与消费约定。运行时（`engine/`）只读
`pipeline/out/art/`，通过 `manifest.json` 发现资源。提取物仅留在本机（`pipeline/out/` 已
gitignore），不随包分发（IP 红线）。

## 目录布局（全部相对 `pipeline/out/`）

```
art/
  manifest.json                 # 运行时资产注册表（唯一入口）
  textures/
    _index.json                 # 全部 Texture2D 索引 + 按格式统计
    <container path>.png        # 镜像容器路径（Assets/Game/Bundles/ 前缀已去掉）
    _orphan/<bundle8>/<pathid>.png   # 无容器路径的纹理（多为 prefab 子资源）
  sprites/
    index.json                  # 全部 Sprite 索引（不拆图集，只记录矩形）
  characters/
    _index.json                 # 角色导出汇总 + 自检结果
    <path below Chara/>.glb     # 蒙皮网格 + 骨架 + 动画（内嵌 PNG 贴图）
    <path below Chara/>.json    # 侧车：Unity 坐标系的层级/材质/动画元数据
  animations/
    _index.json                 # 全部 AnimationClip：长度/采样率/绑定哈希/曲线统计
  animators/
    _controllers.json           # AnimatorController 汇总索引
    <container path>.controller.json   # 状态机（layers/params/states/transitions）
    _orphan/<bundle8>/<pathid>.json     # 无容器路径的 controller
```

## manifest.json 形状（稳定契约）

```json
{"schema": "art/manifest/1",
 "conventions": "GLB: right-handed (Unity Z mirrored), triangle winding reversed, UV v flipped, metres, seconds. paths relative to pipeline/out/.",
 "summary": {"entries": N, "by_kind": {...}, "bytes": N},
 "entries": [
   {"id": "texture:f3e97caa:-9192...", "kind": "texture|sprite|character|animation|animator",
    "path": "art/textures/....png", "bytes": 123,
    "source": {"bundle": "....bundle", "container": "Assets/Game/Bundles/..."},
    "meta": { ... kind-specific ... }}]}
```

* `id`：`<kind>:<bundle8>:<path_id>`（character 用 `character:<prefab container>`）。
* `kind=sprite` 的 `path` 指向其图集 PNG，`meta.rect/png_rect` 给出裁剪矩形（Unity 原点左下；
  `png_rect` 为 PNG 行序下的矩形）。
* `kind=animation` 的 `path` 固定为 `art/animations/_index.json`（clip 以 GLB 动画或索引消费）。

## 坐标与单位约定

Unity 是左手系（−Z 朝前），glTF 是右手系（+Z 朝前）。**所有 GLB 统一做 Z 镜像**
（位置/法线 `z → −z`，切线 `w → −w`，四元数 `(x,y,z,w) → (−x,−y,z,w)`，三角形绕序反转，
UV `v → 1−v`），单位米、秒。`convert.py` 是唯一转换实现，其 `self_test()` 用随机变换证明
四元数/矩阵规则与 `S*M*S` 一致；`winding_agreement`（本批最小 0.954，e004 为 0.999）证明
绕序反转后顶点法线方向正确。侧车 JSON 与 `animations/_index.json` 保留 **Unity 坐标**；
游戏逻辑继续用 Unity 坐标，运行时放置资源时做一次 `z → −z`。

## 各类资源说明

### textures（Texture2D → PNG）
* 格式分布见 `textures/_index.json.per_format`（Alpha8/RGB24/RGBA32 无压缩直转；DXT1/DXT5/
  DXT5Crunched/BC7 由 UnityPy 解码）。`status=empty` 为 0 字节像素数据（13 个），不算失败。
* PNG 行序自上而下，与 Unity 纹理坐标相反 — 见坐标约定。
* Alpha8/RHalf 类导出为 8-bit 灰度 PNG。

### sprites（仅索引）
* 不拆图集。每条记录 name、texture（path_id/PNG/宽高）、rect、pivot、border、pixelsToUnits、
  packed 信息、mesh_type。`border` 顺序为 (l,r,t,b)（Unity 语义）。

### characters（GLB 蒙皮角色）— 核心产物
* 每个 `Chara/gra/chara/**` prefab → 一个 GLB：蒙皮网格（多 renderer 合并为一个 skin，root
  节点承载；primitive ↔ renderer 映射在 `mesh.primitives[].extras.source`）、骨架 joints +
  inverse bind matrices（Unity `m_BindPose` 变换到 prefab 根空间）、≤12 个动画 clip（glTF
  animations）。
* 动画绑定路径为 **相对 Animator 根**（根 = `""`，子 = `"name"`，更深层 = `"parent/name"`），
  绑定哈希 = 该路径字符串的 CRC32（`zlib.crc32`）。选 clip 规则：prefab 自己 controller 的
  clip 优先，其余按骨骼路径覆盖率 ≥ 0.9 与关键词（walk/run/idle/atk…）排序，取前 N。
* 自检（侧车 `checks` + `pipeline/art/validate_glb.py`）：顶点数/骨骼数与 Unity 数据一致、
  JOINTS_0 < 关节数、WEIGHTS_0 行和≈1、动画通道指向存在节点、时间递增、accessor min/max
  与数据一致。**验证方式为结构自检**（环境装不了 Khronos Validator）。
* 本批：252 prefab 全部导出，223 有蒙皮，207 有动画（206 个 ≥3 clip），2403 clips /
  125035 channels；252 个 GLB 全部通过 `validate_glb.py`。9 个 `vertex_count_ok=false` 是
  材质缺失的子网格被跳过（武器空材质 renderer），不是解码错误。

### animations / animators（JSON，不进 GLB）
* glTF 没有 AnimatorController/状态机/混合树表示，因此导出为 JSON：
  参数（名称/CRC/类型/默认值）、层（binding/权重/混合/IK/同步）、状态（速度/循环/tag/混合树/
  clip 引用）、转换（目标/duration/offset/exitTime/hasExitTime/fixedDuration/atomic/
  canTransitionToSelf/interruptionSource/orderedInterruption/conditions）。
* clip 索引字段：name、length、sample_rate、frame_rate、loop、encodings（streamed/dense/
  constant 曲线与关键帧数）、curve_counts_per_binding_type、bound_path_hashes（CRC32）。
* 15 个 clip `decode_error`（legacy/无优化数据）在 `_index.json` 里保留原始 binding 表。

## 不可导出 / 已知缺口

* **BlendTree 的 1D/2D 混合参数**已导出（`blendEvent`/`threshold`/`children`），但 glTF 运行时
  需自行实现混合逻辑；GLB 动画只是烘焙后的独立 clip。
* **Avatar 肌肉空间 / humanoid 重定向**未导出：GLB 用原始骨骼旋转，运行时若要人形混用需另做。
* **材质**只导出主贴图/法线贴图 + extras（shader 名/keywords/浮点/颜色），不复刻 Unity shader。
* **粒子/VFX、静态地图网格**属低优先级任务，未包含在本批（`vfx/_index.json` 不存在）。
* **Morph/BlendShape**：`mesh.py` 收集了 `blend_shapes`，但 GLB 未写入 targets（本批角色未用到）。
* 15 个 legacy clip 无法解码曲线，仅有 binding 元数据。
* AnimatorOverrideController 的 override 关系未单独建模（`a000_override` 以普通 controller 导出）。

## 重跑命令（均在仓库根目录；只用项目 venv，勿装任何东西）

```bash
.venv/bin/python -I pipeline/art/selftest.py                # 转换规则/解码器/GLB writer 自检
.venv/bin/python -I pipeline/art/export_textures.py         # textures/ + _index.json
.venv/bin/python -I pipeline/art/export_sprites.py          # sprites/index.json
.venv/bin/python -I pipeline/art/export_characters.py       # characters/**（可 --only <substr>）
.venv/bin/python -I pipeline/art/export_animators.py        # animators/** + animations/_index.json
.venv/bin/python -I pipeline/art/export_manifest.py         # manifest.json
.venv/bin/python -I pipeline/art/validate_glb.py             # GLB 结构自检（无参=全部）
.venv/bin/python -I pipeline/art/verify.py                  # 汇总核对表
```

脚本全部可重复运行、确定性输出（写临时文件 + rename；`Staging` 整目录原子换入）。

## 归属

* OWN：`pipeline/art/**`、`pipeline/out/art/**`、`contract/art/**`（本文件）。
* 游戏本体目录只读；`pipeline/out/art/_scratch/` 为历史实验残留，可忽略。

## 方块图集与角色目录（block atlas + character catalog）

### variation id 映射（已证实）
`joined/block.jsonl` 每面 6 个 variation id 就是引擎里的 **chip id**（`BlockFaceVariation.m_uFaceChipId`，
dump.cs:43067），不是 GOP 表里的行号——GOP 表没有任何 chip→纹理 表，映射规则在代码里
（`BlockModelResource.GetChipUv(ushort) → getChipUv(uX,uY)`，dump.cs:9368）：

* **chipId = y×32 + x**（行主序，y 从 PNG 顶部数起），在该方块 `_MaterialId` 对应材质页的
  32×32 网格上取块；块像素 = 页边长/32（2048² 页 = 64px 块）。Unity UV：
  `u ∈ [x/32,(x+1)/32]`，`v ∈ [1-(y+1)/32, 1-y/32]`。
* 材质页（`Const.BLOCK_MATERIAL`，dump.cs:26282；`BlockResourceManager.m_textureDiffuse[]`）：
  `0 NORMAL → original_block_a001_d`、`1 METARLIC → original_block_b001_d`（均 2048²，
  材质 `_MainTex` 绑定实证）、`2 COLOR → block_c001_d`（16×16 调色板，chip id → 像素
  (id%16, id//16)，15 个"ドットブロック"的颜色与名字逐一吻合）、`3 SNOW → a001`、
  `4 LAVA → lava_d`（**heuristic**，见下）。
* **证据**：① 像素色相与方块名吻合（土=棕 (113,89,56)、草=绿 (110,157,52)、絶対岩盤=深灰
  (41,45,49)、雪=蓝白 (182,189,203)、鮮血岩=血红 (138,27,29)、黒曜岩=近黑），且 32/64/128px、
  列主序、V 翻转等其他网格假设全部失配；② **同一 chip id 在不同页是不同图**：825..830 在 b001 上是
  冰蓝（block 20 氷）在 a001 上是砂褐（block 85 属性変化石），697..702 在 a001 上是黄绿草
  （block 82）在 b001 上是魔城墙（block 111/114）；③ `ChipUvI` 字节量化（1/256）与
  `chipUvBias = 1/4096`（2048 纹理的半 texel）自洽。
* 每面 6 个 id 通常是同一 6 连号的**循环移位**（left [849..854]、right [850..854,849]…），
  运行时按世界坐标 xorshift 选一个（`BlockFaceVariation.GetChipId(face, x,y,z)`）；少数方块
  （如 block 111）用 [697,697,697,698,698,698] 这种重复式。id 0 在 COLOR 页是合法黑色块
  （block 92），在其他页视为空面。
* **マグマ（block 24，mat=4）特例**：其 variation ids 在 a001 上指向黄绿草 tile（与 block 82
  共用），原版渲染走 `GetLavaChipUvTop/...`（按世界坐标算动态 UV，dump.cs:9383）+ `GridBlockLava`
  shader，**并不消费这些 chip id**。图集把 mat=4 的 tile 从 `lava_d`（1024²，32px 网格）裁出，
  标 `confidence=heuristic`；运行时应实现熔岩 UV 动画而不是静态 tile。
* `_BlendPriority` 语义未证实（疑控制相邻面边缘混合权重），图集**忽略**它。
* bundle 里的 `block_a001_d`/`block_b001_d`（DXT1）与材质绑定的 `original_*`（DXT5，含 alpha）
  **内容不同**（a001 有 447/1024 个 tile 有差异）；本图集一律用材质绑定的 `original_*` 页。

### block_atlas.png / block_atlas.json
* `block_atlas.png`：RGBA、1024×2368（16 列 × 37 行）、tile 64×64 px、无 padding（页内 tile
  原本连续，重排后按需裁剪；shader 侧用半 texel 内缩替代 padding）。582 个去重 tile，
  key = (材质页, chip id)。`block_atlas_preview.png` 为 ×2 预览。
* `block_atlas.json`（`schema: art/block-atlas/1`）：
  * `tiles[]`：`{index, page, chip, source（源 PNG 路径）, sourceName, sourceRect, confidence}`。
  * `blocks[]`：`{id, name, materialId, page, top, bottom, left, right, front, back, tileSize,
    atlasCols, atlasRows, <face>Variations[6], confidence, faceConfidence}`——`top` 等是该面
    第 1 个变体的 tile 下标；`<face>Variations` 是 6 个变体的 tile 下标（保数据顺序）。
  * `mapping`：公式/材质页表/UV 约定/变体语义。
* 覆盖：**255/256 方块**（block 0 空气无贴图）；面：1524 proven / 6 heuristic（マグマ）/ 6 empty。
  文件：png 1,845,860 B、json 388,100 B、preview 2,262,277 B。

### characters/catalog.json（`schema: art/character-catalog/1`）
* 252 个 GLB 全部清点：**223 个带蒙皮网格**（=brief 语义的 full-body；含 hNNN 髮/fNNN 貌等
  挂骨骼部件与 13 个蒙皮武器）、**29 个空壳 part**（Player.glb 根桩 + 28 个空材质武器桩）。
  分类字段 `class`（full-body|part）+ `skinned` + `family`（c001..c004/m001../weapon/root）
  + `partType`（文件名首字母 e/h/f/w）。合计 2403 clips、338,807 顶点。
* 每条含 `vertices`、`joints`、`clips[{name,duration}]`（从 GLB JSON 解析）、`models[]`
  （`CharacterModelAsset._key/_jlabel/_VfxScale`，按 `_Path` 连接，运行时拼装身体 eNNN +
  髮 hNNN + 貌 fNNN；`town_npc._HairModel/_FaceModel/_BodyEquips`、`monster._Model/_AnimationSet`
  是部件 FK，见 contract/data）、`prefab`、`checks`。
* 单 GLB 推荐：**玩家 = `gra/chara/human/c001/e001/e001.glb`**（体：主男：たびびとのふく，
  35 joints / 1619 verts / 12 clips；Player.prefab 是空装配根，c001=主人公家族）；
  **第一个 NPC = `gra/chara/human/c003/e001/e001.glb`**（体：N男：町人男1，town_npc 首行
  10000「町人：始端」）；附送第一魔物 = `monster/m001/e001/e001.glb`（モン：スライム）。

### 动画时长校验（5 角色 × 59 clips）
GLB 时长 vs 源 `AnimationClip.m_StopTime - m_StartTime`（UnityPy 重读 bundle）：**59/59 在
1 帧内**（最大偏差 ≈0.001 帧，float 量化）。注意：clip **名字不是唯一键**（同名 ~40 个
逐模型变体、长度各异；`cbbm_walk@human` 的源 clip 就叫 `cbbm_walk`），必须用
名字 + (start_time, stop_time) 定位源对象——`pipeline/art/check_anim_durations.py` 即此逻辑。

### 运行时加载优先级（curation）
1. `block_atlas.json` + `block_atlas.png`（任何 chunk 网格构建前；~1.8MB）。
2. 三个起步 GLB：`c001/e001`（玩家）、`c003/e001`（首个 NPC）、`m001/e001`（史莱姆）。
3. c001 家族其余部件（`h001` 髮、`f001` 貌）→ 其余 eNNN 服装；c003/m 系列按需。
4. 流体/特殊材质贴图（`lava_d`、`water_n`、`poison_d`、`snow`）在遇到相应方块时再载；
   熔岩面需要运行时 UV 动画（见上）。
5. `characters/catalog.json`（314KB）随 1-3 一起载，用于按 `models[]` 拼装 NPC。

### 重跑命令
```bash
.venv/bin/python -I pipeline/art/probe_blocktex.py        # A: chip 分布 / B: 贴图 / C: 材质绑定 / D: UITexList
.venv/bin/python -I pipeline/art/probe_layout.py          # 网格假设 × 色相打分 + 逐块证据
.venv/bin/python -I pipeline/art/probe_pages.py           # original_ 页 vs 副本页 diff + 逐块对照表
.venv/bin/python -I pipeline/art/build_block_atlas.py     # block_atlas.png/.json + preview
.venv/bin/python -I pipeline/art/build_char_catalog.py    # characters/catalog.json
.venv/bin/python -I pipeline/art/check_anim_durations.py  # 5 角色 GLB vs 源 clip 时长对照表
```

## BGParts 导出（Wave 5，家具/工作台/门/灯）

链路（probe_bgp2/probe_bgp3 实证）：`BGPartsAsset._SubModels` → `BGPartsModelResourceAsset._key`
→ 其 `_FileName` → `Assets/Game/Bundles/Map/Parts/<FileName>.prefab`（MAP 包内 **329 个预制体**）。
`_SubModels` 的 1895 个引用 **100% 解析**；`_Cell` → `BGPartsCellAsset.Size` 占地（31 种全部解析）。

- 产物：`pipeline/out/art/bgp/<partKey>.glb` + `bgp/index.json`
  （`{key, name, cell{x,y,z}, roomObject, isRoom, isLight, lightRadius, subModels, glb, bytes}`）。
- 规模：**378 个部件、13.1 MB、0 未解析**；每个 GLB 通过结构自检（magic/version/长度/meshes）。
- 灯光：`_IsLightSwitch` 或 `_PointLightRadius > 0` → **15 个**（松明 78 r=5、壁松明 79 r=4、
  キャンプ 80/81 r=4、ランプ 82 r=2、燭台 83 r=4…）。这正是房间算法要求的"室内必须有灯"。
- 房间需求：378 个部件里 **376 个带 `_RoomObject`**，房间需求对象由此可计数。
- **本版只导几何**（POSITION/NORMAL/TEXCOORD_0 + 默认材质），未嵌贴图/材质色；归位按
  `cell` 与原始坐标放置。贴图与透明排序留待下一轮。
- 坐标系同全管线：右手系、Unity Z 镜像、绕序反转、UV v 翻转（`convert.py`）。

### BGParts 材质与贴图（Wave 6-D，接续上面的"只导几何"）

几何与索引路径不变；本节只增加材质。母线：预制体每个 `MeshRenderer.m_Materials` 按 Unity
sub-mesh 顺序对应同一个 `MeshFilter.m_Mesh` 的子网格，一个子网格一个 glTF primitive + 一个
glTF material。材质解析（实证 `probe_bgpmat.py`）：

- **1332 个材质槽 100% 解析**（1204 个 renderer：1076 个单材质、128 个双材质），372 个去重材质，
  全部落在 MAP 包；纹理指针 `(bundle_id=bd3e6c28, path_id)` 经 `art/textures/_index.json`
  **1332/1332 命中**，无缺图。
- 着色器（材质槽计数，共 1332）：`BOX/Parts/NormalSpecGross` 1095、`BOX/Parts/CullOffBase` 157、
  `BOX/Parts/CullOffBill2` 44（billboard）、`BOX/Parts/Transparency` 27、
  `Artdink/Effect/EffectAddBlend` 6 / `EffectAlphaBlend` 2、`BOX/Chara/CharaShader` 1。
- 基础色槽 `_MainTex`（8 个材质另有 `_MainTex2`）、法线槽 `_NormalMap1`（1 个旧材质 `_BumpMap1`）。
  其余 `_VCTex`/`_PBBrightnssMap`/`_PBFlowMap`/`_UVBFlowMap`/`_DistortionNormTex`/`_MaskTex`
  为手游专有着色器输入，**不导出**。
- `_Color` 作为 `baseColorFactor`（乘以 `_MainTex`，与 Unity 一致；钳到 [0,1]，源材质仅 3 个
  >1，如 1.414）。`_Cull == 0` → `doubleSided: true`（部件内材质条目中 14 条）。
- 金属度/粗糙度沿用角色导出器默认：`metallicFactor 0.0`、`roughnessFactor 0.9`（不读
  `_Metallic`/`_Glossiness`）。
- 透明：本作 `BOX/Parts/*` 把 `_SrcBlend=1 / _DstBlend=0` 写死，真实语义只能由 render queue +
  `_Mode` + 着色器名推断。`queue >= 2450` 或 `_Mode >= 1`：`_Mode >= 2` → `BLEND`，否则
  `MASK`（`alphaCutoff=_Cutoff`，缺省 0.5）；`*AddBlend`/`*AlphaBlend`/`*Transparency` →
  `BLEND`。部件内材质条目（476 条，跨部件重复计）：OPAQUE 451、MASK 20、BLEND 5。

**贴图策略（明确选择）**：BGParts 用到 **571 张去重 PNG、78.6 MiB**（十进制约 82.4 MB），
超出 ~60 MB 内嵌预算；若逐 GLB 内嵌，同一张图会在多个部件中重复膨胀。因此采用**共享外置**：

- `pipeline/out/art/bgp/textures/<sha16>.png`（一次写入，sha16 = blake2b-64，即 8 字节摘要的 16 位十六进制）；
- GLB 内 `images[].uri = "textures/<sha16>.png"`（相对 GLB 所在 `bgp/`，按 glTF 规范合法、
  可被浏览器/加载器直接解析），`samplers` 取原纹理 wrap 模式、LINEAR/LINEAR；
- 每个部件 GLB 只含自身用到的材质定义（平均约 1.3 个），几何仍 13.4 MiB。消费端须以 GLB 所在
  目录为 base 解析相对 URI（three.js `GLTFLoader` 的 basePath），同步 `bgp/textures/` 与
  `bgp/materials.json`。

`bgp/index.json` 在原字段上**只增不改**：每个部件新增 `renderers`、`primitives`、`materials`、
`textured`（≥1 材质带基础色贴图）、`textureBytes`（该部件去重 PNG 字节和）；顶层新增
`textureDir`、`textureFiles`、`textureBytes`、`materialsJson`。`totalBytes` 仍只算 GLB 字节，
总输出 = `totalBytes + textureBytes`。

`bgp/materials.json`（`schema: art/bgp/materials/1`）：
`parts[partKey] = [{material, shader, baseColor[4], doubleSided, alphaMode[, alphaCutoff],
metallic, roughness, textures{slot→pipeline/out 相对路径}, unity{renderQueue, keywords, cull,
uvTransform, textureSlots}}]`，顶层 `textures[sha16] = {path, uri, bytes, source, width, height,
format, wrapS, wrapT}`。GLB 的 `materials[].extras` 同时带 `unityShader`、`unityRenderQueue`、
`unityKeywords`、`unityTextureSlots`，脱离 JSON 也能自查来源。

覆盖与自检（`verify_bgp_materials.py`）：**378/378 部件 textured**（1368/1370 个 primitive 带
基础色贴图，其余 2 个是部件 315 的无贴图发光材质，仍属同部件的 colour-only 材质）；
0 colour-only 部件、0 无材质部件、0 未解析；571 张 PNG 全部在盘；**378/378 GLB 通过结构自检**
（magic=glTF、version=2、header 长度=文件长度、meshes 非空、图片 URI 存在）与
`validate_glb.py`（0 failed）。全量重跑 3.4 s，二次运行 GLB/JSON 的 md5 完全一致（确定性）。

**仍是近似**：① 混合模式只有 OPAQUE/MASK/BLEND 三档，`One/Zero` 的加法发光（EffectAddBlend）
用 BLEND + 贴图 alpha 近似，无真正的 additive；② 44 个 `CullOffBill2` 材质是 billboard 面片，
静态导出后只在原朝向可见，不会朝相机；③ `_MainTex2`、_MaskTex、VCTex、PBFlow、自发光/描边/
高亮色未表达；④ 材质 UV 平铺仅 1 个材质非单位（2×1），已按 primitive 烘焙进 UV，
其余保持原始 UV；⑤ 不透明度排序由渲染器处理。

### 重跑（Wave 6-D）
```bash
.venv/bin/python -I pipeline/art/probe_bgpmat.py        # 材质/槽/贴图/混合模式分布
.venv/bin/python -I pipeline/art/export_bgp_parts.py    # 378 GLB + index + materials.json + 571 PNG
.venv/bin/python -I pipeline/art/verify_bgp_materials.py # 覆盖率、字节数、缺图、结构自检
.venv/bin/python -I pipeline/art/probe_bgpout.py 1      # 抽查某个 GLB 的 materials/images
.venv/bin/python -I pipeline/art/validate_glb.py pipeline/out/art/bgp/*.glb
```

## 道具图标（Wave 5，修复 HUD 全显示同一种草药）

链路：`ItemAsset._Icon` → `UIIconListAsset._key` → `._Path`（**精灵名**，如 `ite_275`/`b002_soil01`）
→ `sprites/index.json`（name → 图集 PNG + `png_rect`）→ Pillow 裁剪。

- 产物：`pipeline/out/art/icons/<iconKey>.png` + `icons/index.json`
  （`{item, name, icon, sprite, png, bytes}` + `missing[]`）。
- 覆盖：**1065/1073 物品**（8 个缺失：无 UIIconList 行或精灵缺图）；**850 个去重图标**、7.66 MB。
- 多个物品共享图标是原版行为（如 item 2/3 上やくそう/特やくそう 共用 `ite_001`）；运行时按
  `item.icon` 索引即可。
- 精灵表的 `png_rect` 是**图集内裁剪区**，必须按 rect 裁，不能贴整张 PNG。

### 重跑（Wave 5）
```bash
.venv/bin/python -I pipeline/art/probe_bgp.py    # 表结构
.venv/bin/python -I pipeline/art/probe_bgp2.py   # 链路解析率 + 灯
.venv/bin/python -I pipeline/art/probe_bgp3.py   # 预制体容器清单
.venv/bin/python -I pipeline/art/export_bgp_parts.py   # 378 GLB + index
.venv/bin/python -I pipeline/art/probe_icons3.py       # 精灵名命中率
.venv/bin/python -I pipeline/art/export_item_icons.py  # 图标 PNG + index
```

## TownNpc → 身体模型解析与缺件 stand-in（W9-FIX1）

背景：`spec/content-audit.md` §2 曾把 ch4 任务主 姫（TownNpc 10041）/ ラスタン
（10045）标为 BLOCKING（无 body GLB）。**复核结论：这是解析器的 bug，不是缺导出。**
`_ActorName`（239/240）索引的是 `ActorNameAsset`（纯名字/语法表），不是
`DioramaActorAsset._key`；真实链路是：

```
TownNpcAsset._Name (TextAsset id)  ==  DioramaActorAsset._Name
   （歧义时用 _HairModel/_FaceModel 指纹消歧）
DioramaActorAsset._BodyModel  ->  CharacterModelAsset._Path
   ->  art/characters/<_Path>.glb   （export_characters.py 早已导出）
```

### 逐跳收据（ch4 七个任务主全部命中）

| TownNpc | 名 | _ActorName(名表) | _Name | DioramaActor | body | GLB | 判定依据 |
|---|---|---|---|---|---|---|---|
| 10040 | ムツヘタ | 238 ムツヘタ | 2739 | 128 ステージ４：ムツヘタ | 130 c003/e305 | 已导出 | _Name+发/脸 13/44 |
| 10041 | 姫(ローラ) | 239 ローラ | 2740 | **127 ステージ４：ローラ** | **133 c004/e303**（ローラ姫ボロ） | 已导出 | _Name+发/脸 21/49 |
| 10042 | ロロンド | 201 ロロンド | 2702 | 25 ロロンド0 | 126 c003/e301 | 已导出 | 发/脸指纹 9/40 |
| 10043 | アメルダ | 232 アメルダ | 2733 | 97 アメルダ | 132 c004/e302 | 已导出 | 发/脸指纹 20/48 |
| 10044 | エル | 213 リタ | 2714 | 83 リタ | 131 c004/e301 | 已导出 | 发/脸指纹 19/45 |
| 10045 | ラスタン | 240 ラスタン | 2741 | **129 ステージ４：ラスタン** | **104 c003/e005**（兵士男） | 已导出 | _Name+发/脸 7/37 |
| 10046 | オーレン | 241 オーレン | 2742 | 130 ステージ４：オーレン | 104 c003/e005 | 已导出 | _Name+发/脸 7/38 |

25/25 全部任务主（四章）均解析到已导出 GLB。发/脸部件同样已导出（如
c004/h203+c004/f203=ローラ、c003/h005+c003/f001=ラスタン），引擎如需拼装可直接取。

**新导出：无。** 收据：Chara bundle
`f3e97caac1e232650f16b40d7277e901.bundle`（unity.CHARS）容器清单 **252/252 个
`Assets/Game/Bundles/Chara/**.prefab`** 与 `characters/_index.json`
（prefabs=252, exported=252, failed=0）完全一致 —— 两个 owner 身体早在
252 个导出里（W5 批次）。`export_characters.py --only` 不再跑：`unity.Staging`
是整目录 swap，部分导出会抹掉其余 251 个。

### 缺件 stand-in（`catalog.json:modelStandIns`，机器可读）

| CharacterModelAsset 行 | _Path | 判定 | stand-in |
|---|---|---|---|
| 125 体：N男：ダミー（ジオラマ用） | c003/e998 | **无 prefab**（252/252 容器搜过） | **c003/e008/e008**（引擎 NPC_FALLBACK_PATH；624 处 header 放置已按它渲染） |
| 124 体：N男：ダミー | c003/e999 | 无 prefab | c003/e008 |
| 117 体：N女：あらくれ女 | c003/e999（与 124 同 path） | 无 prefab | c004/e002（町人女2） |
| 139 体：実装テストモデル | c981/e001 | 无 prefab | c003/e001（町人男1） |
| 140 ダミーアクター | m998/e001 | 无 prefab | m001/e001（史莱姆） |

`e998` 的 624 处放置（ch1 113 / ch2 123 / ch3 163 / ch4 225）**0/624 能取到设计身体、
624/624 由 stand-in 覆盖**。备选观感更中性的男体是 c003/e001（町人男1）；保持
e008 是为了与引擎现行为（W5 fallback）一致，切换只需改 stand-in 表一格。

### 产物与再跑

- `characters/catalog.json` 新增两个顶层节（additive，重建不丢）：
  `townNpcBodies`（25 行链路收据）与 `modelStandIns`（4 条缺件+stand-in）。
  `build_char_catalog.py` 已接入 `w9fix_bodies.compute_sections`，builder 与
  updater 产出 **字节一致**（sha `a907b18f…`，330 412 B，unity.write_json
  indent=1）。
- 引擎 sync 下轮直接吃的文件名（均已在 252 个 GLB 里，无需再拷）：
  `art/characters/gra/chara/human/c004/e303/e303.glb`（姫）、
  `.../c003/e005/e005.glb`（ラスタン/オーレン）、`.../c003/e305/e305.glb`、
  `.../c003/e301/e301.glb`、`.../c004/e302/e302.glb`、`.../c004/e301/e301.glb`、
  stand-in `.../c003/e008/e008.glb`；映射表即 catalog 的 `townNpcBodies.rows[].glb`。

```bash
.venv/bin/python -I pipeline/art/build_char_catalog.py   # 重建 catalog（含两节）
.venv/bin/python -I pipeline/art/w9fix_bodies.py          # 复核收据 + 幂等更新
.venv/bin/python -I pipeline/art/probe_w9fix_chain*.py    # 链路探针（留档）
.venv/bin/python -I pipeline/art/probe_w9fix_prefabs.py   # bundle 容器检索收据
```


## WebP 纹理变体（W8-TEX）

KTX2/Basis 工具本机不可用（禁安装），W8-TEX 用 Pillow WebP 给三类贴图做了可测量的
压缩变体。**原 PNG 集不改动**，WebP 是新增的并行产物：

```
art/
  bgp/textures-webp/<sha16>.webp   # 571 张 bgp 贴图的 WebP（alpha 保留）
  bgp/textures-webp/index.json     # sha -> {pngBytes, webpBytes, mode, quality, mae}
  icons-webp/<id>.webp             # 850 张道具图标的 WebP + index.json
  textures-webp/block_atlas.webp   # 方块图集 WebP + index.json
  bgp-webp-sample/                 # 10 个 GLB 的 WebP 贴图变体（端到端验证）
    <n>.glb                        # images[].uri 指向 textures/<sha16>.webp
    textures/<sha16>.webp          # 自包含引用集
    verify.html / verify.js        # three r187 GLTFLoader 浏览器验证页
```

**每图质量规则（稳定契约）**：三个候选（WebP 无损 / 有损 q90 / 有损 q80；有损带
`alpha_quality=100, exact=True`），按体积升序取**第一个**满足感知预算的：
RGB 通道 MAE ≤ 2/255（只统计源 alpha > 0 的可见像素）且 alpha 通道 MAE ≤ 2/255
（全像素）。无损必然通过（MAE=0）作为兜底；无 alpha 的图按 RGB 编码。MAE 为
WebP 解码回读后与源 PNG RGBA 的逐通道绝对误差均值（8-bit 刻度）。

**GLB 消费**：three r187 的 `GLTFLoader`（`engine/node_modules/three/examples/jsm/
loaders/GLTFLoader.js`）对 `images[].uri` 不做格式校验，经 `ImageBitmapLoader`
直接加载，`.webp` 后缀被 `getImageURIMimeType` 识别（另有规范的
`EXT_texture_webp` 扩展类用于带 PNG 回退的 textures[] 结构）。因此**仅把 uri
后缀改写为 .webp 即可**，无需 `extensionsUsed` 声明（加载器不校验；glTF
validator 对未声明扩展的 webp mime 可能告警 [unverified]）。样例改写保持 JSON
chunk 逐字节一致（仅 uri 后缀变化）+ BIN chunk 逐字节一致。

**引擎侧接入（W9）**：引擎 bgp GLB 现引用 `textures/<sha16>.png`（`real/bgp/`
148 文件 47 MB）。全量接入只需：sync 脚本拷贝 `bgp/textures-webp/` 代替
`bgp/textures/`，并让 GLB 变体（或 sync 时的 uri 后缀改写）指向 `.webp`；
manifest 的 `model` 条目不变。引擎渲染端无需改动（WebGL2/WebGPU 的
ImageBitmap 上传路径与 PNG 相同）[unverified in-engine]。

```bash
.venv/bin/python -I pipeline/art/build_texture_webp.py       # PNG -> WebP + index.json
.venv/bin/python -I pipeline/art/build_bgp_webp_sample.py    # 10 GLB 变体 + 自检
.venv/bin/python -I pipeline/art/probe_webp_spot.py 10       # 解码回读抽查
```

**实测（W8-TEX，2026-12-12）**：bgp 571 张 78.55 MiB → **26.79 MiB（−65.89%）**
（372 无损 / 160 q90 / 39 q80）；icons 850 张 5.96 MiB → **3.93 MiB（−34.04%）**；
block_atlas 1.76 MiB → **1.12 MiB（−36.32%）**；合计 **86.27 → 31.84 MiB（−63.09%）**，
最差 MAE 1.96/255，alpha 全部保留。10-GLB 样本 42 处 uri 改写全部自检通过，且
three r187 `GLTFLoader` 浏览器现场加载 10/10 GLB、184/184 贴图映射全部解码
（`art/bgp-webp-sample/verify.html`）——上文 [unverified in-engine] 的加载器路径
已验证，引擎内整体接入仍未验证。明细与估算对照见 `spec/mobile.md` §2
"Measured WebP result"。index.json 字段：`sha`（icons 为 `id`）、`pngBytes`、
`webpBytes`、`mode`、`quality`、`mae{rgb,a}`。

## 关卡所有者身体补包（W10-PACK2）

W9 的四章矩阵通过，但 owner-body 覆盖只有 ch1 5/6、ch2 4/6、ch3 2/6、ch4 0/7。
W10-PACK2 以 `pipeline/out/data/runtime/town_npc_bodies.json` 的 `owners[]`
（W9-FIX1 链路：TownNpc `_Name` -> DioramaActorAsset `_Name` + 发型/脸型指纹 ->
`_BodyModel` -> CharacterModelAsset `_Path`）为唯一权威，把缺的身体 GLB 用
未改动的 `pipeline/pack/glb_trim.py` 规则（保留 `cbbm_*` 的 idle/walk/run/atk/
dmg/ded；joints/skins/meshes/全部贴图字节不变）裁进 `pipeline/out/pack/ch1/
characters/`，并**追加**到 `pack/ch1/manifest.json` + `distribution.json`（既有
id/path/bytes 不变）。

25 个 owner 行解析出 12 个不同身体；其中 4 个此前已在包内（`c003/e008` 覆盖
10006/10007/10015/10032，`c004/e008` 覆盖 10005/10018/10022/10025/10033，
`c003/e010` 10008，`c003/e302` 10004），本次新增 7 个（12.24 -> 10.03 MiB）：

```
body                        engineId                  首个章节  所有者               in -> out bytes   clips  joints
gra/chara/human/c003/e005   character:npc_c003_e005   4        10045,10046          1719016 -> 1387220 12->4  62
gra/chara/human/c003/e301   character:npc_c003_e301   1        10003,10042 ロロンド  1739976 -> 1408188 12->4  62
gra/chara/human/c003/e305   character:npc_c003_e305   4        10040 ムツヘタ       1928008 -> 1596220 12->4  62
gra/chara/human/c004/e301   character:npc_c004_e301   2        10014,10044 エル     1849600 -> 1517812 12->4  31
gra/chara/human/c004/e302   character:npc_c004_e302   3        10029,10043 アメルダ  1695412 -> 1363588 12->4  29
gra/chara/human/c004/e303   character:npc_c004_e303   4        10041 姫           1837872 -> 1506076 12->4  33
gra/chara/human/c003/e006   character:npc_c003_e006   3        10027,10028,10030   2067808 -> 1735864 12->4  62
```

注意：W8 曾用 `_ActorName` 把 10003 ロロンド 解析成 `c003/e204`；W9-FIX1 的指纹
解析是 `c003/e301`。旧 `character:npc_c003_e204` 条目按追加规则保留（仍是可用
身体），10003 的覆盖改由 `c003/e301` 承担。`meta.chapter` 记**首个**需要该身体的
章节，`meta.ownerChapters`/`meta.ownerIds` 记共享章节与确切 owner 行。

覆盖结果：ch1 6/6、ch2 5/6、ch3 6/6、ch4 7/7。**预算内延期**（不是缺资源）：
`gra/chara/human/c003/e303`（10019 ゲンローワ，ch2，1841604 -> 1509816 B，62
joints）与 `gra/chara/monster/m012/e003`（pub03_1 死神骑士，1225792 -> 1049432 B，
45 joints）；两者仍在 `pipeline/out/art/characters/**`，并记录在
`distribution.json.ownerBodiesW10.deferred`。包容量随引擎上限调整：pack 30 ->
46 MiB、cast 10 -> 24 MiB（`capBytes`/`castBudgetBytes` 与 `validate_pack.py`
同步），当前 payload 38.99 MiB（含两个索引 39.15 MiB），cast 19.60 MiB。

```bash
.venv/bin/python -I pipeline/pack/survey_w10_bodies.py   # owner -> body 计划（只读）
.venv/bin/python -I pipeline/pack/measure_w10_bodies.py  # 裁剪体积预演（仅写 /tmp）
.venv/bin/python -I pipeline/pack/build_w10_bodies.py    # 裁剪 + 追加（幂等）
.venv/bin/python -I pipeline/pack/validate_pack.py       # 门禁：365/365、46/24 MiB
```

引擎同步侧：本次净增 `addedBytes = 10,514,968`（10.03 MiB），相对 45.62/46 MiB
的现有 payload 需要引擎在下一轮先释放或替换同等 headroom，再并入这 7 个路径。

## 关卡级 BGP 集（W11-PACK3）

W10 的 `pub03_1` 是战斗夹具：36 个 bgPart 实例 / 6 个不同 key，引擎 54 部件
payload 只覆盖了 4 个 key（1 下草、42 枯れ木、47 壊れ木箱、221 木枝），因此
21/36 实例有模型、**15 个实例**渲染确定性 fallback box（key 48 壊れレンガ 11
个、key 50 壊れ柵 4 个缺失）。W11-PACK3 在包侧补齐：

```
key  名称       实例   GLB bytes   WebP 贴图 bytes
48   壊れレンガ   11    15,240      77,622 + 21,822
50   壊れ柵        4    21,948      12,198 + 16,196
合计新增 165,026 B；36/36 实例、6/6 key、fallback 0。
```

包内布局与引擎目标一致，便于整目录同步：

```
pack/ch1/bgp/48.glb                     -> real/bgp/48.glb   (images[].uri 已改写)
pack/ch1/bgp/50.glb                     -> real/bgp/50.glb
pack/ch1/bgp/textures/<sha16>.webp x4   -> real/bgp/textures/
pack/ch1/bgp/levels/pub03_1.json        -> 关卡级清单（36 条 posX/posY/posZ/dir/bgPartsId）
```

`bgp/levels/pub03_1.json`（`schema: pack/bgp-level/1`）逐个记录 6 个部件的
`inPack`、`packPath`、GLB bytes、实例数、纹理闭包（WebP uri / pngUri /
pngBytes / bytes）以及 `coverage.before/after`（21/36 -> 36/36、fallback
15 -> 0）。GLB 的 `images[].uri` 只在**包副本**中改写为
`textures/<sha16>.webp`，源 `pipeline/out/art/bgp/**` 未改；WebP 变体全部来自
`textures-webp/index.json` 的已验证集合（逐文件 MAE ≤ 2.0，本次 4 张
MAE 1.95/1.74/0/0）。已在引擎里的 4 个 key 不重复拷入包，`engineExisted: true`
仅用于清单核对。

manifest 追加：`bgp:48`、`bgp:50`（kind=model, `meta.static: true`，无
skin/joints，验证器按静态件检查 meshes + 外部纹理存在）、
`bgp:texture:<sha16>` x4（kind=texture）、`bgp:levels:pub03_1`（kind=table）。

引擎同步下一步：把上述 2 个 GLB、4 张 WebP、关卡清单并入 `real/bgp/**`，
在 per-level 同步里按 `bgp/levels/*.json` 只加载该关卡用到的 key；同时
`MANIFEST_CAP_MIB` 58 -> 64。验证器 `pipeline/pack/validate_pack.py` 会检查
36/36、6/6、fallback 0 以及每个 in-pack 部件/纹理文件存在。

补充（同一 wave 收尾）：W10 延期的两个身体也已在 W11 按同一 `glb_trim.py`
规则入包——`gra/chara/human/c003/e303/e303`（`character:npc_c003_e303`，
1,841,604 -> 1,509,816 B，12->4 clips，62 joints）与
`gra/chara/monster/m012/e003/e003`（`character:monster_m012_e003`，
1,225,792 -> 1,049,432 B，12->6 clips，45 joints）。owner 覆盖 ch2 6/6，
`pub03_1` 18/18；W10 的 `ownerBodiesW10.deferred` 已清空，明细见
`distribution.json.ownerBodiesW11`。

