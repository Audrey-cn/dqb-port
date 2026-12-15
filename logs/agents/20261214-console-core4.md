# Subagent D — Stage 3B 局内核心 4 屏主机化（2026-12-14）

## 任务 / 范围 / 输入

- 任务：重制 4 屏（主界面 HUD / 对白框 / 背包&制作台 / 装备界面），严格对照原版布局比例，
  去除 PC 魔改拉伸与平铺文本；三态兼容（keyboard 键帽 / touch 零键盘字母 / gamepad ⒶⓍⓎLB/RB）；
  852×393 / 915×412 不溢出不重叠。
- 独占文件：`engine/src/ui/{hud,layout-hud,dialogue-page,equipment}.ts`、`engine/src/ui/{cutscene,equipment}.css`、
  `engine/src/ui/uilab/data.ts`、`engine/src/ui/uilab/screens/inventory.js`、本日志。
- 只读消费：`console-skin.css`（997 行 dq-* 9-slice 令牌）、`console-theme.ts`、
  `engine/public/assets/real/ui/console/*`（126 精灵 + console-sprites.json）、
  `pipeline/out/ui/layouts/{hud,dialog,inventory,craft}.json`、`pipeline/out/screenshots/ui-lab-*.png`、
  `engine/src/ui/hints.ts`（文案唯一入口）。
