# Subagent K · 右侧极致 3 键拇指人机工学 + 柔边隐融质感 + 双态判定严格修正（2026-12-14 终版 #2）

- 任务 / 范围：①挥击主键改「物理右下角缩进」定位，跳跃置于挥击正上方（~275–290° 屏幕角）、动态 放置/使用 置于左上方（~215–230°），副键 clamp(44px,10.5vmin,56px)；②去街机化柔边隐融质感（常态 0.40–0.60 半透明底 + 羽化微边 + 按下温柔提亮，顶角图标同质感）；③双态判定严格修正（放置优先，纯武器/工具/空槽置灰）+ 单测；④3 球与底部热键栏零重叠半径约束与三档坐标表交 J/主会话。
- 工作目录：`/Users/audrey/项目/dqb-port`（工作区副本，未 commit/push）。
- 输入：`AGENTS.md`、`~/.zcode/skills/console-to-touch-ux/SKILL.md` §Principle 3/6（v1.2 验收口径）、`logs/active/20261214-053434-v15.md`、`logs/agents/20261214-touch-3ball.md`（G 的 3 球现状与 GOP 证据表）、`pipeline/out/data/gop/ItemAsset.json`/`ItemUseAsset.json`（全量 1074/969 行复扫）、`engine/public/assets/real/tables/items.json`（runtime 表）、`artifacts/screenshots/v1.5-touch/real-place.png`（用户点名截图）、`engine/src/ui/console-skin.css`（只读采色）。
- 环境：macOS darwin 27.2.0 arm64；vitest 5.1.2（fake DOM）；Node v26.12.1（`--experimental-strip-types` 算坐标表）。
- 独占写域（只改了这些）：`engine/src/ui/touch-layout.ts`、`engine/src/core/input/touch-controls.ts`、`engine/tests/touch-layout.test.ts`、`engine/tests/touch-capsules.test.ts`、本日志。`touch-editor.ts`/`hints.ts` 复查后**无需改动**（editor 走 presetLayout 自动继承新锚点；hints 动态文案已通、三态守卫完好）。未碰 `main.ts`/`play.ts`/`styles.css`/`hud.ts`/`layout-hud.ts`/`qa/**`/`dist/**`。

## 1. 三球最终布局表（拇指黄金落位，终版 #2）

| id（dataset.ball） | 屏幕角度区间（0°=右，顺时针 y 向下） | 数学角 θ（代码口径，CCW y 向上） | 采用值 | 主键锚点公式 | 视觉 clamp（scale=1 原文） | 占位直径 |
|---|---|---|---|---|---|---|
| `swing` 挥击 | 原点本身 | — | 右下物理缩进 | `centre = (W − clamp(26px,5vw,44px) − size/2, H − clamp(22px,6vh,38px) − size/2)`，`size = ballVisualSizePx('swing', scale, vmin)` | `clamp(58px, 14vmin, 72px)` | 94 px |
| `jump` 跳跃 | **275°–290°（接近正上方偏右）** | 70°–85° | **77.5°**（区间中点） | `swingCentre + r·(cosθ, −sinθ)`，`r = fanRadiusPx`（expandFanRadius 保护） | `clamp(44px, 10.5vmin, 56px)` | 50 px |
| `place` 放置/使用 | **215°–230°（左上方）** | 130°–145° | **137.5°**（区间中点） | 同上 | `clamp(44px, 10.5vmin, 56px)` | 50 px |

### 角度坐标系映射说明（必读）

