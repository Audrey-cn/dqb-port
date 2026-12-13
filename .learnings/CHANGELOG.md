# Changelog

<!-- SCHEMA: {"ts":"ISO-8601","action":"add|promote|extract|resolve","type":"learning|error|feature","id":"entry ID","summary":"≤100字","target":"晋升目标(可选)"} -->

```jsonl
{"ts":"2026-12-12T04:03:00+08:00","action":"add","type":"error","id":"ERR-20261212-001","summary":"系统 Python 用户站点的 UnityPy 缺 attrs，-I 下 import 失败；改用 uv 项目 venv"}
{"ts":"2026-12-12T04:03:00+08:00","action":"add","type":"error","id":"ERR-20261212-002","summary":"UnityPy 1.25 container 值为 PPtr，空指针 deref 抛 ValueError"}
{"ts":"2026-12-12T04:03:00+08:00","action":"add","type":"error","id":"ERR-20261212-003","summary":"TypeTreeGeneratorAPI 对游戏脚本类 get_nodes 失败；bundle 已内嵌 typetree 无需此路"}
{"ts":"2026-12-12T04:03:00+08:00","action":"add","type":"learning","id":"LRN-20261212-001","summary":"扫描与方案讨论复盘：先验证最短路径、UnityFS 大端头、-I 隔离、并行前先做最小实证"}
{"ts":"2026-12-12T04:04:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-001","summary":"仓库内 .venv（uv）+ UnityPy 1.25.4，python -I 可用"}
{"ts":"2026-12-12T04:04:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-002","summary":"固化 pipeline/common/game.py assets() 的 try/deref"}
{"ts":"2026-12-12T04:04:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-003","summary":"确认 9 个 bundle 均内嵌 typetree，parse_as_dict 直接解码"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"error","id":"ERR-20261212-004","summary":"后台包装命令用 echo 结尾掩盖了脚本失败退出码"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"error","id":"ERR-20261212-005","summary":"dotnet-install.sh 不支持 --quiet；改用 DOTNET_* 环境变量"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"error","id":"ERR-20261212-006","summary":"Ghidra 工程路径不能含点开头目录，改放 pipeline/out/ghidra"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"error","id":"ERR-20261212-007","summary":"vgmstream mac 依赖 brew 库、cri-codecs 不在 PyPI；改用 imageio-ffmpeg 的 ffmpeg 9.0"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"error","id":"ERR-20261212-008","summary":"删除 shell 当前目录后 spawn ENOENT；用 Write 重建目录恢复"}
{"ts":"2026-12-12T04:35:00+08:00","action":"add","type":"learning","id":"LRN-20261212-002","summary":"多代理派发复盘：独立会话受保护权限会卡审批，安装步骤由主会话预做并在简报里禁止安装/删除"}
{"ts":"2026-12-12T04:35:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-004","summary":"后台任务改为失败即 exit 1"}
{"ts":"2026-12-12T04:35:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-005","summary":"去掉 --quiet 后 .NET 8 + Il2CppDumper 跑通，dump.cs 82 万行"}
{"ts":"2026-12-12T04:35:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-006","summary":"工程迁到 pipeline/out/ghidra，分析已启动"}
{"ts":"2026-12-12T04:35:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-007","summary":"ffmpeg 9.0 路线交给 av 工作流"}
{"ts":"2026-12-12T04:35:00+08:00","action":"resolve","type":"error","id":"ERR-20261212-008","summary":"占位重建后切回仓库根目录并清理"}
```
