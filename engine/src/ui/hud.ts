import './console-skin.css';
import { DialoguePage } from './dialogue-page';
import { renderQuestList } from './quest-list';
import { craftSummary } from './item-counts';
import { hint, hintBadge, hintLabel, onHintModeChange, type ActionId } from './hints';
import { inputMode } from '../core/input/mode';
/**
 * HUD contract + the wave-3 plain DOM presentation (Stage 3B console skin).
 *
 * `Hud` is the behaviour surface PlaySession drives; `PlainHud` is the plain
 * DOM/CSS presentation and is also the graceful fallback when the real uGUI
 * layout payload (real/ui/ui.json) cannot be loaded. The layout-driven
 * presentation lives in `layout-hud.ts` and implements the same `Hud` contract.
 *
 * Stage 3B（局内核心 4 屏主机化）：两套 HUD 共用本文件的 console 套件
 * （`installHudConsoleSkin()` + `buildStatusCluster()` + `buildMapFrame()` +
 * `renderConsoleHotbar()` + `buildConsoleCraftPanel()`/`renderConsoleCraftList()`），
 * 皮肤 9-slice 全部来自 console-skin.css 的 dq-* 令牌（原版精灵 BS_HUD_HP /
 * BS_HUD_Bread / BS_HUD_CAMP / BS_HUD_LV / SP_Button70 / BS_HUD_Window /
 * BS_Item_Selected 等，切片值见 console-sprites.json，A 原数据）。
 * 位置、间距、响应式缩放 = B 网页适配；几何约束见
 * logs/agents/20261214-console-core4.md 的 852×393 自查表。
 */
import type { InventorySlot } from '../game/inventory';

export interface HotbarView {
  slots: readonly (InventorySlot | null)[];
  overflow: number;
  selected: number;
  itemName: (itemId: number) => string;
  /** Same-origin item icon URL (wave 5.1), null when unavailable. */
  iconUrl?: (itemId: number) => string | null;
}

export interface CraftMaterialView {
  name: string;
  need: number;
  have: number;
  reservedFor?: number;
}

export interface CraftEntry {
  recipeId: number;
  productName: string;
  productCount: number;
  productStock: number;
  category: string;
  status: 'ok' | 'locked-stage' | 'missing-materials' | 'missing-station';
  statusText: string;
  canCraft: boolean;
  materials: readonly CraftMaterialView[];
  stations: readonly string[];
  /** Same-origin product icon URL (real/icons/<icon>.png), null when absent. */
  iconUrl?: string | null;
  /** Same-origin icon URLs for the materials, parallel to `materials`. */
  materialIcons?: readonly (string | null)[];
}

export interface HudEvents {
  onCraft(recipeId: number): void;
  onOpenCraft?(stationId?:number): void;
  onJourney?(): void;
  onOpenEquipment?(): void;
  onToggleStationless(enabled: boolean): void;
  onSave(): void;
  onSelectSlot(index: number): void;
  onToggleQuests(): void;
}

export interface DialogueView {
  delay?:number;
  onReveal?:()=>void;
  decline?:{label:string;run:()=>void};
  sound?: 0 | 1 | 2 | 127;
  onSound?: (cue:string|null)=>void;
  speaker: string;
  text: string;
  /** 1-based line index / total. */
  index: number;
  total: number;
  actionLabel: string | null;
  actionEnabled: boolean;
  onNext: () => void;
  onClose: () => void;
  onAction: () => void;
}

export interface QuestEntryView {
  id: number;
  title: string;
  owner: string;
  type: number;
  phase: 'locked' | 'available' | 'active' | 'ready' | 'completed';
  condition: string;
  reward: string;
  action?: () => void;
  actionLabel?:string;
  talk?:()=>void;
  tasks?:readonly {label:string;run?:()=>void;note?:string}[];
  hint?: string;
  guide?: string[];
}

/**
 * Behaviour surface driven by PlaySession. Both presentations (layout-driven
 * and plain DOM) implement exactly this; the methods and their semantics are
 * the wave-3 contract and must not change.
 */
export interface Hud {
  readonly isCraftOpen: boolean;
  readonly isQuestOpen: boolean;
  readonly isDialogueOpen: boolean;
  /** Any modal layer that should pause movement and swallow canvas clicks. */
  readonly isMenuOpen: boolean;
  setPlayerHp(hp: number, max: number): void;
  setFullness?(percent:number,effects:string):void;
  setPrompt(text: string): void;
  setQuestLine(text: string): void;
  /** Wave 7: persistent chapter label (chapter N · name · progress). */
  setChapterLabel(text: string): void;
  /**
   * Wave 7: full-screen chapter-clear curtain. `opacity` 0 hides it; a
   * non-empty caption is drawn on top (the phase machine reports stub phases
   * through `toast`, not here).
   */
  setChapterCurtain(opacity: number, caption?: string,color?:'black'|'white'): void;
  tickDialogue(dt:number):void;
  finishDialogue():boolean;
  showDialogue(view: DialogueView): void;
  hideDialogue(): void;
  closeDialogue(): void;
  setQuestEntries(entries: readonly QuestEntryView[]): void;
  toggleQuests(open?: boolean): void;
  setHotbar(view: HotbarView): void;
  setTarget(text: string): void;
  setRoom(text: string): void;
  toast(text: string, kind?: 'info' | 'warn' | 'good'): void;
  setSaveStatus(text: string): void;
  toggleCraft(open?: boolean, stationId?:number): void;
  setCraftEntries(entries: readonly CraftEntry[]): void;
}

/* ==========================================================================
   Stage 3B console kit — shared by PlainHud and LayoutHud
   ========================================================================== */

