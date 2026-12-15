# 04 · 已踩过的坑（先读再改代码）

> 改任何数值/坐标/阈值前，先查 `docs/12-assumption-register.md`；原数据优先与争议先问用户的规则见 `AGENTS.md` §1。

## 资产/数据

1. **图标不是 `item._Icon`**：用 `art/icons/index.json` 的 item→icon→png，运行时按图集块裁剪；`ite_*` 不映射。
2. **255 = bgPart 格**：地形里 255 不渲染为方块，由 BGParts 模型覆盖；不要让 mesher 当普通方块。
3. **旧 GLB 逆绑定矩阵**：只对有旧版标记且确实需要修复的角色做转换；BGParts 保留材质，避免重复绘制。
4. **DQBW 同 magic 分流**：fixture 20 字节头 / 真实 32 字节头 + u8 cells + 8 字节记录；不能互读。
5. **item/block 名称在 joined 表**：`Item._Name` 是 StringLiteral id，不是本地化对象。

## 世界/房间

6. **房间是门种子 2D 泛洪**：门锚点需 `resolveDoorSeed`；不要用方块中心/数组下标猜。
7. **BGParts 放置方向**：床 part 97 `dir0` 朝 **−z**；蓝图/自动施工按预览公式，不要按 +x 假设。
8. **11 个原始场景缺露天地面**：普通模式临时补地；验收要标注。
9. **生物群系 id 只能近似**：biomemap PNG 只恢复色相簇，不能恢复真实 id。

## 输入/HUD

10. **指针锁吞 HUD 点击**：采集/挥击后先 `Escape`，再点「制作 C」「委托 J」。
11. **`hidden` 被 `display:flex` 覆盖**：判断面板是否可见用 `:not([hidden])` 或 offsetParent。
12. **CSS font 简写吞 `calc(var())`**：UI 布局调试注意。
13. **空槽占位文本要清**：背包/HUD 渲染前清空，避免旧值。

## 任务/音频

14. **#6 完成场景 after 脚本异步**：面板行可能保持 `ready`；以 `qaChapterQuests()` 实时 phase 为准。
15. **交易双重扣料**：`turnInQuest` 与事件 TRADE 的协作；验收要看背包实际变化。
16. **旧版音频解码失真**：保留 clHCA + 双编码结果，不要用旧产物覆盖。
17. **不要开 `Network.setCacheDisabled` 测冷启动**：会重复下载 GLB，wire 虚增 2–3 倍。

## 构建/工具

18. **`npm run preview` 服务 `dist/`**：新表/新资产不重建测不到；`npm run dev` 直接服务 `public/`。
19. **Vite build 按 manifest 裁剪**：新资产必须走 `sync-real-assets.mjs`，未登记会 404。
20. **`npm run build` 会写 `dist/`**：并行 Agent 不要同时 build；主会话统一构建。
21. **Python 必须落盘 `-I -B` 跑**：禁止 `python -c`/heredoc/重定向；审批门会卡。
22. **测试读二进制**：`tests/node-shims.d.ts` 补 `readFileSync(path): Buffer`。

## 记录/流程

23. **`/tmp` 会丢**：截图/回执/日志复制进 `artifacts/`。
24. **可见 Edge 窗口**：默认 headless；前台调试先申请。
25. **未跟踪工作区**：不要假设 HEAD 能还原；不要清理未跟踪文件。
