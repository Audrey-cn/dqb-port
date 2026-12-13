# W27 同档主线 #2–#9

2026-12-13 · 构建 `index-CEAflAFM.js` · 回执 `qa/w27-mainline.json`、`qa/w27-q10.json`、`artifacts/qa/w28-q10-*.json` · 前置 [W26 近战](README-WAVE26-WEB.md)

本轮把 W25/W26 的「#1 修墙交付后重载」继续往前推，使用**同一条冒险槽**、真实键鼠连续完成 #2、#3、#5、#6、#9。没有 K 跳教学、瞬移、写背包、注入任务或预置装备。视角与固定路线由脚本设置，移动、交谈、制作、放置和战斗走游戏输入。

## 同档续跑机制

`qa/repair-town.mjs` 增加 `DQB_SAVE_EXPORT`：在 #1 交付并 `page.reload()` 之后，把 `localStorage` 中所有 `dqb.*` 键导出为 JSON。`qa/w27-mainline.mjs` 读取该文件，用 Playwright `addInitScript` 注入一个全新的 Edge 配置，再走标题页「继续冒险」。存档位于 QA 命名空间，不碰用户正常槽。

```sh
cd engine
DQB_FIELD=1 DQB_FULL_ROUTE=1 DQB_SAVE_EXPORT=/tmp/dqb-w27/after-q1.json \
  DQB_QA_OUT=/tmp/dqb-w27/repair node qa/repair-town.mjs

DQB_SAVE=/tmp/dqb-w27/after-q1.json DQB_SAVE_EXPORT=/tmp/dqb-w27/after-q6.json \
  DQB_QA_OUT=/tmp/dqb-w27/full node qa/w27-mainline.mjs
```

脚本使用 `?qa=1&field=1`：`qa=1` 暴露 `dqbPlay` 等句柄用于读数；`field=1` 让 QA 模式仍加载连续地图。普通模式不需要 `field`。

## 实走结果

| 委托 | 玩家动作 | 观测 |
| --- | --- | --- |
| #2 火把 | 与匹玲交谈接取；在石工作台旁按 C 制作配方 #4 | 接取时获得粗树枝×1、蓝油×1；制作耗 1+1，得到火把×5；交付后 #3 可接 |
| #3 空房间 | 接取后进入修好的房子，选中火把，右键放在室内地面 | 房间扫描：`空房间 (row 1, score 0) · 27 cells (6×6) · door side -1 · 152×2 151×5 228×1`；#3 可交付 |
| #5 两处睡铺 | 接取后出镇采集 6 份坚韧的草（镇外 3、镇内 3），制作 2 次配方 #44，在室内放 2 张干草床铺 | 房间扫描：`铺干草的寝室 (row 5, score 100) · 247×2 228×1`；#5 交付 |
| #6 桃柿果实 | 接取后出镇向西北野外走，采集 5 个桃柿果实（part 137 → item 124），在委托面板交付 | 完成场景有 5 页对白和 1 次 TRADE；交付后背包 5→3（报酬桃柿果实×3），#6 完成，#9 可接 |
| #9 收纳箱 | 从野外走回匹玲，接取后在石工作台旁按 C 制作配方 #49 | 粗树枝 3→0，制作收纳箱×1；交付获粗树枝×2；#9 完成，#10 可接 |
| #10 工作室 | 委托面板接取 → 备料 → 平坦 8×7 空地 →「查看设计图」→「按图施工」→ 交付 | 蓝图 #34 两层；土 48、柴火 1、收纳箱 1、石工作台 1、干草门 1。自然取得石切台/树枝/草/45 土；**蓝油 1、草 2 为标注 QA 给予**。`bgpPlaced` 3→7，交付后 #10 完成、#11 可接 |

连续回执在 `qa/w27-mainline.json`，19 步：`resume`、`accepted-q2`、`crafted-q2`、`delivered-q2`、`accepted-q3`、`placed-torch`、`room-scan`、`delivered-q3`、`accepted-q5`、`gathered-straw`、`crafted-beds`、`placed-beds`、`room5-scan`、`delivered-q5`、`accepted-q6`、`gathered-berries`、`delivered-q6`、`crafted-q9`、`delivered-q9`。整条链从 `after-q1` 存档出发，一次浏览器会话跑完，无页面错误。

## 本轮发现

