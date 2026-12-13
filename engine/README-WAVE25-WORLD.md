# W25 章节地形、野外分布与第一章实走

## 入口与坐标

正常章节使用 `createWorldSource({kind:'real', stage, chapterSeed, islandDioramas, level, ...})`。种子为无符号 32 位数，0 有效。新档取随机值，已有档优先取档内种子。桌面复查可用 `?chapter=1&qa=1&field=1&seed=12345` 在全新浏览器上下文启动。独立关卡、过场布景和脱离地图的竞技场仍有局部坐标入口，`standalone=1` 可显式选择单图。

每章原始生物群落图为 96×96，每格 16×16 个世界方块，世界上限 1536×32×1536。地形请求和野外分布共享 100 个 16×32×16 列块的缓存，约 1.56 MiB 的原始体素，语义标记另计。返回的体素切片可修改，缓存不被玩家改写。地标的局部方块数据按当前章节载入，地形网格、野外部件及演员按位置加载。

- `chapterMap.site(level)` 取最低地标 ID 的实例。`at(x,z)` 依据预留格区域定位，能区分同一文件的多次放置。`markers` 带有来源 `level`、`dioramaId` 和 `turn`。地标形状、保护范围、NPC、门和采集物在同一世界坐标内。
- `site.toWorld(x,y,z)` 接受连续坐标。局部格先取 `(x+.5,y,z+.5)` 后变换并向下取整。以局部尺寸 W 和 D 表示，四个方向的平面变换为 `(x,z)`、`(D-z,x)`、`(W-x,D-z)`、`(z,W-x)`，再加地标原点。部件朝向为 `(dir-turn)&3`，角色偏航减去 `turn*π/2`。保护区按半开边界旋转。
- 第一章种子 12345 的地标 7 预留格起点是 (75,52)，方向 3，世界原点 (1208,1,840)。9 号起点从 (16.5,1,15.5) 变为 (1223.5,2,853.5)，8 号出洞位置为 (1212.5,19,853.5)。地标 38 城镇原点为 (1120,5,832)。回归逐列核对墓室首次非空气格到模型顶端，包括工作台、门洞、补土处和楼梯。
- `site.spawn` 优先采用单图出生点并验证。地面须有干燥、实体支撑，脚和头两格净空，避开旋转部件和角色。找不到首选点时从近到远扫描。`site.surface` 为地表返回位置，墓室优先取 8 号坐标。默认地表位置并非原作传送点的完整清单。

## Windows 原件依据与选址差异

依用户提供的本地 `GameAssembly.dll`、`pipeline/out/types/il2cppdumper`、`pipeline/out/data/gop`、导出的 DQBW 及生物群落图复核。以下地址均为该 Windows 构建的 RVA。

| 原程序入口 | 网页实现范围 |
| --- | --- |
| BiomeMapDioramaJob.Generate 0x476AD0、BiomeMap.MakeDiorama 0x6582A0、RegisterDiorama 0x659EE0 | 固定表先于随机行。预留方格边长取模型最长边加两侧修正区、上取整到 16，和两倍 NecessaryGrid 二者中的较大值。指定格网需偶数对齐。避开海、其他地标和不匹配的 LevelArea。洞穴按连通方向计数筛选。打分区分近洞、不可侵蚀边缘、混合和单一地貌，平分时按种子选取。 |
| DioramaArrangeJob.arrange 0x47AB60、Diorama.ConvertPosition 0x3F8690 | FixedDir、随机方向、边缘留白、洞口方向与高度、中心列及原始 groundHeight。位置和部件方向共享转换。 |
| DioramaBlockJob.generate 0x47B810 | 使用 13 号噪声过渡地标边缘，保留基岩与预制内部空气，洞内放置保留上方山体。沿用 W18 的边界采样和洞穴列。 |
| BiomeBGPartsJob.getBiomeBGPartsId 0x475550、generate 0x472AB0、GetRandomByBlockAndIndex 0x46C430 | 区域率、组生成率、每 25600 的密度、朝向、组形状、半径及数量。条件 1 按 ConditionArgs 指向已落地的部件和圆半径。果实 137 距树 31 至多 3 格，树枝 221 至多 5 格。每个旋转占格均复查地面、重叠和支撑。 |

`node src/world/generate-chapter-rules.mjs` 从本地 GOP 生成 `chapter-rules.ts`，`--check` 校验。实际运行阶段不依赖原安装目录。地标分配在首次区块请求之前一次完成，种子和地标元数据相同时，不依赖区块先后次序。

