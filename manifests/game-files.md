# 原版文件与构建哈希

## 原版（只读，不入库）

- 目录：`DRAGON QUEST BUILDERS / DRAGON QUEST BUILDERS/`
- `GameAssembly.dll` SHA-256：`c76156db3f45a13712da6e9118729579f747ec5873eff90a9b3e0633c588e6cb`（W26 基线）
- 引擎：Unity 2021.3.4f1 + IL2CPP（x86-64）
- 提取产物：`pipeline/out/{data,world,art,av,ui,ghidra,types}`；不覆盖现有产物。

## 运行时构建（W26/W27）

- `engine/dist/assets/index-CEAflAFM.js`
  - SHA-256：`177255be38102831ecea95286a1c8d4fdf3b88fc96340c934e1e0ab93c72d8ec`
- `engine/public/assets/real/manifest.json`
  - SHA-256：`74ff83977bcf76662282062947a14640915c4e164bbfcb92362e9e1a90d41790`
  - 3255 项 / 341.10 MiB / 342 关卡
- 测试：98 文件 / 904 项（W26 回执）

## 证据

- W27 19 步：`engine/qa/w27-mainline.json`（`7cb4391c…`）
- #10 接取/勘测：`engine/qa/w27-q10.json`（`24b8cc76…`）
- #10 材料/施工/交付：`artifacts/qa/w28-q10-*.json`（见 `evidence-sha256.txt`）
