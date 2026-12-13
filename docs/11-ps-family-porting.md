# 11 · PS 家族镜像移植考古（PS1/PS2/PSP/PSV/PS3/PS4）

> 未来若探索 PSV 或 PS 系列镜像移植，本文件是**归档模板与第一步清单**。目标不是先写代码，而是先把「输入是什么、能读出什么、哪些假设被推翻」记录到可复现。
> 记录协议沿用 `AGENTS.md` §2.8/§2.9；假设登记见 `docs/12-assumption-register.md`。

## 1. 先回答的 10 个问题

1. **SKU / 区域 / 版本**：PCSG/PCSH/BCUS/BLUS/BLJS/CUSA…，版本号/补丁号。
2. **介质**：卡带镜像、光盘 ISO、PKG、PSN 下载包、PSARC/CPK/PFS。
3. **加密/容器**：是否有层（PFS/XTS、SELF、PKG passcode、CPK 加密）。
4. **可执行格式**：MIPS (PS1/PS2/PSP)、ARMv7 (PSV)、PPC64 (PS3)、x86-64 (PS4)。
5. **引擎/中间件**：Unity/Unreal/自研；IL2CPP/CEF/CRI 等。
6. **资产大头**：贴图/视频/音频/3D/文本占比（决定分工）。
7. **文本/本地化**：官方中文是否存在；编码/表结构。
8. **工具链**：提取、反编译、解包、AOT/HLE 是否可复现。
9. **法律/发布**：BYOG、不发布资产/密钥/补丁。
10. **验收轴**：目标平台（Android ARM64/桌面/Web）、逻辑保留程度、性能 Gate。

## 2. 必记字段（manifests）

- `game-sku.json`：SKU、区域、版本、介质 SHA-256、文件大小。
- `image-layout.md`：目录树、magic、header、分区、overlay/update 关系。
- `executable.md`：格式、架构、入口、section、加密/解密状态。
- `assets.md`：类别、体积、文件数、容器、提取工具/版本。
- `env-versions.txt`：OS、编译器、NDK、Python、工具。
- `attempts.md`：每次尝试的命令、exit、错误、结论（失败也保留）。

## 3. 管线模板

```
0. 识别 SKU/介质/哈希（只读）
1. 容器解包（只读输入，产物进 work/）
2. 可执行分析（格式/架构/加密/入口）
3. 资产目录与体量分类（媒体优先）
4. 路线选择：
   - 逻辑保留 → AOT/HLE 或平台适配（若可执行可翻译）
   - 引擎重实现 → 数据驱动 + 资产管线
5. Gate 0：输入可复现
6. Gate 1：运行时/首帧
7. Gate 2：音频/视频/存档
8. Gate 3：玩法/内容
9. Gate 4：目标平台性能/触控/打包
```

## 4. 平台要点

| 平台 | CPU | 典型容器 | 主要难点 |
|---|---|---|---|
| PS1 | MIPS R3000 | BIN/CUE/ISO | CD 音频/XA、BIOS HLE |
| PS2 | MIPS R5900 | ISO | VU/GS、情感引擎、DVD |
| PSP | MIPS Allegrex | ISO/CSO | 内存、媒体引擎 |
| PSV | ARMv7 | PKG/卡带 | Vita 加密、SGX、无零售 AOT 先例 |
| PS3 | PPC64 大端 | ISO/PKG | Cell/SPU/RSX、SELF |
| PS4 | x86-64 | PKG/PFS | PFS/XTS、AOT/HLE |

> 「解密 ≠ 可移植」：解容器只解锁读取；CPU/GPU 仍需执行层。

## 5. 可复用经验（来自 DQB/月之民）

- 先做**体量调查**：媒体通常 90%+；逻辑/文本很小。先资产管线 + 数据驱动 UI。
- **平台适配 ≠ 逻辑重建**：执行层可 AOT/HLE；逻辑层尽量保留。
- **先验证最短路径**：最小可运行切片 > 大而全框架。
- **假设要编号**：每条路线/假设进 `logs/decisions.md`，被推翻时保留。
- **失败留证**：命令/exit/错误/环境；新 run 新 ID。
- **不发布**：BYOG；截图/日志内部证据。

## 6. 目录模板（新项目直接复制）

```
AGENTS.md            # 硬约束 + 记录协议
HISTORY.md           # 时间线 + 修正假设
docs/00-overview.md
docs/01-sku-and-data.md
docs/02-executable-and-hle.md
docs/03-platform.md
docs/04-pitfalls.md
docs/05-roadmap.md
docs/06-performance-quality.md
docs/07-reusable-assets.md
docs/09-legal-provenance.md
docs/10-history.md
methodology/{SOP,PIPELINE,GATES,CHECKLIST}.md
logs/{README,decisions}.md
logs/active/<RUN_ID>.md
logs/agents/<date>-<role>.md
artifacts/{logs,screenshots,patches,qa,saves}/
manifests/{env-versions,upstream-refs,game-sku,hashes}
```

## 7. 参考

- 本机「月之民」仓库：`/Users/audrey/项目/月之民`（AGENTS/HISTORY/docs/methodology/logs/artifacts/manifests 的完整实例）。
- 本仓库的 DQB 记录：`HISTORY.md`、`README-WAVE27-WEB.md`、`engine/qa/`。