/** Console layout overrides injected once (styles.css is not ours to edit). */
const HUD_CONSOLE_CSS = `
/* ---- 2026-12-14 终版定稿 #1.4：HP/饱腹度温润配色（--dq-color-*） ----
 * 色族出处：console-skin.css 采样（A）——羊皮纸 #ecdabd、金 #a89544/#e2c76a、
 * BS_Gauge_Bread 采样 #eb836b；具体混色为本表 B 适配（暖金/象牙白满量、
 * 暖珊瑚/暗玫瑰低量、暖麦色饱腹度），规避 BS_Gauge_Bread 原图高饱和亮红。 */
:root {
  --dq-color-hp-fill: #f2e4bb;        /* 满量：温润暖金/象牙白（B，族源 parchment/gold 采样） */
  --dq-color-hp-fill-deep: #d9c187;   /* 满量渐变下缘（B） */
  --dq-color-hp-low: #c2705f;         /* 低量：暖珊瑚（B，对照 BS_Gauge_Bread #eb836b 降饱和） */
  --dq-color-hp-low-deep: #9c4f52;    /* 低量：暗玫瑰（B） */
  --dq-color-full-fill: #e8c98e;      /* 饱腹度：暖麦色（B，族源 gold 采样） */
  --dq-color-full-fill-deep: #cfa968; /* 饱腹度渐变下缘（B） */
  --dq-color-full-low: #b98a52;       /* 饱腹度低量：深麦琥珀（B） */
  --dq-color-hp-text: #f6efdc;        /* 数字：象牙白（B） */
  --dq-color-hp-text-low: #e08a70;    /* 低量数字：暖珊瑚（B，替代 #ff8b7a 亮红） */
}
.game-hud .player-hp {
  position: absolute;
  left: max(8px, env(safe-area-inset-left));
  top: calc(max(8px, env(safe-area-inset-top)) + 28px * var(--dq-ui-scale) + 24px);
  /* styles.css 基线遗留 bottom:92px（(0,2,1) 特异性压过本块）；top+bottom 同时
   * 生效会把盒子拉伸到 y≈301，破坏几何 QA 盒模型；显式归零。 */
  bottom: auto;
  /* 定宽 272s（v2.0 起自 232s 放宽 +40s）：HP/饱腹数字行在 232s 内仅剩 28s，
   * 「15/50」≈40s 被 ellipsis 截成「1·」（2026-12-14 v1.5 复核微瑕 #1）。272s 下
   * HP 行文本区 68s、饱腹行 94s，「255/255」/「饱食 100%」均全显。菜单徽章/抽屉以
   * left:calc(100% + 8px) 锚定在簇右侧，宽度固定后其盒坐标可解析推算
   * （几何安全距表见 logs/agents/20261214-jrpg-menu.md，Wc 以本值为准）。 */
  width: calc(272px * var(--dq-ui-scale));
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(4px * var(--dq-ui-scale));
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
}
.game-hud .player-hp .dq-hp-row,
.game-hud .player-hp .dq-full-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: calc(6px * var(--dq-ui-scale));
  /* 图标 38s + 8s 间隙 = 46s 起排：图标不再压住条左缘（旧 38s 排布让 47s 图标
   * 与条重叠 9s——即“双图标叠加”观感的一部分）。 */
  padding-left: calc(46px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-gauge__icon {
  left: 0;
  width: calc(38px * var(--dq-ui-scale));
  height: calc(23px * var(--dq-ui-scale));
  transform: translateY(-50%);
}
/* 饱腹度行图标必须是面包（旧规则 .dq-gauge--bread .dq-gauge__icon 因图标是
 * gauge 的兄弟节点永不命中 → 两行都渲染 HP 图标 = “双 HP 图标”根因）。
 * 这里按行类名覆盖为 BS_Icon_Bread，每行各只出现一次图标。 */
.game-hud .player-hp .dq-full-row .dq-gauge__icon {
  width: calc(34px * var(--dq-ui-scale));
  height: calc(22px * var(--dq-ui-scale));
  background-image: var(--dq-img-bread);
}
.game-hud .player-hp .dq-gauge {
  width: calc(152px * var(--dq-ui-scale));
  flex: 0 1 auto;
  min-width: calc(72px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-full-row .dq-gauge {
  width: calc(126px * var(--dq-ui-scale));
  min-width: calc(60px * var(--dq-ui-scale));
}
/* 填充条：保留 BS_Gauge_HP / BS_Gauge_Bread 原切片形状（A，mask=原图 alpha），
 * 色相改走 --dq-color-* 温润调（B，见 :root 注释）；原图高饱和亮红不再直贴。 */
.game-hud .player-hp .dq-gauge__fill {
  background: linear-gradient(180deg, var(--dq-color-hp-fill), var(--dq-color-hp-fill-deep));
  background-image: none;
  -webkit-mask-image: var(--dq-img-hp-gauge);
  mask-image: var(--dq-img-hp-gauge);
  -webkit-mask-size: 100% 100%;
  mask-size: 100% 100%;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  transition: background 0.25s linear;
}
.game-hud .player-hp .dq-gauge.is-low .dq-gauge__fill {
  background: linear-gradient(180deg, var(--dq-color-hp-low), var(--dq-color-hp-low-deep));
}
.game-hud .player-hp .dq-full-row .dq-gauge .dq-gauge__fill {
  -webkit-mask-image: var(--dq-img-bread-gauge);
  mask-image: var(--dq-img-bread-gauge);
  background: linear-gradient(180deg, var(--dq-color-full-fill), var(--dq-color-full-fill-deep));
}
.game-hud .player-hp .dq-full-row .dq-gauge.is-low .dq-gauge__fill {
  background: linear-gradient(180deg, var(--dq-color-full-low), var(--dq-color-full-low));
}
.game-hud .player-hp .dq-hp-text {
  font: 700 calc(13px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-hp-text, #f6efdc);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
  white-space: nowrap;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.game-hud .player-hp .dq-hp-text.dq-hp-low { color: var(--dq-color-hp-text-low, #e08a70); }
.game-hud .player-hp .dq-badge-row {
  display: flex;
  align-items: center;
  gap: calc(4px * var(--dq-ui-scale));
  margin-top: calc(2px * var(--dq-ui-scale));
  overflow: hidden;
}
.game-hud .player-hp .dq-badge-row .dq-badge { flex: 0 1 auto; min-width: 0; }
.game-hud .player-hp .dq-badge-text {
  font: 700 calc(13px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #ffe08a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
  flex: 0 1 auto;
  min-width: 0;
  max-width: calc(150px * var(--dq-ui-scale));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* top-right map mini frame (clear of the touch fan and the 全屏/键位 pair).
   高度钉在 68 设计 px：852x393 (scale .72) 底边 y≈91，915x412 (scale .78) 底边
   y≈95——即使扇形 140% 极端缩放（最高卫星上沿 ≈91/104px）也留有余量。 */
.game-hud .hud-map-frame {
  position: absolute;
  right: max(8px, env(safe-area-inset-right));
  top: calc(max(8px, env(safe-area-inset-top)) + 34px);
  width: calc(176px * var(--dq-ui-scale));
  height: calc(68px * var(--dq-ui-scale));
  display: flex;
  flex-direction: column;
  padding: calc(6px * var(--dq-ui-scale)) calc(10px * var(--dq-ui-scale));
  gap: calc(2px * var(--dq-ui-scale));
  z-index: 6;
}
.game-hud .hud-map-frame .hud-map-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  font: 700 calc(12px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #ffe08a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}
.game-hud .hud-map-frame .hud-map-head .hud-map-key {
  font-size: calc(11px * var(--dq-ui-scale));
  color: var(--dq-color-text-dim, #c9b98e);
}
.game-hud .hud-map-frame .hud-map-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: calc(2px * var(--dq-ui-scale));
  padding-left: calc(6px * var(--dq-ui-scale));
  border-left: calc(2px * var(--dq-ui-scale)) solid rgba(226, 199, 106, 0.45);
}
.game-hud .hud-map-frame .hud-map-region {
  font: 700 calc(14px * var(--dq-ui-scale)) / 1.15 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-text, #f6efdc);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.game-hud .hud-map-frame .hud-map-sub {
  font: 500 calc(11px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-text-dim, #c9b98e);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.game-hud .hud-map-frame .save-status {
  position: static;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: none;
  font-size: calc(10px * var(--dq-ui-scale));
  color: var(--dq-color-text-dim, #9fb4c7);
}
/* ===== 2026-12-14 终版定稿 #1：JRPG 单键折叠菜单（Skill §1 Principle 6）=====
 * 5 根横屏银条（旅行/委托/制作/装备/保存，旧 .hud-btn × 5）已从常态 HUD 彻底
 * 删除；常态只剩 1 颗「菜单」徽章钮（clamp(36px,9vmin,44px)），锚定在左上
 * 血条/徽章簇右侧（同簇、不独占一行），点击展开羊皮纸/蓝金抽屉。 */
/* The badge and drawer live inside .game-hud (pointer-events: none); they must
 * re-enable hit-testing themselves. The deleted .hud-buttons container used to
 * provide this for the 5 silver bars — losing it made the badge unclickable and
 * the floating stick zone swallowed every tap (2026-12-14 收版 QA 实测). */
.game-hud .hud-btn.hud-menu-badge,
.game-hud .hud-menu-drawer {
  pointer-events: auto;
}

.game-hud .hud-btn.hud-menu-badge {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  width: clamp(36px, 9vmin, 44px);
  min-width: 0;
  height: clamp(36px, 9vmin, 44px);
  min-height: 0;
  padding: 0;
  border: 1px solid rgba(226, 199, 106, 0.45);
  border-image: none;
  border-radius: 10px;
  /* DQ 复古柔和：羊皮纸/暖金、羽化微边、低透明不抢戏（fill ≈0.55）。 */
  background: linear-gradient(180deg, rgba(236, 218, 189, 0.55), rgba(160, 142, 116, 0.5));
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(236, 218, 189, 0.18);
  color: var(--dq-color-ink, #2a2118);
  font: 700 calc(12px * var(--dq-ui-scale)) / 1 var(--dq-font-console, system-ui), sans-serif;
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.35);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  cursor: pointer;
  touch-action: manipulation;
}
.game-hud .hud-btn.hud-menu-badge .dq-menu-badge__key {
  font: 700 calc(8px * var(--dq-ui-scale)) / 1 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-deep, #6b5a1f);
  background: rgba(236, 218, 189, 0.55);
  border-radius: 4px;
  padding: 1px 3px;
}
.game-hud .hud-btn.hud-menu-badge .dq-menu-badge__key:empty { display: none; }
.game-hud .hud-btn.hud-menu-badge:hover,
.game-hud .hud-btn.hud-menu-badge:focus-visible { filter: brightness(1.1); outline: none; }
.game-hud .hud-btn.hud-menu-badge:active { filter: brightness(1.18); }
.game-hud .hud-btn.hud-menu-badge.is-open {
  background: linear-gradient(180deg, rgba(236, 218, 189, 0.8), rgba(160, 142, 116, 0.72));
  box-shadow: 0 0 0 1px rgba(226, 199, 106, 0.85), 0 4px 12px rgba(0, 0, 0, 0.4);
}
/* 抽屉：DQ 羊皮纸/蓝金主机面板；max-width 上限防大屏拉伸。 */
.game-hud .player-hp .hud-menu-drawer {
  position: absolute;
  left: calc(100% + 8px);
  top: calc(clamp(36px, 9vmin, 44px) + 6px);
  width: min(92vw, 420px);
  max-width: min(92vw, 420px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: calc(6px * var(--dq-ui-scale));
  padding: calc(8px * var(--dq-ui-scale));
  border: calc(2px * var(--dq-ui-scale)) solid rgba(168, 149, 68, 0.85);
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(22, 26, 34, 0.96), rgba(13, 18, 26, 0.96));
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55);
  z-index: 30;
}
.game-hud .player-hp .hud-menu-drawer[hidden] { display: none; }
.game-hud .player-hp .dq-menu-title {
  font: 700 calc(13px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #e2c76a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
  letter-spacing: 0.18em;
  padding-left: calc(4px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-menu-grid {
  /* 3 列 × 2 行：852×393 抽屉底缘 y≈288，距热键栏顶（y≈334）≥45px，
   * 不与底部热键栏相交（2 列 × 3 行会压进热键栏 ~16px，弃用）。 */
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  gap: calc(6px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-menu-entry {
  min-height: 56px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: calc(8px * var(--dq-ui-scale));
  padding: 0 calc(12px * var(--dq-ui-scale));
  border: 1px solid rgba(226, 199, 106, 0.5);
  border-radius: 10px;
  background: linear-gradient(180deg, rgba(236, 218, 189, 0.92), rgba(214, 190, 152, 0.92));
  color: var(--dq-color-ink, #2a2118);
  font: 700 calc(15px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  cursor: pointer;
  touch-action: manipulation;
}
.game-hud .player-hp .dq-menu-entry:hover,
.game-hud .player-hp .dq-menu-entry:focus-visible { filter: brightness(1.08); outline: none; }
.game-hud .player-hp .dq-menu-entry:active { filter: brightness(1.15); }
.game-hud .player-hp .dq-menu-entry__icon { font-size: calc(18px * var(--dq-ui-scale)); line-height: 1; }
.game-hud .player-hp .dq-menu-entry__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.game-hud .player-hp .dq-menu-quick-row {
  display: flex;
  gap: calc(6px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-menu-quick {
  flex: 1 1 0;
  min-width: 0;
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 calc(6px * var(--dq-ui-scale));
  border: 1px solid rgba(226, 199, 106, 0.45);
  border-radius: 8px;
  background: rgba(236, 218, 189, 0.18);
  color: var(--dq-color-text, #f6efdc);
  font: 600 calc(12px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  cursor: pointer;
  touch-action: manipulation;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.game-hud .player-hp .dq-menu-quick:hover,
.game-hud .player-hp .dq-menu-quick:focus-visible { filter: brightness(1.12); outline: none; }
.game-hud .player-hp .dq-menu-quick:active { filter: brightness(1.2); }
/* bottom hotbar: wood-gold 9-slice strip (BS_HUD_Window) + SP_Button70 cells.
 * 2026-12-14 三硬伤修复 3（定稿规格）：height clamp(42px,11vh,54px) +
 * max-width min(56vw,460px) 居中底部（border-box，含 9-slice 边框）。
 * BS_HUD_Window(26)/SP_Button70(89) 切片按 0.35/0.08 系数收细——原 1:1 切片
 * 边框占 26s/89s 像素，42..54px 条高根本放不下；收细后条盒即定稿包围盒。
 * bottom:16px 使栏顶 y≥333.8(852x393)/350.7(915x412)/650(1280x720)，与三球
 * 扇形包围盒（旧间距脚印口径 y≤324/337.5/554.6）零相交且 ≥8px 安全距；与浮
 * 动摇杆环（x≤179/188/239）水平间距 ≥16px。 */
.game-hud .hotbar {
  bottom: max(16px, env(safe-area-inset-bottom));
  height: clamp(42px, 11vh, 54px);
  max-width: min(56vw, 460px);
  box-sizing: border-box;
  align-items: center;
  gap: calc(4px * var(--dq-ui-scale));
  padding: calc(2px * var(--dq-ui-scale)) calc(4px * var(--dq-ui-scale));
  border-width: calc(var(--dq-slice-window) * 1px * var(--dq-ui-scale) * 0.35);
  border-style: solid;
  border-color: transparent;
  border-image-source: var(--dq-img-window-base);
  border-image-slice: var(--dq-slice-window) fill;
  border-image-width: calc(var(--dq-slice-window) * 1px * var(--dq-ui-scale) * 0.35);
  border-image-repeat: stretch;
  background-color: rgba(13, 18, 26, 0.5);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
}
.game-hud .hotbar .hotbar-selected-name {
  position: absolute;
  left: 50%;
  top: auto;
  bottom: calc(100% + 4px);
  transform: translateX(-50%);
  white-space: nowrap;
}
.game-hud .hotbar-slot {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 0;
  min-width: 0;
  height: 100%;
  flex: 0 0 auto;
  border-width: 0 calc(var(--dq-slice-btn) * 1px * var(--dq-ui-scale) * 0.08);
  border-style: solid;
  border-color: transparent;
  border-image-source: var(--dq-img-btn);
  border-image-slice: 0 var(--dq-slice-btn) 0 var(--dq-slice-btn) fill;
  border-image-width: 0 calc(var(--dq-slice-btn) * 1px * var(--dq-ui-scale) * 0.08);
  border-image-repeat: stretch;
  border-radius: 0;
  background: rgba(8, 12, 18, 0.45);
  padding: 0 calc(1.5px * var(--dq-ui-scale));
  box-sizing: border-box;
}
.game-hud .hotbar-slot.selected {
  border-color: transparent;
  background: rgba(60, 48, 18, 0.55);
  box-shadow: none;
}
.game-hud .hotbar-slot .dq-select-frame {
  inset: calc(-3px * var(--dq-ui-scale));
}
.game-hud .slot-icon {
  width: 88%;
  height: 88%;
  object-fit: contain;
  image-rendering: auto;
}
.game-hud .slot-key {
  position: absolute;
  left: calc(1px * var(--dq-ui-scale));
  top: 0;
  font: 700 calc(9px * var(--dq-ui-scale)) / 1 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #e6c76a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}
.game-hud .slot-key[hidden] { display: none; }
.game-hud .slot-name {
  display: none;
}
.game-hud .slot-count {
  position: absolute;
  right: calc(1px * var(--dq-ui-scale));
  bottom: 0;
  font: 700 calc(10px * var(--dq-ui-scale)) / 1 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #ffe08a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}
/* craft panel console chrome */
.craft-panel.dq-console-craft,
.quest-panel.dq-console-craft {
  border: 0;
  border-radius: 0;
  background-color: rgba(10, 15, 23, 0.92);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
}
.craft-panel.dq-console-craft .craft-header,
.quest-panel.dq-console-craft .craft-header {
  border: 0;
  background: none;
}
.craft-panel.dq-console-craft .craft-header h2 {
  display: inline-flex;
  align-items: center;
  min-height: calc(38px * var(--dq-ui-scale));
  margin: 0;
  padding: 0 calc(26px * var(--dq-ui-scale));
  border-width: 0 calc(var(--dq-slice-title-l) * 1px * var(--dq-ui-scale));
  border-style: solid;
  border-color: transparent;
  border-image-source: var(--dq-img-title-plate);
  border-image-slice: 0 var(--dq-slice-title-l) 0 var(--dq-slice-title-l) fill;
  border-image-width: 0 calc(var(--dq-slice-title-l) * 1px * var(--dq-ui-scale));
  border-image-repeat: stretch;
  color: var(--dq-color-gold-bright, #ffe08a);
  font-size: calc(15px * var(--dq-ui-scale));
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}
.craft-panel.dq-console-craft .craft-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: calc(4px * var(--dq-ui-scale));
  padding: calc(4px * var(--dq-ui-scale)) calc(10px * var(--dq-ui-scale));
}
.craft-panel.dq-console-craft .craft-tabs .dq-tab {
  min-height: calc(30px * var(--dq-ui-scale));
  padding: 0 calc(12px * var(--dq-ui-scale));
  font-size: calc(12px * var(--dq-ui-scale));
}
.craft-panel.dq-console-craft .craft-body {
  display: flex;
  gap: calc(10px * var(--dq-ui-scale));
  min-height: 0;
  padding: 0 calc(10px * var(--dq-ui-scale));
}
.craft-panel.dq-console-craft .craft-list {
  flex: 1 1 58%;
  min-width: 0;
  border: 0;
  background-color: rgba(6, 10, 18, 0.55);
}
.craft-panel.dq-console-craft .craft-detail {
  flex: 1 1 42%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(6px * var(--dq-ui-scale));
  padding: calc(12px * var(--dq-ui-scale));
  background-color: var(--dq-color-parchment, #e7d6ac);
  background-image: var(--dq-img-panel-tile);
  background-repeat: repeat;
  background-size: calc(32px * var(--dq-ui-scale)) calc(32px * var(--dq-ui-scale));
  color: var(--dq-color-ink, #392916);
  font-size: calc(12px * var(--dq-ui-scale));
}
.craft-panel.dq-console-craft .craft-detail .craft-detail-title {
  font: 700 calc(15px * var(--dq-ui-scale)) / 1.25 var(--dq-font-console, system-ui), sans-serif;
  color: #392916;
}
.craft-panel.dq-console-craft .craft-detail .craft-detail-sub {
  font-size: calc(11px * var(--dq-ui-scale));
  color: #6b5432;
}
.craft-panel.dq-console-craft .craft-detail .craft-mat-row {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--dq-ui-scale));
  font-size: calc(12px * var(--dq-ui-scale));
}
.craft-panel.dq-console-craft .craft-detail .craft-mat-row .mat-count { margin-left: auto; font-weight: 700; }
.craft-panel.dq-console-craft .craft-detail .craft-mat-row.missing .mat-count,
.craft-panel.dq-console-craft .craft-detail .craft-mat-row.missing .mat-name { color: #b2261c; }
.craft-panel.dq-console-craft .craft-detail .craft-mat-row.enough .mat-count { color: #1f7a34; }
.craft-panel.dq-console-craft .craft-row {
  border-width: 0 calc(var(--dq-slice-btn) * 1px * var(--dq-ui-scale) * 0.4);
  border-style: solid;
  border-color: transparent;
  border-image-source: var(--dq-img-btn);
  border-image-slice: 0 var(--dq-slice-btn) 0 var(--dq-slice-btn) fill;
  border-image-width: 0 calc(var(--dq-slice-btn) * 1px * var(--dq-ui-scale) * 0.4);
  border-image-repeat: stretch;
  border-radius: 0;
}
.craft-panel.dq-console-craft .craft-row.is-selected {
  border-image-source: var(--dq-img-select-push);
  background: rgba(74, 58, 26, 0.5);
}
.craft-panel.dq-console-craft .craft-material.missing { color: #ffb3a5; border-color: rgba(255, 120, 100, 0.55); }
.craft-panel.dq-console-craft .craft-material.enough { color: #b9f0c2; border-color: rgba(110, 220, 140, 0.5); }
.craft-panel.dq-console-craft .craft-btn {
  border-width: 0 calc(var(--dq-slice-btn-make) * 1px * var(--dq-ui-scale) * 0.5);
  border-style: solid;
  border-color: transparent;
  border-image-source: var(--dq-img-btn-make);
  border-image-slice: 0 var(--dq-slice-btn-make) 0 var(--dq-slice-btn-make) fill;
  border-image-width: 0 calc(var(--dq-slice-btn-make) * 1px * var(--dq-ui-scale) * 0.5);
  border-image-repeat: stretch;
  border-radius: 0;
  background: none;
  color: var(--dq-color-gold-bright, #ffe08a);
  font-weight: 700;
}
/* 详情栏（方格纸/羊皮纸浅底）上的「制作」钮：金色字 + 透明底在浅底上对比
 * ~1.5:1，v1.5 复核微瑕 #2c。改为墨色字 + 深描边 + 奶油底（B 网页适配；
 * 原版按钮切片无浅底场景证据），保 9-slice 形体但换高对比配色。 */
.craft-panel.dq-console-craft .craft-detail .craft-btn {
  border: 2px solid rgba(57, 41, 22, 0.85);
  border-image: none;
  border-radius: calc(10px * var(--dq-ui-scale));
  background: linear-gradient(180deg, rgba(255, 252, 240, 0.95), rgba(233, 216, 178, 0.95));
  color: #392916;
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.5);
}
.craft-panel.dq-console-craft .craft-detail .craft-btn:disabled {
  opacity: 0.55;
  color: #6b5432;
}
.craft-panel.dq-console-craft .craft-detail .craft-btn:not(:disabled):hover {
  filter: brightness(1.06);
}
.craft-panel.dq-console-craft .craft-detail .craft-btn:not(:disabled):active {
  filter: brightness(0.94);
}
/* 弹窗 max-width 上限：防超宽大屏拉伸变形（2026-12-14 三硬伤修复 3 尾项）。
 * craft/quest 基线 width min(92vw, 860/760px) 已有上限，这里显式再钉一层。 */
.craft-panel.dq-console-craft,
.quest-panel.dq-console-craft {
  max-width: min(92vw, 900px);
}
/* 交互提示/目标行上移到热键栏之上（热键栏按定稿规格下沉到 bottom:16px 后，
 * 基线 styles.css 的 bottom:28/53px 会与热键栏包围盒重叠）。 */
body:not(.diagnostics) .game-hud .interact-prompt {
  top: auto;
  bottom: calc(max(16px, env(safe-area-inset-bottom)) + clamp(42px, 11vh, 54px) + 8px);
}
body:not(.diagnostics) .game-hud .target-line {
  top: auto;
  bottom: calc(max(16px, env(safe-area-inset-bottom)) + clamp(42px, 11vh, 54px) + 8px);
  max-width: min(30vw, 260px);
}
/* ===== 2026-12-14 终版定稿 #1.3：右上精简 =====
 * 「全屏 / 自定义键位」已被抽屉底栏吸收（data-menu="fullscreen"/"customize"），
 * 常态右上只留 跳过 + 小地图框（二者零相交，盒坐标见
 * logs/agents/20261214-jrpg-menu.md 几何安全距表）。
 * 按钮 DOM 在 touch-controls.ts（并行代理域，不可编辑）：这里以 CSS 隐去；
 * 若该侧已从源上移除按钮，本条为空操作。 */
body:has(.game-hud) .touch-btn.expand,
body:has(.game-hud) .touch-btn.customize {
  display: none !important;
}
`;

