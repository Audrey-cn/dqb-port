# Subagent F · v1.5 Stage 3F 原生手游级极简触发式触控（2026-12-14）

- 任务 / 范围：三条硬验收 —— ①右侧常驻核 6 球→4 球（移除常驻 交谈/步行），浮动摇杆模拟量；②世界实体直点 + 触发式悬浮交互胶囊；③非战斗态 100% 隐藏触控战斗层、菜单零虚拟方向键。只写独占文件域；`play.ts`/`main.ts`/`styles.css` 只交补丁不落盘。
- 工作目录：`/Users/audrey/项目/dqb-port`（工作区副本，未 commit/push）。
- 输入：`AGENTS.md`、`logs/active/20261214-053434-v15.md`（追加需求 07:50 段）、`HANDOFF.md` §5.2 键位表、`play.ts:758/1731/2994/1971`、`player.ts:161`、`styles.css:117-262,1256`（只读）、`core/input/index.ts`、`pointer.ts`（只读）。
- 环境：macOS darwin 27.2.0 arm64；Node 26.x；vitest node 环境（无 jsdom → 测试用轻量 fake DOM）。

## 改动文件（独占域内）

| 文件 | 性质 | 要点 |
|---|---|---|
| `engine/src/ui/touch-layout.ts` | 修改 | `TouchBallId`/`BALL_IDS` 收缩为 `attack/dig/place/jump`；`FAN_ANGLES` = 180/120/60（仍跨 120° 弧、3 卫星 60° 间距）；新增 `BALL_VISUAL_RATIO = 0.84`（视觉直径 = 占位直径 × 0.84，布局保证按 94/50 占位计算）；默认不透明度 攻击 0.92 / 卫星 0.84；`MIN_EDGE_GAP`/`ballRadiusPx`/`fanRadiusPx`/`expandFanRadius` 导出与语义保留（弦长 30° 下限公式保留为自定义布局保守不变量，注释已更新）。旧 6 球存档解析自动忽略多余键。 |
| `engine/src/core/input/touch-controls.ts` | 重写要点 | 只建 4 球；`stickMagnitude: number`（0..1）+ 纯函数 `stickVector(dxPx,dyPx,radius)`（死区 0.15、满推 1、单调）；`setCombatLayerVisible(visible)`（行内 `display:none` 覆盖 `.touch-ui`，隐藏时清摇杆状态；幂等可每帧喂）；`onWorldTap` 钩子（零位移短按 → 世界轻点转发，`shouldTreatAsTap` 判定）；视觉精简（球径 ×0.84、环 2→1.5px、投影变柔）；`setModeLabel` 保留为 no-op（mode 球移除，键盘 F / QA 仍可切步行/飞行）；`consumeToggle`/`consumeInteract` 保留 API 兼容。 |
| `engine/src/ui/touch-capsules.ts` | 新建 | `TouchCapsules { mount(root); update(items); destroy() }`，`TouchCapsuleItem {id,text,icon?,run}`；最多 `MAX_CAPSULES = 2` 条；纯 DOM 行内样式（不占 styles.css）；`capsuleIcon(text)` 关键词推断图标（开门→🚪 制作→🔨 交谈→💬 宝箱→📦 旅行→🌀 …）；点击执行 `run()`；`update([])` 全消失；id+text 未变不重建 DOM。 |
| `engine/src/core/input/world-tap.ts` | 新建 | `shouldTreatAsTap(dx,dy,dtMs)`（≤12px 且 ≤350ms 为轻点，非有限值拒绝）；`WorldTap { attach(el); on(cb); detach() }`（单指跟踪、多指安全、pointercancel 不触发）；`tapRayDirection(yaw,pitch,x,y,w,h,fovDeg)`（与 play.ts hover 射线同基：forward=(-sinYaw·cosP,sinP,-cosYaw·cosP)，中心点=forward）。 |
| `engine/src/ui/touch-editor.ts` | 不改 | 4 球集下 `ballElements()`/`expandFanRadius` 泛化兼容，无需改动（保留在独占域仅核对）。 |
| `engine/tests/touch-layout.test.ts` | 扩写 | **保留主会话 5 条 adaptive-arc 用例原文**（默认弧半径 117.9 / 120% 外推 / dig-place 弦长 / 角度保持 / 半径单调）；预设用例改 3 卫星引用（弧跨 120° 断言不改）；+3 用例：4 球常驻集断言、新球集 120% 全对无碰边（`expandFanRadius`）、旧 6 球存档兼容。 |
| `engine/tests/touch-capsules.test.ts` | 新建 | fake DOM（node 环境）+ 胶囊 5 用例（update([]) 全消失 / 最多 2 条 / 点击 run / 图标+文本 / capsuleIcon）+ TouchControls 4 用例（4 球无 interact/mode、stickMagnitude 单调+松手归 0、stickVector 纯函数、零位移轻点转发 vs 拖动不转发、setCombatLayerVisible 隐藏+停步+恢复）。 |
| `engine/tests/world-tap.test.ts` | 新建 | `shouldTreatAsTap` 5 用例（短按小位移 / 大位移拖动 / 长按 / 非有限值 / 边界含等号）+ `WorldTap` 4 用例（轻点回调坐标 / 拖动忽略 / 长按忽略 / 取消与 detach / 多指安全）+ `tapRayDirection` 3 用例（中心=forward / 单位长+侧向 / yaw 旋转）。 |