- **代码口径**（`touch-layout.ts` 既有约定）：数学角 θ，逆时针、y 轴向上：`cx = ax + cosθ·r`，`cy = ay − sinθ·r`。
- **用户口径**（任务书）：屏幕角 φ，`0°=右`、**顺时针**、y 向下（CSS rotate 语义，`270°=正上方`）。换算：**θ = 360° − φ**。
- 校验：φ=282.5°（jump 区间 275–290 中点）→ θ=77.5°＝正上方偏右 ✓；φ=222.5°（place 区间 215–230 中点）→ θ=137.5°＝左上方 ✓。
- 任务书括号内的换算示例（「数学角 80°–95° = 屏幕上偏右；145°–160° = 屏幕左上」）与精确换算（70–85° / 130–145°）存在 ~10° 取整偏差；**以任务书屏幕角区间为准取中点**，两个表述方向一致（jump 近正上偏右、place 左上）。
- 顶角图标（键位/全屏）：`clamp(34px, 8vmin, 42px)`，同柔边质感。
- `MIN_EDGE_GAP`(8px) / `ballRadiusPx`(94/50 占位) / `fanRadiusPx` / `expandFanRadius` / `VISUAL_CLAMP` / `ballVisualCss` 导出与语义**原样保留**（G 的 adaptive-arc 无碰边保证继续成立：jump/place 角距 60° > 30° 弦长下限）。

## 2. 三档三球中心坐标与包围盒（交 J/主会话断言；由真实函数计算）

包围盒公式：`box(id) = (cx·W ± visual/2) × (cy·H ± visual/2)`，visual=clamp 尺寸（非 94/50 占位）。
热键栏规格（J 实装）：`height: clamp(42px, 11vh, 54px); max-width: min(56vw, 460px)`，底部居中；rect = `[(W−barW)/2, (W+barW)/2] × [H−offset−barH, H−offset]`。
已导出纯函数供断言：`ballBoxes(w,h,layout)`、`bottomHotbarRect(w,h,bottomOffsetPx)`、`rectsOverlap`（`engine/src/ui/touch-layout.ts`）。

### 852×393（QA 主档）

| 球 | 中心 | 视觉尺寸 | 包围盒 | 与热键栏右缘 margin（left−right） |
|---|---|---|---|---|
| swing | (780.4, 340.4) | 58.0 | [751.4..809.4]×[311.4..369.4] | **+95.4** |
| place | (693.5, 260.8) | 44.0 | [671.5..715.5]×[238.8..282.8] | **+15.5**（最紧） |
| jump | (805.9, 225.3) | 44.0 | [783.9..827.9]×[203.3..247.3] | **+127.9** |

热键栏 rect：flush [196.0..656.0]×[349.8..393.0]；上浮 62px [196.0..656.0]×[287.8..331.0]。两形态下 3 球包围盒均零重叠（测试断言通过）。

### 915×412

| 球 | 中心 | 视觉 | 包围盒 | margin |
|---|---|---|---|---|
| swing | (842.0, 358.3) | 58.0 | [813.0..871.0]×[329.3..387.3] | +125.5 |
| place | (750.9, 274.8) | 44.0 | [728.9..772.9]×[252.8..296.8] | **+41.4** |
| jump | (868.8, 237.6) | 44.0 | [846.8..890.8]×[215.6..259.6] | +159.3 |

热键栏 flush [227.5..687.5]×[366.7..412.0]；+62 [227.5..687.5]×[304.7..350.0]。

### 1280×720

| 球 | 中心 | 视觉 | 包围盒 | margin |
|---|---|---|---|---|
| swing | (1200.0, 646.0) | 72.0 | [1164.0..1236.0]×[610.0..682.0] | +294.0 |
| place | (1102.7, 556.8) | 56.0 | [1074.7..1130.7]×[528.8..584.8] | **+204.7** |
| jump | (1228.6, 517.1) | 56.0 | [1200.6..1256.6]×[489.1..545.1] | +330.6 |

热键栏 flush [410.0..870.0]×[666.0..720.0]；+62 [410.0..870.0]×[604.0..658.0]（swing 纵向可与上浮热键栏同高但 x 分离 ≥294px，二维零重叠）。

### 零重叠边界（诚实标注）

