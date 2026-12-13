# 02 · 运行时架构与对齐波次

## 1. 运行时

- `engine/src/main.ts`：URL/装配入口（qa 句柄、scale、world/chapter）。
- `engine/src/game/`：play/chapters/scene/cutscene/combat/quest/rooms/save/melee/boss…
- `engine/src/world/`：terrain-real / terrain-scaled / biomap-island / chunk-manager / mesher / part-collision。
- `engine/src/render/`：renderer / block-material / cutscene-camera / monster-impact / monster-death。
- `engine/src/ui/`：HUD / 布局 / 背包地图屏 / quest-blueprint / credits / opening-video。
- `engine/src/audio/`：SoundSystem / footsteps / codec probe / combat-sounds / chapter-bgm。

## 2. 对齐波次

| 波次 | 主题 | 关键证据 |
|---|---|---|
| W1–W2 | 运行时脊柱、fixture | `README-WAVE2.md` |
| W3–W9 | 真实表/图集/角色/图标/音频 | `README-WAVE3..9.md` |
| W10–W18 | 连续地图、世界生成、过场 | `README-WAVE16/17/18-*.md` |
| W19–W24 | 音画、移动、楼梯、牢门、据点 | `README-WAVE19..24-*.md` |
| W25 | 连续地图 + 剧情任务 | `README-WAVE25-*.md` |
| W26 | 近战判定/受击/死亡 | `README-WAVE26-*.md` |
| W27 | 同档续跑 #2–#9 | `README-WAVE27-WEB.md` |
| W28 | 工作室蓝图 #10 | 本仓库 `logs/2026-12-13-w28-q10.md` |

## 3. 验证层级

1. `npm run check`：TypeScript strict。
2. `DQB_RECOVERY=1 DQB_WORLD_SEEDS=1 npm run test`：单元/集成/种子/恢复。
3. `npm run build`：生产构建；按 manifest 裁剪。
4. `verify-wave8-assets.mjs`：清单/音频/BGP/关卡/BGM。
5. `verify-wave9-matrix.mjs`：章节任务/起始关/owner 体模。
6. 浏览器 QA：headless Playwright；真实键鼠 + QA 读数；回执 JSON。
7. 同档主线：`qa/w27-mainline.mjs`；存档导出/注入；逐项记录自然/辅助。

## 4. 当前边界

- 四章自然通关未验收；证据仍是局部实走 + 预置条件拼合。
- 战斗残差：投射物连续碰撞、AccessTarget 优先级、斜坡、首领特殊碰撞、临时霸体、动态倍率、防御反弹。
- 内容残差：口型/专属动作、95 宝箱、11 个缺露天地面场景、钓鱼完整战斗、分区 BGM。
- 平台残差：安卓真机、慢网、90/120 Hz 实显。
