# 20261214 · Subagent A · Stage 3A 原版主机 UI 资产导出 + 9-Slice 皮肤基础层

## 任务 / 范围

- 任务：从 `pipeline/out` 原版 UI 证据导出 8 大界面所需核心原版精灵（WebP）+ `console-sprites.json`（保留 Unity 9-slice border），并落 CSS/TS 皮肤基础层与单测。
- 文件独占权（只写这些）：
  - 新建 `pipeline/ui/export_console_ui.py`
  - 输出 `engine/public/assets/real/ui/console/*.webp` + `console-sprites.json`
  - 新建 `engine/src/ui/console-skin.css`、`engine/src/ui/console-theme.ts`
  - 新建 `engine/tests/console-ui-sprites.test.ts`
  - 本日志 `logs/agents/20261214-console-ui.md`
- **未触碰**：`engine/src/main.ts`、`play.ts`、`styles.css`、`engine/dist/`、`engine/public/assets/real/manifest.json`、`pipeline/out/**`（只读）、`logs/STATUS.md`（共享文件，按 AGENTS.md §3「共享文件单写者」留给主会话收口）、任何其它文件。无 git commit/push。

## 输入（只读证据）

| 输入 | 路径 | 关键事实 |
|---|---|---|
| Sprite 索引 | `pipeline/out/art/sprites/index.json` | schema `art/sprites-index/1`，6,771 sprite，699 张带 border，481 张纹理，`png_rect_missing=0`；sha256 `efca4994e94cc9f5c504d09bb3993eb7b08a6f09a33a71080ecdf980775ba7ff` |
| 坐标约定 | 同上 `coordinate_note` | `rect/border/offset/pivot` 为 Unity 值（原点左下、像素、pivot 归一）；`png_rect` 是导出 PNG 的**顶行优先**矩形（`y = height - rect.y - rect.h`）；`border = [left, bottom, right, top]` |
| UI 布局 | `pipeline/out/ui/layouts/{hud,craft,dialog,inventory,main_menu,map_time}.json` | 每节点 `sprite` 内嵌 `{index, pathId, name, textureName, rect, pngRect, border, textureSize}` |
| UI manifest | `pipeline/out/ui/manifest.json` | schema `ui/manifest/1`，6 layout + 39 atlas PNG + fonts 说明 |
| 参考图 | `pipeline/out/screenshots/ui-lab-{hud,craft,dialog}.png` | 金边圆角按钮（MENU）、物品槽金框、日文文案；确认 DQ 主机风配色 |
| 纹理 PNG | `pipeline/out/art/textures/**/*.png`（2,045 张） | 只读裁剪来源 |

### 关键数据事实（供后续复核）

1. **语言变体**：同名 sprite 在 11 种语言纹理（`BS_HUD_Menu`、`_CH/_DE/_EN/_ES/_FR/_IT/_KR/_LE/_PB/_TW`）里 **png_rect 逐张一致**（已逐条核对 56 个目标名，全部 `SAME`）。故裁剪取**无语言后缀的基准纹理**（`BS_HUD_Menu` / `BS_Craft_parts` / `BS_HUD_icon` / `HUD_Menu00` / `HUD_Craft_parts` / `BS_HUD_FontButton` / `BS_Save` / `Blueprint_Parts` 等）。
2. **同名双胞胎**：`BS_HUD_Window` 在 `BS_HUD_Menu`(502,82,54,54) 与 `BS_SYS_Win`(303,454,54,54) 各有一张（border 同为 `[26,26,26,26]`），且**两张分别被 inventory 与 main_menu 布局实际引用**，故两图导出（第二个文件名带 `-2` 后缀）。
3. **饱腹度 = Bread（面包）**：原版没有 `hung*/food*/stomach*` 命名，饱腹槽在原版命名体系里是 `*_Bread`（`BS_Gauge_Bread` / `BS_BG_Bread` / `BS_Icon_Bread` / `BS_HUD_Bread` / `BS_Bread_Percent`）。已按原名导出并如实标注。
4. **9-slice border 语义**：Unity `[l,b,r,t]`；CSS `border-image-slice` 顺序是 `[top,right,bottom,left]`。脚本**只做这一行重排**，不推断任何额外切片规则（与 `pipeline/out/ui/layouts/hud.json` 的 notes 一致：「9-slice borders are taken from the sprite index 'border' field [l,b,r,t]; no extra slicing rules are inferred」）。
5. **同名多张 sprite 索引内确实存在**（如 `UISprite` 多条），故导出脚本对**选中的 (name, textureName) 对**做唯一性断言（不唯一即 FATAL），对全表不作唯一假设。