- 水平分离是稳健保证：`place.left − hotbar.right > 0`。
- 实测边界：**视口宽 ≥786px 起全绿**（786×363 margin 0.0 / 800×380 +1.0 / 844×390 +12.5）；**740×360 margin −7.8、640×360 −24.8（超小屏会交叠）**。
- 缓解手段（不动用户角度区间）：把 place 角在允许区间内向 φ=230°（θ=130°，更贴近垂直）滑动可再挤出 ~8px；或由 J 把热键栏 max-width 在 <786px 视口下改为 `min(56vw−16px, 460px)`。**852×393 / 915×412 / 1280×720 三档均已断言零重叠**（`touch-layout.test.ts`）。

## 3. 双态判定严格修正（用户点名 bug）

### 根因（A 原数据证实）

1. **runtime 喂入语义错位**：`ItemDefinition.use`（`items.json` 的 `use` 字段）= ItemUseAsset **行号**（`ItemAsset._ItemUse`），**不是** `_Action` 值。play.ts `refreshHotbar` 喂 `action: def.use` → 土 1001 喂入 `action:301`（行号）、こんぼう 301 喂入 `action:1001`（行号）。
2. 旧 `action > 0 → 使用` 判定在该喂入下**全量 1074 项中误判 64 项**（全部纯武器 38 + 防具/素材 26）：こんぼう、全部剑/斧、ロロンドの服 等都会显示「使用」而非置灰——正是用户「绝不能因 action>0 先命中使用」红线。
3. `real-place.png`（2130×983）放大核验：place 球文字实为**「放置」**（上半被热键栏胶囊压住，易误读为「使用」）；截图内为 土 ×3。无论截图读数如何，上述行号喂入误判是**实打实存在**的 bug（用户要求的 こんぼう→disabled 样本在旧逻辑+真实喂入下不成立），已修复。

### 判定顺序表（`placeUseKindFor`，`engine/src/core/input/touch-controls.ts`）

| 顺序 | 条件（GOP 字段） | 结果 | 样本（ID 与原值） | 证据 |
|---|---|---|---|---|
| 0 | facts 为空 | **disabled(置灰)** | `null`（空槽） | A（口径） |
| 1 | `ItemUseAsset._Block > 0 \|\| _BGParts > 0` | **放置** | 土 1001：useRow301 `_Block:2,_Action:2`；花の種 703：`_BGParts:6` | A 已证实 |
| 2 | `ItemAsset._Kind === 14`（設計図/壁画） | **放置** | 設計図1-1 1521：`_Kind:14,_Action:0` | B（用户口径，文案层） |
| 3 | `ItemAsset._Category === 10`（ブロック） | **放置** | 無限・土 1934：`_Category:10` | A− 强推断 |
| 4 | `action > 0` **且** `_Kind ∈ {9,10,13}`（消耗品 kinds） | **使用** | やくそう 1：`_Action:61,_Kind:9`；聖水 9：`_Action:32,_Kind:9`；どんぐり 101：`_Action:48`；キメラのつばさ 11：3；石つぶて 20：16；木のバケツ 31：5 | A 已证实（全量扫描） |
| 5 | 其余（纯武器/防具/无动作工具/素材/贵重品） | **disabled(置灰)** | こんぼう 301：`_Kind:1,_ItemWeapon:3,useRow1001 _Action:0`；ロロンドの服 1601：`_Kind:6,_ItemArmor:16`；石材 404 | A 已证实 |

- **放置优先铁律**：土 1001 同时有 `_Block:2` 与动作行（`_Action:2`/行号 301），顺序 1 先命中 → 恒判「放置」✓。
- **kind 门（顺序 4）GOP 全量验证（1074 行 × 两种喂入形态 = 2148 判定，0 误判）**：真 `_Action>0` 的物品**恰好全部** `_Kind∈{9,10,13}`（use 类 kinds 分布 9×133/10×13/13×2）；武器 kinds{1,2,3,5}、防具 kinds{6,11}、关键道具 kind{0} 从不带动作。kind 门同时挡住行号残留（如 ウェーブカプセル 100：行号 100>0 但 `_Action:0`、kind 0 → 置灰 ✓）。

