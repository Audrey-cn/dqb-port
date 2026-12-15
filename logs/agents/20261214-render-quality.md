# 20261214-render-quality.md — Stage 4A 画质跃升 Subagent B

## 任务 / 范围 / 输入

- **任务**：Three.js r187 WebGPU/TSL 画质跃升 + 3 档画质预设（`low | medium | high`，默认 `auto`，持久化 `dqb.graphics.quality.v1`，热切换）。
- **范围**：纹理各向异性 + DPR 上限、昼夜光照与大气雾、TSL 动态水面（波纹/Fresnel/岸边）、high 档柔和方向阴影 + 边缘补光；干净 API（`quality.ts`）。
- **输入**：基线 v1.5 跨端输入（`logs/active/20261214-053434-v15.md`）；three r187 本地 `node_modules/three`；`src/types/three-r187.d.ts`（只读 shim，未改动）。
- **文件独占**（严格遵守）：新建 `engine/src/render/quality.ts`、`engine/tests/render-quality.test.ts`；修改 `engine/src/render/{renderer,block-material,sea-surface,horizon}.ts`；本日志。未触碰 `main.ts` / `play.ts` / `styles.css` / `pipeline/out` / 原版目录。

## 工作目录

`/Users/audrey/项目/dqb-port`（仓库工作区，本任务只写上述独占文件；无原件写入、无 build/预览、无 commit/push）。

## 命令与结果

| 命令 | 结果 |
|---|---|
| `npm run check`（tsc --noEmit） | exit 0（零 TS 错误，含 4 个 render 文件 + quality.ts + 测试） |
| `npx vitest run tests/render-quality.test.ts` | 23/23 PASS |
| `npx vitest run tests/touch-layout.test.ts` | 15/15 PASS（邻居无回归） |
| `npx vitest run tests/{block-material,mesher,terrain-real}.test.ts` | 74/74 PASS（STONE_EXPOSURE / FLUID_TOP_LIFT 邻居无回归） |
| `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`（全量） | 1029/1032；3 失败在 `tests/ui-screens-data.test.ts`（2）与 `tests/qa-edge-diagnostic.test.ts`（1），与 render 无关（两文件不 import render）；单独重跑两文件 **9/9 PASS** → 判定为并行 agent 写盘期间的瞬时抖动，非本改动引入 |

**失败路径（尝试全记录）**：首轮 `render-quality.test.ts` 4 失败——① medium 档 anisotropy 未随设备上限裁剪（断言 `≤2` 失败，改为全档 `min(base, max)` 裁剪，high 仍严格 `min(8,max)`）；② Node 22+ 自带 `navigator.hardwareConcurrency` 使 auto 探测依赖宿主核数（stub navigator 固定 6 核复测）；③ 夜色衰减窗口 `0.90–1.0` 在 `f=0.95` 恰为 0.5 边界（衰减窗口改 `0.88–1.0`）；④ 加号形海面中心格开放度为 1/6 而非 0（测试期望修正，BFS 语义正确）。均按「两轮止损」一次定位根因修复，未堆叠猜测。`npm run check` 初跑曾报 `src/main.ts` 3 个错误（主会话并行接线 `dqbGraphics` 桥，542–547 行 `play` 判空），非本任务文件域，未动；收尾复查时主会话已修复，check 全绿。

## 改动文件 / diff stat

- `engine/src/render/quality.ts`（新，约 480 行）— 档位矩阵 `qualityParams`、`detectQualityTier`（纯函数）、`get/setGraphicsQuality`（`dqb.graphics.quality.v1`）、`computeDayNight`（纯昼夜调色板）、`applyRendererQuality`（DPR/各向异性/阴影/边缘光/雾/telemetry）、`setDayNight`/`updateRenderFrame`（每帧驱动）、`getRenderTelemetry`、`registerRenderUpdatable`（sea 等模块自注册）、`setRenderEye/getRenderEye`。
- `engine/src/render/block-material.ts`（+153/−? ）— 固定太阳 `vec3(0.45,0.85,0.3)` 升级为可驱动 `u.sunDirection` + 天空/地面半球补光 + 视角 rim 边缘光；透明水体加波纹高光 + Fresnel 天空反射；**STONE_EXPOSURE 保留且仍乘法叠加（昼夜只叠加不覆盖）**；W15 注释保留、无 `polygonOffset`。
- `engine/src/render/sea-surface.ts` — TSL 水面：双正弦波纹高光 + Fresnel 天空反射 + `shore` 顶点属性（BFS 距陆地开放度 0→1）岸边浅滩/泡沫层次；**FLUID_TOP_LIFT 引用与 `seaSurfaceHeight` 保留；无 `polygonOffset`**；`buildSeaSurfaceMeshData` 新增 `shore` 字段（原字段形状不变，terrain-real 50 测全绿）。
- `engine/src/render/horizon.ts` — 天空/海岸平面色调跟随 `computeDayNight`（清晨暖金/正午粉彩/黄昏橘红/夜晚冷月光），雾色同源无缝融入地平线；`setQuality` 按档位重建穹顶细分（32×16 / 48×24 / 64×32）。
- `engine/src/render/renderer.ts`（+18/−? ）— DPR 上限改读 `dprCapFor()`（1.25/1.5/2.0）；新增 `refreshSize()` 供热切换。
- `engine/tests/render-quality.test.ts`（新，23 测）— 档位矩阵+单调性、`detectQualityTier` 注入环境、localStorage 持久化/损坏/hostile storage、`computeDayNight` 四时段色彩语义、**W15/W10 源码守卫**（`FLUID_TOP_LIFT` 被 sea 引用、`STONE_EXPOSURE` 被 block 引用、两者均无 `polygonOffset` 代码用法——注释允许保留 W15 警示）、sea `shore` BFS 纯几何、`applyRendererQuality`+telemetry 冒烟。