## 原数据对齐检查表（§2.9）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| `Sprite` 索引（`art/sprites-index/1`） | n/a（AssetRipper 导出，非 IL2CPP RVA）；`pipeline/out/art/sprites/index.json#sprites[]` | `name` + `texture{png,width,height}` + `rect` + `png_rect` + `border[4]` + `path_id` | `BS_HUD_Window` path_id `3250061938038738770`，png_rect `(502,82,54,54)` border `[26,26,26,26]` tex `BS_HUD_Menu` 1024×384 | 已证实：png_rect 为顶行优先裁剪矩形；border 为 Unity 左下右上像素 | 无 |
| `Sprite.border` 9-slice | 同上 `coordinate_note` | `border=[left,bottom,right,top]` px | `BS_Craft_Window` path_id `-7978236936793137224` border `[16.0,184.0,15.0,178.0]`（38×369） | 已证实：`l+r=31 ≤ 38`、`b+t=362 ≤ 369`，合法 9-slice | 无 |
| 语言变体矩形一致性 | 同上，跨 `BS_HUD_Menu*`/`BS_Craft_parts*`/`BS_HUD_icon*` 11 语言纹理 | 同名 sprite 的 `png_rect` | `BS_Gauge_HP` 在 11 张纹理均 `(0,54,471,22)` | 已证实：逐条比对 56 名全 `SAME`，可安全取基准纹理 | 其余 6,715 个名字未逐条比对（仅比对本任务选中的名字） |
| 同名多张 sprite | 同上 `sprites[]` 按 `(name, textureName)` | `name` 非唯一 | `BS_HUD_Window` ×2：path_id `3250061938038738770` @ `BS_HUD_Menu(502,82,54,54)` / path_id `4058550204475790752` @ `BS_SYS_Win(303,454,54,54)` | 已证实：两 texture 均被 layout 引用（inventory / main_menu），两图分别导出为 `BS_HUD_Window.webp` / `BS_HUD_Window-2.webp` | 两图未逐像素比对（sha256 不同；脚本记 `avgColor` 供参考） |
| 饱腹度命名 | n/a（资源命名，无 RVA） | 原版以 `*_Bread` 命名饱腹槽 | `BS_Gauge_Bread` path_id `-3601630952347725998` png_rect `(222,29,146,16)` tex `BS_HUD_Menu` | 已证实（命名事实）：`Bread` 即饱腹度条 | 「Bread = 饱腹度」的**语义**为近似 (unverified)：仅由命名 + HUD 位置推断，未查 Ghidra/数值表 |
| 心形 HP | 同上 | `BS_Icon_HP`(47×28) + `BS_Gauge_HP`(471×22) + `BS_BG_HP`(473×22) | `BS_Icon_HP` path_id `413425664472518482` png_rect `(241,0,47,28)` | 已证实（命名 + 矩形） | HP 数值/每格语义未查（不在本任务范围） |
| 据点徽章 | 同上 | `BS_HUD_CAMP`(140×45)、`BS_Build_NameWinMark`(24×24)、`Build_NameWin`(100×46 border `[49,23,49,22]`) | `BS_HUD_CAMP` path_id `-6017425201798221539` tex `BS_HUD_icon`；`Build_NameWin` path_id `-1795206629657620343` tex `HUD_Menu00` | 已证实：命名 + layout（hud.json 内 `BS_Build_NameWin`） | 徽章在原版 HUD 的精确层级/锚点未逐帧核对 |
| 8 大界面 sprite 使用 | `pipeline/out/ui/layouts/*.json` | 节点 `sprite{index,name,textureName,pngRect,border}` | hud 35 张 / craft 50 / dialog 9 / inventory 27 / main_menu 21 / map_time 27（去重） | 已证实：本任务导出名均落在这 6 张布局的引用集或其同源纹理 | `map_time` 的 `hu_tim*` 集合未导出（属时钟面板，非本任务 11 类） |
| 导出 WebP 尺寸 | n/a（派生产物） | `width/height` = 裁剪矩形 `png_rect.w/h` | `BS_HUD_Window.webp` 54×54 | 已证实：脚本按 `png_rect` 裁剪，尺寸与原矩形一致（单测用 WebP 头部独立复核） | 无 |
| 9-slice 合法性 | n/a（派生校验） | `border[i] ≥ 0` 且 `l+r ≤ w`、`b+t ≤ h` | `BS_RoomName_Plate` path_id `8756289569097518930` border `[39,0,88,0]` w=129 → 127 ≤ 129 | 已证实（单测逐条断言 126/126） | 无 |
| CSS `--dq-slice-*` ↔ JSON `cssSlice` | n/a（派生一致性） | 角块厚度 | `--dq-slice-parchment-t: 101` == `Craft_Frame_item` cssSlice[0] | 已证实（单测 17 项交叉断言） | 无 |

