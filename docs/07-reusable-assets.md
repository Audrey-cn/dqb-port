# 07 · 可复用产物与方法

## 1. 提取/解析

| 产物 | 位置 | 用途 |
|---|---|---|
| 原始 bundle 读取 | `pipeline/common/game.py` | UnityPy `parse_as_dict`；PPtr deref |
| GOP 表导出 | `pipeline/out/data/gop/*Asset.json` | 401 张表；`_key` 关联 |
| joined 表 | `pipeline/out/data/runtime/`、`engine/public/assets/real/tables/` | 任务/物品/房间/关卡 |
| 世界导出 | `pipeline/out/world/*.blocks.bin` + header.json | 32 字节头 + u8 cells + 8 字节记录 |
| 反编译 | `pipeline/tools/ghidra/*.java`、`pipeline/out/ghidra` | RVA/字段/vtable |
| 类型 | `pipeline/out/types/il2cppdumper` | dump.cs/script.json |

## 2. 资产管线

- GLB：AssetRipper 导出 → 角色/怪物/BGParts；旧版逆绑定矩阵转换；BGParts 保留材质。
- 贴图：无损 WebP 图集；BGParts 贴图 571 张；KTX2/S3TC 移动变体（MAE 规则）。
- 音频：clHCA 解码 → Opus/AAC；`cue_map.json`；SE/BGM/ME/语音。
- 视频：USM demux → MP4(H.264+AAC)；不随首载。
- UI：`ui-lab` 提取布局/图集；`engine/src/ui/uilab` 运行时复现。

## 3. QA 工具

| 脚本 | 能力 |
|---|---|
| `qa/repair-town.mjs` | 同档 #1 修墙；`DQB_SAVE_EXPORT` 导出存档 |
| `qa/w27-mainline.mjs` | 注入存档、继续同槽、#2–#10、材料/蓝图 |
| `qa/attack-ground.mjs` / `impacts` / `hardness` | 近战/受击/硬度 |
| `qa/encounters.mjs` | 30 波/4 首领 |
| `qa/chapter-fields.mjs` / `cold-desktop.mjs` | 章节/冷启动 |
| `scripts/verify-wave8-assets.mjs` | 资产清单/音频/BGP/关卡 |
| `scripts/verify-wave9-matrix.mjs` | 章节任务矩阵 |
| `scripts/audit-progression.mjs` | 四章依赖/材料/房间分 |

## 4. 方法

- **先短路径实证**：先验证最小可行路径，再并行。
- **数据驱动**：表/布局/资产驱动；不要编译平衡常量。
- **近似标注**：启发式必须写进注释 + 文档；不冒充原版算法。
- **同档证据**：存档导出/注入 + 实时 phase，不靠 UI 行状态。
- **回执分层**：自然实走 / 预置条件 / 模拟推演 / 原版对照 分开记录。
- **PS 家族可复用**：`docs/11-ps-family-porting.md` 提供镜像移植的归档模板。