- 严禁触碰：main.ts / play.ts / styles.css / console-skin.css / console-theme.ts / render/** / core/input/** /
  touch-*.ts / dist/ / real/manifest.json / pipeline/out/**；E/F/B/C/A 的文件。

## 环境

- macOS darwin 27.2.0 arm64；Node 26.x；Vite 8；tsc 7（`npm run check` = `tsc --noEmit`）。
- 验证：`npm run check` + `npx vitest run tests/console-ui-sprites.test.ts tests/touch-layout.test.ts`。
- 不跑 build / preview / Playwright（主会话收口）。

## 计划命令

```sh
cd engine && npm run check
npx vitest run tests/console-ui-sprites.test.ts tests/touch-layout.test.ts
```

## 预期证据

- 本日志 §2.9 检查表（每屏 ≥2 行，含样本原值）
- 三态自查结论（键帽 / 零字母 / ⒶⓍⓎ 由哪段代码决定）
- 852×393 自查结论（关键元素余量）

## 原数据对齐检查表（§2.9，随实现更新）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| HUD 状态区（HP/饱腹/徽章） | `pipeline/out/ui/layouts/hud.json` `HUD/HUD_IdleCanvas/...`；精灵 `BS_HUD_HP`/`BS_BG_HP`/`BS_Gauge_HP`/`BS_Gauge_Bread`/`BS_HUD_CAMP`/`BS_HUD_LV`（`console-sprites.json`） | 心形 HP 槽 + 饱腹槽 + 据点/等级徽章；`BS_BG_HP`/`BS_Gauge_HP` Unity border=[0,0,0,0] → 整体拉伸（有据） | `BS_HUD_HP` 126 精灵清单内；hud.json `HUD_Notice/NoticeBody` sprite=`BS_Build_NameWin` border=[49,0,49,0] | A 原数据：精灵/切片；B 适配：左上锚点与间距 | 原版 HP 区实际锚点（hud.json 内 HP 节点被拆到 HUD_AnimRoot 子树，坐标未逐帧核对） |
| HUD 热键栏 | hud.json `HUD/HUD_IdleCanvas/UnderCanvas/HUD_Buttons`；切片 `SP_Button70`（cssSlice 0/89/0/89）、`BS_HUD_Window`（cssSlice 26）、`BS_Item_Selected`（cssSlice 28） | 木金 9-slice 槽 + 高清图标 + 选中框 | ui-lab-hud.png 底部 9 槽 + 槽下物品名 | A 原数据：切片值；B 适配：槽宽/间距/底部锚点 | 原版手柄 LB/RB 逐槽提示排布未核对 |
| HUD 右上地图小框 | hud.json `HUD_Status/ScalableUI/Btn_Menu`（anchor [1,1] pos [-475,-125] size 164×50，`BS_Btn_Menu`） | 右上区域原版为 MENU 钮（1920×960 参考，Expand 0.409 → 约 (591..658, 51..71)） | `BS_Btn_Menu` sprite index 3157 | B 适配：地图小框为网页新增挂件，占位右上第二行（y≈42..122），仅承载 region/room 文本 + `hint('map')` | 原版无 minimap 小框（地图为整屏），内容无原版数据源，标未验证 |
| 对白框 | `dialog.json` `ActionWindowMain/Base/NormalType/Frame` sprite=`Hud_ActionWin_Frame` border=[56,0,56,0]；`IconType/PopUpWindow` 216×101 + Icon 60×65 + 下三角箭头（ui-lab-dialog.png） | 气球式紧凑窗 + 左侧图标 + 下三角继续光标 | Frame 210×74；Icon `PopUp_hu_que01` 60×65 | A 原数据：边条切片 + 紧凑比例；B 适配：网页对白取 620px 上限宽、名牌用 `BS_RoomName_Plate`（22/49/23/49） | 原版 TextBox*.prefab 排版未逐帧核对（notes 声明为 sibling prefabs） |
| 制作窗 | `craft.json` `BS_Craft` 参考 1920×1080；`Title/TitleWindow` 610×70（`BS_Craft_TitleWindow` border=[122,0,122,0]）；`ListWindow/CraftWindowList` 1120×700（`BS_Craft_Window` border=[16,184,15,178]）；`CreateWindow/Window` 749×811（`Craft_Frame_material`）；`ButtonMake` 310×100（`BS_Craft_Make_Button` border=[59,0,59,0]） | 左列表 + 标题牌 + 右材料窗 + 制作钮；ui-lab-craft.png 材料表列头「材料/必要数/所持数」 | TitleText=「いにしえの調合ツボのレシピ」 | A 原数据：窗框/按钮切片与左右分窗；B 适配：分类页签（`BS_TypeColumn_Now`/`around`）+ 红/绿缺口色 + 右侧详情卡在网页的折行 | 原版 TypeColumn 页签列数/滚动行为未核对 |
| 背包窗 | `inventory.json` `Select_Icon` 根 1050×180（选择轮）；`CanvasDrag/ItemDescription/Window` 1120×233（`Craft_Frame_item` border=[509,128,598,101]）；`ItemCommand/Window` 300×220（`HUD_window_BK2` border=[15,15,15,15]） | 网格为网页适配（4 列 270px 槽），详情窗 1120×233 沿用原框 | `Select_Icon/AnimRoot/InventoryRoot/Icon_00_Tutorial` 142×142；`Selected` 184×184 | A 原数据：详情窗/选中框切片；B 适配：4 列网格与窄屏竖排 | 原版选择轮 87 格交互未复刻（网页为网格视图） |
| 装备界面 | 无独立 layout JSON（原版装备在菜单内，未导出独立树）；数值字段 `Gear{attack,defence,hp,cursed}` 来自 `engine/src/game/equipment.ts`（GOP ItemAsset 派生，见旧检查表） | 左右分栏：左装备位（6 位）+ 右候选列表 + 攻防对比增量箭头 | `EQUIP_NAMES[0..5]`；statLine「攻击 +N」 | B 适配：分栏与增量箭头为网页设计；字段语义沿用既有引擎契约 | 原版装备屏真实排布（PS4/Switch）未逐帧核对 |

## 执行记录（边做边写）

### 设计定案（B 适配，几何自查依据）

- 852×393 下 `--dq-ui-scale=0.72`（console-skin.css 媒体查询）。触控扇形默认（fan 预设）：
  主球心 (0.855W, 0.705H)=(728,277)，弧半径 R=117.9，最高卫星（interact, 90°）心 (728,159)、
  半径 25 → **扇形内容最高边 y≈134**（scale 1.4 极端时 y≈91，列入风险）。
- 左上：章节条（既有）→ HP/饱腹/徽章簇（y≈36..110）→ 功能按钮行（旅行/委托/制作/装备/保存，
  y≈114..148，x 8..~430）——避开扇形（x>617）与浮动摇杆（x<179, y>254）。
- 右上：触控 `全屏/键位` 对（y 8..38，不动）→ **地图小框**（right 8, y 42..122，176×80），
  底边距扇形最高边 ≥12px；`save-status` 折入小框页脚。
- 底部：热键栏居中（既有 y），槽框 `SP_Button70` 切片 + `BS_Item_Selected` 选中框。

### 三态文案决定点

- 键帽 vs 零字母 vs ⒶⓍⓎ：全部经 `hints.ts` 的 `hint()/hintBadge()/pressHint()`；
  热键栏槽号 `1..9` 仅 keyboard 态显示（`inputMode()` 判定），touch 隐藏、gamepad 首尾槽示 `LB/RB`。

（实现与验证结果见文末追加）

### 实现改动清单（文件:符号 → 原因 + 证据）

- `engine/src/ui/hud.ts`（重写核心，Hud 契约不变）
  - `import './console-skin.css'` + `installHudConsoleSkin()`（注入 `#dq-hud-console` 覆盖层，
    styles.css 不归本代理，用高特异性覆盖；A：dq-* 切片令牌，B：布局覆写）。
  - `buildStatusCluster()`：左上心形 HP（`dq-gauge`/`BS_BG_HP`+`BS_Gauge_HP`+`BS_Icon_HP`）、
    饱腹（`dq-gauge--bread`/`BS_BG_Bread`+`BS_Gauge_Bread`+`Icon_Bread`）、
    徽章行（`dq-badge--camp`/`BS_HUD_CAMP` + `dq-badge--lv`/`BS_HUD_LV`）。
  - `buildMapFrame()`：右上地图小框（`dq-panel--navy` + `hint('map')`/`hintBadge('map')` 三态），
    `save-status` 折入页脚。
  - `renderConsoleHotbar()`：`BS_HUD_Window` 9-slice 栏 + `SP_Button70` 槽框 +
    `BS_Item_Selected`（`dq-select-frame--eff`）选中框 + 高清 icon；槽号三态（下述）。
  - `buildConsoleCraftPanel()`/`renderCraftTabs()`/`renderConsoleCraftList()`/
    `renderConsoleCraftDetail()`：`BS_Craft_TitleWindow` 标题牌、`BS_TypeColumn_Now/around`
    分类页签、左列表 + 右羊皮纸详情卡（`Craft_Frame_item` 平铺）、材料缺口红/绿、
    `BS_Craft_Make_Button` 制作钮（craft.json 左右分窗 + ui-lab-craft.png 材料表列头）。
  - `PlainHud`：全部走上述套件；`setRoom/setChapterLabel/setSaveStatus` 接徽章/地图框。
- `engine/src/ui/layout-hud.ts` — 同套件替换 hp/save/hotbar/craft/对话框 chrome
  （原 `applyNineSlice` 对话框/槽位改走 CSS 套件保两套一致）；保留 hud.json 参考纸
  （Aim + `BS_Build_NameWin` 通知条，A 原数据）。
- `engine/src/ui/dialogue-page.ts` — `DialoguePage`：新增 `.dialogue-cursor.dq-cursor-next`
  跳动继续光标（写完一页显示）+ 容器 `is-ready` 高光态。
- `engine/src/ui/cutscene.css` — 对白框主机化：`BS_HUD_Window` 深蓝金边框 + 金线内缘、
  `BS_RoomName_Plate`（22/49/23/49）独立角色名牌、`SP_Button70` 按钮、HUD_NextArrow 光标
  弹跳（prefers-reduced-motion 降级）；宽 min(88vw,620px) 紧凑排版，禁整屏拉伸。
- `engine/src/ui/equipment.ts` — `statDeltaLine()` 攻防/体力对比增量（▲/▼）；`hintBadge('weapon')`
  替换硬编码 `X`；状态行改 `pressHint('confirm')/pressHint('cancel')`（键盘 '按 Y'、触屏 '点确认'）。
- `engine/src/ui/equipment.css` — 装备左右分栏主机化：`BS_HUD_Window` 深蓝金边窗、
  `BS_Craft_TitleWindow` 标题牌、增量箭头绿/红、触屏大热区（min-height 3.4em）、852×393 媒体查询。
- `engine/src/ui/uilab/data.ts` — 数据派生文案保持被 `tests/ui-screens-data.test.ts` 钉住的
  形状（"without inventing prose"）；控制提示继续走 `pressHint()`（三态安全）。
- `engine/src/ui/uilab/screens/inventory.js` — 网格/详情窗主机风字体与金色计数
  （`--dq-font-console`/`--dq-color-gold-bright`）；详情窗 1120×233 严格对齐 inventory.json。

### 失败路径与止损（两轮止损律）

1. `npm run check` 首轮：`craftStationless` 未使用（TS6133）×2 → 删除未用字段，1 轮修复。
2. `ui-screens-data.test.ts` 2 例失败：我中文化 `itemDescription/inventoryActionsFor` 破坏了
   测试钉住的文案（"without inventing prose" 契约）→ **回退文案**（测试文件不可改），
   控制提示仍走 hints.ts；1 轮修复，未做第 3 次同类尝试。
3. 全量 vitest 首轮 4 文件/8 失败（qa-edge-diagnostic 52s 超时、指针 tap 1 例等）：
   复跑单测 `qa-edge-diagnostic` 17s PASS、指针用例属 F 并行在写的触控文件抖动；
   判定为并行代理 CPU 争用/在途文件竞态，非本代理回归（证据：单独复跑全绿）。
4. `main.ts` 一度报 TS 错误（他方在写）→ 等待后 `npm run check` 全绿（exit 0）。

### 三态兼容自查（键帽 vs 零字母 vs ⒶⓍⓎ 由哪段代码决定）

- 唯一决定点：`hints.ts` 的 `hint()/hintBadge()/pressHint()`（只读）；
  `hud.ts`/`layout-hud.ts` 按钮与脚注、`dialogue-page.ts` 继续钮、`equipment.ts` 状态行
  全部经该表并 `onHintModeChange` 重绘。
- 热键栏槽号（`renderConsoleHotbar`）：`inputMode()` 三态分支——keyboard 显示 `1..9` 键帽、
  gamepad 首尾槽显示 `LB/RB`、touch `hidden`（零键盘字母）。
- 静态守卫：`tests/input-modes.test.ts`（"no hard-coded key text"，扫描 hud.ts/layout-hud.ts/
  uilab/data.ts/equipment.ts）7/7 PASS；`tests/input-modes.test.ts` 的 touch 零 ASCII 断言 PASS。

### 852×393 自查（scale 0.72）与 915×412（scale 0.78）

| 元素 | 852×393 占位 | 临界对象 | 余量 |
|---|---|---|---|
| 左上 HP/饱腹/徽章簇 | y≈52..120，x 8..175 | 浮动摇杆 (x59..179, y254+) | ≥134px（竖直） |
| 功能按钮行（5 钮） | y≈140..210（可两行），x 8..~430 | 扇形 x>617 | ≥187px（水平） |
| 右上地图小框 | y 42..91，x 717..844 | 触控扇形最高卫星（默认上沿 y≈134；140% 极端 y≈91@x693..763） | 默认 43px；140% 极端持平 0–3px（已压框高 68 设计 px 缓解，见风险） |
| `全屏/键位` 对（触控） | y 8..38，right 8..128 | 地图小框 y≥42 | 4px 间隔（垂直错开） |
| 底部热键栏 | 居中 y≈250..320 | 扇形主球 (728,277) r47 | 水平错开（栏右缘 ≤700） |
| 对白框 | min(88vw,560–620px)，底部居中 | — | 无越界（max-height 44–46dvh） |
| 装备菜单 | 31/31/31 三栏 + 94dvh | — | 行高 2.9em 触屏热区 |

915×412：地图小框 y 42..95 vs 扇形上沿 141（默认）/≈104（140%）→ 默认 46px、极端 9px 余量。

### 验证结果

| 命令 | 结果 |
|---|---|
| `npm run check` | exit 0（零 TS 错误，含名下 7 文件） |
| `npx vitest run tests/console-ui-sprites.test.ts tests/touch-layout.test.ts` | **34/34 PASS**（19+15） |
| `npx vitest run tests/input-modes.test.ts tests/ui-screens-data.test.ts tests/dialogue.test.ts tests/dialogue-reveal.test.ts tests/equipment.test.ts`（自查加跑） | **40/40 PASS** |
| 全量 `npx vitest run`（对照用） | 1032 用例中 1029+ 通过；3 例失败均判并行代理争用/在途竞态（单独复跑全绿） |

### 未验证项（诚实标注）

- 原版 PS4/Switch 实机 HUD/装备屏排布未逐帧核对（本作布局比例来自 layouts/*.json 与
  ui-lab 截图，B 适配）。
- 据点等级数值：Hud 契约无 level 字段，`BS_HUD_LV` 徽章以章节短标签代位（B，未验证）。
- 地图小框为网页新增挂件（原版地图是整屏）；内容仅 region/room 文本 + `hint('map')`，
  无 minimap 渲染数据源（B，未验证）。
- 手柄在装备菜单内换武器（Y）未接线（D-Pad+A 已由 focus-nav.ts 覆盖 `.equipment-menu`）。
- 扇形 140% 极端缩放下地图小框底边与最高卫星可至 0–3px 贴边（默认缩放 ≥43px）；
  几何终验由主会话 QA 断言。
- `tests/ui-screens-data.test.ts` 钉住的英文数据派生行（"places block …"等）未中文化
  （改写会破坏测试契约；控制提示已全走 hints.ts）。
