# 01 · 数据、资产与提取管线

## 1. 原始构建

- 路径：`DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/`，`DQB_GAME_DIR` 可覆盖；只读。
- 引擎：Unity 2021.3.4f1 + IL2CPP（x86-64）。
- 证据来源：IL2CPP dump（`pipeline/out/types/il2cppdumper`）、Ghidra 工程、GOP 表、AssetRipper GLB。

## 2. 数据表

- 位置：`pipeline/out/data/gop/*Asset.json`；运行时 joined 表在 `engine/public/assets/real/tables/`。
- 连接规则：`_key` 变体；伴生 Struct 字段 FK；语言码 CH/TW/LE/PB；十表 joined 配方见 `spec/content-audit.md`、`pipeline/spec`。
- 重要表：Blocks/Items/Recipes/Stations/Quests/QuestEvents/Actors/Monsters/Biomes/RoomAssets/BGParts/StageAsset。
- 任务条件在 `_CompleteArgs` 按 type 解释；`StringLiteral` 用 1-based `ScriptString[N-1]`。

## 3. 资产

| 类别 | 处理 |
|---|---|
| 方块图集 | 无损 WebP `blocks/atlas.webp`，1.18 MB |
| 角色/怪物 | GLB（AssetRipper）；旧版逆绑定矩阵需转置；每实例解码蒙皮 |
| BGParts | 379 件模型；`.glb.gz` 与贴图按需加载 |
| 图标 | `art/icons/index.json` 的 item→icon→png，按 pngRect 裁剪；不是 `Item._Icon` |
| 音频 | HCA→Opus + AAC 双编码；702 条；`cue_map.json` 映射 |
| 视频 | 两段 `movie.na.usm` 同片双编码；MP4(H.264+AAC) 为 canonical；不进首载 |
| UI | `ui-lab` 提取布局/图集；运行时 `src/ui/uilab` |

## 4. 清单与预算

- 唯一资产入口：`engine/scripts/sync-real-assets.mjs` → `manifest.json`。
- W26 基线：3255 项 / 341.10 MiB；基础内容 308 MiB + 装备 48 MiB。
- 首载最小 10.2 MB；bgp 贴图 108Mpx→549MB GPU 是瓶颈，KTX2/S3TC 51.5MB。
- 新增资产必须同步 manifest；Vite build 会按 manifest 裁剪 `dist`，未登记项会 404。

## 5. 提取工具链

- Python 必须 `.venv/bin/python -I -B script.py`；禁止 `python -c`/heredoc/重定向。
- UnityPy：bundle 内嵌 typetree，`parse_as_dict()`；container 可能 PPtr。
- Ghidra：`.tools/ghidra/support/analyzeHeadless`，`JAVA_HOME=.tools/jdk`；工程 `pipeline/out/ghidra`。
- 音频/视频：`imageio-ffmpeg` 自带 ffmpeg；vgmstream/cri-codecs 不可用。
- 原版只读；不要重跑 AssetRipper 覆盖 `pipeline/out`，除非任务明确要求并记录。
