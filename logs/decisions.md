# 决策记录

| # | 决策 | 理由 | 状态 |
|---|---|---|---|
| D1 | 栈：TypeScript + Vite + three.js r187（WebGPU/TSL，WebGL2 回退） | 纯 Web、可调试、可回退 | 已执行 |
| D2 | 真表/真资产 + 自研运行时，不做引擎重实现 | 「移植」而非重制；逻辑保留 | 已执行 |
| D3 | 原版素材只进本地/私有构建；不发布 | IP 红线；BYOG | 长期 |
| D4 | 同档续跑 = localStorage 导出 + 注入新 profile | 临时 Playwright profile 关闭即丢 | 已执行（W27） |
| D5 | 房间/床/火把的放置以实时 `partAtCell`/hover 为准 | UI 状态会滞后；异步模型加载 | 已执行 |
| D6 | #6 完成以 `qaChapterQuests()` 实时 phase 为准 | after 脚本异步；面板行可能 stale | 已执行 |
| D7 | #5 干草床使用「便携制作」站台近似 | 镇上无石/铁工作台匹配站台 | 已执行，已标注 |
| D8 | #10 蓝图用「按图施工」自动提交 | 52 锚点手工摆不现实；原版有该入口 | 已执行 |
| D9 | #10 蓝油 1 + 坚韧的草 2 使用 QA 给予 | 史莱姆游走出可达区；最后草在栅栏内 | 已执行，**必须标注** |
| D10 | 浏览器 QA 默认 headless/后台 | 不占用用户前台窗口 | 已执行 |
| D11 | 需要前台窗口先向用户申请 | 用户明确要求 | 长期 |
| D12 | 归档结构参照「月之民」：AGENTS/HISTORY/docs/methodology/logs/artifacts/manifests | 可考古、可交接、可提炼 PS 家族方法 | 已执行 |
| D13 | PS 家族移植模板单独成文 | 未来 PSV/PS 镜像项目复用 | 已执行（docs/11） |
| D14 | 不 commit/push，除非用户明确要求 | 工作区含大量未跟踪成果 | 长期 |
| D15 | 非原数据对齐的做法统一登记 `docs/12-assumption-register.md`（G/A/U/Q） | 防止「脚本能跑」被当成原版事实 | 已执行 |
| D16 | 原数据优先、争议先问用户 | 用户要求；避免盲猜与返工 | 长期 |
| D17 | v2.1 主机 UI 壳废除 border-image 9-slice，全量改 SVG + `--dq-shell-*` 矢量令牌 | 定稿 1:1；拉伸光栅产生压扁椭圆/灰边；2K/4K/Retina 恒锐利 | 已执行 |
| D18 | 废弃 9-slice 贴图排除（72 件 460.7 KiB）正式合入 + real/real 嵌套子树清理 | v2.2 用户拍板执行；9 断链 var + 63 未挂 var 复核精确复现；72 名单进契约永久回归；dist 实收 −0.45 MiB | 已执行（v2.2） |

| D19 | BGP 静态 GLB 接入 EXT_meshopt_compression 采用「镜像安全」口径：float POSITION 不量化（safe 变体）+ asset.generator 原样回填 | mirrorLegacyGeometry 只对 Float32Array 做 Z 取反，量化 Int16 内翻（189 平台实测）；generator 丢失旁路 selectLegacyParts（199 噴水实测）；101 件 ≥32KB，gzip 净 −431 KB，像素平价 0.43% | 已执行（v2.2） |
| D20 | TSL edge-bevel 高光乘真实光照（luma×AO×太阳朝向）且强度 −71~75% | v2.0 恒加项致草地亮白网格/洞顶灰线框；暗处必须隐入黑暗；参数仍为 B 观感近似 | 已执行（v2.2） |
| D21 | 27 张独立 PNG→WebP 正式落盘（styles.css/ui.json/sync 注册面改 .webp，webOptOverride 采择 + assertWebp 快速失败守卫） | alpha_exact 全真（v2.0 实测）；dist −2.64 MiB；GLB 内嵌 WebP 余量复核为 0（208 已转 + 378 外链 webp） | 已执行（v2.2） |

| D22 | 默认发布档切 opus-only（vite.config + sync 默认回退），dual 保留为 iOS 按需档（DQB_AUDIO_PROFILE=dual） | 用户 2026-12-14 拍板（总工程师验收反馈）；dist 304.28→239.14 MiB，BGM/SFX 桌面实测正常 | 已执行（v2.3） |
| D23 | v2.3 四处 UI 维修：抽屉标题 crestTitle 化、CAMP/LV 紧凑双行、教学横幅×指针模式错开（非调试已隐藏，诊断态 top=64px）、旅程 controlHelp 叠词修复 + 内层滚动/渐隐遮罩 | 总工程师目视清单逐项 100% 清零（artifacts/screenshots/v2.3-ui-fixes/） | 已执行（v2.3） |
| D24 | 双编码测试契约（audio-cues/combat-sounds/dialogue-reveal/impact-audio）改按实装 audio profile 分支断言 | opus-only 为默认后「both codecs」硬断言必红；dual 档仍强契约（40/40 复测） | 已执行（v2.3） |
| D25 | L1 #10 干净闭环定案：材料采集→配方→蓝图「对话框自证候选循环」→交付全链纯自然输入可复现；#11 远程 site 走法裁决为「标记路线分段推进 + 流式载入」待无浏览器仿真验证后回填 harness | run12/13 两轮止损（出镇走廊手推坐标全 blocked + 罗隆多未入 cast roster）；禁止再对 site 直线接近/走廊坐标做同类微调；链地图 P2–P9 为后续路径 | 已执行（v2.3 Stage2） |