let hudSkinInstalled = false;

/** Inject the Stage 3B console layout overrides once (idempotent). */
export function installHudConsoleSkin(): void {
  if (hudSkinInstalled) return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) return;
  if (doc.getElementById('dq-hud-console')) {
    hudSkinInstalled = true;
    return;
  }
  const style = doc.createElement('style');
  style.id = 'dq-hud-console';
  style.textContent = HUD_CONSOLE_CSS;
  (doc.head ?? doc.documentElement).appendChild(style);
  hudSkinInstalled = true;
}

/** Top-left status cluster: heart HP + bread fullness + camp/LV badges. */
/**
 * 2026-12-14 三硬伤修复 2：`play.ts` 的房间扫描会把调试英文灌进
 * `hud.setRoom()`（如 `room: — (no door bgPart in the scan window …)`、
 * `room: — (no room) · 3 door record(s) …`、`room: enclosed 5x4, no match · …`）。
 * 玩家可见面（状态徽章 / 小地图副行）只留中文短标签；纯调试 tail（括号原因、
 * cells / door side / door record 摘要）剥除。正常内容（已是中文的房间名等）原样保留。
 * 诊断模式的 `.room-status` 仍显示原文（debug 用途）。
 */
export function sanitizeRoomText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return '';
  const match = /^room:\s*([\s\S]*)$/i.exec(trimmed);
  if (match === null) return trimmed;
  let rest = match[1];
  // 技术 tail 从第一个 " · "（cells / door side / door record 摘要）截断。
  const dot = rest.indexOf(' · ');
  if (dot >= 0) rest = rest.slice(0, dot);
  // 调试括号 tail（失败原因）截断。
  const paren = rest.indexOf(' (');
  if (paren >= 0) rest = rest.slice(0, paren);
  const name = rest.trim();
  if (name.length === 0 || name === '—') return '房间：—';
  if (/^enclosed\s/i.test(name)) return '房间：未匹配';
  if (/^no room/i.test(name)) return '房间：—';
  return `房间：${name}`;
}