### §2.9 原数据对齐检查表（强制模板）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| `ItemUseAsset` | n/a（JSON 观察 `pipeline/out/data/gop/ItemUseAsset.json`，969 行全量复扫） | `_Action`/`_Block`/`_BGParts`/`_key`（行号） | useRow301 土：`_Action:2,_Block:2`；useRow1 やくそう：`_Action:61`；useRow9 せいすい：`_Action:32`；useRow1001：`_Action:0`（こんぼう 用） | **A 已证实**：放置目标=Block/BGParts；动作行=真 `_Action`（≠行号） | 无 |
| `ItemAsset._ItemUse`→行号语义 | n/a（`ItemAsset.json` ↔ `ItemUseAsset._key` ↔ `items.json use` 三方对表） | `_ItemUse` = 行号指针 | 1001 土 `_ItemUse:301`；301 こんぼう `_ItemUse:1001`；runtime `items.json` 1001 `use:301` | **A 已证实**：`ItemDefinition.use`=行号，不是 `_Action`（G 日志 §8「use 即 _Action」系误注） | 无 |
| `ItemAsset._Kind` 判别力 | n/a（1074 行全量分类扫描） | `_Kind` | 武器类{1,2,3,5}（こんぼう kind1 等 38 项）；防具{6,11}（63 项）；消耗品动作只出在 {9,10,13}（148 项）；放置类 {0,7,8,9,10,13,14} | **A 已证实**：kind 门 1074×2 喂入 0 误判 | 无 |
| `ItemAsset._Kind=14` 蓝图 | n/a（JSON 观察） | `_Kind` | 設計図1-1 1521（`_Action:0`）；壁画 1592–1597 | **B 推测/近似**：Kind14→放置（用户口径，文案层） | 壁画 6 项行为仍走 play.ts，文案层不动 |
| `ItemCategoryAsset._key=10` | n/a（JSON 观察） | `_Category` | 無限・土 1934（Cat10）；土 1001（Cat10） | **A− 强推断**：Cat10→放置文案 | 無限・土 port `placeOnce` 行为缺口属 play.ts 域 |
| 空槽 | n/a | `setHeldItem(null)` | null→disabled | **A 已证实**（口径） | 无 |

### 单测清单与结果（`tests/touch-capsules.test.ts`，24 用例 PASS）

- `严格「放置优先」判定（终版 #2 用户点名样本…）`：**土 1001(block:2, action:301)→放置 ✓；やくそう 1(action:61)→使用 ✓；聖水 9(action:32)→使用 ✓；こんぼう 301→disabled（action:0 与 action:1001 两形态）✓；null→disabled ✓**；ウェーブカプセル 100 行号残留→disabled ✓。
- `runtime 行号喂入不误判武器为 使用`：こんぼう/どうのつるぎ/おおきづち/ロロンドの服 行号 1001 喂入全→none ✓；消耗品行号喂入仍→使用 ✓；土 行号 301→放置 ✓。
- 原 11 样本 GOP 表、置灰不可点、提示词三态（键盘 右键/手柄 ⓁⓉ/触控零字母）用例原样通过。

## 4. 柔边隐融质感参数表（去街机化，styles.css 零改动、行内覆盖）

配色采样 `console-skin.css --dq-color-*`（只读）：navy `#22262e`、gold `#a89544`、gold-bright `#e2c76a`、text `#fdf6e3`、navy-deep `#15181e`。导出 `SOFT_SKIN`（`touch-controls.ts`）：