## 计划命令

```sh
cd /Users/audrey/项目/dqb-port
.venv/bin/python -I -B pipeline/ui/export_console_ui.py
cd engine && npm run check && npx vitest run tests/console-ui-sprites.test.ts
```

## 环境

- macOS darwin 27.2.0 arm64；`.venv/bin/python` 3.14.7 + Pillow 13.0.0（`features.check('webp')` = True）。
- Node 26.x / Vitest 5.1.2 / Vite 8；`npm run check` = `tsc --noEmit`。

## 执行记录（边做边写）

### Step 1 — 证据读取与 §2.9 登记

- 只读解析 `index.json` / 6 张 layout / `ui/manifest.json`；逐条核对 56 个目标名的 11 语言矩形一致性（全 `SAME`）。
- 参考图 `ui-lab-hud.png` 目视确认：金边圆角按钮、物品槽金框、日文 UI；与 `BS_HUD_Btn` / `BS_Item_Selected` 命名对得上。
- **未做**：AssetRipper 重跑、原件读写、任何 `pipeline/out` 写入。

### Step 2 — `pipeline/ui/export_console_ui.py`（可复现导出）

- 单文件、无 sibling import（`-I` 隔离模式下 `sys.path` 不含脚本目录）；只读 `pipeline/out/**`，只写 `engine/public/assets/real/ui/console/`。
- 选型表 126 条 `(spriteName, textureName, category, role)`，覆盖 11 类：窗口底框 25 / 金边 8 / 羊皮纸 4 / 心形 HP 8 / 饱腹度 6 / 据点徽章 14 / 按钮高亮 23 / 选中框 15 / 箭头光标 9 / 卷轴边框 6 / 分页标签 8。
- Fail-fast（§7.4）：选型不在索引、`(name, texture)` 歧义、png_rect 越界、纹理 PNG 缺失 → FATAL 退出 2，不产出半成品。
- 幂等：每次先删 `*.webp` + `console-sprites.json` 再写（实测两次运行均 127 文件 = 126 webp + 1 json，无残留）。
- WebP：`lossless=True, method=6, exact=True`（UI 金边/平涂需无损保边）。
- `console-sprites.json` 每条保留：原图名、`pngRect`、Unity `border` + `borderOrder`、`cssSlice` + `cssSliceOrder`、导出路径/URL、导出后尺寸、bytes、sha256、`pathId`/`bundleId`、纹理来源、`avgColor`、`usedByScreens`、`sourceEvidence`（JSON 指针式证据行）。
- 另出 `manifestSnippet`（126 条 `path/bytes/sha256`），供主会话并入 `engine/public/assets/real/manifest.json`。

**首跑失败 1 次（同类失败仅 1 次，未触发两轮止损）**：全表 `(name, texture)` 唯一性断言误伤了索引里本来就重复的 `('UISprite','UISprite')`。改为「只对选中的 (name, texture) 对断言唯一」后通过。根因记为：**把全表不变量当成了选区不变量**。

### Step 3 — `engine/src/ui/console-skin.css`（9-slice 皮肤基础层）

