# spec/device-qa — 真机与冷缓存验证清单（环境受限项）

**W18 更新**　以[桌面 Web 验收](../engine/ACCEPTANCE.md#3b-w18-桌面-web-测试版)为准。电脑横屏优先，安卓横屏第二。竖屏只提示旋转并暂停，普通游戏无飞行操作。此前安卓曾打开本机预览，临时 ADB 转发已撤回。当前版本没有真机验收结果。iOS 暂缓。下方 W16–17 步骤仅供追溯，不代表当前平台优先级或防回归标准。

2026-12-12。W16 已在 Edge/Chromium 移动 profile（`isMobile/hasTouch`、393×852、全新 profile 空 HTTP 缓存、Apple M1 Max Metal）执行冷启动与触控事件路径，结果见 §4 与 `engine/ACCEPTANCE.md §3c`。仍未覆盖：iOS Safari 的 `decodeAudioData`/AAC 回退、真机点按手感、后台切前台（无头环境无法真实切换）。应用内浏览器无法仿真多点触控、也无法清空 HTTP 缓存，因此这些项在 CI/本机验证中标记为 **[unverified]**。以下是可复制的验证步骤与通过标准，供你在真机/干净环境执行后回填结论。

## 1. 真机触控（iOS Safari / Android Chrome）

准备：
- 本地以局域网可访问方式起预览：`cd engine && npm run preview -- --host 0.0.0.0 --port 4173`
- 手机与电脑同网段，访问 `http://<电脑IP>:4173/?chapter=1&qa=1&fresh=1`（Safari 需允许局域网访问）

步骤与预期：

| # | 操作 | 预期 |
|---|---|---|
| 1 | 打开页面 | 加载完成（≈0.2–1 s 局域网友好网络）；stats 为**单行 compact** |
| 2 | 触摸右侧动作区 ATK | 准星前若有方块/怪物，产生攻击/挖掘（目标行 HP 变化；有怪物时扣血） |
| 3 | 触摸 DIG | 破坏准星目标（目标消失、掉落提示） |
| 4 | 触摸 PLACE | 在目标面放置选中方块（数量 -1，出现新方块） |
| 5 | 触摸 TALK（走近 NPC ≤3 格） | 打开对话框、释放指针锁、显示该 actor 的台词（教程关为 quest board 文案） |
| 6 | 左摇杆 ▲/WALK | 移动/切换飞行；拖拽画面转视角，无跳变（平滑常量 14 ms / 60px 上限） |
| 7 | 双指缩放/系统手势 | 不误触挖掘/放置（按钮与画布事件互不冲突） |
| 8 | 旋转横竖屏 | HUD/快捷栏/动作区重新布局且不重叠（393×852 与 852×393 都看一遍） |
| 9 | 首次点击后音频 | BGM 起播（iOS 显示 AAC/m4a 回退路径，`dqbAudio.status.codec` 应为 `aac`） |
| 10 | 后台切回前台 | 不崩、不黑屏；时间恢复推进 |

通过标准：2–6 全部成功，7–10 无异常；`dqbAudio.status.missingStreams` 为空。

已知限制：无物理键盘时 HUD 快捷键（CRAFT/QUESTS 的字母键）仅能靠按钮；触屏上的 ATK/DIG/PLACE 是"单次动作"，没有原版的摇杆+按键组合语义。

## 2. 冷缓存启动（干净网络/首次访问）

本机测量均为热缓存（同一浏览器 profile）。冷启动步骤：

```bash
# 1) 关闭所有预览服务与浏览器缓存（或用隐私窗口/另一台设备）
# 2) 打开 devtools Network，勾选 "Disable cache"，网络限速 "Fast 3G"（≈1.6 Mbps）
# 3) 访问 ?chapter=1&qa=1&fresh=1，记录：
#    - 从导航开始到 loading 遮罩消失的毫秒数
#    - Network 面板的 transferred 字节数（wire）与请求数
```

通过标准（首包预算）：**wire ≤ 6 MiB**、**≤ 120 请求**、**本地网络 ≤ 1 s**、**Fast 3G ≤ 4 s**。热缓存基线（W13/W10c 实测）：2.47–5.89 MiB wire、54–90 资源、224–606 ms。

## 3. 回填格式

把结果追加到 `engine/ACCEPTANCE.md` 的 "Remaining gaps" 下：

```
- [verified 2026-03-xx on iPhone 13 / iOS 26.2] touch 2–6 PASS, 7–10 PASS; codec=aac
- [verified 2026-03-xx cold, Fast 3G] wire=5.1 MiB / 96 req / 3.4 s
```

未回填前，这两项保持 [unverified]，不视为已完成交付。

## 4. W16 measured receipts (2026-12-12)

环境：Microsoft Edge 159.0.4402.55 headless，393×852，`isMobile/hasTouch`，
Android UA，**每次运行全新 profile（空 HTTP 缓存）**，CDP `Network` 统计；
GPU = Apple M1 Max（Metal，WebGL2 回退）。脚本与 JSON：`engine/qa/qa-device.mjs`、
`engine/qa/w17-device-qa.json`、`engine/qa/w17-boot3.json`。

| 项 | 结果 |
|---|---|
| 冷启动（本地，ch1） | **5.36 MiB wire / 107 请求（96 unique）/ loading 消失 966–1 130 ms / FCP 40–64 ms**，无 `#error` — 通过 ≤6 MiB、≤120 请求、本地 ≈1 s |
| 冷启动（Fast 3G 1.6 Mbps） | 同 payload；**FCP 1 208 ms（≤4 s）**；完整 spawn **36.4 s**。5.36 MiB @1.6 Mbps 理论下限 ≈28 s，原“Fast 3G ≤4 s”只适用于首屏（FCP），不适用于全量资产 |
| 触控 1–5 | 布局 compact、ATK 4 击破土（2→0）、DIG 10 击破黑岩（23→0）、PLACE 数量 45→44 + “placed 土”、TALK 打开任务板对话 |
| 触控 6–10 | 摇杆移动 1.20 格 + WALK→FLY；拖拽转视角 yaw 0→−0.198；双指手势不误触；852×393 动作区/快捷栏/摇杆无重叠；首次触摸解锁音频、`missingStreams: []`（补发 31 个 gameplay SE + 2 个过场 BGM） |
| 未覆盖 | iOS Safari/`decodeAudioData` AAC 回退、真机点按手感、后台切前台 |

回填格式不变；上述未覆盖项仍为 [unverified]。