## 命令与结果

| 命令 | 结果 |
|---|---|
| `npm run check`（`tsc --noEmit`） | **PASS，0 错误**（含 tests/ 全量类型检查，strict + noUnusedLocals） |
| `npx vitest run tests/touch-layout.test.ts tests/touch-capsules.test.ts tests/world-tap.test.ts` | **3 文件 / 38 用例 PASS**（layout 15 / capsules 10 / world-tap 13） |
| `npx vitest run tests/touch-actions.test.ts tests/input-modes.test.ts tests/pointer.test.ts tests/gamepad.test.ts`（连带回归） | PASS（合计 7 文件 / 66 用例含我的 38） |
| `npx vitest run`（全量 117 文件） | 115 文件通过；2 文件 4 用例失败——`ui-screens-data.test.ts`（inventory 提示文案）**单独复跑 8/8 PASS**（邻居 Subagent 正在改 `src/ui/screens.ts`/`equipment.ts` 等共享文件的瞬时状态，git status 可见）；另一失败文件为邻居 `console-*` 域（按任务书「失败不算你的」）。我的 3 文件与输入链 4 文件稳定绿。 |

## 失败路径记录（§2.2 全量尝试）

1. `world-tap` 多指用例首跑失败（第二指 pointerup 清掉了第一指的 down 状态 → 轻点丢失）：按「两轮止损」第 1 轮即定位为 `onUp` 过早 `this.down = null`，改为仅匹配 `pointerId` 才结算/清除，复跑 38/38 绿；把该缺陷固化为常驻用例 `tracks only the first active pointer`。
2. 全量 `npm run test` 混跑出现 4 个失败（`ui-screens-data` 3 + 邻居 console 1）：核实为并行 Subagent 写共享 UI 文件的中间态，单独复跑 ui-screens-data 8/8 PASS；非本域回归，不修。
3. 测试环境无 jsdom/happy-dom：采用仓库既有 `vi.stubGlobal` + EventTarget fake 模式（与 `pointer.test.ts` 一致），未新增依赖。

## 主会话落盘补丁清单（本 Subagent 不动 play.ts/main.ts，逐条给 before/after）

### 补丁 A（按任务书原文要求）— `engine/src/game/play.ts:758`（`updateDoors`）摇杆幅度→速度映射

