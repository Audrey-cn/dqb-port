# W22 物件朝向、拆除与灯具

## 真实关卡与模型

抽取 25 种树、树枝、树苗、树桩和地表植物，覆盖 342 张 DQBW 图中的 2,554 条记录。倒木 23 有 18 条，枯树 42 有 50 条，树枝 221 有 259 条，影子树枝 253 有 79 条。针叶树苗 36、樱树 249 在此批地图没有静态记录，也测试其 GLB 的四个朝向。

原版 `RenderPartsGrid.CreateModel` (0x687550) 用 `PartsUnit.GetWorldPositionXZ` (0x637070) 取得占地中心，并把世界 Z 取反送给 Unity。`get_unityDirectionType` (0x6377B0) 的四个朝向对应 [2,1,0,3] 个直角。v1 的 GLB 加载器已经补了顶点 Z 反射，两个坐标变换合并后，应使用绕 Y 轴的 `(dir+2)×90°` 旋转。批绘制、单独放置和矩阵辅助函数现在都按此计算。房间、碰撞和占地仍使用逻辑方向表。

以 `stage02_04_worldtree01` 的 (24,0,6) 倒木 23 为例，朝向 0 的主碰撞箱为 X [24,25.5]、Z [5,7]。最低处以上 0.2 格内的树根包围盒中心原先落在 X 约 27.25，修复后在 X 约 24.75。所有有实体碰撞的目标树类底部中心与各自主碰撞箱中心的水平单轴误差都低于 0.06 格。枯树 42 模型高约 4.6 格，原碰撞高 2 格。树枝 221、253 各占两格，允许角色穿过。树冠、枝杈超出实体碰撞的部分保持原版范围。

## 拆除和迟到的加载

此前在 `renderMarkers` 完成前调用 `removeAt` 会使已拆物件重新出现。每次读档、替换、移除或销毁场景都会使相应的旧请求失效。同锚点模型替换同时清除旧实例、批绘制记录、占位模型或光源。失败请求从缓存中逐出，`prepare` 可重试，`place` 第六参数为真时才在失败处显示占位。批绘制交换末尾实例后同步每个材质的实例矩阵。

## 灯具和开关

- `BGPartsAsset` 有 15 种光源，均默认点亮。`GetPointLightLocalY` (0x6905E0) 使用格高一半加偏移，其中 307 偏移 0.5。光色取 `ColorAsset` 68、190、179，半径取 `_PointLightRadius`。目前地形着色器最多叠加距离最近的 6 个点光源。
- `UpdatePartsInfo` (0x634DC0)、`GetFlameLocalPosition` (0x68FEE0)、`GetCandolLocalPosition` (0x68F510) 和 `BGPartsModel.createFlame` (0x862070) 给出 9 种单焰、2 种三焰和 4 种无焰光源。坐标来自 `GameConfigAsset` 202–204、233–289、534–542 对应的毫米值，尺寸来自 `BGPartsAsset.FlameScale`。原始 `VFX/singlefire` 使用 `anm_fire_01s` 8×4、每秒一轮，`VFX/candlefire` 使用 `candol_01s`。按需加载，材质在场景内共享。火焰采用原图加法混合精灵，省略 Unity 粒子寿命曲线、视角倾角和随机起始相位。
- 地板 171 踩下，墙面 172 交互按下。`SwitchGimmick.OnCharacterGround` (0x6B0E90)、`OnCollision` (0x6B0EB0)、`PushSwitch` (0x6B1090) 对应中文提示表 119 和音效 57。按下立刻触发，按帽 0.03/0.07 秒后触底，保持 3 秒后抬起。复位不改变灯光。`ApplySwitch` (0x68E310)、`Update` (0x6B1280) 和 `GetSubPartsOffset` (0x6B0AF0) 驱动独立按钮，外壳保持静止。
- `OnPushSwitchGimmick` (0x59A4C0) 与 `ExecuteSwicthToBlock` (0x596A80) 按 `GameConfigAsset` 171 扫描 5×5 格。地板开关作用于上方一层，墙面开关作用于同层。占地任一格命中，每个灯只翻转一次。可切换 78、79、80、82、83、84、85、230、235、306、307。炉具 107、151、153 的 `_IsLightSwitch` 为零。带锅篝火 81 优先走专属制作台处理分支，其继承的 `OnPushSwitch` 为空。此处仅复原灯光分支，其他机关效果需单独实现。
- `BgPartRenderer.toggleBySwitch(anchor,id)` 返回本次变更的锚点。`offLights` 记录当前熄灭的灯，场景恢复完可用 `setLight(key,false)` 还原。拆除灯具同时清除记录。

## 重跑

在 `engine/` 运行下列命令，浏览器脚本用 Vite 单独加载真实 GLB、材质、碰撞和渲染模块，不进入游戏或读写玩家存档。

```sh
npm run check
npm run test -- tests/tree-props.test.ts tests/part-batches.test.ts tests/bgparts.test.ts tests/model-layout.test.ts
npm run dev -- --host 127.0.0.1 --port 5192 --strictPort
```

另开终端在 `engine/` 执行两次浏览器验证。

```sh
node qa/tree-props.mjs
DQB_QA_OUT=/tmp/dqb-w22-tree/webgl node qa/tree-props.mjs --webgl
```

可用 `DQB_BASE`、`DQB_EDGE`、`DQB_PLAYWRIGHT` 指定开发服务、浏览器和 Playwright 依赖目录内的 package.json。输出目录默认 `/tmp/dqb-w22-tree`。其中 `tree-assets.png` 为实物图，`tree-collision.png` 叠加青色占地格和橙色实体碰撞箱，`light-assets.png` 为灯具图，`light-switches.png` 为两种开关按下和复位过程，`report.json` 记录 GPU 后端和各项数值。

每个后端对 25 类模型 × 4 个朝向执行 100 次拆除，比对清空格与空场景像素及剩余物件投影面积。9 种单焰须在地面照明保持不变时出现帧间差异，11 种可切灯须有可见的亮灭差异。开关样片直接调用渲染接口，玩家输入和存档另由游戏流程验证。
