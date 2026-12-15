# W18 世界生成

进入 `?world=island&scale=16` 查看逐方块生成。2、4、8 倍视图在相同的原生坐标采样，并合并洞穴掩码。1 倍视图保留每格一列的压缩方案。

- `biome-border.ts` 把两条 16 样本曲线同时传给地表归属和洞穴剖面。
- `cave-sections.ts` 逐段计算直道、斜道的位置和宽度。直道受四条边界约束。
- `terrain-headers.ts` 在 24×24 窗口中生成每列高度、海湖影响、侵蚀层归属和悬崖装饰信息。
- `terrain-real.ts` 修正种子初始化、噪声行、八度权重、侵蚀公式和地层权重。之前把整数坐标的私有噪声值 0.5 当作实际高度输入，漏读了调用点的第三个参数。相同种子生成的地图会变化。
- `biomap-island.ts` 按离地图中心的距离寻找出生点，使用经过地层、洞穴、悬崖和预制场景处理后的方块列。玩家站在格子中央，避免与较高的邻格重叠。

在 `engine/` 运行 `npm run test -- terrain-real world-source`。原生函数隔离执行留下的对照值包括四份 256 字节排列、13 个噪声值、四角 16 种组合的 512 个边界字节。测试无需 DLL。证据、具体坐标和未验证部分见 [worldgen §8](../spec/worldgen.md#8-w18-verification-and-corrections)。

`npm run test -- diorama-catalog` 检查五座岛各五种比例的出生点，以及 342 个独立关卡的 DQBW、标记、分块内容和 60 次静止物理更新。独立关卡中 331 个能在实体地面起步，11 个原始场景缺少可站立的露天地面。普通入口由 `createWorldSource` 临时补地，永远以步行开始。只有 `?qa=1` 入口保留未补地的关卡与飞行调试。

在本地预览服务启动后运行 `DQB_BASE=http://127.0.0.1:4188/ DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json node qa/islands.mjs`。可用 `DQB_EDGE` 指定浏览器程序，`DQB_QA_OUT` 指定导出目录。桌面横屏脚本通过真实按键检查五座岛的 16 倍地形、落地、跳跃和跨区块飞行，第五岛强制 WebGL2。输出包括 `islands.json` 和截图。这项检查仅覆盖 Edge 浏览器。

仍需原版运行时导出的整图对照。洞穴路线分支、孤岛清理、地图外沿、预制场景覆盖和海面表现保留了近似。