## 原数据对齐检查表（§2.9）

| 表名/资源 | RVA / 证据位置 | 字段/结构 | 样本（ID 与原值） | 结论 | 未验证项 |
|---|---|---|---|---|---|
| `FLUID_TOP_LIFT` | `engine/src/world/mesher.ts:77`（W10b/W15 链） | 0.1 提升量，仅 fluid 顶面 | mesher.test.ts 184–201 断言顶面 y=1+0.1 | **已证实保留**：sea-surface 仍 `surfaceYZero + FLUID_TOP_LIFT`，测试守卫通过 | 无 |
| `STONE_EXPOSURE` | `block-material.ts:28`（W12 暗石校准） | id 1/10/23 × 瓦片区间 × gain 1.65/1.22/2.75 | block-material.test.ts 亮度序 2<0<1 复核 | **已证实保留**：`light.add(stoneExposure(grid))` 结构不变，昼夜增益为独立乘项 | 无 |
| 昼夜调色板（太阳/半球/雾色） | n/a（渲染审美，无 GOP/RVA） | `DayNightState` 6 组 RGB + night | f=0.3 sunColor≈(1.05,1.00,0.92)；f=0.85 fog 偏蓝 | **推测/近似 (B)**：按 GameConfig 26-28 日段 0/0.6/0.7 语义锚定时段，颜色为 PS4/Switch 观感近似 | 真机 WebGPU 观感、原版日夜配色未逐帧比对 |
| 水面波纹/Fresnel/岸边 | n/a（W17 sea-surface 几何 + 新 `shore` 属性） | 双正弦 + pow4 高光 + BFS 开放度 | 加号海 4 臂 0 / 中心 1/6（render-quality 测） | **推测/近似 (B)**：动画水面为 Web 适配；几何零重叠不变 | 原版 WaterManager 波纹参数未从 RVA 提取 |
| 阴影 bias/normalBias/mapSize | n/a（three 标准 shadow） | −0.0004 / 0.035 / 2048 | high 档 mock 断言 mapSize.set(2048,2048) | **推测/近似 (B)**：软阴影参数为工程经验值 | 真机 acne/阴影落点未验；方块地面为 MeshBasicNodeMaterial 不接收 shadow map（见未验证项） |

## 证据路径

- 代码：`engine/src/render/quality.ts`、`engine/src/render/{renderer,block-material,sea-surface,horizon}.ts`
- 测试：`engine/tests/render-quality.test.ts`（23 测）、邻居回归 `tests/{touch-layout,block-material,mesher,terrain-real}.test.ts`
- 本日志：`logs/agents/20261214-render-quality.md`

## 未验证项（诚实标注）

1. **真机/本机 WebGPU 未验**：本机无 WebGPU 验证途径，全部结论为静态正确性 + 单测；WebGL2/WebGPU 像素一致依赖同一 TSL 图（工程约定），未做双后端截图比对。
2. **实机 FPS 未验**：low 档 DPR 1.25 + 关阴影为设计目标（移动端 60fps），无实测帧率证据。
3. **阴影可见性受限**：方块世界使用 `MeshBasicNodeMaterial` 自定义光照，**不接收 shadow map**；high 档阴影仅对手持/建筑等 standard 材质实体生效（GLTF），方块地面接触阴影仍靠既有 chase-camera 假阴影贴片。若需方块地面真投影，需在 TSL 引入 shadow 采样节点（超本任务范围）。
4. **雾色与天气/过场协同**：`updateRenderFrame(dt, dayFraction, inWeather)` 在 `inWeather` 时冻结雾色写入（CUT_SET_WEATHER/场景天气优先）；若 play.ts 在同一帧内改雾色又不传 inWeather，存在一帧覆盖窗口，接线顺序见下。
5. **昼夜配色为 B 级近似**：未从原版提取 SkyDoom/TimeCourseSimulator 配色；时段锚定依 GameConfig 日段语义。
6. **`dqbGraphics` 设置面板 UI** 由主会话接线；本任务只提供 API 与桥接片段。

## 下一步 / 风险

- 主会话按下方交付片段接线（`applyRendererQuality` + 每帧 `updateRenderFrame` + `bridge.dqbGraphics`）。
- 风险：并行 agent 正在改 `main.ts`/`play.ts`/`ui/**`，全量测试存在写盘抖动（本轮 3 失败均在非 render 文件、重跑即绿）；接线时请在 `materials.updateLighting` **之后**调用 `updateRenderFrame`，保证 eye/时间同帧。