| 参数 | 值 | 语义 |
|---|---|---|
| `restFillAlpha` | **0.50**（0.40–0.60 带内） | 常态半透明底 `rgba(34,38,46,0.50)`（navy 柔底） |
| `pressFillAlpha` | **0.62**（≤0.70 不刺眼） | 按下温柔提亮 + `inset 0 0 12px rgba(226,199,106,0.38)` 暖光晕 |
| `edgeAlpha` | **0.28** | 1px 羽化发丝边 `1px solid rgba(168,149,68,0.28)` + 外羽化 `0 0 10px rgba(21,24,30,0.35)`、内羽化 `inset 0 0 10px rgba(168,149,68,0.16)` —— **替代旧黑/金硬环**（旧 `0 0 0 2px #7d5f2d, inset 0 0 0 2.5px #e2c47a` 已删） |
| `pressGlowAlpha` | 0.38 | 按压暖光（无闪光、无 filter 亮度跳变） |
| `disabledFillAlpha` | 0.34 | 置灰底 + `grayscale(0.7)` + 元素 opacity ≤0.45（保持柔和半透明置灰） |

- 文字：`#fdf6e3` + `0 1px 3px rgba(21,24,30,0.85)` 柔投影；按压态由 pointerdown/up/cancel/leave 状态机切换（无 `<style>` 注入、无 styles.css 改动）。
- 顶角图标（键位/全屏）同质感同参数；默认 `ball.opacity`（0.92/0.84）仍是元素级透明度，合成后底色有效透明度 ≈0.42–0.50，仍在带内。
- 静态守卫：`input-modes.test.ts` 7/7 PASS（hints 三态未动）。

## 5. 命令与结果（真值）

| 命令 | 结果 |
|---|---|
| `npm run check`（tsc --noEmit） | **exit 0，0 错误**（对名下文件零 TS 错误） |
| `npx vitest run tests/touch-layout.test.ts tests/touch-capsules.test.ts tests/world-tap.test.ts tests/input-modes.test.ts` | **exit 0，4 文件 / 68 用例 PASS**（layout 24 / capsules 24 / world-tap 13 / input-modes 7） |
| 连带回归 `tests/touch-actions|pointer|gamepad|ui-screens-data` | 4 文件 / 29 用例 PASS |
| 全量 GOP 判定复算（python 一次性核对脚本，非入库） | 1074 行 × 真 `_Action`/行号两种喂入 = **0 误判**（修复前旧规则在行号喂入下 64 误判） |
| 三档坐标表（node --experimental-strip-types 直接 import touch-layout.ts 真函数） | 见 §2，与单测断言一致 |

## 6. 失败路径（§2.2 全量尝试）

1. 本轮零构建/测试失败：`npm run check` 与四文件 vitest 均首跑通过，未触发两轮止损。
2. 工具层小失误 1 次：Edit `touch-capsules.test.ts` 时因未先 Read 被拒（工具保护），Read 后重试成功；非代码失败。
3. 坐标表计算曾按 6vh=43.2 手推 1280×720 底距，实际 `clamp(22px,6vh,38px)` 触顶 **38**；以真函数输出为准（swing y=646.0），已更正。

## 7. 偏差与未验证项（诚实标注）

1. **喂入语义残留（建议主会话补丁 K1，非阻塞）**：`placeUseKindFor` 已同时兼容「真 `_Action`」与「行号」两种喂入（kind 门兜底，GOP 全量 0 误判）；但语义上 `PlaceItemFacts.action` 名不副实。建议主会话在 `play.ts` refreshHotbar 喂入处改喂真 `_Action`（经 `ItemUseAsset` 解析）或在 `items.ts` 增加 `useAction` 字段——本域无权改这两文件。
2. **超小屏热键栏交叠边界**：<786px 视口宽时 place 球与热键栏（J 新规格）水平交叠（740×360 −7.8px）；三档 QA 尺寸全绿。缓解选项见 §2（区间内角度滑动 / J 收窄 max-width），需主会话拍板是否加断言。
3. **真机手感未测**（§7.5 日常禁 ADB）：柔边透明度观感、按压提亮强度、77.5°/137.5° 拇指落位只经单测+几何断言，未上真机。
4. **QA 脚本会红（预期，属主会话域）**：`qa/mobile-emulation.mjs`/`v15-touch.mjs` 仍断言旧 120°/60° 弧位与旧 (0.855W,0.705H) 锚点、以及旧金环样式；新布局/皮肤需 QA 更新后再跑。`data-ball` 契约（swing/place/jump）与 `.touch-btn.action.attack` 钩子保留未动。
5. **`real-place.png` 读数**：放大核验球文案为「放置」（被热键栏压半、截图内土 ×3 与用户所述 ×2 不符）；不排除用户看到的是另一构建/另一图。但行号喂入误判（64 项）独立于截图成立并已修。
6. **蓝图/無限・土 行为缺口**（G 日志 §7.4/§5 遗留）：文案层判定已按口径，play.ts 行为仍缺——属主会话域。
7. `hints.ts`/`touch-editor.ts` 复查后未改动（动态文案与三态守卫现状已满足任务要求；editor 的 preset 按钮自动继承新锚点）。