- **房门口的可行路线**是 W25 修墙脚本使用的那条：镇上 `(15.5,14.5) → (10.5,15.5) → (10.5,9.5) → (6.5,9.5)`；从院子外直线穿墙会失败。床铺放置必须走到 `(6.5,9.5)` 附近再瞄准室内地面。
- **火把 part 78 是光源**（`roomObject 228`，support 依赖地面）并能满足空房间；`151×5` 是 part 1 下草、`152×2` 是 part 2 立体草的房间物件，不是障碍。
- **干草床 part 97 是 1×1×2**；`dir 0`（yaw 0）向 **−z** 延伸，不是 +x。放置时瞄准地板顶面（`anchor.y`），让 hover 的法线落到锚点空格；瞄准空格中心会越过目标。
- **坚韧的草只由 part 2「立体草」掉落**（item 405）。镇内 7 处，其中 3 处被栅栏围住；出镇门后先采 3 处，再回镇采 3 处，合计 6 份。
- **桃柿果实只由 part 137 掉落**（item 124），镇长不出产；需要出镇向西北野外走一段才加载到果树区块。part 137 是 1×1×1、support 依赖地面。
- **#6 的完成是异步的**：完成场景的 after 脚本会先隐藏对白并继续跑 WAIT/命令，`turnInQuest` 只在队列结束时执行。委托面板的行可能保持 `ready`，必须读 `dqbPlay.qaChapterQuests()` 的实时 phase；只看 `.quest-row.completed` 会误判。
- **HUD 点击前必须释放鼠标锁**：采集/挥击后 `Escape` 一次，否则 canvas 会拦截 `.hud-btn`。
- **#5 的床配方用了站台近似**：配方 #44 要求石/铁工作台。镇上 **part 147 石切台存在**，但制床点在 `(1098.6,7,839.4)`，距它约 47 格，超出引擎 32 格检测半径，脚本因此勾选 HUD 的「便携制作（省略工作台）」。原「镇上无匹配站台」归因错误，验收必须标注。

## 复测

```sh
cd engine
npm run check
DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test
DQB_BASE=http://127.0.0.1:4188/ DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json \
DQB_EDGE="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
DQB_SAVE=/tmp/dqb-w27/after-q1.json DQB_QA_OUT=/tmp/dqb-w27/full \
node qa/w27-mainline.mjs
```

脚本默认 **headless**，不占用前台 Edge 窗口。只有在用户批准后才用 `DQB_FOREGROUND=1` 打开可见窗口；`DQB_KEEP_OPEN=1` 在结束时保留窗口。回执汇总前保留本轮 `qa/w27-mainline.json` 作为基线，不要用后续构建覆盖。

## 边界

- 视角、开锁/进房路线和交互站位由脚本设置；键鼠执行移动、E 交谈、C 制作、右键放置、左键采集和面板按钮。没有用 K、瞬移、改包或任务注入。
- #5 的床用站台近似；原版应使用石工作台/铁工作台。**#10 的柴火 #15、干草门 #51 在拆掉 part 147 后也走了便携制作**，同样需标注；若不允许，应把石工作台放回原位再制作。
- 自然采集路径只覆盖种子 12345 的镇内与镇外西北一小片；其他种子、其他方向的果树、昼夜与怪物干扰未测。
- #10 已完成。图纸用「按图施工」一次提交全部锚点并扣料；平地为 8×7、四朝向搜索、允许蓝图伸出镇外。备料路线：拆镇内 part 147「石切台」→ item 1347；part 221「木枝」给树枝；part 2「立体草」给坚韧的草；block 2/3 挖土 45；史莱姆 #150 掉蓝油。蓝油 1 与最后 2 草因怪物游走/栅栏遮挡改用**标注的 QA 给予**。
- **W29 更正**：站台判定已按原版改为 part footprint（RVA `CraftStationGimmick.OnCollision` 0x3d6470），mainline 默认禁用 stationless；干净 #5 重跑 5/6 草（`1125,836` 不可达），#10 自然重跑待续。蓝图居中/`CanPutGimmick` 校验尚待接入。
- 下一步：#10 资源环（土、蓝油、石、坚韧的草、树枝）与施工 → #11（营救罗隆多）→ #181（奇美拉之翼）→ #13/#14（厨房与料理）→ #7（据点 2 级）→ #36（首场防卫）→ #15（旅行门）。
- 火把和第 1 张床的放置各出现一次异步提交迟到：脚本重瞄/重点后才成功；`placed` 标志要按背包/实例变化判断，不能按一次点击的返回。