/* ==========================================================================
   JRPG 单键折叠菜单（2026-12-14 终版定稿 #1 · Skill §1 Principle 6）
   ========================================================================== */

/** Drawer entry callbacks — 全部复用现有事件面，不新增跨文件契约。 */
export interface MenuHubHandlers {
  /** 背包：dq:open-inventory（主会话需接线一行，见日志）。 */
  onBag(): void;
  onEquip(): void;
  onCraft(): void;
  onQuests(): void;
  onJourney(): void;
  onSave(): void;
  /** 自定义键位：dq:customize-touch（main.ts:584 已有监听）。 */
  onCustomize(): void;
  /** 画质切换：dq:cycle-quality + window.dqbGraphics 桥尽力而为。 */
  onQuality(): void;
  onFullscreen(): void;
}

export interface MenuHub {
  badge: HTMLButtonElement;
  drawer: HTMLElement;
  readonly isOpen: boolean;
  setOpen(open: boolean): void;
  toggle(): void;
  /** 三态文案重绘（keyboard 键帽 / touch 零字母 / gamepad 徽章）。 */
  refresh(): void;
}

/** 画质切换：无既有事件面 → 派发 dq:cycle-quality（主会话接线一行），
 *  同时尽力走 main.ts 常驻 window.dqbGraphics 桥（未接线时按钮无副作用）。 */
export function cycleGraphicsQuality(): void {
  const bridge = (globalThis as {
    window?: { dqbGraphics?: { quality?: string; setQuality?: (tier: 'low' | 'medium' | 'high') => void } };
  }).window;
  window.dispatchEvent(new CustomEvent('dq:cycle-quality'));
  const api = bridge?.dqbGraphics;
  if (api === undefined || typeof api.setQuality !== 'function') return;
  const order = ['low', 'medium', 'high'] as const;
  const current = api.quality ?? 'medium';
  const index = order.indexOf(current as (typeof order)[number]);
  api.setQuality(order[(index + 1) % order.length]);
}

/** 全屏切换（与 touch-controls.ts 的 全屏 钮同一 API；抽屉底栏入口自含）。 */
export function toggleDocumentFullscreen(): void {
  const doc = globalThis.document;
  if (doc === undefined || !doc.fullscreenEnabled) return;
  if (doc.fullscreenElement !== null) {
    void doc.exitFullscreen().catch(() => undefined);
  } else {
    void doc.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  }
}

interface MenuEntrySpec {
  /** QA 选择器 data-menu / data-entry 值（qa/v15-final-visual.mjs 消费）。 */
  id: string;
  icon: string;
  action: ActionId | null;
  label: string;
  run: () => void;
}

/**
 * Build the collapsible menu hub: ONE 菜单 badge beside the top-left status
 * cluster + a parchment/blue-gold drawer (6 main entries ≥56px + 3 quick
 * chips). Tap outside or the badge again closes; open state feeds `isMenuOpen`
 * so the combat touch layer hides 100% (play.ts:1736/1746 聚合消费)。
 */
