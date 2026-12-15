# W19 桌面 Web 复测

2026-12-12，[本机标题页](http://127.0.0.1:4188/)，构建 `index-CdDNqquF.js`。有旧页面时先保存、刷新，在标题选择「开启声音」。原存档可继续。「新的冒险」会另建存档。[键鼠操作和启动](README-WAVE18-WEB.md#试玩) · [本轮测量](qa/w19-desktop.json) · [验收范围](ACCEPTANCE.md)

## 先听声音

旧版的检测只验证文件可解码且有声音。本地 FFmpeg 9 对这批 HCA 3.0 流输出了失真的 PCM，噪声随之写进两套网页音频。直接试听旧文件和旧实录均能重现。现在用 [vgmstream 的 clHCA](https://github.com/vgmstream/vgmstream/tree/master/src/coding/libs) 逐帧解码，去除首尾编码填充，从同一份 PCM 独立生成 Opus 和 AAC。原始包只读。同步脚本已停用旧音频子集，资产检查核对 1,404 个文件的长度和 SHA-256 前 16 位。

对照 60 条乐曲和 7 条音效各自开头最多 8 秒，统一为 12 kHz 单声道。以去填充后的 clHCA PCM 为参照，归一化内积中位数由旧 Opus 的 −0.08647 变为 0.99780，AAC 为 0.99850。这个数值反映转码一致性，听感另用标题、野外、洞穴和带声录像抽检。并未听遍全曲库。

[配乐调度和脚步](README-WAVE19-SCENE-AUDIO.md)记录了剧情、昼夜、据点、防卫及脚步材质的原始数据。最终预览分别用两种编码实测标题 → 王座 → 墓室 → 出洞 → 据点，启动文件编号 0、6、18、3、22。两轮各走跑 6 步、起跳和落地各 3 次。音源启动相对脚触地动画帧晚 0.7–0.8 ms，相对物理跳落事件晚 0.9–1.5 ms。未测外放延迟。测试中跳过对话和教学，借助旅行菜单换图。共用配乐的地图仍会用同一首曲子。全章剧情切换和所有交互音效仍待逐项验收。

## 洞穴

- [草和工作台](README-WAVE19-PARTS.md)按物件碰撞表与旋转后的占格处理。WebGPU 和 WebGL2 实测穿过三丛草脚底始终 Y=5，草可以采集并保存。粗制工作台两个对角均为 Y=5.75。跨场景扫描中 31 个同类工作台的冲突从 13 降至 0。其他多格物件仍有 36 条潜在冲突待核对。
- [上层岩壁](README-WAVE19-BLOCKS.md)修正四角环境光遮蔽取样，调亮三种岩石的暗部。亮度增益是本地对照调校值。原始贴图、方块和灯的位置不变。

## 帧间隔

Edge 159 无头模式，Metal WebGPU。重复静态物件按 16×16 区域实例化，动态、半透明和光源物件保留独立绘制。采集删除会交换末尾实例并更新索引。普通游戏跳过隐藏的调试面板刷新，HUD 仅在文字变化时更新。

同一洞穴预热后用键盘移动、跑跳和转向，每档约 7.6 秒。横屏视口 1440×900，像素倍率 1、2。每帧平均绘制调用分别从 37.27、37.28 降至 24.98、24.97。前后都是 60.00 帧，最终两档 rAF 间隔 P99 均为 16.8 ms，实际回调间隔 P99 均为 17.6 ms，均未发现超过 25 ms 的间隔。另在暂停模拟后绕视角来回转动，单帧提交到 WebGPU 队列完成各测 180 次，P95 为 2.2 和 3.4 ms。后者不包括游戏逻辑和合成显示，不能换算为屏幕帧率。未复现用户所说的偶发卡顿，换图、首次加载、密集据点和高刷仍需长测。

## 本地验证

资源与浏览器脚本仅限本机。在 `engine/` 按 [交接 §3](../HANDOFF.md) 先跑五项检查。使用包含 Playwright 的 package.json 路径设置 DQB_PLAYWRIGHT。下列脚本用临时浏览器配置。性能测试须单独运行。

```sh
export DQB_BASE=http://127.0.0.1:4188/
export DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json
node qa/scene-audio.mjs
node qa/scene-audio.mjs --aac
node qa/cave-parts.mjs
DQB_WEBGL=1 DQB_QA_OUT=/tmp/dqb-cave-gl node qa/cave-parts.mjs
node qa/rock-light.mjs
node qa/rock-light.mjs --webgl
node qa/desktop-frames.mjs
node qa/gpu-headroom.mjs
node qa/cold-desktop.mjs
```

本次冷启动进入第一章，在解锁音乐之前加载 5.95 MiB、111 个请求。普通游戏、声音通路、辅助寝室、草与工作台的记录来自加菜单确认音预加载前的 W19 构建 `index-CUeQs8WL.js`。五场景音乐、跳落时差、帧间隔和冷启动均以最终构建复测。

### 仅在需要重建原音频时

仓库根目录的 `.tools/dqb-hca/` 保留 clhca.c、clhca.h、clhca_data.h。换机器时从上述 vgmstream 目录取得三个文件，按 [extract_audio.py](../pipeline/av/extract_audio.py) 中的 SOURCE_HASHES 校验。需本机原始包、cc 和已配置的 .venv。常规构建无需联网或重新提取。旧版 build_aac_fallback.py 会保留双编码，使用 --force 时转入 PCM 重建。

```sh
.venv/bin/python -I pipeline/av/extract_audio.py --limit 2
.venv/bin/python -I pipeline/av/extract_audio.py
(cd engine && node scripts/sync-real-assets.mjs && npm run build && node scripts/verify-wave8-assets.mjs)
.venv/bin/python -I pipeline/av/check_audio_fidelity.py --out /tmp/dqb-waveforms.json
```