### 种子 12345 的实测

| 章节 | 实例 | 实例标记 | 放宽候选条件的 ID | 64 个非地标陆地区块中的部件 / 怪物领队 |
| --- | ---: | ---: | --- | ---: |
| 1 | 48 | 3397 | 15 | 493 / 22 |
| 2 | 68 | 4579 | 无 | 886 / 23 |
| 3 | 88 | 2137 | 425、444、503、529 | 156 / 16 |
| 4 | 63 | 3880 | 无 | 209 / 14 |
| 5 | 99 | 1850 | 873、874、891–895 | 630 / 19 |

415 条位置规则中有 366 处进入章节地形，实际共 15843 条地标标记。同名多实例单独计数。3 条缺少对应 DQBW（227、256、290），44 处落在海区或独立场景范围，692、694 预留区域跨多个 LevelArea 且没有合法完整方格，未勉强落地。425、444、503 标记为 `relocated`，其余放宽条件的实例为 `surface`。放宽时仍要求同区、陆地、不覆盖已有地标。精确随机序列、洞图、侵蚀过程、地下布局及落点未与 Windows 存档逐字节对齐，`approximate` 保持开启。

野外来源在 `scripts/wild-data.mjs`，经 `sync-waves.mjs` 写到 `monsters.json`。领队按 LevelArea、StageLevelArea、StagePopTable 的首个白天天气、GroundPopTable、MonsterPopTable、MonsterGroup、MonsterPopData 和 MonsterAsset 逐级索引。例子是组 100 的 LeadMonster 为 90，实际 MonsterID 为 150。表中包含 115 种可能的野外领队。当前每个合格非地标区块约三分之一概率尝试一名领队。野外部件只取地面条件 0 和 1，限制在同一流式区块，每块最多 24 个，避开地标保留区。未实现原版跨区组团、所有天气和昼夜刷新、完整怪物队列及特殊附着条件。

## 显示范围与角色颜色

章节地形按半径 4 区块的圆盘加载，中心区域为 49 列、98 个 16³ 分片。地标模型距边界 48 格开始加载，64 格外回收。摄像机主地图雾距 19–42 格。静态批次按区块划分，空批次卸载时即时释放。预载模型只有在脚下列所有纵向分片首次回传网格后才参与当帧绘制，包括空分片。移动演员使用当前坐标，剧情已隐藏的角色不会在恢复时被误显示。这样能避免远处树枝先于支撑它的地形出现。最大渲染距离与雾为移植性能设置。

匹玲的银发来自原始底图缺少着色。Windows 的 `GraphicsCharacter.UpdateMaterial` 0x5BAF40 将 ColorLDR 传至 CombinedCharaModel。SetColorHair 0x7D6080 写脸和头发的 0 号，SetColorSkin 0x7D6160 写身体的 0 号与脸的 1 号，SetColorEye 0x7D5FD0 写脸的 2 号。MaterialBase.SetCharaPartsColor 0x7F8B80 按编号写 ColorChange 参数。按原始材质的 `COLOR_CHANGE` 和 `_MaskTex` 分区，在 TSL 中分别对 RGB 通道施加色值，保留底图透明度、法线和材质参数。RGB 权重与 Three 的线性光混合按遮罩图和材质用途实现，未逐指令还原原 Shader。

- `scripts/sync-heads.mjs` 引入 `npc-colors.mjs`，`npc_heads.json` 保留既有链接，增加 108 位演员、44 位居民、88 种引用色、95 个着色材质及 82 个去重 PNG 遮罩。按实际访问解码，缓存原始材质保持独立。只对有指定色的 NPC 生效。默认玩家、虚拟坐标、变身模型没有借用该居民调色板。
- 匹玲演员 28 和居民 10005 均引用 45 号脸、14 号发，原始 ColorAsset 发 87 为 `#594f48`、肤 133 为 `#fffefc`、瞳 129 为 `#7575aa`。浏览器确认 6 个着色材质生效，带透明度的衣服装饰 `mat_c004e008_al` 关闭了原始改色开关，保留底图。

## 复核

在 `engine/` 执行以下命令，使用隔离 Edge 上下文和已经运行的本地开发服务。QA 的 Playwright 路径按实际安装设置。