export function buildMenuHub(handlers: MenuHubHandlers, clusterRoot: HTMLElement): MenuHub {
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'hud-btn hud-menu-badge';
  badge.dataset.menuBadge = '';
  const badgeLabel = document.createElement('span');
  badgeLabel.className = 'dq-menu-badge__label';
  const badgeKey = document.createElement('span');
  badgeKey.className = 'dq-menu-badge__key';
  badge.append(badgeLabel, badgeKey);

  const drawer = document.createElement('div');
  drawer.className = 'hud-menu-drawer dq-menu-drawer';
  drawer.dataset.menuDrawer = '';
  drawer.hidden = true;

  const title = document.createElement('div');
  title.className = 'dq-menu-title';
  title.textContent = '菜单';
  const grid = document.createElement('div');
  grid.className = 'dq-menu-grid';
  const quickRow = document.createElement('div');
  quickRow.className = 'dq-menu-quick-row';
  drawer.append(title, grid, quickRow);

  let open = false;
  const hub: MenuHub = {
    badge,
    drawer,
    get isOpen(): boolean {
      return open;
    },
    setOpen(next: boolean): void {
      if (open === next) return;
      open = next;
      drawer.hidden = !next;
      badge.classList.toggle('is-open', next);
      badge.setAttribute('aria-expanded', String(next));
      if (next && document.pointerLockElement !== null) document.exitPointerLock();
    },
    toggle(): void {
      hub.setOpen(!open);
    },
    refresh(): void {
      badgeLabel.textContent = hintLabel('menu');
      const key = hintBadge('menu');
      if (badgeKey.textContent !== key) badgeKey.textContent = key;
      const label = hint('menu');
      badge.title = label;
      badge.setAttribute('aria-label', label);
      for (const entry of entryButtons) entry.paint();
      for (const chip of quickButtons) chip.paint();
    },
  };

  const entryButtons: { paint(): void }[] = [];
  const quickButtons: { paint(): void }[] = [];

  const specs: MenuEntrySpec[] = [
    { id: 'bag', icon: '🎒', action: 'inventory', label: '', run: handlers.onBag },
    { id: 'equip', icon: '🛡', action: 'equip', label: '', run: handlers.onEquip },
    { id: 'craft', icon: '🔨', action: 'craft', label: '', run: handlers.onCraft },
    { id: 'quests', icon: '📜', action: 'quests', label: '', run: handlers.onQuests },
    { id: 'journey', icon: '🌀', action: 'journey', label: '', run: handlers.onJourney },
    { id: 'save', icon: '💾', action: 'save', label: '', run: handlers.onSave },
  ];
  for (const spec of specs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dq-menu-entry';
    button.dataset.menu = spec.id;
    button.dataset.entry = spec.id;
    const icon = document.createElement('span');
    icon.className = 'dq-menu-entry__icon';
    icon.textContent = spec.icon;
    const label = document.createElement('span');
    label.className = 'dq-menu-entry__label';
    button.append(icon, label);
    button.addEventListener('click', () => {
      hub.setOpen(false);
      spec.run();
    });
    grid.append(button);
    entryButtons.push({
      paint(): void {
        const text = spec.action === null ? spec.label : hint(spec.action);
        label.textContent = text;
        button.title = text;
        button.setAttribute('aria-label', text);
      },
    });
  }

  const quickSpecs: { id: string; action: ActionId | null; label: string; run: () => void }[] = [
    { id: 'customize', action: 'customize', label: '', run: handlers.onCustomize },
    { id: 'quality', action: null, label: '画质切换', run: handlers.onQuality },
    { id: 'fullscreen', action: 'fullscreen', label: '', run: handlers.onFullscreen },
  ];
  for (const spec of quickSpecs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dq-menu-quick';
    button.dataset.menu = spec.id;
    button.dataset.entry = spec.id;
    button.addEventListener('click', () => {
      hub.setOpen(false);
      spec.run();
    });
    quickRow.append(button);
    quickButtons.push({
      paint(): void {
        const text = spec.action === null ? spec.label : hint(spec.action);
        button.textContent = text;
        button.title = text;
        button.setAttribute('aria-label', text);
      },
    });
  }

  badge.addEventListener('click', (event) => {
    event.stopPropagation();
    hub.toggle();
  });
  drawer.addEventListener('pointerdown', (event) => event.stopPropagation());
  // 点外部空白 = 收起（capture=false 气泡段；entry/badge 内部已 stopPropagation）。
  document.addEventListener('pointerdown', (event) => {
    if (!open) return;
    const target = event.target as Node | null;
    if (target !== null && (drawer.contains(target) || badge.contains(target))) return;
    hub.setOpen(false);
  });

  clusterRoot.append(badge, drawer);
  hub.refresh();
  return hub;
}

export interface StatusCluster {
  root: HTMLElement;
  setHp(hp: number, max: number): void;
  setFullness(percent: number, effects: string): void;
  setRoom(text: string): void;
  setChapter(text: string): void;
}

export function buildStatusCluster(): StatusCluster {
  const root = document.createElement('div');
  root.className = 'player-hp';

  const hpRow = document.createElement('div');
  hpRow.className = 'dq-hp-row';
  const hpIcon = document.createElement('span');
  hpIcon.className = 'dq-gauge__icon';
  const hpGauge = document.createElement('div');
  hpGauge.className = 'dq-gauge';
  const hpFill = document.createElement('div');
  hpFill.className = 'dq-gauge__fill';
  hpGauge.appendChild(hpFill);
  const hpText = document.createElement('span');
  hpText.className = 'dq-hp-text';
  hpRow.append(hpIcon, hpGauge, hpText);

  const fullRow = document.createElement('div');
  fullRow.className = 'dq-full-row';
  const breadIcon = document.createElement('span');
  breadIcon.className = 'dq-gauge__icon';
  const breadGauge = document.createElement('div');
  breadGauge.className = 'dq-gauge dq-gauge--bread';
  const breadFill = document.createElement('div');
  breadFill.className = 'dq-gauge__fill';
  breadGauge.appendChild(breadFill);
  const fullText = document.createElement('span');
  fullText.className = 'dq-hp-text';
  fullRow.append(breadIcon, breadGauge, fullText);

  const badgeRow = document.createElement('div');
  badgeRow.className = 'dq-badge-row';
  const camp = document.createElement('span');
  camp.className = 'dq-badge dq-badge--camp';
  const campText = document.createElement('span');
  campText.className = 'dq-badge-text';
  const lv = document.createElement('span');
  lv.className = 'dq-badge dq-badge--lv';
  const lvText = document.createElement('span');
  lvText.className = 'dq-badge-text';
  badgeRow.append(camp, campText, lv, lvText);

  root.append(hpRow, fullRow, badgeRow);

  return {
    root,
    setHp(hp, max) {
      const ratio = max > 0 ? Math.max(0, Math.min(1, hp / max)) : 0;
      hpFill.style.width = `${(ratio * 100).toFixed(0)}%`;
      hpText.classList.toggle('dq-hp-low', ratio <= 0.3);
      // 低量换暖珊瑚/暗玫瑰色阶（--dq-color-hp-low*），满量温润暖金/象牙白。
      hpGauge.classList.toggle('is-low', ratio <= 0.3);
      hpText.textContent = `${Math.max(0, hp)}/${max}`;
    },
    setFullness(percent, effects) {
      const clamped = Math.max(0, Math.min(100, percent));
      breadFill.style.width = `${clamped.toFixed(0)}%`;
      fullText.textContent = `饱食 ${clamped.toFixed(0)}%${effects}`;
      fullText.classList.toggle('dq-hp-low', clamped < 20);
      breadGauge.classList.toggle('is-low', clamped < 20);
    },
    setRoom(text) {
      campText.textContent = text;
      campText.hidden = text.length === 0;
      camp.hidden = text.length === 0;
    },
    setChapter(text) {
      // 据点等级数值在 Hud 契约中无字段（B 适配）：徽章位以章节短标签代位。
      const short = text.split('·')[0]?.trim() ?? '';
      lvText.textContent = short;
      lvText.hidden = short.length === 0;
      lv.hidden = short.length === 0;
    },
  };
}

/** Top-right map mini frame (region card + save footer). */
export interface MapFrame {
  root: HTMLElement;
  setRegion(text: string): void;
  setSub(text: string): void;
  saveEl: HTMLElement;
}

export function buildMapFrame(): MapFrame {
  const root = document.createElement('div');
  root.className = 'hud-map-frame dq-panel--navy';
  const head = document.createElement('div');
  head.className = 'hud-map-head';
  const headLabel = document.createElement('span');
  headLabel.textContent = hint('map');
  const headKey = document.createElement('span');
  headKey.className = 'hud-map-key';
  headKey.textContent = hintBadge('map');
  head.append(headLabel, headKey);
  const body = document.createElement('div');
  body.className = 'hud-map-body';
  const region = document.createElement('div');
  region.className = 'hud-map-region';
  region.textContent = '—';
  const sub = document.createElement('div');
  sub.className = 'hud-map-sub';
  body.append(region, sub);
  const saveEl = document.createElement('div');
  saveEl.className = 'save-status';
  saveEl.textContent = '保存：—';
  root.append(head, body, saveEl);
  return {
    root,
    saveEl,
    setRegion(text) {
      if (region.textContent !== text) region.textContent = text.length > 0 ? text : '—';
    },
    setSub(text) {
      if (sub.textContent !== text) {
        sub.textContent = text;
        sub.hidden = text.length === 0;
      }
    },
  };
}

/**
 * Console hotbar renderer: BS_HUD_Window strip + SP_Button70 cells +
 * BS_Item_Selected cursor + hi-res icons. Slot index badges follow the live
 * input mode: keyboard 1..9 keycaps, gamepad LB/RB on the ends, touch hidden
 * (zero keyboard letters — static guard in tests/input-modes.test.ts).
 */