- `:root` 令牌：63 个 `--dq-img-*` 精灵 URL + 颜色/排版/阴影/缩放令牌 + 27 个 `--dq-slice-*` 角块厚度（值 = `cssSlice`）。
- 9-slice 基元：`.dq-slice-window` / `-window-alias` / `-window-dark` / `-craft-window` / `-action-win(-frame)` / `-select(-eff)` / `-item-selected` / `-btn` / `-btn-make` / `-title-plate` / `-tab-now|around` / `-parchment` / `-scroll-frame` / `-parchment-inner` / `-name-plate` / `-blueprint-pop` + `.dq-inset`。
- 两套经典面板：`.dq-panel--parchment`（真 32×32 `BC_BGTile` 平铺 + `Craft_Frame_item` 9-slice 边）、`.dq-panel--navy`（`BS_HUD_Window` 9-slice 深色窗 + 金色描边层 + 三层阴影）。
- 主机风件：`.dq-plate` / `.dq-plate--name` 标题牌、`.dq-badge--*` 徽章、`.dq-btn-console` 三态（常态/hover+focus-visible 金环/active+is-push）+ `.dq-btn-console__glow` 辉光层、`.dq-btn-round` / `.dq-btn-menu` / `.dq-btn-return`、`.dq-select-frame--*`、`.dq-cursor-*`、`.dq-scrollbar*`、`.dq-tab`、`.dq-elev-1|2|3|gold`。
- 响应式令牌：桌面 16:9（≥1280×640）scale 1 / 小笔记本 0.92 / 平板横屏 0.84 / **915×412 → 0.78** / **852×393 → 0.72**（含字号、间距收敛）。
- 反拉伸/反平铺自查：窗框全走 `border-image`，角块用 `border-image-width` 显式钉住（= `cssSlice × --dq-ui-scale`）；边条 `border-image-repeat: stretch`；大面积只用真 32×32 平铺素材；`BS_BG_HP` 等 Unity border 为 `[0,0,0,0]` 的条状素材才走整体拉伸（与原版 Image 组件同语义）。

**中途自查修掉的两个隐蔽错（§7.4 防呆，已固化为单测断言）**：
1. `background-repeat: stretch` 不是合法 CSS 值（那是 `border-image-repeat` 的值），6 处误用 → 改为 `no-repeat` + `background-size`，或按素材性质改真平铺（`HUD_window_Line` 改 `repeat-x`）、改 9-slice（`SP_Btn70_Hamon` / `ScrollBar_Under` / `Scroll_Center_C`）。
2. `border-image-width: inherit` 语义错（`inherit` 取**父级**值，会退化成未缩放的 slice 值）→ 全部改成本规则 `border-width` 的同一 `calc` 表达式，并加断言「CSS 不得含 `border-image-width: inherit`」。

### Step 4 — `engine/src/ui/console-theme.ts`（干净 API，不接线）

- `CONSOLE_SPRITE_VARS`（`--dq-img-*` → 文件名）+ `ConsoleSpriteVarName` / `ConsoleSpriteFile` 类型。
- `consoleAssetBase()` / `normalizeAssetBase()` / `consoleSpriteUrl(file, base?)` / `consoleSpriteDir()` / `consoleSkinHref()`。
- `consoleSpriteCssVars(base?)`（`url("…")` 值表）、`consoleThemeTokens()`（含 `'A' | 'B'` 证据分级）、`consoleThemeCssText()`。
- `installConsoleTheme(options)`：注入 `<link>`（默认 href = `${assetBase}real/ui/console/console-skin.css`）+ `<style>` 覆盖 `--dq-img-*`；幂等、可 `dispose()`；无 DOM 时返回空 handle（Node 单测安全）。
- **未 import 进 `main.ts`**，无副作用。

### Step 5 — `engine/tests/console-ui-sprites.test.ts`（19 用例，全绿）

- 结构完整：schema / generatedBy / count / totalBytes / manifestSnippet 长度 / coordinateNote 契约。
- 每条含 name/role/rect/border/尺寸/导出路径/bytes/sha256/纹理来源/证据行。
- **9-slice 合法性**：4 边非负、`l+r ≤ w`、`b+t ≤ h`（126/126）。
- **导出文件真实存在且尺寸匹配**：自带无依赖 WebP 头部解析器（VP8X/VP8L/VP8），独立复核宽高，不只信 JSON。
- **反漂移断言**：CSS `--dq-img-*` ↔ TS `CONSOLE_SPRITE_VARS` 双向 1:1；每个默认 URL 指向真实导出文件；17 个 `--dq-slice-*` 值 == 对应精灵 `cssSlice`；CSS 不得含 `border-image-width: inherit` / `background-repeat: stretch`。
- TS API：base 归一化、URL 拼装、令牌证据分级、`:root` 序列化、无 DOM 安装/回收。
- 路径用 `import.meta.url` 解析，**不依赖 cwd**（已实测 `engine/` 与仓库根两处均通过）。

