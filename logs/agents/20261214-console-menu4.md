# 20261214 · Subagent E · Stage 3B 菜单与导航 4 屏主机化

## 任务 / 范围 / 输入

- 任务：Stage 3B 重制 4 屏（标题&存档选单 / 大地图&昼夜罗盘 / 委托&蓝图 / 旅行设置&致谢），
  三态兼容（keyboard 键帽 / touch 零字母 / gamepad ⒶⓍⓎ+D-Pad）、触控直点、852×393 不溢出。
- 输入：`pipeline/out/ui/layouts/{main_menu,map_time,craft}.json`、
  `engine/public/assets/real/ui/console/console-sprites.json`（126 精灵 + Unity border/cssSlice）、
  `engine/src/ui/console-skin.css` + `console-theme.ts`（只读消费）、`engine/src/ui/hints.ts`（只读）。
- 工作目录：`/Users/audrey/项目/dqb-port`（工作区，未 commit/push）。

## 文件独占（只写清单内文件）

- `engine/src/ui/title.ts`、`engine/src/ui/screens.ts`
- `engine/src/ui/field-map.ts`、`engine/src/ui/field-map.css`
- `engine/src/ui/uilab/screens/map-time.js`
- `engine/src/ui/quest-list.ts`、`engine/src/ui/quest-blueprint.ts`
- `engine/src/ui/journey.ts`、`engine/src/ui/credits.ts`
- 本日志 `logs/agents/20261214-console-menu4.md`

未触碰：`main.ts`、`play.ts`、`styles.css`、`console-skin.css`、`console-theme.ts`、`hud.ts`、
`layout-hud.ts`、`dialogue-page.ts`、`equipment.ts`、`touch-*.ts`、`render/**`、`core/input/**`、
`dist/`、`public/assets/real/manifest.json`、`pipeline/out/`、`logs/STATUS.md`（共享文件，主会话收口）。

## 命令与结果

| 命令 | 结果 |
|---|---|
| `npm run check` | exit 0，零 TS 错误（首过） |
| `npx vitest run tests/console-ui-sprites.test.ts` | 19/19 PASS |
| `npx vitest run tests/input-modes.test.ts tests/credits.test.ts tests/quests-chapter.test.ts tests/ui-screens-data.test.ts` | 31/31 PASS（回归抽查） |
| `npx vitest run tests/console-ui-sprites.test.ts tests/input-modes.test.ts`（终验） | 26/26 PASS |

失败路径：本轮无失败路径（两轮止损未触发）。未跑 `npm run build` / Playwright / 预览（按任务约束，主会话收口）。

## 改动文件 / 行为

| 文件 | 改动 | 证据 |
|---|---|---|
| `title.ts` | 金边按钮组（`dq-title-btn`）+ 冒险存档卡片（章节徽章/天数/据点/委托数/时间戳/继续 chip）；三态键帽条 `pressHint(confirm/cancel/menu)`；保留 showTitle 契约、reveal 逻辑、方向键导航 | A：SP_Button70/BS_Craft_TitleWindow/BS_HUD_Star 切片、main_menu.json；B：卡片栅版 |
| `screens.ts` | 关闭钮 `hint('cancel')` 三态重绘；`装备 G` 硬编码改 `hint('equip')`；map-time 布局缺失不再拒开（回退表盘版 + warn toast）；overlay 类名 `dq-screens-veil` | A：hints.ts 文案表；B：兜底策略 |
| `field-map.ts` | 关闭钮 `hint('cancel')`（原 `关闭　M`）；footer 图例结构化（当前位置/据点/已到达/未到达/委托 色块）；hintOff 随 close 回收 | A：hints.ts；B：图例配色 |
| `field-map.css` | 卷轴羊皮纸边框（BC_BGFrame 9-slice 101/598/128/509）+ 图例 + ≥44px 触控目标 + max-height≤500px 紧凑断点 | A：console-sprites.json cssSlice；B：断点 |
| `map-time.js` | 昼夜太阳月亮表盘（日/月按 24 小时刻度绕盘）；读数栏羊皮纸/深蓝面板；layout=null 回退（不拒开） | A：map_time.json `Daytime_Sun/Nighttime_Moon` 走 `DayTimeBar/NightTimeBar` 弧线（rideArc 保留）；B：表盘圆环 |
| `quest-list.ts` | 委托羊皮纸卡片（`dq-panel--parchment`）+ 盖章完成态（`dq-quest-stamp` + BS_HUD_check）+ 状态牌；操作钮 `dq-btn-console` + `hintBadge('confirm')` | A：BS_HUD_check、Craft_Frame_item；B：印章旋转 |
| `quest-blueprint.ts` | 层切换 `dq-tab` 标签页；材料进度条 `dq-gauge`（现有/需要，role=progressbar）；确认钮 `按图施工 + hint('confirm')`、关闭 `hint('cancel')` | A：craft.json ListWindow/CreateWindow/Materials、BS_TypeColumn_Now/Around；B：百分比 |
| `journey.ts` | 旅行/系统设置面板（`dq-panel--navy`）：快捷操作网格 + 系统设置区（画质低/中/高、手柄震动开/关、自定义触控键位、保存进度、返回标题选择章节）+ 可搜索目的地；API 契约不变 | A：dqb.input.rumble 键（gamepad.ts）、SP_Button70；B：分区/三档画质 |
| `credits.ts` | credits-overlay 金边标题牌（.dq-credits-plate）+ 羊皮纸滚动色调 + 三态跳过钮（`hintBadge('skip')`）；cinematic/choice 同步金边；CreditsScroll 模型/行高取证不动 | A：EndCreditsStaffListAssetEN 行高/字号（沿用）；B：标题牌排版 |