```sh
node src/world/generate-chapter-rules.mjs --check
npm run check
DQB_WORLD_COUNTS=1 npm run test -- chapter-world terrain-real world-source diorama-catalog combat field-visibility part-batches npc-colors chapter-field field-actions --disableConsoleIntercept
DQB_FIELD=1 DQB_BASE=http://127.0.0.1:5196/ DQB_PLAYWRIGHT=/tmp/dqb-cold/test.cjs DQB_QA_OUT=/tmp/dqb-w25/field-final node qa/cave-route.mjs
```

单测核对 366 处入口和返回地面点，角色静止 10 个真实模拟步后仍着地。四个剧情章从地表到城镇均有静态四邻域路线，第一章额外检查种子 0 与 4294967295。路线搜索限制上行一步至多一格，未模拟动态战斗。野外抽检每章 64 个陆地区块。角色测试遍历当前发货的头部和人形 NPC GLB，比对指定调色行和遮罩 PNG 原始字节。

另用本机临时脚本按 `chapters.json` 的实际起点复核种子 0、1、12345、2147483648、4294967295、341990273、3510316055、3131961357、539365907。共 45 个章节世界、6588 个落脚点、36 条首区静态路线均通过。上述样本覆盖无符号种子边界。终章从 599 到 601 的初始城镇处于区域 1，Stage 表主镇 600 属于区域 2。区域 4 的 606 彩虹与 658 龙王城是独立陆地，不能据此声称能从首区步行直达。自由建造起点为 882，中心为 801。终章 Windows 的 WarpEvent.GetTargetPosition 0x4683F0 使用 606 的演员 1 坐标，返程取城镇旗前，0x467D60 不扣除彩虹之露。本次静态落脚测试不覆盖任务解锁或终章战斗。

实走使用 Edge 159.0.4402.55、桌面 1440×810、WebGPU、种子 12345。仅旋转视角并发键鼠事件，Esc 快进剧情。未使用 K，未写入出生位置、进度、背包或地形。跑完 16 段剧情、两次工作台、5 处各两击挖土、2 处补土、开门出洞，HP 50、持旗 1，继续走 81.603 格经过非地标区抵达城镇，E 插旗，匹玲三页对话结束，第一委托变为可领取。记录在 `cave-route.json` 的 `town` 字段及同目录 PNG。强制 WebGL2 另验地表到城镇与角色着色段，调试轮在墓室用过 K。

同一 WebGPU 全路记录的地表按键移动共 1100 个 rAF 间隔，平均 59.8 FPS，p95 17.6 ms、p99 18.1 ms。超过 50 ms 的间隔有 1 次，最长 126.5 ms。峰值 98 个分片、829 个地标和野外部件实例，浏览器报告 JS 堆约 137 MiB。只计行走时段，截图和对白等待不进入耗时。这个值无法反映显存或整台设备的物理刷新率。没有据此验收其他章节全流程、移动端或所有随机种子。

### 池塘贴图与水边操作

80 号水的导出顶面和底面原来取 b001 图集 chip 809（压紧后 tile 469），实查像素含灰底黑字。仅在渲染用调色表识别该错误组合，改取同块侧面的 b001 chip 841（tile 470，蓝色白纹）。核对全部块面，只有 80 号引用 469。120 号点阵水面本就取独立的 576，61 号涌泉红石为实体砖纹 410、412、413。碰撞、拾取、流体属性与原表均保持不变。池面使用静态纹理，海面沿用 W17 无纹理的单个透明网格。贴崖时镜头会收缩，垂直望向开阔水域可能只见单色水面。原 WaterManager 的反射、流动和泡沫尚未还原。

```sh
npm run test -- water-palette bgparts terrain-real
DQB_BASE=http://127.0.0.1:5196/ DQB_PLAYWRIGHT=/tmp/dqb-cold/test.cjs DQB_QA_OUT=/tmp/dqb-w25/water4 node qa/field-water.mjs
```

第二章种子 12345 的独立 Edge QA 预置木桶 31 和鱼竿 32 并定位至两个实际干燥岸位。城镇池边 (868.5,3,646.5) 按 E 后在选择菜单取 481，海岸 (913.5,5,512.5) 按 E 得到 1112。分别选中鱼竿、按 E 抛竿、等待自然咬钩再按 E，校验所得物归属第 11 和第 10 号池，刷新后逐项检查数量。没有直接调用收获函数或改随机数、地形及计时。该项不涵盖获取两个工具的前置任务。
