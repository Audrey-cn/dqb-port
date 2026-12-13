# 上游与参考

## 原版输入（只读）

- `DRAGON QUEST BUILDERS/DRAGON QUEST BUILDERS/` — 用户提供的 Windows x64 构建；`DQB_GAME_DIR` 可覆盖。
- `GameAssembly.dll` SHA-256: `c76156db3f45a13712da6e9118729579f747ec5873eff90a9b3e0633c588e6cb`（W26 文档基线）。
- 不做 AssetRipper 覆盖；`pipeline/out` 为提取产物。

## 外部参考

- 本机「月之民」PS4→ARM64 研究仓库：`/Users/audrey/项目/月之民`（记录结构/方法参考）。
- PS 家族移植模板：`docs/11-ps-family-porting.md`。

## 运行时/工具

- three.js r187（WebGPU/TSL；WebGL2 回退）
- Vite 8 / TypeScript strict / Vitest
- UnityPy 1.25.4、Ghidra 12.2、IL2CPP dumper、imageio-ffmpeg
- Playwright 1.59.1 + 系统 Edge 159

## 不提交

- 原版素材、解包资产、密钥、构建产物、QA 存档中的游戏状态。
