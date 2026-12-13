# 经验 / 纠正 / 最佳实践 / 任务回顾

## [LRN-20261212-001] task_review

**Priority**: high
**Status**: resolved
**Area**: tools

### 内容
DQB1 移植的文件扫描与方案讨论（2026-12-12）复盘：

1. **先验证最短路径，再上重型工具链**。Addressables bundle 内嵌 typetree，UnityPy `parse_as_dict()` 直接解码 IL2CPP 构建里的自定义 MonoBehaviour/ScriptableObject（实测 400/400、980/980）。DummyDll / Il2CppDumper / TypeTreeGeneratorAPI 那套只在"没有 typetree 的玩家数据文件"场景才需要。
2. **UnityFS 头部字段是大端序**（signature、version、player/engine 版本串之后是 BE 的 int64 size + 3 个 uint32）。第一次用小端解析打印出了错误的 flags。
3. **`python -I` 会禁用用户站点**（`-s`）和脚本目录/cwd 入 path。依赖统一放项目 venv；入口脚本自己把 pipeline 根目录插入 sys.path（见 `pipeline/common/__init__.py` 约定）。
4. **搜索字符串先核对拼写**：目录叫 `Biomemap`，用 `Biomap` 过滤导致探针静默返回 0 条、浪费两轮排查。探针空结果时先打印总数/样本路径再下结论。
5. **并行前先做一次最小实证**：派发工作流之前自己把"最不确定的那一步"跑通（这里是解码一张表、读出一个关卡头），代理拿到的就是已验证的原语 + 明确的验收条件，而不是从零摸索。

### 建议修复
以上 1–3 已固化在 `pipeline/common/game.py` 与入口脚本模板 `pipeline/data/export_gop.py`；4–5 作为工作习惯保留。

### 元数据
- Source: task_review
- See Also: ERR-20261212-001, ERR-20261212-002, ERR-20261212-003

---
