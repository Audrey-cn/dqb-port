# W20 桌面 Web 行走、装备与采集

[本机预览](http://127.0.0.1:4188/) · [验证数据](qa/w20-desktop.json) · [坡面与例外坐标](README-WAVE20-STAIRS.md) · [换装和存档](README-WAVE20-EQUIP.md) · [采集及各章路线](README-WAVE20-HARDNESS.md) · [W19 音画基线](README-WAVE19-WEB.md)

## 试玩

在旧页面按 B 存档后刷新，选择继续。正常游戏保持步行，调试飞行仅在独立 QA 入口可用。用 WASD 沿石阶或木阶上坡下坡。正面持续前进可以翻上一格高的普通土台，头顶需要留出空间。半格矮石可以直接走过。侧向擦过墙边不会主动攀登。

- **G** 或右上角「装备」打开面板。点左侧的武器、工具、服装、盾牌或饰品栏，再点右侧物品。方向键和回车也可操作，退格卸下，Esc 关闭。
- **X** 在已装备的武器与工具间切换。数字键和滚轮选快捷物品。第一章按提示制成柏木棍后，也可在要求装备时按 E。
- 旧档第一次恢复时从已有物品推断装备。可在 G 面板更改。卸下和换手会随存档保留。角色模型、近战和采集使用同一份装备状态。
- 对准方块查看硬度、当前进度、是否需要更高的采集等级。白色岩硬度 45，回收需要 60。柏木棍无法破坏，大木锤能打碎，大铁锤能回收。小草不占高度。徒手可以清除，用园艺小铲可整株收取。

## 原程序与 Web 的对应关系

可核对的原始资料为用户提供的 Windows 成品、IL2CPP 方法和字段信息、离线反编译结果及资源表。没有完整的原始 C# 工程。移动相关的只读反编译位于 `pipeline/out/spec/w20-move/`，参数自 `GameConfigAsset` 通过 [同步脚本](scripts/sync-real-assets.mjs) 导入。专页列出碰撞形状、装备、掉落和保护区的证据。

| 方法与 RVA | 对应改动 |
|---|---|
| Player.InitializeParameterFromExcel 0x666F50、GetRadius 0x666550、GetCollisionRadius 0x665810 | 第 12、18 行。角色半径由 0.30 调至 0.25 格，身高由 1.80 调至 1.50 格。 |
| CharacterBase.Jump 0x3A61D0、MoveResolver.InitializeParameterFromExcel 0x60ECA0、UpdateVelocity 0x610E00 | 第 0、1、13 行。重力加速度向下 40 格/秒²，下降限速 40 格/秒，目标跳高 1.5 格，初速约 10.954 格/秒。以步首、步末速度均值计算竖直位移。 |
| DefaultState 构造 0x3E7AC0、checkAutoClimb 0x3E7FD0、UpdateMove 0x3E56D0、checkDownBlock 0x3E87F0 | 第 618、621–625、664 行。检测前方 0.85 格，最低输入 0.89，抬升速度 1.10 格 / 0.240 秒，冲刺乘 1.35。模拟摇杆轻推时限制越过深落差。 |

[移动控制器](src/player/terrain-motion.ts) 使用圆形脚底、局部碰撞面和分轴扫掠，坡顶保留上一步仍接触的面。移动中按脚下物件选择脚步音效，投影按插值后的位置重查坡高。[跟随镜头](src/player/chase-camera.ts) 改为计算连续的遮挡距离，考虑接近边角的情况，绕开遮挡后平滑拉远。爬升时保留步行动作。

Web 端仍有自行设定的部分。视点高取身高的 90%，普通步行保留上版速度比例 0.65，半格辅助上台、前探范围内的接触判断和镜头平滑为浏览器适配。没有逐帧复刻原生角色胶囊、空中速度限制、动态开门、NPC 移动或所有物件状态。防御保留 Web 伤害基值，耐久、蓄力、诅咒限制和部分特效未齐，调查采矿仍使用菜单代理。

## 2026-12-12 实测

桌面 Edge 159.0.4402.55，macOS，独立临时配置。桌面专项实测构建 `index-Dsc6hJGd.js`，随后仅修改教学和旅行文字，补一项提示回归测试。当前预览 `index-CtQm41vs.js`，517 项测试通过。复测换装 9 处、冷启动和洞穴楼梯录像。录像使用 QA 设置起点，随后只按 W 和 S，脚下高度 10→12→10。导出的 9.3 秒视频按 30 FPS 编码，性能测量另跑。未操作玩家的日常存档、手机或原作目录。

| 范围 | 结果 |
|---|---|
| 第一章洞穴固定步长回放 | 相同的擦角路线，W19 镜头单步最大位移 0.88901 格，W20 为 0.07333 格。两条贴土边路线均无离地帧和高度变化。墓坑前进从高度 1 到 2，石阶从 10 到 12，全程无跳跃键。QA 只设置路线起点和方向。 |
| 全目录物件与接缝 | 扫描 342 个场景，29 个场景有 1,459 组同向坡面接缝。控制器双向步行 2,918 次。上方无碍 2,888 次均通过。上方有实体的 30 次中通过 11 次，第四章 3 张地图的 19 次未到目标中心。未修改地图。这些位置的原版通行预期仍需单独比对。 |
| 两种渲染后端 | WebGPU 和 WebGL2 各 6 段石木楼梯往返，每端单程合计 43 格。24 个单程没有离地或高度反转。矮石 2→2.5→2。草地高度 5、工作台两角 5.75。清草重载后保持清除。W19 的徒手返还整株断言与原表冲突，已分开测徒手、普通工具和园艺小铲。 |
| 装备和采集 | 第二章普通开局实测更衣、换手、卸下、重载、旅行。另用独立 QA 档补入后期物品。装备和采集脚本各 9 处检查。495 组物件参数与 52 条工具记录交叉测试。 |
| 帧间隔 | 普通第一章 WebGPU 键鼠行走和跳跃，每档 455 个间隔，约 7.58 秒。1440×900、2880×1800 均为 60.00 FPS，浏览器帧时间戳 P99 均 16.8 ms。实际回调间隔 P99 分别 24.5、20.2 ms，每档各 1 次超过 25 ms。没有高刷屏或长时战斗测量。 |
| 音频与首载 | Opus、AAC 均通过五场景、三次跳落与六次走跑脚步检查。测量覆盖 Web Audio 启动，未测扬声器。首载解锁音频前 5.97 MiB、111 个请求，FCP 76 ms。更新提示后首载 5.97 MiB、111 个请求，FCP 48 ms。新增 66 个模型按需加载，基础清单预算 308 MiB，装备模型另计 48 MiB。 |
| 进度 | 离线推演 44 + 38 + 43 + 21 项委托，假定能到达地点、找到摆放空间并获胜。独立辅助测试覆盖第一章前三次交付。完整四章连续游玩尚未验证。 |

## 复测

先在 `engine/` 运行[交接文档 §3](../HANDOFF.md) 五项检查，改动原始映射时先执行 `node scripts/sync-real-assets.mjs`。下列命令使用已启动的本机预览与安装 Playwright 的本机路径，帧率测试单独执行。

```sh
export DQB_BASE=http://127.0.0.1:4188/
export DQB_PLAYWRIGHT=/tmp/dqb-cold/package.json
DQB_STAIRS_REPORT=/tmp/dqb-seams.json npm run test -- stair-seams
node scripts/audit-progression.mjs
node qa/desktop.mjs
node qa/edge-motion.mjs
node qa/stairs.mjs
DQB_WEBGL=1 DQB_QA_OUT=/tmp/dqb-stairs-gl node qa/stairs.mjs
node qa/cave-parts.mjs
DQB_WEBGL=1 DQB_QA_OUT=/tmp/dqb-cave-gl node qa/cave-parts.mjs
node qa/equipment.mjs
node qa/hardness.mjs
node qa/scene-audio.mjs
node qa/scene-audio.mjs --aac
node qa/cold-desktop.mjs
node qa/desktop-frames.mjs
node qa/desktop-walk.mjs --stairs
```
