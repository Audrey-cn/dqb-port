# DQB Port — 勇者斗龙 建造者 three.js 移植方案

## 一、目标

将《勇者斗恶龙 建造者》(DQB1) 的**玩法行为**移植为可运行的 three.js 程序：
- 体素网格与挖掘/放置
- 房间判定与评级
- NPC 对话与任务
- 战斗系统
- 昼夜循环
- 存档/读档

**原则：** 行为优先于美术还原，资源全部程序化生成，体积尽量小。

---

## 二、工程结构

```
~/项目/dqb-port/
├── original/              # 原版资源（只读参考）
│   └── DRAGON QUEST BUILDERS 2.zip
├── DRAGON QUEST BUILDERS.rar  # 原版 RAR 源包
├── src/
│   ├── core/              # 引擎层
│   │   ├── game.js         # 主循环 + 子系统装配
│   │   ├── time.js         # 昼夜循环
│   │   └── save.js         # 存档/读档
│   ├── world/             # 世界层
│   │   ├── blocks.js       # 方块定义表
│   │   ├── chunk.js        # 16×64×16 区块
│   │   ├── mesher.js       # 区块网格生成
│   │   └── world.js        # 世界管理（区块加载/卸载）
│   ├── player/            # 玩家层
│   │   ├── controller.js   # AABB 碰撞 + 移动
│   │   ├── interaction.js  # DDA 射线 + 挖掘/放置
│   │   └── inventory.js    # 物品栏
│   ├── render/            # 渲染层
│   │   └── textures.js     # 程序化纹理图集
│   ├── game/              # 玩法层
│   │   ├── npc.js          # NPC 系统
│   │   ├── quest.js        # 任务系统
│   │   ├── combat.js       # 战斗系统
│   │   ├── crafting.js     # 合成系统
│   │   └── room.js         # 房间检测
│   └── ui/                # UI 层
│       └── hud.js          # HUD 渲染
├── index.html              # 入口
├── README.md               # 本文档
└── .gitignore
```

---

## 三、移植策略

### 3.1 渲染层

- **纹理：** 程序化生成 128×64 图集（`TILE=16`，`ATLAS_COLS=8`），所有方块共用一张 `MeshLambertMaterial`
- **光照：** `AmbientLight(0xffffff, 0.7)` + `DirectionalLight(0xffffff, 0..7)@(50,100,50)`
- **阴影：** 关闭（性能优先）
- **雾效：** `Fog(0x87ceeb, 30, 80)`
- **渲染距离：** 3 区块

### 3.2 世界层

- **区块：** 16×64×16 `Uint8Array`，索引 `x + z*16 + y*256`
- **地形生成：** `height = floor(8 + 4sin(x*0.1) + 4cos(z*0.1) + 2sin((x+z)*0.05))`
- **方块层：** y0 STONE / y<height-1 DIRT / y==height-1 GRASS / y>=height AIR
- **材质：** 21 种方块（AIR/DIRT/GRASS/STONE/SAND/WOOD/PLANK/BRICK/STONEBRICK/GLASS/WATER/LAVA/TORCH/DOOR/WINDOW/ROOF/FLOOR/TABLE/CHEST/FURNACE/CRAFTING）

### 3.3 玩家层

- **物理常量：**
  - `GRAVITY=24`
  - `JUMP_SPEED=9`
  - `MOVE_SPEED=5.5`
  - `SPRINT_MULT=1.6`
  - `PLAYER_HEIGHT=1.7`
  - `PLAYER_RADIUS=0.3`
  - `EYE_HEIGHT=1.6`
  - `MAX_FALL_SPEED=50`
- **碰撞：** AABB 包围盒（半径 0.3，高度 1.7）
- **交互：** DDA 射线，`REACH_DISTANCE=5`

### 3.4 游戏系统

#### NPC 系统
- 4 种 NPC：elder（村长）、merchant（商人）、builder（建筑师）、kid（小孩）
- 生成：30 秒间隔，上限 10 个，半径 10-30
- 交互：5 格内按键触发
- 对话树：3 句对白/任务

#### 任务系统
- 5 个任务：gather_wood、gather_stone、build_house、explore_cave、kill_slime
- 类型：`item`（收集物品）/ `kill`（击杀敌人）
- 过期：300-600 秒

#### 战斗系统
- 3 种敌人：slime（绿色，hp10）、skeleton（白色，hp20）、treant（深绿，hp35）
- AI：16 格内追踪
- 掉落：DIRT×5 / STONE×5 / WOOD×8
- 生成：30 秒间隔，上限 8 个

#### 合成系统
- 13 个配方：木板、石砖、砖块、玻璃、屋顶、地板、桌子、箱子
- 解锁机制：`build` 任务完成后解锁高级配方

#### 房间检测
- 3 档评级：简易棚（10 方块/4 墙）、标准房（30/8）、豪华宅（100/20）
- 封闭性检测：扫描 6 面是否全封闭

### 3.5 时间系统

- `DAY_LENGTH=120` 秒
- 5 帧插值：黎明 → 白天 → 黄昏 → 夜晚 → 午夜
- 天空色/环境光/平行光动态插值