```diff
--- a/engine/src/game/play.ts
+++ b/engine/src/game/play.ts
@@ -758 @@ private updateDoors(dt:number):void {
-    const scale=(input.slowWalk ? .5 : 1) / Math.max(1,Math.hypot(input.moveX,input.moveY));
+    // v1.5 轻推慢走（用户 07:50 追加）：幅度 0–0.35 → ×0.5，0.35–1.0 线性升到 ×1.0（Z/冲刺照旧叠加）。
+    const stickMag=Math.min(1,Math.hypot(input.moveX,input.moveY));
+    const walkRate=stickMag<=.35 ? .5 : .5+.5*(stickMag-.35)/.65;
+    const scale=(input.slowWalk ? .5 : 1)*walkRate / Math.max(1,Math.hypot(input.moveX,input.moveY));
```

⚠️ **风险提示（必须由主会话拍板）**：该行实为 `updateDoors` 的门自动开启向量，不是玩家速度位点。`doorAutoOpen`（`game/door-motion.ts:104`）以 `hypot(move.x,move.z) > 0.75` 为门槛；乘 `walkRate` 后推幅 <≈0.85 时门不再自动开（当前 ≥0.75 即开）。真正「轻推=慢走」的玩家速度位点是 `engine/src/player/player.ts:161`：

### 补丁 B（推荐，真速度位点）— `engine/src/player/player.ts:161`

```diff
--- a/engine/src/player/player.ts
+++ b/engine/src/player/player.ts
@@ -161 @@ this.velocity...
-    const strength=movementRate(length*(input.slowWalk ? .5 : 1),this.config.moveInput);
+    // v1.5 轻推慢走（B 网页适配）：0–0.35 → ×0.5，0.35–1.0 线性升到 ×1.0；Z/RT 冲刺照旧叠加。
+    const walkRate=length<=.35 ? .5 : .5+.5*(length-.35)/.65;
+    const strength=walkRate*(input.slowWalk ? .5 : 1);
```

变体（保留 0x613130 `movementRate` 曲线语义时）：`movementRate(length*(input.slowWalk ? .5 : 1),this.config.moveInput)*walkRate`（轻推仅 ~3% 速，过慢）；或 `movementRate(walkRate*(input.slowWalk ? .5 : 1),…)`（0.35 档 0.175 < moveInput.min 0.22 → 0 速，不可用）。**原版语义参考**：`config.realGop.movement.walk` 注释「InputName.Walk halves the axis before the curve」——walk 是先减半轴再进曲线；补丁 B 直接给 ramp 是用户 07:50 指定的 B 级网页适配，取代曲线属放宽原版对齐，**需用户/总工确认**（§1 争议先问）。

### 补丁 C — 菜单开合 → `setCombatLayerVisible`（`play.ts` `update()` 约 1739 行，2 行）

```diff
--- a/engine/src/game/play.ts
+++ b/engine/src/game/play.ts
@@ update(dt: number): void {
     const { input, player, hud, config } = this.options;
+    // v1.5 Stage 3F：非战斗态 100% 隐藏触控层；键位编辑器打开时保持可见（要拖球）。
+    input.touch.setCombatLayerVisible(!this.menuOpen || (this.options.touchEditorOpen?.() ?? false));
```

（`setCombatLayerVisible` 内部幂等，每帧调用无开销；equipment/field-map/title/quest-blueprint/settings 全部被 `menuOpen` 聚合覆盖（play.ts:1731），styles.css:1256 的漏网场景由此补上。）

### 补丁 D — `play.ts` 世界直点接线 + `interactPrompt()` 喂胶囊（核心 15 行 + imports/字段 4 行）