## 真值验证

| 命令 | 结果 |
|---|---|
| `.venv/bin/python -I -B pipeline/ui/export_console_ui.py` | exit 0；126 sprites / 0.699 MiB WebP / 127 文件（含 json） |
| 同上再跑一次（幂等） | exit 0；仍 127 文件，无残留 |
| `npm run check`（`tsc --noEmit`） | exit **0**，零 TS 错误 |
| `npx vitest run tests/console-ui-sprites.test.ts` | **19/19 PASS** |
| `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`（全量） | **114 文件 / 983 测试 PASS**（含本任务 +19） |

## 防假绿自查

- 导出脚本每次清空重写 → 无旧产物混入（`*.webp` + `console-sprites.json` 均由本轮脚本生成）。
- WebP 尺寸用独立头部解析复核，不只信 JSON。
- 无 QA 辅助、无浏览器 QA、无瞬移/注入（本任务为纯离线导出 + 单测，L0 原版对照 + L3 离线复算）。
- 原版素材仅落在 `engine/public/assets/real/ui/console/`（`.gitignore` 忽略），零入库、零分发。

## 证据路径

- 导出脚本：`pipeline/ui/export_console_ui.py`
- 精灵产物：`engine/public/assets/real/ui/console/*.webp`（126 张，0.699 MiB）
- 元数据：`engine/public/assets/real/ui/console/console-sprites.json`
- 皮肤：`engine/src/ui/console-skin.css`、`engine/src/ui/console-theme.ts`
- 单测：`engine/tests/console-ui-sprites.test.ts`
- 只读证据：`pipeline/out/art/sprites/index.json`、`pipeline/out/ui/layouts/*.json`、`pipeline/out/ui/manifest.json`、`pipeline/out/screenshots/ui-lab-*.png`

## 未验证项（诚实标注）

1. **`Bread` = 饱腹度** 为命名 + 位置推断（B 级近似）；未查 Ghidra 数值表/RVA 复核槽位语义。
2. **`map_time` 的 `hu_tim*` 时钟面板未导出**（27 张），不属于本任务 11 类；若 Stage 3 的「地图/时间」界面需要，可复用本脚本扩选型表。
3. **CSS 颜色令牌（深蓝 `#22262e`、金字 `#e2c76a` 等）为 B 网页适配**，非原版取色；只有 `--dq-slice-*` 与文件名是 A 级。面板最终观感需 Stage 3 三态截图人工目视复核。
4. **`console-skin.css` 的部署位置**：`consoleSkinHref()` 默认 `${assetBase}real/ui/console/console-skin.css`；若构建不把 CSS 复制到该位置，接线时需显式传 `skinHref`（或让 Vite 以源文件路径提供）。此项属接线约定，未在本轮跑浏览器验证。
5. **两图 `BS_HUD_Window` 未逐像素比对**（sha256 不同，`avgColor` 略异）；是否为同图重复打包未确认。
6. **未做浏览器截图复核**：本轮预算内只做离线导出 + 单测；`engine/dist/` 未构建、未跑 Playwright。

## 下一步 / 风险

- 主会话接线：把 `console-sprites.json` 的 `manifestSnippet`（126 条）并入 `engine/public/assets/real/manifest.json`；在需要处调用 `installConsoleTheme()` 或 `<link>` `console-skin.css`。
- Stage 3「8 大界面重置」应复用本皮肤类（`.dq-panel--parchment` / `.dq-panel--navy` / `.dq-slice-*` / `.dq-btn-console`），避免再造轮子。
- 风险：CSS 部署路径（未验证项 4）若与接线假设不符，会出现 404 但不影响引擎功能；建议接线时用 `installConsoleTheme({ skinHref })` 显式指定并截图验证。