export function renderConsoleHotbar(
  hotbarEl: HTMLElement,
  view: HotbarView,
  onSelect: (index: number) => void,
  nameEl?: HTMLElement,
): void {
  const mode = inputMode();
  hotbarEl.replaceChildren();
  if (nameEl !== undefined) hotbarEl.append(nameEl);
  const narrow = window.innerHeight <= 620 || window.innerWidth <= 1000;
  /* 2026-12-14 三硬伤修复 3：槽框必须塞进定稿热键栏
   * height clamp(42px,11vh,54px) / max-width min(56vw,460px)（border-box）。
   * 条 9-slice 边框 26·s·0.35、槽 89·s·0.08 与 padding/gap 一并扣减：
   * 框边长 = min(条内容高, 每槽宽预算) 向下取整，三档视口实测 ≤27px。 */
  const stripH = Math.max(42, Math.min(54, Math.round(window.innerHeight * 0.11)));
  const maxW = Math.min(Math.round(window.innerWidth * 0.56), 460);
  const scaleRaw = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dq-ui-scale'));
  const s = Number.isFinite(scaleRaw) && scaleRaw > 0 ? scaleRaw : 1;
  const n = Math.max(1, view.slots.length);
  const byWidth = (maxW - 2 * 26 * s * 0.35 - 2 * 4 * s - (n - 1) * 4 * s) / n - 2 * 89 * s * 0.08 - 2 * 1.5 * s;
  const byHeight = stripH - 2 * 26 * s * 0.35 - 2 * 2 * s;
  const slotPx = Math.max(16, Math.floor(Math.min(byWidth, byHeight)));
  hotbarEl.classList.toggle('compact', narrow);
  if (nameEl !== undefined) {
    const selected = view.slots[view.selected] ?? null;
    const selectedName = selected === null ? '' : view.itemName(selected.item);
    nameEl.hidden = !narrow || selectedName.length === 0;
    nameEl.textContent = selectedName;
  }
  view.slots.forEach((slot, index) => {
    const cell = document.createElement('div');
    cell.className = `hotbar-slot${index === view.selected ? ' selected' : ''}`;
    cell.style.width = `${slotPx}px`;
    const frame = document.createElement('div');
    frame.className = 'slot-frame';
    frame.style.width = `${slotPx}px`;
    frame.style.height = `${slotPx}px`;
    if (index === view.selected) {
      const cursor = document.createElement('div');
      cursor.className = 'dq-select-frame dq-select-frame--eff';
      frame.appendChild(cursor);
    }
    const key = document.createElement('span');
    key.className = 'slot-key';
    if (mode === 'keyboard') {
      key.textContent = String(index + 1);
    } else if (mode === 'gamepad') {
      key.textContent = index === 0 ? 'LB' : index === view.slots.length - 1 ? 'RB' : '';
      key.hidden = key.textContent === '';
    } else {
      key.hidden = true;
    }
    const name = document.createElement('span');
    name.className = 'slot-name';
    const count = document.createElement('span');
    count.className = 'slot-count';
    let icon: HTMLImageElement | null = null;
    if (slot === null) {
      name.textContent = '—';
    } else {
      name.textContent = view.itemName(slot.item);
      count.textContent = `×${slot.count}`;
      const url = view.iconUrl === undefined ? null : view.iconUrl(slot.item);
      if (url !== null) {
        icon = document.createElement('img');
        icon.className = 'slot-icon';
        icon.src = url;
        icon.alt = '';
        icon.loading = 'lazy';
        icon.addEventListener('error', () => { icon!.hidden = true; });
      }
    }
    if (icon !== null) frame.appendChild(icon);
    cell.append(frame, key, name, count);
    cell.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      event.preventDefault();
      onSelect(index);
    });
    hotbarEl.append(cell);
  });
  if (view.overflow > 0) {
    const overflow = document.createElement('div');
    overflow.className = 'hotbar-overflow';
    overflow.textContent = `行囊 ${view.overflow} 种`;
    hotbarEl.append(overflow);
  }
}

/** Craft panel state shared by the list renderer (category tabs + selection). */
export interface ConsoleCraftState {
  query: string;
  category: string;
  selectedRecipe: number | null;
}

export interface ConsoleCraftHandlers {
  onCraft(recipeId: number): void;
  onSelect(recipeId: number): void;
}

/**
 * Console craft list: parchment detail card on the right (product + stations +
 * red/green material gaps + make button), recipe rows on the left. `countEl`
 * gets the "n / total 份配方" readout.
 */
export function renderConsoleCraftList(
  list: HTMLElement,
  countEl: HTMLElement,
  entries: readonly CraftEntry[],
  state: ConsoleCraftState,
  handlers: ConsoleCraftHandlers,
  detailEl?: HTMLElement,
): void {
  const query = state.query.trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    if (state.category !== '' && entry.category !== state.category) return false;
    if (query === '') return true;
    return (
      entry.productName.toLowerCase().includes(query) ||
      entry.statusText.toLowerCase().includes(query)
    );
  });
  countEl.textContent = `${filtered.length} / ${entries.length} 份配方`;
  const oldTop = list.scrollTop;
  list.replaceChildren();
  for (const entry of filtered) {
    const row = document.createElement('div');
    row.className = `craft-row ${entry.status}${entry.recipeId === state.selectedRecipe ? ' is-selected' : ''}`;
    row.dataset.recipe = String(entry.recipeId);
    row.tabIndex = 0;

    const icon = iconElement(entry.iconUrl ?? null, 'craft-icon');
    if (icon !== null) row.append(icon);
    else {
      const placeholder = document.createElement('div');
      placeholder.className = 'craft-icon';
      row.append(placeholder);
    }

    const main = document.createElement('div');
    main.className = 'craft-main';
    const title = document.createElement('div');
    title.className = 'craft-title';
    title.textContent = `${entry.productName} ×${entry.productCount}`;
    const meta = document.createElement('div');
    meta.className = 'craft-meta';
    const stationText = entry.stations.length === 0
      ? ''
      : ` · 工作台 ${entry.stations.slice(0, 3).join(' / ')}${entry.stations.length > 3 ? ` (+${entry.stations.length - 3})` : ''}`;
    meta.textContent = entry.category + stationText + (entry.productStock > 0 ? ` · 库存 ${entry.productStock}` : '');
    main.append(title, craftSummary(entry), meta);

    const mats = document.createElement('div');
    mats.className = 'craft-materials';
    entry.materials.forEach((material, index) => {
      const url = entry.materialIcons?.[index] ?? null;
      const chip = document.createElement('span');
      chip.className = `craft-material ${material.have >= material.need ? 'enough' : 'missing'}`;
      const chipIcon = iconElement(url, 'craft-material-icon');
      if (chipIcon !== null) chip.append(chipIcon);
      const text = document.createElement('span');
      text.textContent = materialTextFor(material);
      chip.append(text);
      mats.append(chip);
    });

    const button = document.createElement('button');
    button.className = 'craft-btn';
    button.textContent = '制作';
    button.disabled = !entry.canCraft;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      handlers.onCraft(entry.recipeId);
    });

    row.append(main, mats, button);
    row.addEventListener('click', () => handlers.onSelect(entry.recipeId));
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        handlers.onSelect(entry.recipeId);
      }
    });
    list.append(row);
  }
  list.scrollTop = oldTop;
  if (detailEl !== undefined) renderConsoleCraftDetail(detailEl, entries, state, handlers);
}

/** Right-hand recipe detail card (ui-lab-craft.png proportions, adapted). */
export function renderConsoleCraftDetail(
  detailEl: HTMLElement,
  entries: readonly CraftEntry[],
  state: ConsoleCraftState,
  handlers: ConsoleCraftHandlers,
): void {
  const entry = entries.find((candidate) => candidate.recipeId === state.selectedRecipe) ?? entries[0] ?? null;
  detailEl.replaceChildren();
  if (entry === null) {
    const empty = document.createElement('div');
    empty.className = 'craft-detail-sub';
    empty.textContent = '选择左侧配方查看详情。';
    detailEl.append(empty);
    return;
  }
  const title = document.createElement('div');
  title.className = 'craft-detail-title';
  title.textContent = `${entry.productName} ×${entry.productCount}`;
  const sub = document.createElement('div');
  sub.className = 'craft-detail-sub';
  sub.textContent = [entry.category, entry.statusText,
    entry.stations.length > 0 ? `工作台 ${entry.stations.join(' / ')}` : '',
    entry.productStock > 0 ? `库存 ${entry.productStock}` : '',
  ].filter(Boolean).join('　');
  detailEl.append(title, sub);
  const head = document.createElement('div');
  head.className = 'craft-detail-sub';
  head.textContent = `材料　必要 / 持有`;
  detailEl.append(head);
  entry.materials.forEach((material, index) => {
    const row = document.createElement('div');
    row.className = `craft-mat-row ${material.have >= material.need ? 'enough' : 'missing'}`;
    const icon = iconElement(entry.materialIcons?.[index] ?? null, 'craft-material-icon');
    if (icon !== null) row.append(icon);
    const name = document.createElement('span');
    name.className = 'mat-name';
    name.textContent = material.name;
    const count = document.createElement('span');
    count.className = 'mat-count';
    count.textContent = `${material.need} / ${material.have}${material.have < material.need ? '　缺' : ''}`;
    row.append(name, count);
    detailEl.append(row);
  });
  const button = document.createElement('button');
  button.className = 'craft-btn';
  button.textContent = hintLabel('craft');
  button.disabled = !entry.canCraft;
  button.addEventListener('click', () => handlers.onCraft(entry.recipeId));
  detailEl.append(button);
}