## 原数据对齐检查表（§2.9）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| `layouts/main_menu.json` | n/a（bundle `cc0fabb3`，root BS_HUDMainMenu，pathId 2859263856262844594） | 1920×1080 CanvasScaler、MainMenuTopController 枢纽、BS_ChapterTitle 章节牌 | `referenceResolution:[1920.0,1080.0]`、`sortingOrder:205` | 已证实入口结构（A）；卡片排版为 B | 原版存档卡片节点未逐个核对（B） |
| `console-sprites.json` | `engine/public/assets/real/ui/console/console-sprites.json` | Unity border [l,b,r,t] → cssSlice [t,r,b,l] | `BC_BGFrame` cssSlice 101/598/128/509（--dq-slice-parchment-*）；`SP_Button70` 89；`BS_Craft_TitleWindow` 122 | 已证实（A），field-map.css/卡片边框直取 | 无 |
| `layouts/map_time.json` | n/a（root HUDMapTime，pathId -2807003222335604051） | HUDMapTime/Base 350×300 右上锚定；Time/Daytime_Sun、Nighttime_Moon、DayTimeBar/Daytime_Line | `Base.sizeDelta:[350.0,300.0]`、`anchorMin:[1.0,1.0]`、`anchoredPosition:[0.0,-4.0]` | 已证实（A）；表盘 24h 圆环为 B | 原版太阳/月亮精灵逐帧角度未核对 |
| `map-time.js` rideArc | `HUDMapTime/Base/Time/...`（hidePaths 命名同源） | dayFrac=(hour-6)/12、nightFrac=((hour+6)%24)/12 | 例：12:00 → dayFrac=0.5（日弧顶）；00:00 → nightFrac=0.5 | A 语义沿用（原实现即取证）；表盘同语义 B | 原版 TimeStop/Beacons 显隐规则未核对 |
| `layouts/craft.json` | n/a（root BS_Craft，pathId -8769746995393946547） | Title/ListWindow/CreateWindow/Materials 分层，800×600 子画布 | `CreateWindow/Materials sortingOrder:215`、`BS_Craft` 1920×1080 | 已证实（A）：层标签页/材料分区结构 | 原版材料进度条样式未核对（B） |
| `SaveData`（game/save.ts） | `engine/src/game/save.ts:77-115` | `time:{day,fraction}`、`journey.townScore`、`quests:Record<string,QuestPhase>` | `journey.townScore:number`（最高据点分数）、`time.day` 整数 | 已证实（A）字段语义；卡片组合为 B | 据点等级换算（townLevelForScore）未接入卡片，仅显示原始分 |
| `gamepad.ts` 震动持久化 | `engine/src/core/input/gamepad.ts:29,159-166` | `RUMBLE_SETTING_KEY='dqb.input.rumble'`；'0'=静音 | `setRumbleMuted` 写 `localStorage '0'/'1'` | 已证实（A）键名/语义；journey 开关复用同键 | 实例态缓存需 `dqbGamepad` 钩子（见接线缺口） |

## 三态兼容自查

