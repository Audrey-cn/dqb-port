# 错误日志

## [ERR-20261212-001] UnityPy（系统 Python 用户站点安装）import 失败

**Priority**: high
**Status**: resolved
**Area**: tools

### 摘要
以隔离模式 `python3 -I` 运行清点脚本，并手动把用户 site-packages 加入 sys.path 后，`import UnityPy` 失败。

### 错误信息
```
File ".../site-packages/UnityPy/helpers/ContainerHelper.py", line 5, in <module>
    from attrs import define
ModuleNotFoundError: No module named 'attrs'
```

### 上下文
- 命令：`python3 -I inventory.py <user-site-packages> <bundle-dir>`
- 环境：macOS，`/usr/bin/python3` 3.9.6；`pip3 show UnityPy` 显示 1.25.2 装在用户站点，但依赖 attrs 未安装
- 场景：扫描解包后的游戏资产（不可信输入，按要求用 `-I`）

### 建议修复
不依赖系统 Python 的用户站点安装。用 uv 建项目内隔离环境：
`uv venv .venv && uv pip install --python .venv/bin/python UnityPy`，之后统一 `.venv/bin/python -I`。venv 在 `-I` 下仍生效。

### 元数据
- Reproducible: yes
- See Also: ERR-20261212-002, ERR-20261212-003

---

## [ERR-20261212-002] UnityPy 1.25：container 的值是 PPtr，空指针解引用抛异常

**Priority**: medium
**Status**: resolved
**Area**: tools

### 摘要
遍历 `env.container.items()` 时直接取 `obj.type.name` 崩溃：新版 UnityPy 里值是 `PPtr` 而非 `ObjectReader`，且目录/占位条目是空指针。

### 错误信息
```
File ".../UnityPy/classes/PPtr.py", line 50, in deref
    raise ValueError("PPtr can't deref with m_PathID == 0!")
ValueError: PPtr can't deref with m_PathID == 0!
```

### 上下文
- 命令：`for path, obj in env.container.items(): t = obj.type.name`
- 环境：UnityPy 1.25.4（Python 3.14 venv）

### 建议修复
`ptr.deref()` 放进 try/except 后再取类型；只要对象列表时直接遍历 `env.objects`。已固化在 `pipeline/common/game.py` 的 `assets()`。

### 元数据
- Reproducible: yes

---

## [ERR-20261212-003] TypeTreeGeneratorAPI 对 Assembly-CSharp 类调用 get_nodes 失败

**Priority**: medium
**Status**: resolved
**Area**: tools

### 摘要
想用 IL2CPP 二进制 + 元数据给游戏脚本类生成 typetree，`gen.get_nodes("Assembly-CSharp.dll", "BOX.…")` 全部失败。

### 错误信息
```
Error generating tree nodes:
Sequence contains no matching element
AssertionError('failed to dump nodes raw')
```

### 上下文
- 命令：`TypeTreeGenerator("2021.3.4f1").load_il2cpp(GameAssembly, global-metadata.dat)` 后 `get_nodes(assembly, fullname)`
- 触发原因的判断：调研代理的二手结论"IL2CPP 构建的 MonoBehaviour 需要 DummyDll / 生成器才能解码"，未先验证 bundle 是否自带 typetree

### 建议修复
先查 `SerializedFile.types[*].node` 是否已有内嵌 typetree。Addressables 产出的 UnityFS bundle 默认带 typetree，`obj.parse_as_dict()` 直接可读——本项目 9 个 bundle 全部如此，无需任何 IL2CPP 工具。

### 元数据
- Reproducible: yes
- See Also: LRN-20261212-001

---

## [ERR-20261212-004] 后台包装命令掩盖了真实退出码

**Priority**: high
**Status**: resolved
**Area**: infra

### 摘要
`bash script.sh > log 2>&1; echo "exit=$?" >> log` 放进后台任务，脚本失败（exit 1）而后台任务报告"completed (exit code 0)"，日志尾部又恰是 `install exit=1`，差点把失败当成功。

