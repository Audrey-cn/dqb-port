# Wave 19 · 桌面版剧情配乐与脚步

## 配乐证据与调度

| 时机 | 本地依据 | 调度 |
| --- | --- | --- |
| 新冒险 · 王座 | CutSceneAsset 1 中 row 5 及 13 | 初始等待期间不预播原野曲，CUT_PLAY_BGM 13，CUT_STOP_BGM 停止。跳过时也撤销待播放请求 |
| 墓室醒来 | EventScene1 row 14013，DioramaTutorialModule.ProcessSequence 0x514DE0 case 4 | 先播放环境音 133（se_evbg_cave），14011 结束并恢复操作时 PlayEventBGM(0x13)，即曲目 19。教学进度 14051 至 14168 读档重建该组合 |
| 出洞 | 同函数 case 0x3f，PlayEventScene(0x3758) 后 StopEventBGM(1.0f)，ModuleFinalize 0x513910 | 开始 14168 时淡出 1 秒，完成时停止洞内环境音，14201 恢复地图曲。K 跳过同样回到地图曲 |
| 地图和昼夜 | StageAsset._Town，StageBGMAsset 1–4，BGMAsset 26 | 白天各章原野 4、5、6、17，夜间 9。城镇白天 1、22、21、15，满级 2、27、18、3，夜间 26 表示静音 |
| 防卫 | WaveAsset._BGM，运行时 Defence.wave.bgm | 有曲目时覆盖地图曲，完成、撤退或加载失败后恢复 |
| 自由建造 | StageBGMAsset 7–11，DioramaAsset 的狩場编号和成对旅之门 | 据点行 7，四个狩场行 8–11。多个狩场共用同一关卡名且无唯一标签时保留行 7 的野外角色 |

反编译证据在 `pipeline/out/spec/opening/rva_514DE0_*` 和 `rva_513910_*`。`SceneAudio` 处理教学、波次及地图优先级。剧情直点曲目使用 `SoundSystem.requestBgmCue`，与地图请求共用解锁等待、异步解码序号和混音器，避免过时请求覆盖新场景。调度不再写入虚构地图行或篡改私有缓存键。普通跳过淡出 600 ms 沿用引擎默认值。相同章节同一角色的地图共用原曲。满级判断采用当前移植版据点评分。未推定第四章特殊行 5、6 的原版切换旗标。

## 动作与声音

- 对本地 `human_c001_e001_e001.glb` 逐关键帧插值并组合父节点变换，观察 e_asi_c_l 和 e_asi_c_r 足端高度。walk 共 24 帧，左右脚落在 0、12 帧。run 共 20 帧，左右脚落在约 1、11 帧。两者均以 30 帧每秒采样。使用与相机动画相同的实际位移、步长 0.44 和 1.47，切换步态时保留半周期进度。
- 起跳基于从地面到向上运动的边沿，真正下落后首次接地播放材质 LandSe。防止首次出生和飞行切换误响，暂停保留空中状态。落地动画前 0.13 秒和出手、放置、受伤动画期间抑制普通踏步。触地相位由物理步推算，渲染插值、设备缓冲和首次解码仍可能带来偏差。
- `footstepForBlock` 将 BlockAsset._Param 与 BlockParamAsset._Footsteps 的结果压成编号区间。测试直接与用户提供的两张原始 GOP 表比对 255 个非空气编号。挖掘和破坏声继续单独使用材质启发式。

## 验证

2026-12-12 21:02（上海）在 `engine/` 执行 `npm run check` 和 `npm run test`，56 个文件、474 项测试通过。新增 `tests/scene-audio.test.ts` 覆盖教学、读档、跳过、地图、防卫和脚步。`tests/audio-system.test.ts` 用模拟 Web Audio 验证未解锁或正在解码时从王座切到墓室、野外后旧曲不会抢回通道。更新后的 bgm_22.opus 清单时长为 74315 ms，覆盖 74309 ms 的循环末点。

## 桌面浏览器 A/B 对照

2026-12-12 21:01（上海），Edge 159.0.4402.55，WebGPU，1366 × 768。两轮均用独立临时配置文件、新冒险、键盘与旅行菜单。A 使用默认 Opus，B 只拦截 se_148.opus 探针触发游戏自己的 AAC 回退。未绕过浏览器手势要求，未写入存档或直接调用游戏音频方法。

两轮均实测标题 bgm_0 → 王座 bgm_6 → 墓室 bgm_18 → 出洞 bgm_3 → 据点 bgm_22，分别对应原始 BGMAsset 20、13、19、4、1。王座及苏醒对话用 Esc 跳过，出洞用 K，进入据点用 T 及原有目的地按钮。墓室环境音 se_172 在 bgm_18 前启动。每轮 3 次 se_342 起跳、3 次 se_396 石材落地、6 次 se_256/257 步声。无页面异常或资源 HTTP 错误。

| 时差范围（毫秒） | A · Opus | B · AAC |
| --- | ---: | ---: |
| 空格 keydown → 跳声启动 | 10.7–14.3 | 11.7–14.2 |
| 物理离地 → 跳声启动 | 0.9–1.3 | 0.8–1.4 |
| 物理接地 → 落地声启动 | 0.9–1.1 | 0.8–0.9 |
| 起跳动画首帧 → 跳声启动 | 0.7–1.0 | 0.6–0.9 |
| 落地动画首帧 → 落地声启动 | 0.5–1.0 | 0.5–0.7 |
| 行走及奔跑触地帧 → 脚步声启动 | 0.6–0.9 | 0.6–0.8 |

测量在 Response、解码缓冲和 AudioBufferSourceNode.start 之间按文件内容匹配，忽略仅预加载的文件。物理及动画帧分别在原 Player.update 和 ChaseCamera.update 返回时记录。首版另挂 rAF 会晚观察到一帧，表中改用混合器更新结束时间。音频样本首声以首通道达到约 −50 dBFS 为准，步声和跳落音的前导均小于 0.5 ms。数据只反映浏览器内部调度。该环境另报告 outputLatency 32 ms，屏幕刷新与实际扬声器端到端时差未测。本次对照比较两种编码。修复前只有代码证据，未采集可比延迟。

在 `engine/` 复跑，并将 DQB_BASE 指向启动的桌面开发或预览服务器。通过 DQB_PLAYWRIGHT 可指定含 playwright 依赖的 package.json 路径。

```sh
DQB_BASE=http://127.0.0.1:5192/ node qa/scene-audio.mjs
DQB_BASE=http://127.0.0.1:5192/ node qa/scene-audio.mjs --aac
```

完整事件与帧轨迹默认写入 `/tmp/dqb-scene-audio/scene-opus.json`、`/tmp/dqb-scene-audio/scene-aac.json`，可用 DQB_QA_OUT 指定输出目录。21:01 的 Vite 日志在每轮进入冒险时另有一次菜单音 se_345 跨编码重试警告。可能与切页中断有关，尚未证明。上述跳落、步声、音乐在两组均实际启动，未将切页确认音计入成功项。后续复跑在 JSON 的 audioWarnings 字段单独记录此类警告。

### 4188 生产预览复查

最终构建 `index-CdDNqquF.js` 在标题页解锁时预载确认音、光标音，页面销毁时终止已失效的编码回退。Opus 和 AAC 两份日志的 audioWarnings、errors 均为空。两轮走跑脚步相对动画触地晚 0.7–0.8 ms，起跳与落地相对物理事件晚 0.9–1.5 ms。菜单确认音有单测覆盖缓存复用，浏览器只验证切页无警告，未测离开页面前可听到多少。详见 [实测数据](qa/w19-desktop.json)。