- 键帽（keyboard）：`title.ts` 键帽条 `pressHint(confirm/cancel/menu)`；`quest-list.ts` 操作钮 `hintBadge('confirm')`；`quest-blueprint.ts` 确认 `hint('confirm')`、关闭 `hint('cancel')`；`journey.ts` 关闭 `hint('cancel')`、保存 `hintBadge('save')`；`field-map.ts` 关闭 `hint('cancel')`；`screens.ts` 关闭 `hint('cancel')`、装备 `hint('equip')`；`credits.ts` 跳过 `hintBadge('skip')`。
- 零字母（touch）：以上徽章在 touch 态全部返回 `''`（hints.ts 保证 + input-modes.test 静态守卫）；我方硬编码文案全中文（'装备 G' 已消灭）；数据值（天数/坐标/16×16/种子）为数值非键帽。
- 手柄（gamepad）：`ⒶⓍⓎ` 经 hints.ts 徽章（confirm=Ⓐ、interact=Ⓧ、weapon=Ⓨ、cancel=Ⓑ、save=Menu）；D-Pad 导航由 `focus-nav.ts` 承担——我的根元素保留 `.title-menu` / `.journey` / `.quest-panel` / `#uilab-screens` 类名以命中其 MODAL_SELECTOR。

## 触控直点自查

- 可直点：标题按钮/存档卡片、章节卡、背包格（`.lab-inv-cell`，click+Enter）、委托卡操作钮/任务钮/交谈链、蓝图层标签/确认/关闭、旅行设置全部按钮/目的地行/搜索框、地图缩放/定位/快速旅行/标记/清除/委托跳转、致谢跳过、屏幕关闭钮。
- 滑动：旅程/委托/蓝图/致谢滚动区 `touch-action: pan-y`；地图画布 `touch-action:none` + pointer capture 拖动平移、轻点（<6px）选点；无任何虚拟方向键（触控态零 D-pad，手柄焦点导航仅 gamepad 态生效）。
- 触控目标：地图缩放按钮 ≥44px、设置/目的地按钮 ≥46px（@media max-height≤460px 下 ≥40px）。

## 设置面板接线缺口（主会话需补）

1. 画质：`window.dqbGraphics?.setGraphicsQuality('low'|'medium'|'high')` —— 未接线时已写 `localStorage dqb.graphics.quality` 并提示「渲染接线待完成」；**不自写渲染模块**（TODO 注释在 `journey.ts` writeQuality）。
2. 手柄震动：`window.dqbGamepad?.setRumbleMuted(bool)`（InputManager.gamepad 实例）—— 未接线时回退写 `localStorage dqb.input.rumble`（与 gamepad.ts 同键），但**运行中实例不感知**，需 `main.ts` 暴露 `dqbGamepad` 一行。
3. 自定义触控键位：优先 `window.dqbTouchEditor?.open()`（?qa=1 已有）；否则派发 `dq:customize-touch` 事件，需 `main.ts` 监听并转 `options.onCustomizeTouch` 一行。
4. 存档/切章：`window.dqbPlay?.saveNow('manual')`（?qa=1 已有）；未接线时按钮明示「保存入口未接线」并拒绝跳转（防丢档）。正式构建建议 `main.ts` 暴露 `dqbPlay` 或经 play.ts 控件（现有「保存并返回标题」仍为正式路径）。

## 未验证项（诚实标注）

- 原版 PS4/Switch 菜单逐帧排版、存档卡片字段排布、画质档位选项（原版未在 GOP 表定位）——B 近似。
- 昼夜表盘角度映射（6 点左/12 点顶/18 点右）为网页适配，未与原版逐帧核对。
- 852×393 / 915×412 仅 CSS 断点静态自查（≤460/≤500px 紧凑档），未跑浏览器实测（Playwright 归主会话）。
- 画质/震动开关的运行时效果未实测（钩子未接线）。
- `npm run build` 未跑（任务约束）；console-skin.css 经 title.ts `import './console-skin.css'` 进入打包链，构建产物体积影响待主会话核（audit-dist-size.mjs）。

## 下一步 / 风险

- 主会话：补 dqbGraphics/dqbGamepad/dqbPlay/dq:customize-touch 四行接线；统一跑 build + `qa/v15-final-visual.mjs` 三态截图；核 dist 体积。
- 风险：styles.css 旧 `.quest-row` 规则与新卡片并存（我的样式选择器更高优先级覆盖 float）；若 layout-ui HUD 有自定义 quest 样式需目视复核。