### 错误信息
```
[04:14:47] === 1. Ghidra ===
could not list Ghidra release assets
install exit=1        ← 而工具通知显示 exit code 0
```

### 上下文
- 命令：后台 Bash 中 `bash install_tools.sh > log 2>&1; echo "install exit=$?" >> log`
- 根因：`set -e` 只作用于脚本内部；外层 shell 的最后一条命令是 `echo`，其退出码成为整条后台命令的退出码

### 建议修复
后台任务一律写 `bash x.sh > log 2>&1 || { echo "FAILED exit=$?" >> log; exit 1; }`，让失败真正传导；读日志时先 grep `exit=`。

### 元数据
- Reproducible: yes

---

## [ERR-20261212-005] dotnet-install.sh 不认识 `--quiet`

**Priority**: low
**Status**: resolved
**Area**: tools

### 摘要
项目内安装 .NET 8 运行时时传了 `--quiet`，新版 dotnet-install.sh 报 `Error: Unknown argument --quiet` 并中止。

### 错误信息
```
dotnet_install: Error: Unknown argument `--quiet`
```

### 建议修复
去掉 `--quiet`，用环境变量 `DOTNET_NOLOGO=1 DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 DOTNET_CLI_TELEMETRY_OPTOUT=1` 达到同样的安静效果。net6 的 Il2CppDumper 用 `DOTNET_ROLL_FORWARD=Major` 跑在 .NET 8 上可行；其末尾 "Press any key" 在无终端时会 Abort（exit 134），但产物已全部生成，属无害。

### 元数据
- Reproducible: yes

---

## [ERR-20261212-006] Ghidra 工程路径不能包含点开头的目录

**Priority**: medium
**Status**: resolved
**Area**: tools

### 摘要
把 Ghidra 工程放在 `.tools/ghidra-project`，analyzeHeadless 启动即中止。

### 错误信息
```
Abort due to Headless analyzer error: Path element starting with '.' is not permitted
java.lang.IllegalArgumentException: Path element starting with '.' is not permitted
```

### 建议修复
工程目录改放 `pipeline/out/ghidra/`（无点开头元素、同样 gitignored）。另：堆内存用环境变量 `GHIDRA_HEADLESS_MAXMEM=16G`（不是 MAXMEM）；Ghidra 12.2 要求 Java ≥ 25，Temurin 25 aarch64 tar.gz 可直接解压到任意目录使用。

### 元数据
- Reproducible: yes

---

## [ERR-20261212-007] vgmstream mac 构建依赖 Homebrew 库；`cri-codecs` 不在 PyPI

**Priority**: low
**Status**: resolved
**Area**: tools

### 摘要
两条音频工具路线在这台机器上都走不通：vgmstream-mac.zip 的 arm64 二进制启动即 `Library not loaded: /opt/homebrew/opt/mpg123/lib/libmpg123.0.dylib`；`uv pip install cri-codecs` / `PyCriCodecs` 均报包不存在。

### 建议修复
改用 `imageio-ffmpeg` wheel 自带的 **ffmpeg 9.0 静态 arm64**（`.venv/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0`）：含 libopus、libvpx-vp9、aac 编码器、CRI USM demuxer 和原生 HCA 解码器。AFS2/ACB 容器索引用 Python 自行解析即可。

### 元数据
- Reproducible: yes

---

## [ERR-20261212-008] 删除了 shell 的当前目录导致命令无法启动

**Priority**: medium
**Status**: resolved
**Area**: infra

### 错误信息
```
spawn /bin/zsh ENOENT
```

### 上下文
先 `cd pipeline/.tools/vgmstream`，随后 `rm -rf` 了该目录；Bash 工具仍以它为 cwd 启动 shell。

### 建议修复
删目录前确保 cwd 不在其中（每条命令以 `cd <repo>` 结尾）。已发生时用 Write 工具在该路径写一个占位文件把目录建回来，让 shell 能启动，再 cd 走并清理。

### 元数据
- Reproducible: yes