```diff
--- a/engine/src/game/play.ts
+++ b/engine/src/game/play.ts
@@ imports（part-raycast 附近） @@
+import { tapRayDirection } from './core/input/world-tap';
+import type { TouchCapsuleItem, TouchCapsules } from './ui/touch-capsules';
@@ PlaySessionOptions（touchEditorOpen?: 之后） @@
+  /** v1.5 Stage 3F：触发式情境胶囊（main.ts 注入；复用 interactPrompt 的 {prompt,use} 语义）。 */
+  touchCapsules?: TouchCapsules;
@@ update() 中 this.refreshPrompt();（约 1971 行）之后 @@
+    this.syncTouchCapsules();
@@ 新增方法（interact() 约 3106 行之后） @@
+  /** Stage 3F 世界直点：屏幕轻点→射线命中即 use()；无物件退回最近 NPC（近似，见 agent 日志）。 */
+  tapWorld(x: number, y: number): void {
+    if (this.menuOpen) return;
+    const { player, config } = this.options;
+    const saved = this.hover;
+    this.hover = raycastScene(this.partAtCell, player.cameraPosition(new Vector3(), 1),
+      tapRayDirection(player.yaw, player.pitch, x, y, innerWidth, innerHeight, config.camera.fov),
+      config.reach, (a,b,c) => isTargetable(this.options.blockTable, this.voxels.getBlock(a,b,c)),
+      (p) => this.doors.get(p.key)?.open === true);
+    const object = this.aimedInteraction();
+    if (object) object.use();
+    else {
+      const npc = this.cast?.nearestNpc({ x: player.position.x, y: player.position.y, z: player.position.z }, TALK_RANGE);
+      if (npc) this.startDialogue(npc);
+    }
+    this.hover = saved;
+  }
+
+  /** Stage 3F 胶囊喂数据：1–2 条情境胶囊（aimedInteraction 优先，最近 NPC 其次）。 */
+  private syncTouchCapsules(): void {
+    const capsules = this.options.touchCapsules;
+    if (!capsules) return;
+    if (this.menuOpen) { capsules.update([]); return; }
+    const items: TouchCapsuleItem[] = [];
+    const object = this.aimedInteraction();
+    if (object) items.push({ id: 'aim', text: object.prompt.replace(/^[^　]*　/, ''), run: object.use });
+    const npc = this.cast?.nearestNpc({ x: player.position.x, y: player.position.y, z: player.position.z }, TALK_RANGE);
+    if (npc && items.length < 2) items.push({ id: 'talk:' + npc.name, text: '与' + npc.name + '交谈', icon: '💬', run: () => this.startDialogue(npc) });
+    capsules.update(items);
+  }
```

（`aimedInteraction()`（play.ts:2994）即任务书所说的 `interactPrompt()`：返回 `{prompt, use}`；文案剥掉键位前缀后喂胶囊，`use()` 与 E 键完全同路径。）

### 补丁 E — `engine/src/main.ts` 创建/挂载（6 行 + 2 处 1 行）

```diff
--- a/engine/src/main.ts
+++ b/engine/src/main.ts
@@ imports（TouchEditor 旁） @@
+import { TouchCapsules } from './ui/touch-capsules';
+import { WorldTap } from './core/input/world-tap';
@@ 约 369 行（const touchEditor = new TouchEditor(...) 之后） @@
+  // v1.5 Stage 3F：世界直点 + 情境胶囊（触控态才转交互；鼠标左键保持攻击语义）。
+  const touchCapsules = new TouchCapsules();
+  touchCapsules.mount(touchContainer);
+  const worldTap = new WorldTap();
+  worldTap.attach(canvas);
@@ 约 470 行（sessionRef = play; 之后，进入 realData 分支） @@
+    const tapToSession = (x: number, y: number): void => { if (inputMode() === 'touch') sessionRef?.tapWorld(x, y); };
+    worldTap.on(tapToSession);
+    input.touch.onWorldTap = tapToSession; // 左半屏浮动摇杆零位移轻点 = 世界直点
@@ new PlaySession({...}) 的 touchEditorOpen: 之后 @@
+      touchCapsules,
@@ qa 块（可选，供 QA 断言） @@
+      qa.dqbTouchCapsules = touchCapsules; qa.dqbWorldTap = worldTap;
```