/** Red/green material chip text ("必要/持有" shape, compact). */
function materialTextFor(material: CraftMaterialView): string {
  return `${material.name} ${material.need}/${material.have}`;
}

/** Build the console craft panel shell (header + tabs + body + detail + foot). */
export function buildConsoleCraftPanel(
  handlers: { onClose(): void; onSearch(text: string): void; onStationless(enabled: boolean): void; onSelect(recipeId: number): void; onCraft(recipeId: number): void },
): {
  panel: HTMLElement;
  list: HTMLElement;
  count: HTMLElement;
  tabs: HTMLElement;
  detail: HTMLElement;
  foot: HTMLElement;
  search: HTMLInputElement;
  stationless: HTMLInputElement;
} {
  const panel = document.createElement('div');
  panel.className = 'craft-panel dq-console-craft dq-panel--navy';
  panel.hidden = true;

  const header = document.createElement('div');
  header.className = 'craft-header';
  const title = document.createElement('h2');
  title.textContent = '制作';
  const close = document.createElement('button');
  close.className = 'craft-close';
  close.textContent = hint('cancel');
  close.addEventListener('click', () => handlers.onClose());
  header.append(title, close);

  const tabs = document.createElement('div');
  tabs.className = 'craft-tabs';

  const controls = document.createElement('div');
  controls.className = 'craft-controls';
  const search = document.createElement('input');
  search.id = 'craft-search';
  search.type = 'search';
  search.placeholder = '搜索成品名称';
  search.addEventListener('input', () => handlers.onSearch(search.value));
  const stationlessWrap = document.createElement('label');
  stationlessWrap.className = 'craft-stationless';
  const stationless = document.createElement('input');
  stationless.id = 'craft-stationless';
  stationless.type = 'checkbox';
  stationless.addEventListener('change', () => handlers.onStationless(stationless.checked));
  stationlessWrap.append(stationless, ' 便携制作（省略工作台）');
  controls.append(search, stationlessWrap);

  const count = document.createElement('div');
  count.id = 'craft-count';
  count.className = 'craft-count';

  const body = document.createElement('div');
  body.className = 'craft-body';
  const list = document.createElement('div');
  list.id = 'craft-list';
  list.className = 'craft-list';
  const detail = document.createElement('div');
  detail.className = 'craft-detail';
  body.append(list, detail);

  const foot = document.createElement('div');
  foot.className = 'craft-foot';

  panel.append(header, tabs, controls, count, body, foot);
  panel.addEventListener('pointerdown', (event) => event.stopPropagation());
  return { panel, list, count, tabs, detail, foot, search, stationless };
}

/** Category tab row over the hidden category select state. */
export function renderCraftTabs(
  tabs: HTMLElement,
  entries: readonly CraftEntry[],
  current: string,
  onPick: (category: string) => void,
): void {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
  tabs.replaceChildren();
  const all = document.createElement('button');
  all.type = 'button';
  all.className = `dq-tab${current === '' ? ' is-current' : ''}`;
  all.textContent = `全部 (${entries.length})`;
  all.addEventListener('click', () => onPick(''));
  tabs.append(all);
  for (const [category, count] of counts) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `dq-tab${current === category ? ' is-current' : ''}`;
    tab.textContent = `${category} (${count})`;
    tab.addEventListener('click', () => onPick(category));
    tabs.append(tab);
  }
}

/** Wave-3 plain DOM presentation (kept as-is; also the layout-load fallback). */
export class PlainHud implements Hud {
  private readonly events: HudEvents;
  private readonly root: HTMLElement;
  private readonly hotbarEl: HTMLElement;
  private readonly hotbarNameEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly roomEl: HTMLElement;
  private readonly craftPanel: HTMLElement;
  private readonly craftList: HTMLElement;
  private readonly craftSearch: HTMLInputElement;
  private readonly craftCount: HTMLElement;
  private readonly craftTabs: HTMLElement;
  private readonly craftDetail: HTMLElement;
  private readonly cluster: StatusCluster;
  private readonly mapFrame: MapFrame;
  private readonly menuHub: MenuHub;
  private readonly promptEl: HTMLElement;
  private readonly questLineEl: HTMLElement;
  private readonly chapterLabelEl: HTMLElement;
  private readonly chapterCurtainEl: HTMLElement;
  private readonly chapterCurtainCaptionEl: HTMLElement;
  private readonly dialogueEl: HTMLElement;
  private readonly dialogueSpeakerEl: HTMLElement;
  private readonly dialogueTextEl: HTMLElement;
  private readonly dialogueMetaEl: HTMLElement;
  private readonly dialogueNextButton: HTMLButtonElement;
  private readonly dialogueActionButton: HTMLButtonElement;
  private readonly questPanel: HTMLElement;
  private readonly questListEl: HTMLElement;
  private readonly dialogueClose: HTMLButtonElement;
  private questFoot!: HTMLElement;
  private craftFoot!: HTMLElement;

  private entries: readonly CraftEntry[] = [];
  private craftState: ConsoleCraftState = { query: '', category: '', selectedRecipe: null };
  private toastTimer = 0;
  private craftOpen = false;
  private questOpen = false;
  private readonly page:DialoguePage;
  private dialogueOpen = false;
  private dialogueCloseOnClose: (() => void) | null = null;

  constructor(events: HudEvents) {
    this.events = events;
    installHudConsoleSkin();

    this.root = document.createElement('div');
    this.root.id = 'game-hud';
    this.root.className = 'game-hud';

    const crosshair = document.createElement('div');
    crosshair.className = 'crosshair';
    crosshair.append(crosshairBar(), crosshairBar());

    this.targetEl = document.createElement('div');
    this.targetEl.className = 'target-line';

    this.roomEl = document.createElement('div');
    this.roomEl.className = 'room-status';

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    this.toastEl.hidden = true;

    this.hotbarNameEl = document.createElement('div');
    this.hotbarNameEl.className = 'hotbar-selected-name';
    this.hotbarNameEl.hidden = true;

    this.hotbarEl = document.createElement('div');
    this.hotbarEl.className = 'hotbar';

    this.cluster = buildStatusCluster();
    this.mapFrame = buildMapFrame();

    this.promptEl = document.createElement('div');
    this.promptEl.className = 'interact-prompt';

    this.questLineEl = document.createElement('div');
    this.questLineEl.className = 'quest-line';

    this.chapterLabelEl = document.createElement('div');
    this.chapterLabelEl.className = 'chapter-label';
    this.chapterLabelEl.hidden = true;
    this.chapterCurtainCaptionEl = document.createElement('div');
    this.chapterCurtainCaptionEl.className = 'chapter-curtain-caption';
    this.chapterCurtainEl = document.createElement('div');
    this.chapterCurtainEl.className = 'chapter-curtain';
    this.chapterCurtainEl.hidden = true;
    this.chapterCurtainEl.append(this.chapterCurtainCaptionEl);

    this.dialogueSpeakerEl = document.createElement('div');
    this.dialogueSpeakerEl.className = 'dialogue-speaker';
    this.dialogueTextEl = document.createElement('div');
    this.dialogueTextEl.className = 'dialogue-text';
    this.dialogueMetaEl = document.createElement('div');
    this.dialogueMetaEl.className = 'dialogue-meta';
    this.dialogueNextButton = document.createElement('button');
    this.dialogueNextButton.className = 'dialogue-btn';
    this.dialogueNextButton.textContent = hint('confirm');
    this.dialogueActionButton = document.createElement('button');
    this.dialogueActionButton.className = 'dialogue-btn action';
    this.dialogueActionButton.hidden = true;
    const dialogueClose = document.createElement('button');
    dialogueClose.className = 'dialogue-btn';
    dialogueClose.textContent = hint('cancel');
    this.dialogueClose = dialogueClose;
    const dialogueButtons = document.createElement('div');
    dialogueButtons.className = 'dialogue-buttons';
    dialogueButtons.append(this.dialogueNextButton, this.dialogueActionButton, dialogueClose);
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'dialogue-box';
    this.dialogueEl.hidden = true;
    this.dialogueEl.append(
      this.dialogueSpeakerEl,
      this.dialogueTextEl,
      this.dialogueMetaEl,
      dialogueButtons,
    );
    this.page=new DialoguePage(this.dialogueEl,this.dialogueTextEl,this.dialogueNextButton,this.dialogueActionButton);
    dialogueClose.addEventListener('click', () => this.closeDialogue());

    // 2026-12-14 终版定稿 #1：5 根银条已删除 → 唯一常驻「菜单」徽章 + 抽屉。
    this.menuHub = buildMenuHub({
      onBag: () => window.dispatchEvent(new CustomEvent('dq:open-inventory')),
      onEquip: () => this.events.onOpenEquipment?.(),
      onCraft: () => this.toggleCraft(),
      onQuests: () => this.events.onToggleQuests(),
      onJourney: () => this.events.onJourney?.(),
      onSave: () => this.events.onSave(),
      onCustomize: () => window.dispatchEvent(new CustomEvent('dq:customize-touch')),
      onQuality: () => cycleGraphicsQuality(),
      onFullscreen: () => toggleDocumentFullscreen(),
    }, this.cluster.root);

    const craft = buildConsoleCraftPanel({
      onClose: () => this.toggleCraft(false),
      onSearch: (text) => { this.craftState.query = text; this.renderCraftList(); },
      onStationless: (enabled) => {
        this.events.onToggleStationless(enabled);
        this.renderCraftList();
      },
      onSelect: (recipeId) => { this.craftState.selectedRecipe = recipeId; this.renderCraftList(); },
      onCraft: (recipeId) => this.events.onCraft(recipeId),
    });
    this.craftPanel = craft.panel;
    this.craftList = craft.list;
    this.craftCount = craft.count;
    this.craftTabs = craft.tabs;
    this.craftDetail = craft.detail;
    this.craftSearch = craft.search;
    this.craftFoot = craft.foot;
    this.questPanel = this.buildQuestPanel();

    this.root.append(
      crosshair,
      this.targetEl,
      this.roomEl,
      this.toastEl,
      this.cluster.root,
      this.mapFrame.root,
      this.promptEl,
      this.questLineEl,
      this.chapterLabelEl,
      this.hotbarEl,
    );
    document.body.append(this.root, this.craftPanel, this.questPanel, this.dialogueEl, this.chapterCurtainEl);

    this.questListEl = requireElement<HTMLElement>(this.questPanel, '#quest-list');

    this.syncHintLabels();
    onHintModeChange(() => this.syncHintLabels());
  }

