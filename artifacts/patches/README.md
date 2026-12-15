# Patches

本仓库当前大量成果在未跟踪工作区，`git diff` 可能为空。代码/文档改动可用：

- 逐文件 diff：`git diff --no-index <base> <work>`；
- 文件清单 + SHA-256（`manifests/repo-files.sha256`）；
- 重要脚本/回执直接归档到 `artifacts/qa/`。

补丁命名：`<RUN_ID>-<desc>.patch`；不覆盖历史。
