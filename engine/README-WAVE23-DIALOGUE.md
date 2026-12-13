# W23 桌面对话逐字显示和提示音

本次沿用用户提供的本地桌面构建。下列地址是 `GameAssembly.dll` 的 RVA，符号与字段对应 `pipeline/out/types/il2cppdumper/{dump.cs,script.json}`。表来自 `pipeline/out/data/gop/`，声音映射来自 `pipeline/out/av/cue_map.json`。用只读独立工程检查了程序分支，未改动原件。

## 文字和声音有两个计时器

- `UIOptions.SetToDefault` 0x6F5AA0 在 +0xD 以小端写入 0x00010301，所以 +0xE 的默认速度为 3。`Reflect` 0x6F55A0 将该字节交给 `UICommon.SetMessageSpeed` 0x717040，再交给 `UIWinMes.SetMessageSpeed` 0x7A6630。它用 `UIConfigAsset` 第 33 项的 0.1 秒乘以 `(7 - speed) / 7`。`UIWinMes.Setup` 0x7A66C0 把结果写入 `TextBox` 的 +0x88。默认约 57.14 毫秒一字，速度 7 为即时显示。
- `TextBox.Awake` 0x8FDA60 清零文字和声音倒计时。`prepareText` 0x900490 将声音倒计时设为字间隔的 1.33 倍，默认约 76 毫秒。`EndOpenText` 0x8FE500 打开阅读状态。`Update` 0x8FED10 在活动帧先检查声音，再读取字符。两个倒计时都须小于 0 才触发。第一个正时间步可见首字，声音延迟到第一个声音间隔过去。慢帧可以补多字，每帧最多发一个声音，欠下的音频时间留到下帧。
- `getNextChar` 0x8FFBD0 和 `executeTag` 0x8FF830 读取正文和控制符。`TextBody.AddChar` 0x919E90 的日文顿号、句号分支处理排版。常规字符、空格和标点没有额外等待，省略号按实际字符数计时。语音标签不占一个字的时间。最后一个字出现后，到下次读到 `<key>` 或回车，`setWait` 0x901170 才进入等待。原版日文注音计数 +0xA4 单独半速计时，每步消耗普通字的一半时间。
- `ReceiveInput` 0x8FEA90、`SuperFeed` 0x8FED00 和触摸路径在 `Update` 汇合。仍在逐字显示时，快进触发一次 `playSoundLong` 0x9002F0 并补到当前等待点。已经等待时才走 `UICommon.PlaySeOK` 0x7167C0 的 SE #1 `se_kettei`，再由 `resumeRead` 0x900E90 继续。普通计时触发时，字间隔严格小于 0.01 秒也改用长音。

## 声音选择

`TextBox.Sounds` 的名称沿用原枚举拼写。实际播放从 SE 表的文件名查 cue，表中 SE 编号与 cue 的流编号不同。

| 值 | 枚举 | 普通 SE / cue / 流 | 快进 SE / cue / 流 |
| --- | --- | --- | --- |
| 0 | Male | 3 · se_moji_man · 441 | 596 · se_moji_man_skip · 442 |
| 1 | Famale | 2 · se_moji_woman · 445 | 595 · se_moji_woman_skip · 446 |
| 2 | Unknown | 4 · se_moji_old · 443 | 597 · se_moji_old_skip · 444 |
| 127 | Nose | 静音 | 静音 |

`se_moji_old` 和 `se_moji_old_skip` 在 cue 映射中为 layered，各自两个条目指向同一条流。纯模块只返回一次 cue，未推定额外变调。六条流都有对应的 Opus 和 M4A 文件。

1. `EventScenePlayer.StartEventScene` 0x446880 写入目标 NPC（+0x20）。`EventScenePlayer.UpdateScene` 0x446A50 和 `CutscenePlayer.UpdateScene` 0x434F70 把同一目标传给命令。`TalkCommand.OnExecute` 0x459190 和 `CutTalkCommand.OnExecute` 0x4343C0 取该对象的 `GetSex`，无目标取 0。`UIAgentWinMes.Add` 0x7003B0 和 `TextBox.ReceiveCommand` 0x8FE890 将其传入 +0x114。
2. `NpcBase.GetSex` 0x6174E0 读 +0x25A。`TownNpc.InitializeParameterFromExcel` 0x6BB490 用 `TownNpc._SexType`，`DioramaActor.InitializeParameterFromExcel` 0x3E95A0 的通常分支用 `DioramaActor._Sex`。玩家替身还有取存档性别的分支。导出脚本中 `SceneLine.speaker.key` 指向姓名表，不能拿它当演员编号。比如皮琳的姓名编号 203、演员编号 28、城镇编号 10005 各有独立含义。
3. `TextBox.SelectVoice` 0x8FEC10 先检查整条原文，优先级依次为 `<nose>`、`<man>`、`<woman>`、目标的声音。对照 `script.json` 的 ScriptString 一基编号 16849、16837、17005。每条原始主表文本最多出现一个此类标签。`<off>` 不会消除 `<woman>` 的音色。
4. 运行时场景正文已经清除了标签。`sceneSoundForLine` 按原始**当前文字命令**的 `_SelfId` 补回声音。开场 #1 是 CUT_START，#9、10、11、14、15、16 没有音色标签，无事件目标时取 0。黑屏 #19、20、21、22、24 为 1，#23 是等待。第一章 #14011 入口的 #14022、14024、14026、14027、14028、14030 同为 1。
5. 6 张日文主表共有 839 行含显式声音控制，依次为 CutScene 80、EventScene1 至 4 分别 240、173、118、168，Free 60。十种本地化表仅四处差异。第一章 ES 和 LE 的 #11939 去掉 `<woman>`，第四章 IT 的 #2230 增加 `<nose>`，自由岛 EN 的 #61 增加 `<woman>`。简中、繁中与日文逐行一致。

## 接入与复验范围

`src/game/dialogue-reveal.ts` 的 `DialogueReveal` 接收已分页、已替换人名的正文。每帧 `update(dtSeconds)` 返回一个可选 cue。`visible` 是已显示内容，`done` 是等待输入状态。`finish()` 首次补全返回 true，调用端可播放 `skipCue` 并消费本次输入。也可以直接用 `update(dtSeconds, true)` 一次完成补全和取音。场景音色使用 `sceneSoundForLine(id, cut, stage, actorId, locale)`，自由岛为 stage 5。NPC 默认声音可用 `dialogueSoundForActor`。

在 `engine/` 中运行 `npm run test -- dialogue-reveal` 和 `npm run check`。本次 11 项测试与类型检查通过。其中逐行核对 66 张表共 111,331 行与 9,229 个显式标签，另核对城镇及演员表 350 行（含两个零号占位）、六个 SE 的流编号和浏览器双格式文件。缺少本地源表时跳过依赖原件的三个测试。

边界包括以下几项。

- 此模块不负责窗口动画、翻页、任务分支和音频混音。原件中一条消息包含多次等待、卷动或注音时，调用方需先处理这些结构。纯文本路径当前把换行当一个字符，无独立的注音层。浏览器按字素簇处理组合音标和 emoji，避免拆开代理对。原程序以 UTF-16 单元读取。
- 目标查询使用调用者提供的有效 NPC 编号。玩家替身的存档覆盖、通用 NPC 对话导出后缺失的逐句源编号、嵌套事件目标的实际还原程度取决于上层。按 NPC 默认音色播放的普通任务页没有凭正文猜测丢失的标签。
- 原表与纯函数的通过范围可复核，实际听感、开窗动画首帧、音频首次解锁、长音混音及所有剧情的输入联动仍须通过浏览器或原机对照确认。