  get isCraftOpen(): boolean {
    return this.craftOpen;
  }

  get isQuestOpen(): boolean {
    return this.questOpen;
  }

  get isDialogueOpen(): boolean {
    return this.dialogueOpen;
  }

  /** Any modal layer that should pause movement and swallow canvas clicks.
   *  2026-12-14 终版定稿 #1：折叠抽屉展开也算菜单态（play.ts:1736 的
   *  `menuOpen` 聚合本 getter → 战斗触控层 100% 隐藏）。 */
  get isMenuOpen(): boolean {
    return this.craftOpen || this.questOpen || this.dialogueOpen || this.menuHub.isOpen;
  }

  setFullness(percent:number,effects:string):void {
    this.cluster.setFullness(percent, effects);
  }

  setPlayerHp(hp: number, max: number): void {
    this.cluster.setHp(hp, max);
  }

  setPrompt(text: string): void {
    if (this.promptEl.textContent===text && this.promptEl.hidden===!text) return;
    this.promptEl.textContent = text;
    this.promptEl.hidden = text.length === 0;
    this.promptEl.classList.toggle('is-ready', text.length > 0);
  }

  setQuestLine(text: string): void {
    if (this.questLineEl.textContent === text && this.questLineEl.hidden === !text) return;
    this.questLineEl.textContent = text;
    this.questLineEl.hidden = text.length === 0;
  }

  setChapterLabel(text: string): void {
    this.chapterLabelEl.textContent = text;
    this.chapterLabelEl.hidden = text.length === 0;
    this.cluster.setChapter(text);
    this.mapFrame.setRegion(text.length > 0 ? text : sanitizeRoomText(this.roomEl.textContent ?? ''));
  }

  setChapterCurtain(opacity: number, caption = '',color:'black'|'white'='black'): void {
    const clamped = Math.max(0, Math.min(1, opacity));
    const cover=this.chapterCurtainEl, label=this.chapterCurtainCaptionEl;
    if (cover.hidden !== (clamped<=0)) cover.hidden=clamped<=0;
    if (cover.style.backgroundColor!==color) cover.style.backgroundColor=color;
    cover.style.opacity=clamped.toFixed(4);
    if (label.textContent!==caption) label.textContent=caption;
    if (label.hidden!==!caption) label.hidden=!caption;
  }

  showDialogue(view: DialogueView): void {
    this.dialogueOpen = true;
    this.dialogueEl.hidden = false;
    this.dialogueSpeakerEl.textContent = view.speaker;
    this.dialogueSpeakerEl.hidden = view.speaker.length === 0;
    this.dialogueMetaEl.textContent = view.index + '/' + view.total;
    this.dialogueCloseOnClose = view.onClose;
    this.page.show(view);
  }

  tickDialogue(dt:number):void { this.page.tick(dt); }
  finishDialogue():boolean { return this.page.finish(); }

  hideDialogue(): void {
    this.page.clear();
    this.dialogueOpen = false;
    this.dialogueEl.hidden = true;
    this.dialogueEl.classList.remove('is-ready');
    this.dialogueCloseOnClose = null;
  }

  closeDialogue(): void {
    const callback = this.dialogueCloseOnClose;
    this.hideDialogue();
    callback?.();
  }

  setQuestEntries(entries: readonly QuestEntryView[]): void {
    renderQuestList(this.questListEl, entries);
  }

  toggleQuests(open: boolean = !this.questOpen): void {
    if (open && this.craftOpen) this.toggleCraft(false);
    this.questOpen = open;
    this.questPanel.hidden = !open;
    if (open) {
      if (this.isPointerLocked()) document.exitPointerLock();
    }
  }

  setHotbar(view: HotbarView): void {
    renderConsoleHotbar(this.hotbarEl, view, (index) => this.events.onSelectSlot(index), this.hotbarNameEl);
  }

  setTarget(text: string): void {
    if (this.targetEl.textContent !== text) this.targetEl.textContent = text;
  }

  setRoom(text: string): void {
    // 诊断层（.room-status，非诊断模式隐藏）保留原文供排障；
    // 玩家可见层（状态徽章 / 小地图副行）走 sanitizeRoomText 中文短标签。
    this.roomEl.textContent = text;
    const clean = sanitizeRoomText(text);
    this.cluster.setRoom(clean);
    this.mapFrame.setSub(clean);
  }

  toast(text: string, kind: 'info' | 'warn' | 'good' = 'info'): void {
    this.toastEl.hidden = false;
    this.toastEl.textContent = text;
    this.toastEl.className = `toast ${kind}`;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, 2600);
  }

  setSaveStatus(text: string): void {
    this.mapFrame.saveEl.textContent = text;
  }

  toggleCraft(open: boolean = !this.craftOpen, stationId?:number): void {
    if (open && this.questOpen) this.toggleQuests(false);
    if (open) {
      if (stationId) {
        this.craftSearch.value = '';
        this.craftState.query = '';
        this.craftState.category = '';
      }
      this.events.onOpenCraft?.(stationId);
    }
    this.craftOpen = open;
    this.craftPanel.hidden = !open;
    this.root.classList.toggle('craft-open', open);
    if (open) {
      if (!window.matchMedia('(pointer:coarse)').matches) this.craftSearch.focus();
      if (this.isPointerLocked()) document.exitPointerLock();
    }
  }

  setCraftEntries(entries: readonly CraftEntry[]): void {
    this.entries = entries;
    if (this.craftState.selectedRecipe === null
      || !entries.some((entry) => entry.recipeId === this.craftState.selectedRecipe)) {
      this.craftState.selectedRecipe = entries[0]?.recipeId ?? null;
    }
    renderCraftTabs(this.craftTabs, entries, this.craftState.category, (category) => {
      this.craftState.category = category;
      this.renderCraftList();
    });
    this.renderCraftList();
  }

  private renderCraftList(): void {
    renderConsoleCraftList(this.craftList, this.craftCount, this.entries, this.craftState, {
      onCraft: (recipeId) => this.events.onCraft(recipeId),
      onSelect: (recipeId) => {
        this.craftState.selectedRecipe = recipeId;
        this.renderCraftList();
      },
    }, this.craftDetail);
  }

  private buildQuestPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'quest-panel dq-console-craft dq-panel--navy';
    panel.hidden = true;
    const header = document.createElement('div');
    header.className = 'craft-header';
    const title = document.createElement('h2');
    title.textContent = '冒险委托';
    const close = document.createElement('button');
    close.className = 'craft-close';
    close.textContent = hint('cancel');
    close.addEventListener('click', () => this.toggleQuests(false));
    header.append(title, close);
    const foot = document.createElement('div');
    foot.className = 'craft-foot';
    this.questFoot = foot;
    const list = document.createElement('div');
    list.id = 'quest-list';
    list.className = 'quest-list';
    panel.append(header, list, foot);
    panel.addEventListener('pointerdown', (event) => event.stopPropagation());
    return panel;
  }

  /** v1.5: re-render keycap/touch/pad labels when the live input mode flips. */
  private syncHintLabels(): void {
    this.dialogueNextButton.textContent = hint('confirm');
    this.menuHub.refresh();
    this.dialogueClose.textContent = hint('cancel');
    this.questFoot.textContent = '在这里接受或交付委托。' + hint('journey') + '查看所在地可调查的物品与其他地区。';
    this.craftFoot.textContent = '放置工作台后，本地区即可使用。' + hint('cancel') + '关闭。';
  }

  private isPointerLocked(): boolean {
    return document.pointerLockElement !== null;
  }
}

function crosshairBar(): HTMLElement {
  const bar = document.createElement('span');
  bar.className = 'crosshair-bar';
  return bar;
}

function requireElement<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const element = root.querySelector(selector);
  if (element === null) throw new Error(`Missing HUD element ${selector}`);
  return element as T;
}

/** Item icon <img> with a hide-on-error fallback (null when no icon URL). */
function iconElement(url: string | null, className: string): HTMLImageElement | null {
  if (url === null) return null;
  const img = document.createElement('img');
  img.className = className;
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  img.addEventListener('error', () => { img.hidden = true; });
  return img;
}