## 原数据对齐检查表（§2.9）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| 触控常驻球集 | n/a（Web 适配，原版无触控布局对照；追加需求 07:50 用户裁定） | `BALL_IDS = [attack,dig,place,jump]`；FAN 180/120/60 | 旧集含 `interact`/`mode`（Stage 2 六球）→ 移除 | B 网页适配：4 球常驻，交互入胶囊/直点 | 原版 Switch 掌机触摸布局无官方对照（B/未验证） |
| 摇杆幅度→速度 | n/a（Web 适配；原版语义参考 `GameConfigAsset.movement.walk` row 7 raw 200「InputName.Walk halves the axis before the curve」，见 config.json `realGop`） | ramp: mag≤0.35→×0.5；0.35–1.0 线性→×1.0 | mag 0.2→0.5、0.675→0.75、1.0→1.0 | B 网页适配（用户指定映射） | 补丁 B 是否替换 `movementRate` 曲线（0x613130）需用户拍板；真机手感未测 |
| 轻点/拖动阈值 | n/a（主流手游通用值，无 GOP 对应） | ≤12px 且 ≤350ms = 轻点 | (0,0,120)=tap；(180,0,·)=drag | B 近似 | 真机阈值手感（大屏/高刷）未校准 |
| 交互胶囊 | n/a（复用 `aimedInteraction()` play.ts:2994 的 `{prompt,use}` 现役语义） | ≤2 条；id/text/icon/run | `🚪 开门`、`💬 与毕芭交谈` | A− 强推断（复用现役 interactPrompt 语义，行为同 E 键） | 胶囊定位（右上 24%）与 HUD 遮挡关系待 QA 截图核验 |
| 战斗层显隐 | n/a（复用 `menuOpen` 聚合 play.ts:1731） | `setCombatLayerVisible(!menuOpen \|\| editorOpen)` | equipment/field-map/title 等全走 menuOpen | A− 强推断 | 弹窗态「战斗键可见数=0」待 `qa/v15-final-visual.mjs` 断言 |
| 世界直点射线 | 与 hover 同基（`raycastScene` part-raycast.ts:68 + play.ts:1891 方向基） | tapRayDirection(yaw,pitch,fov=60) | 屏幕中心=forward (0,0,-1) | A− 强推断（复用现役射线语义） | NPC/气泡无逐点头部射线，走 `nearestNpc(TALK_RANGE)` 近似（B）；第三人称 chase 视角下屏幕点→体素射线为近似（B） |

## 未验证项（诚实标注）

1. **真机手感**（球体 0.84 视觉比、0.92/0.84 透明度、轻点 12px/350ms、胶囊 24% 顶位）——仅本机单测/几何断言，未上真机（日常禁 ADB，§7.5）。
2. **原版对照**：DQB1 原版无触控布局（Switch 掌机触摸无官方 UI 图），全部布局参数为 B 级网页适配。
3. **NPC 直点**为「射线无命中时退回 `nearestNpc`（TALK_RANGE=3）」的近似；头顶气泡/多 NPC 拥挤场景可能命中非目标 NPC。
4. **补丁 B（player.ts:161）**替换 `movementRate` 曲线与否属放宽原版对齐（0x613130），待用户拍板；`play.ts:758` 补丁 A 会把门自动开启门槛抬到 ~0.85 推幅（见风险提示）。
5. `qa/v15-touch.mjs` 旧断言仍针对 6 球（改 QA 属主会话/后续 QA 任务，本域禁写 `engine/qa/**`）；QA 复跑会红，属预期，等主会话按新验收更新。
6. 胶囊与 `.chapter-label`/任务行的实机遮挡关系未截图核验（fake DOM 无布局）。

## 下一步 / 风险

- 主会话落盘补丁 A–E（建议顺序：E → C → D → B 拍板 → A）；`npm run check && npm run test`；再跑 `qa/v15-final-visual.mjs` 三条断言（弹窗态战斗键=0、世界直点+胶囊真实交互、摇杆轻推慢走）。
- 风险：补丁 A 的门限回归（见上）；旧 QA 脚本球数断言红；邻居 Subagent 并行写共享 UI 文件的全量测试瞬时红与本域无关。