## 8. 改动文件（独占域内）

| 文件 | 要点 |
|---|---|
| `engine/src/ui/touch-layout.ts` | `FAN_ANGLES`→place 137.5°/jump 77.5°（含屏幕角↔数学角映射注释）；新增 `EdgeInsetSpec`/`PRIMARY_INSET`/`edgeInsetPx`/`primaryAnchorPx`（右下物理缩进锚点）/`BallBox`/`ballBoxes`/`Rect`/`bottomHotbarRect`/`rectsOverlap`；`presetLayout` 锚点改 `primaryAnchorPx`（弃 0.855W/0.705H）；`MIN_EDGE_GAP`/`ballRadiusPx`/`fanRadiusPx`/`expandFanRadius`/`VISUAL_CLAMP`/`ballVisualCss` 导出语义原样保留 |
| `engine/src/core/input/touch-controls.ts` | `placeUseKindFor` 严格顺序（放置优先 + `CONSUMABLE_KINDS={9,10,13}` kind 门，两种喂入形态 0 误判）；`SOFT_SKIN` + `softSkinStyle` 柔边隐融皮肤（常态 0.50/按下 0.62/发丝边 0.28，删黑金硬环）+ 按压状态机；顶角图标同质感；`PlaceItemFacts.action` 语义注释更正（行号 vs `_Action`） |
| `engine/tests/touch-layout.test.ts` | 24 用例：拇指弧位角度断言（137.5/77.5 + 屏幕区间 215–230/275–290 + jump 在挥击上方/偏右、place 左上）；物理缩进锚点三档断言；三档包围盒×热键栏（flush/上浮62px）零重叠 + 视口内断言；place 左缘>热键栏右缘 |
| `engine/tests/touch-capsules.test.ts` | 24 用例：任务书五样本（土 action:301→放置、やくそう 61→使用、聖水 32→使用、こんぼう→disabled 双形态、null→disabled）；行号喂入武器/防具/工具不误判；柔边皮肤 4 条（0.40–0.60 带、发丝边、按压提亮/复位、顶角同质感+置灰）；原 GOP/蓄力/胶囊用例全保留 |

## 9. 主会话落盘建议（本域不碰 index.ts/play.ts/items.ts）

### 补丁 K1（可选，语义归一）— `engine/src/game/play.ts` refreshHotbar 喂入真 `_Action`

```diff
-      action: def.use, kind: def.kind, category: def.category,
+      // K1: `def.use` 是 ItemUseAsset 行号（_ItemUse），不是 _Action；
+      // 经 useRow 解析真动作号喂入（touch-controls 已兼容行号形态，此为语义归一）。
+      action: useRowAction(def.use), kind: def.kind, category: def.category,
```

（`useRowAction` 需要 ItemUseAsset 表访问；若无表访问则维持现状——kind 门已保证 0 误判。）

### QA 断言更新（主会话域）

- 三档零重叠断言可直接 import `ballBoxes`/`bottomHotbarRect`/`rectsOverlap` 复用本域公式；
- 角度断言新口径：jump θ=77.5°（φ=282.5°，挥击正上方偏右）、place θ=137.5°（φ=222.5°，左上方）；锚点=右下物理缩进（非 0.855W/0.705H）。