### 3.6 存档系统

- localStorage，key `'dqb_save'`
- 60 秒自动存档
- `version: 1`

---

## 四、关键常量速查

| 类别 | 常量 | 值 |
|------|------|-----|
| 区块 | `CHUNK_SIZE` | 16 |
| 区块 | `CHUNK_HEIGHT` | 64 |
| 纹理 | `TILE` | 16 |
| 纹理 | `ATLAS_COLS` | 8 |
| 玩家 | `GRAVITY` | 24 |
| 玩家 | `JUMP_SPEED` | 9 |
| 玩家 | `MOVE_SPEED` | 5.5 |
| 玩家 | `SPRINT_MULT` | 1.6 |
| 玩家 | `PLAYER_HEIGHT` | 1.7 |
| 玩家 | `PLAYER_RADIUS` | 0.3 |
| 玩家 | `EYE_HEIGHT` | 1.6 |
| 玩家 | `MAX_FALL_SPEED` | 50 |
| 相机 | FOV | 75 |
| 相机 | near | 0.1 |
| 相机 | far | 1000 |
| 光照 | 环境光 | 0xffffff, 0.7 |
| 光照 | 平行光 | 0xffffff, 0.7 |
| 雾效 | 颜色 | 0x87ceeb |
| 雾效 | 近/远 | 30/80 |
| 渲染 | 渲染距离 | 3 区块 |
| 交互 | `REACH_DISTANCE` | 5 |
| 物品栏 | 槽位数 | 9 |
| 物品栏 | `maxStack` | 64 |
| 时间 | `DAY_LENGTH` | 120 |
| 存档 | 自动存档间隔 | 60 秒 |
| 存档 | key | `'dqb_save'` |
| NPC | 生成间隔 | 30 秒 |
| NPC | 上限 | 10 |
| NPC | 交互距离 | 5 格 |
| NPC | 清理距离 | 50 格 |
| 敌人 | 生成间隔 | 30 秒 |
| 敌人 | 上限 | 8 |
| 敌人 | 追踪距离 | 16 格 |

---

## 五、方块表（id 0-20）

| ID | 名称 | 颜色 |
|----|------|------|
| 0 | AIR | — |
| 1 | DIRT | 0x8B4513 |
| 2 | GRASS | 0x228B22 |
| 3 | STONE | 0x808080 |
| 4 | SAND | 0xF4A460 |
| 5 | WOOD | 0xDEB887 |
| 6 | PLANK | 0xD2691E |
| 7 | BRICK | 0xB22222 |
| 8 | STONEBRICK | 0x696969 |
| 9 | GLASS | 0xE0FFFF |
| 10 | WATER | 0x4169E1 |
| 11 | LAVA | 0xFF4500 |
| 12 | TORCH | 0xFFD700 |
| 13 | DOOR | 0x8B4513 |
| 14 | WINDOW | 0x87CEEB |
| 15 | ROOF | 0xB22222 |
| 16 | FLOOR | 0xD2691E |
| 17 | TABLE | 0xDEB887 |
| 18 | CHEST | 0x8B4513 |
| 19 | FURNACE | 0x696969 |
| 20 | CRAFTING | 0x808080 |

---

## 六、合成配方表

| 材料 | 产出 |
|------|------|
| WOOD×1 | PLANK×4 |
| STONE×4 | STONEBRICK×4 |
| SAND×4 | BRICK×4 |
| SAND×2 | GLASS×1 |
| PLANK×4 | ROOF×2 |
| PLANK×4 | FLOOR×2 |
| PLANK×4 | TABLE×1 |
| PLANK×8 | CHEST×1 |

---

## 七、任务表

| 任务 | 类型 | 目标 | 奖励 | 时限 |
|------|------|------|------|------|
| gather_wood | item | WOOD×20 | PLANK×10 | 300s |
| gather_stone | item | STONE×20 | STONEBRICK×10 | 300s |
| build_house | item | 5×5 封闭空间 | DIRT×50 | 600s |
| explore_cave | item | y<10 到达 | GLASS×5 | 300s |
| kill_slime | kill | slime×5 | DIRT×30 | 300s |

---

## 八、NPC 类型表

| 类型 | 颜色 | 对白数 | 任务 |
|------|------|--------|------|
| elder | 0x8B4513 | 3 | gather_wood, build_house |
| merchant | 0x4169E1 | 3 | — |
| builder | 0x228B22 | 3 | build_house |
| kid | 0xFF6347 | 3 | — |

---

## 九、敌人类型表

| 类型 | 颜色 | HP | 速度 | 伤害 | 掉落 |
|------|------|----|------|------|------|
| slime | 0x00ff00 | 10 | 2 | 2 | DIRT×5 |
| skeleton | 0xffffff | 20 | 3 | 3 | STONE×5 |
| treant | 0x225500 | 35 | 1 | 5 | WOOD×8 |

---

## 十、下一步

1. **重建工程** — 从 session history 恢复 18 个 JS 文件
2. **初始化 git** — 已有，继续
3. **添加远程仓库** — GitHub/GitLab
4. **逐步推进** — 按模块测试，每完成一个系统跑一次 `node --check`