import { setModalFocus } from './focus-nav';
import './console-skin.css';
import './console-vector.css';
import { shellCorners, keycap, crestTitle, crestHammer, crestScroll, searchGlyph, refreshKeycaps, paintActionHint } from './console-vector';
import { DialoguePage } from './dialogue-page';
import { renderQuestList } from './quest-list';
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
  /** count>1 = 批量制作 N 批（v2.1 步进器；缺省 1 = 旧单批行为）。 */
  onCraft(recipeId: number, count?: number): void;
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
  /* v2.3 紧凑双行：272s 定宽被抽屉锚点几何契约钉死（不可放宽），单行内
   * CAMP 140s + LV 79s 只剩 ~30s 给两段文本 → 「房…/麦…」一字即截。
   * CAMP/LV 各占一行后，文本独占徽章右侧剩余宽度（~124s/189s），全称可显。 */
  display: flex;
  flex-direction: column;
  row-gap: calc(1px * var(--dq-ui-scale));
  margin-top: calc(2px * var(--dq-ui-scale));
  overflow: hidden;
}
.game-hud .player-hp .dq-badge-pair {
  display: flex;
  align-items: center;
  gap: calc(4px * var(--dq-ui-scale));
}
.game-hud .player-hp .dq-badge-row .dq-badge { flex: 0 1 auto; min-width: 0; }
.game-hud .player-hp .dq-badge-text {
  font: 700 calc(13px * var(--dq-ui-scale)) / 1.2 var(--dq-font-console, system-ui), sans-serif;
  color: var(--dq-color-gold-bright, #ffe08a);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
  /* 双行后文本占满 pair 内剩余宽度；超长名按省略号收口。 */
  flex: 1 1 auto;
  min-width: 0;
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
/* One compact console plaque; the HUD parent itself ignores pointer input. */
.game-hud .hud-btn.hud-menu-badge,
.game-hud .hud-menu-drawer { pointer-events: auto; }
.game-hud .hud-btn.hud-menu-badge {
  position: absolute;
  left: calc(100% + 8px);
  top: 0;
  width: max-content;
  min-width: 62px;
  min-height: 36px;
  padding: 3px 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid #d8b35a;
  border-image: none;
  border-radius: 6px;
  background: linear-gradient(180deg, #29446c, #13264a 62%, #0e1e3d);
  box-shadow: inset 0 0 0 2px #0e1d35, inset 0 0 0 3px #d8b35a88,
    inset 0 5px 6px #dce8fa22, 0 3px 7px #03081299;
  color: #f8e8bd;
  font: 700 12px/1 var(--dq-font-console, system-ui), sans-serif;
  text-shadow: 0 1px 2px #060d19;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.game-hud .hud-btn.hud-menu-badge .dq-menu-badge__key {
  font: 700 9px/1 var(--dq-font-console, system-ui), sans-serif;
  color: #f2da9b;
  padding: 2px 3px;
}
.game-hud .hud-btn.hud-menu-badge .dq-menu-badge__key:empty,
.game-hud .hud-btn.hud-menu-badge .dq-menu-badge__key[hidden] { display: none; }
.game-hud .hud-btn.hud-menu-badge:is(:hover, :focus-visible, .is-open) {
  background: linear-gradient(180deg, #36547c, #152949 70%);
}
.game-hud .hud-btn.hud-menu-badge:focus-visible { outline: 2px solid #f6dfa0; outline-offset: 2px; }
.game-hud .hud-menu-drawer .dq-crest {
  align-self: flex-start;
  margin: 3px 0 3px 26px;
}
.game-hud .player-hp .hud-menu-drawer {
  position: absolute;
  left: 0;
  top: max(calc(100% + 7px), 43px);
  width: min(calc(100vw - 40px), 290px);
  max-height: max(124px, calc(100dvh - 144px));
  overflow: auto;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px 10px;
  border: 1px solid #d8b35a;
  border-radius: 7px;
  background: linear-gradient(160deg, #20375b, #13264a 46%, #0d1d38);
  box-shadow: inset 0 0 0 3px #101c35, inset 0 0 0 4px #d8b35a55, 0 8px 20px #03081299;
  z-index: 30;
}
.game-hud .player-hp .hud-menu-drawer[hidden] { display: none; }
.game-hud .player-hp .dq-menu-grid {
  display: grid;
  grid-template-columns: repeat(2,minmax(0,1fr));
  gap: 2px 6px;
}
.game-hud .player-hp .dq-menu-entry,
.game-hud .player-hp .dq-menu-quick {
  min-width: 0;
  min-height: 37px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  padding: 0 5px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #f1e0ba;
  box-shadow: none;
  font: 700 13px/1.2 var(--dq-font-console, system-ui), sans-serif;
  text-shadow: 0 1px 2px #071023;
  cursor: pointer;
  touch-action: manipulation;
  white-space: nowrap;
}
.game-hud .player-hp .dq-menu-entry::before,
.game-hud .player-hp .dq-menu-quick::before {
  content: '▸';
  color: #ffe0a0;
  width: 7px;
  flex: 0 0 7px;
  line-height: 1;
  visibility: hidden;
}
.game-hud .player-hp :is(.dq-menu-entry,.dq-menu-quick):is(:hover,:focus-visible,:active) {
  color: #fff1cb;
  background: linear-gradient(90deg, #d8b35a53, #d8b35a0b);
  box-shadow: inset 0 -1px #d8b35a6b;
  outline: none;
}
.game-hud .player-hp :is(.dq-menu-entry,.dq-menu-quick):is(:hover,:focus-visible,:active)::before { visibility: visible; }
.game-hud .player-hp :is(.dq-menu-entry,.dq-menu-quick):focus-visible { outline: 1px solid #f6dfa0; outline-offset: -2px; }
.game-hud :is(.dq-menu-entry__icon,.dq-menu-badge__icon) {
  flex: none;
  color: #dfbd75;
  font-size: 14px;
}
.game-hud .dq-menu-badge__icon svg { display: block; width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; }
.game-hud .dq-menu-badge__label { flex: none; }
.game-hud .dq-menu-entry__key:not(:empty) { margin-inline-start: auto; }
.game-hud .dq-menu-entry__key:empty { display: none; }
.game-hud .dq-menu-entry__key .dq-keycap { font-size: 9px; min-width: 0; padding: 0 3px; }
.game-hud .player-hp .dq-menu-quick-row {
  display: flex;
  justify-content: space-between;
  gap: 2px;
  padding-top: 4px;
  margin-top: 1px;
  border-top: 1px solid #d8b35a4d;
}
.game-hud .player-hp .dq-menu-quick { min-height: 32px; flex: 1 1 auto; gap: 4px; padding-inline: 2px; font-size: 11px; }
.game-hud .player-hp .dq-menu-quick::before { display: none; }
.game-hud .player-hp .dq-menu-quick .dq-menu-entry__icon { font-size: 11px; }
.game-hud .player-hp .dq-menu-quick .dq-menu-entry__key .dq-keycap { font-size: 8px; }
/* Utility labels should stay whole; on a crowded keyboard/gamepad panel, wrap the utility row. */
.game-hud .player-hp .dq-menu-quick-row { flex-wrap: wrap; }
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
  /* v2.1：SP_Button70 border-image 竖椭圆变形根治 → 矢量深蓝微卡 + 细金边 */
  border: 1px solid rgba(217, 184, 92, 0.38);
  border-radius: calc(6px * var(--dq-ui-scale));
  background: linear-gradient(180deg, rgba(24, 41, 72, 0.72) 0%, rgba(13, 24, 46, 0.78) 100%);
  padding: 0 calc(1.5px * var(--dq-ui-scale));
  box-sizing: border-box;
}
.game-hud .hotbar-slot.selected {
  border-color: var(--dq-gold-bright, #f7df8c);
  background: rgba(60, 48, 18, 0.55);
  box-shadow: inset 0 1px 0 rgba(255, 252, 224, 0.28);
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
/* ===== v2.1 制作工坊：A+B 融合矢量主机面板（令牌见 console-vector.css） =====
 * 废除 BS_Craft_TitleWindow / SP_Button70 / BS_Craft_Make_Button / BS_TypeColumn
 * border-image 拉伸（竖椭圆与灰边根因）；窗框 = 皇家深蓝双金线壳 + SVG 四角。
 * 面板几何（近全屏 inset）与 veil 一并接管；QA 锚点类名保持：.craft-panel /
 * .craft-tabs .dq-tab / .craft-detail .craft-btn / .craft-close / .craft-meta。 */
.craft-panel.dq-console-craft.dq-shell {
  position: fixed;
  inset: clamp(12px, 4.7dvh, 34px) clamp(14px, 4vw, 52px);
  transform: none;
  width: auto;
  max-width: none;
  max-height: none;
  display: flex;
  flex-direction: column;
  gap: calc(12px * var(--dq-ui-scale));
  padding: calc(18px * var(--dq-ui-scale)) calc(22px * var(--dq-ui-scale)) calc(16px * var(--dq-ui-scale));
  overflow: hidden;
  /* Single carved workbench surface is owned by console-vector.css. */
}
@media (max-height: 430px), (max-width: 900px) {
  .craft-panel.dq-console-craft.dq-shell {
    inset: 10px 14px;
    gap: 7px;
    padding: 10px 12px;
  }
}
/* 委托面板：同套壳令牌（双金线+四角浮雕），保留居中卡片几何。 */
.quest-panel.dq-console-craft.dq-shell {
  position: fixed;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: min(92vw, 900px);
  max-height: 86dvh;
  display: flex;
  flex-direction: column;
  gap: calc(12px * var(--dq-ui-scale));
  padding: calc(18px * var(--dq-ui-scale)) calc(22px * var(--dq-ui-scale)) calc(16px * var(--dq-ui-scale));
  overflow: hidden;
  border: 2px solid var(--dq-shell-border);
  border-radius: var(--dq-shell-radius);
  background: var(--dq-shell-bg);
  box-shadow:
    var(--dq-shell-shadow),
    0 0 0 100vmax rgba(9, 14, 25, 0.43);
}
@media (max-height: 430px), (max-width: 900px) {
  .quest-panel.dq-console-craft.dq-shell {
    width: min(96vw, 820px);
    max-height: 94dvh;
    gap: 7px;
    padding: 10px 12px;
  }
}
/* 顶栏 / 页签 / CTA 布局胶水（视觉本体在 console-vector.css） */
.craft-panel.dq-console-craft .craft-body.dq-body-grid { min-height: 0; }
.craft-panel.dq-console-craft .craft-list.dq-pane { min-width: 0; }
.craft-panel.dq-console-craft .craft-detail.dq-parchment { min-width: 0; }
.craft-panel.dq-console-craft .craft-foot.dq-foot { margin-top: auto; }
/* QA 锚点：详情栏「制作」钮 = 黄金主钮（CTA 行内随步进器伸展） */
.craft-panel.dq-console-craft .dq-cta .craft-btn { flex: 1 1 auto; }
/* hidden 守卫：display:flex 会压过 UA 的 [hidden] 规则（v2.1 首跑实测双面板
 * 常显根因），此处以更高特异性归零。 */
.craft-panel.dq-console-craft.dq-shell[hidden],
.quest-panel.dq-console-craft.dq-shell[hidden] { display: none; }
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

const MENU_ICON_PATHS: Record<string, string> = {
  menu: 'M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-6 1v4',
  customize: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  quality: 'M3 19h18M5 15l5-7 4 5 3-8 3 10M18 3v3',
  fullscreen: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  bag: 'M6 8h12l2 12H4L6 8Zm3 0V6a3 3 0 0 1 6 0v2m-7 5h8v4H8z',
  equip: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Zm0 4v10m-4-6h8',
  craft: 'M4 9 9 4l5 1 4 4-4 4-4-4-5 10-2-1 5-10-4 1Z',
  quests: 'M6 4h12v13a3 3 0 0 0-3-3H4v3a3 3 0 0 0 3 3h9a2 2 0 0 0 2-2M8 8h6m-6 3h5',
  journey: 'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7Zm0 7 3 3-3 3-3-3 3-3Z',
  save: 'M5 11h14v8H5zM4 8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v3H4Zm8 5v3',
};
export function menuDrawerIcon(id: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', MENU_ICON_PATHS[id] ?? MENU_ICON_PATHS.save);
  svg.append(path);
  return svg;
}

interface MenuEntrySpec {
  /** QA 选择器 data-menu / data-entry 值（qa/v15-final-visual.mjs 消费）。 */
  id: string;
  action: ActionId | null;
  label: string;
  run: () => void;
}

/**
 * Build the collapsible menu hub: ONE 菜单 badge beside the top-left status
 * cluster + a compact blue-gold drawer (six commands and three utility
 * actions). Tap outside or the badge again closes; open state feeds `isMenuOpen`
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
  const badgeIcon = document.createElement('span');
  badgeIcon.className = 'dq-menu-badge__icon';
  badgeIcon.append(menuDrawerIcon('menu'));
  badge.setAttribute('aria-expanded', 'false');
  badge.append(badgeIcon, badgeLabel, badgeKey);

  const drawer = document.createElement('div');
  drawer.className = 'hud-menu-drawer dq-menu-drawer';
  drawer.dataset.menuDrawer = '';
  drawer.hidden = true;

  // v2.3：标题改与制作/装备一致的顶框嵌条纹章（crestTitle），不再用裸文本
  // 压在四角金色浮雕上（目视微瑕修复，手机实拍 phone-852x393-menu-drawer）。
  const title = crestTitle('菜单');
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
      setModalFocus(drawer, next);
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
      badgeKey.hidden = key === '';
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
    { id: 'bag', action: 'inventory', label: '', run: handlers.onBag },
    { id: 'equip', action: 'equip', label: '', run: handlers.onEquip },
    { id: 'craft', action: 'craft', label: '', run: handlers.onCraft },
    { id: 'quests', action: 'quests', label: '', run: handlers.onQuests },
    { id: 'journey', action: 'journey', label: '', run: handlers.onJourney },
    { id: 'save', action: 'save', label: '', run: handlers.onSave },
  ];
  for (const spec of specs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dq-menu-entry';
    button.dataset.menu = spec.id;
    button.dataset.entry = spec.id;
    const icon = document.createElement('span');
    icon.className = 'dq-menu-entry__icon';
    icon.append(menuDrawerIcon(spec.id));
    const label = document.createElement('span');
    label.className = 'dq-menu-entry__label';
    const keySlot = document.createElement('span');
    keySlot.className = 'dq-menu-entry__key';
    button.append(icon, label, keySlot);
    button.addEventListener('click', () => {
      hub.setOpen(false);
      spec.run();
    });
    grid.append(button);
    entryButtons.push({
      paint(): void {
        const text = spec.action === null ? spec.label : hintLabel(spec.action);
        label.textContent = text;
        // v2.1：三态键帽徽（keyboard 键名 / gamepad 手柄徽 / touch 空自动隐藏）
        keySlot.replaceChildren();
        if (spec.action !== null && hintBadge(spec.action) !== '') keySlot.append(keycap(spec.action));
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
    const icon = document.createElement('span');
    icon.className = 'dq-menu-entry__icon';
    icon.append(menuDrawerIcon(spec.id));
    const label = document.createElement('span');
    const keySlot = document.createElement('span');
    keySlot.className = 'dq-menu-entry__key';
    button.append(icon, label, keySlot);
    quickRow.append(button);
    quickButtons.push({
      paint(): void {
        const text = spec.action === null ? spec.label : hintLabel(spec.action);
        label.textContent = text;
        keySlot.replaceChildren();
        if (spec.action !== null && hintBadge(spec.action) !== '') keySlot.append(keycap(spec.action));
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

  drawer.append(shellCorners());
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
  // v2.3：CAMP/LV 各自成行（徽章+文本 pair），文本独占徽章右侧剩余宽度，
  // 不再被 272s 定宽的 flex 挤压成「房…/麦…」一字即截（手机实拍微瑕）。
  const campPair = document.createElement('div');
  campPair.className = 'dq-badge-pair';
  campPair.append(camp, campText);
  const lvPair = document.createElement('div');
  lvPair.className = 'dq-badge-pair';
  lvPair.append(lv, lvText);
  badgeRow.append(campPair, lvPair);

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
  /** v2.1 批量步进器档位（缺省 1 = 旧单批行为）。 */
  batch?: number;
}

export interface ConsoleCraftHandlers {
  /** count>1 = 批量制作 N 批（v2.1 步进器，聚合 toast）。 */
  onCraft(recipeId: number, count?: number): void;
  onSelect(recipeId: number): void;
  /** Q/E（gamepad LB/RB）页签循环；缺省时渲染器不接管该键。 */
  onCycleCategory?(delta: -1 | 1): void;
}

/** 页签显示名缩短（定稿 1:1；全名仍用于详情标签）。 */
const TAB_LABELS: Record<string, string> = { '半成品材料': '材料' };

/**
 * v2.1 4 列主机凹槽方格阵（定稿：持有 N 左上 / 可作 绿丸右上 / 选中金角准星，
 * 可制作优先排序）。`countEl` = 「配方列表 · 共 N 份（可制作 M 份）」。
 */
export function renderedCraftColumns(list: HTMLElement): number {
  const cells = Array.from(list.children);
  if (cells.length < 2) return 1;
  const first = cells[0].getBoundingClientRect().top;
  const secondRow = cells.findIndex(cell => Math.abs(cell.getBoundingClientRect().top - first) > 1);
  return secondRow > 0 ? secondRow : cells.length;
}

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
  // 定稿：按可制作优先排序（稳定排序保留同组相对顺序）。
  filtered.sort((a, b) => Number(b.canCraft) - Number(a.canCraft));
  const craftable = entries.filter((entry) => entry.canCraft).length;
  countEl.textContent = `配方列表 · 共 ${entries.length} 份（可制作 ${craftable} 份）`;
  const oldTop = list.scrollTop;
  list.replaceChildren();
  for (const entry of filtered) {
    const slot = document.createElement('div');
    const selected = entry.recipeId === state.selectedRecipe;
    slot.className = 'dq-slot'
      + (entry.canCraft ? ' is-craftable' : ' is-dim')
      + (selected ? ' is-selected' : '');
    slot.dataset.recipe = String(entry.recipeId);
    slot.tabIndex = 0;
    if (selected) {
      for (const pos of ['tl', 'tr', 'bl', 'br']) {
        const brk = document.createElement('span');
        brk.className = `dq-sel-brk ${pos}`;
        slot.append(brk);
      }
    }
    const qty = document.createElement('span');
    qty.className = 'dq-badge-qty';
    qty.textContent = `持有 ${entry.productStock}`;
    slot.append(qty);
    if (entry.canCraft) {
      const ok = document.createElement('span');
      ok.className = 'dq-badge-ok';
      ok.textContent = '可作';
      slot.append(ok);
    }
    const icon = iconElement(entry.iconUrl ?? null, 'dq-slot-icon');
    if (icon !== null) slot.append(icon);
    const name = document.createElement('div');
    name.className = 'dq-slot-name';
    name.textContent = `${entry.productName} ×${entry.productCount}`;
    slot.append(name);
    slot.addEventListener('click', () => handlers.onSelect(entry.recipeId));
    slot.addEventListener('keydown', (event) => {
      if (event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        handlers.onSelect(entry.recipeId);
      }
    });
    list.append(slot);
  }
  list.scrollTop = oldTop;

  // WASD / 方向键移动选择，Enter 制作（底栏提示的真实语义）。
  const move = (delta: number): boolean => {
    if (filtered.length === 0) return false;
    const index = filtered.findIndex((entry) => entry.recipeId === state.selectedRecipe);
    const base = index < 0 ? 0 : index;
    const next = Math.max(0, Math.min(filtered.length - 1, base + delta));
    const target = filtered[next];
    if (target === undefined || target.recipeId === state.selectedRecipe) return false;
    handlers.onSelect(target.recipeId);
    queueMicrotask(() => list.querySelector<HTMLElement>('.dq-slot.is-selected')?.focus());
    return true;
  };
  list.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const key = event.key;
    const cols = renderedCraftColumns(list);
    const step = key === 'ArrowUp' || key === 'w' || key === 'W' ? -cols
      : key === 'ArrowDown' || key === 's' || key === 'S' ? cols
      : key === 'ArrowLeft' || key === 'a' || key === 'A' ? -1
      : key === 'ArrowRight' || key === 'd' || key === 'D' ? 1
      : 0;
    if (step !== 0) {
      move(step);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (key === 'q' || key === 'Q') {
      event.preventDefault();
      event.stopPropagation();
      handlers.onCycleCategory?.(-1);
      return;
    }
    if (key === 'e' || key === 'E') {
      event.preventDefault();
      event.stopPropagation();
      handlers.onCycleCategory?.(1);
      return;
    }
    if (key === 'Enter') {
      const selected = state.selectedRecipe ?? filtered[0]?.recipeId;
      if (selected !== undefined && selected !== null) {
        event.preventDefault();
        event.stopPropagation();
        handlers.onCraft(selected, state.batch ?? 1);
      }
    }
  };

  if (detailEl !== undefined) renderConsoleCraftDetail(detailEl, entries, state, handlers);
}

/**
 * v2.1 暖象牙羊皮蓝图详情卡（方向 B 灵魂：深蓝徽章座大图标 + 标签行 + 简介 +
 * 白卡素材行 + 深蓝步进器 × 黄金制作主钮）。
 */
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
    empty.className = 'dq-hero-desc';
    empty.textContent = '选择左侧配方查看详情。';
    detailEl.append(empty);
    return;
  }
  const hero = document.createElement('div');
  hero.className = 'dq-hero';
  const pedestal = document.createElement('div');
  pedestal.className = 'dq-hero-pedestal';
  const heroIcon = iconElement(entry.iconUrl ?? null, 'dq-hero-icon');
  if (heroIcon !== null) pedestal.append(heroIcon);
  const info = document.createElement('div');
  info.className = 'dq-hero-info';
  const title = document.createElement('div');
  title.className = 'craft-detail-title';
  title.textContent = `${entry.productName} ×${entry.productCount}`;
  const tags = document.createElement('div');
  tags.className = 'craft-meta dq-hero-tags';
  const categoryTag = document.createElement('span');
  categoryTag.className = 'dq-tag gold';
  categoryTag.textContent = entry.category;
  tags.append(categoryTag);
  if (entry.stations.length > 0) {
    const stationTag = document.createElement('span');
    stationTag.className = 'dq-tag';
    stationTag.textContent = entry.stations.join(' / ');
    tags.append(stationTag);
  }
  const stockTag = document.createElement('span');
  stockTag.className = 'dq-tag';
  stockTag.textContent = `持有 ${entry.productStock}`;
  tags.append(stockTag);
  const desc = document.createElement('div');
  desc.className = 'craft-detail-sub dq-hero-desc';
  desc.textContent = entry.statusText;
  info.append(title, tags, desc);
  hero.append(pedestal, info);
  detailEl.append(hero);

  const matsTitle = document.createElement('div');
  matsTitle.className = 'dq-mats-title';
  const matsLeft = document.createElement('span');
  matsLeft.textContent = '所需素材';
  const matsRight = document.createElement('span');
  matsRight.textContent = '持有 / 需要';
  matsTitle.append(matsLeft, matsRight);
  detailEl.append(matsTitle);

  const matsList = document.createElement('div');
  matsList.className = 'dq-mats-list';
  entry.materials.forEach((material, index) => {
    const row = document.createElement('div');
    const enough = material.have >= material.need;
    row.className = `craft-mat-row dq-mat-row ${enough ? 'enough' : 'missing'}`;
    const left = document.createElement('div');
    left.className = 'dq-mat-left';
    const icon = iconElement(entry.materialIcons?.[index] ?? null, 'dq-mat-icon');
    if (icon !== null) left.append(icon);
    const name = document.createElement('span');
    name.className = 'mat-name';
    name.textContent = material.name;
    left.append(name);
    const right = document.createElement('div');
    right.className = `mat-count dq-mat-right ${enough ? 'ok' : 'miss'}`;
    const ratio = document.createElement('span');
    ratio.textContent = `${material.have} / ${material.need}`;
    const mark = document.createElement('span');
    mark.textContent = enough ? '✓' : '缺';
    right.append(ratio, mark);
    row.append(left, right);
    matsList.append(row);
  });
  detailEl.append(matsList);

  // CTA：批量步进器（1..craftBatchCap）× 黄金制作主钮。
  const cap = craftBatchCap(entry);
  const batch = Math.max(1, Math.min(cap, state.batch ?? 1));
  state.batch = batch;
  const cta = document.createElement('div');
  cta.className = 'cta-bar dq-cta';
  const stepper = document.createElement('div');
  stepper.className = 'qty-stepper dq-stepper';
  const minus = document.createElement('button');
  minus.type = 'button';
  minus.textContent = '−';
  minus.disabled = batch <= 1;
  minus.addEventListener('click', () => {
    state.batch = Math.max(1, batch - 1);
    renderConsoleCraftDetail(detailEl, entries, state, handlers);
  });
  const qty = document.createElement('span');
  qty.textContent = `×${batch}`;
  const plus = document.createElement('button');
  plus.type = 'button';
  plus.textContent = '＋';
  plus.disabled = batch >= cap;
  plus.addEventListener('click', () => {
    state.batch = Math.min(cap, batch + 1);
    renderConsoleCraftDetail(detailEl, entries, state, handlers);
  });
  stepper.append(minus, qty, plus);
  const button = document.createElement('button');
  button.className = 'craft-btn dq-btn-gold';
  button.disabled = !entry.canCraft;
  const buttonLabel = document.createElement('span');
  buttonLabel.textContent = hintLabel('make');
  button.append(buttonLabel, keycap('make'));
  button.addEventListener('click', () => handlers.onCraft(entry.recipeId, state.batch ?? 1));
  cta.append(stepper, button);
  detailEl.append(cta);
}

/** 批量步进器上限：min(9, 材料可支持批数)（v2.1 新增行为，见 active 日志 §6）。 */
export function craftBatchCap(entry: {
  canCraft: boolean;
  materials: readonly { need: number; have: number }[];
}): number {
  if (!entry.canCraft) return 1;
  let cap = 9;
  for (const material of entry.materials) {
    if (material.need <= 0) continue;
    cap = Math.min(cap, Math.floor(material.have / material.need));
  }
  return Math.max(1, Math.min(9, cap));
}

/** v2.1 制作工坊壳（顶栏 crest+便携开关+筛选+关闭 / 单行页签 / 格阵+羊皮卡 / 底栏）。 */
export function buildConsoleCraftPanel(
  handlers: {
    onClose(): void;
    onSearch(text: string): void;
    onStationless(enabled: boolean): void;
    onSelect(recipeId: number): void;
    onCraft(recipeId: number, count?: number): void;
    onCycleCategory?(delta: -1 | 1): void;
  },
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
  panel.className = 'craft-panel dq-console-craft dq-shell';
  panel.hidden = true;
  panel.append(shellCorners());

  const header = document.createElement('div');
  header.className = 'craft-header dq-shell-header';
  const group = document.createElement('div');
  group.className = 'dq-title-group';
  const crest = document.createElement('div');
  crest.className = 'dq-crest';
  crest.append(crestHammer());
  const title = document.createElement('h2');
  title.textContent = '制作工坊';
  crest.append(title);
  const station = document.createElement('span');
  station.className = 'dq-pill';
  station.textContent = '工作台';
  group.append(crest, station);

  const actions = document.createElement('div');
  actions.className = 'dq-header-actions';
  const toggle = document.createElement('label');
  toggle.className = 'dq-toggle';
  const toggleText = document.createElement('span');
  toggleText.textContent = '便携制作';
  const stationless = document.createElement('input');
  stationless.id = 'craft-stationless';
  stationless.type = 'checkbox';
  stationless.addEventListener('change', () => {
    handlers.onStationless(stationless.checked);
    station.textContent = stationless.checked ? '工作台 · 便携模式' : '工作台';
  });
  const dot = document.createElement('span');
  dot.className = 'dq-toggle-dot';
  toggle.append(toggleText, stationless, dot);

  const searchWrap = document.createElement('div');
  searchWrap.className = 'dq-search';
  const search = document.createElement('input');
  search.id = 'craft-search';
  search.type = 'search';
  search.placeholder = '筛选配方…';
  search.setAttribute('aria-label', '筛选配方');
  search.addEventListener('input', () => handlers.onSearch(search.value));
  searchWrap.append(searchGlyph(), search);

  const close = document.createElement('button');
  close.className = 'craft-close dq-btn';
  close.type = 'button';
  const closeLabel = document.createElement('span');
  closeLabel.textContent = '关闭';
  close.append(keycap('cancel'), closeLabel);
  close.addEventListener('click', () => handlers.onClose());
  actions.append(toggle, searchWrap, close);
  header.append(group, actions);

  const tabs = document.createElement('div');
  tabs.className = 'craft-tabs dq-tabs';

  const body = document.createElement('div');
  body.className = 'craft-body dq-body-grid';
  const pane = document.createElement('div');
  pane.className = 'craft-list-wrap dq-pane';
  const meta = document.createElement('div');
  meta.className = 'dq-pane-meta';
  const count = document.createElement('span');
  count.id = 'craft-count';
  count.className = 'craft-count';
  const sortNote = document.createElement('span');
  sortNote.textContent = '按可制作优先排序';
  meta.append(count, sortNote);
  const list = document.createElement('div');
  list.id = 'craft-list';
  list.className = 'craft-list dq-grid';
  pane.append(meta, list);
  const detail = document.createElement('div');
  detail.className = 'craft-detail dq-parchment';
  body.append(pane, detail);

  const foot = document.createElement('div');
  foot.className = 'craft-foot dq-foot';
  const status = document.createElement('span');
  status.className = 'dq-foot-status';
  status.textContent = '放置工作台后，本地区即可随时制作对应配方';
  const hintsBar = document.createElement('div');
  hintsBar.className = 'dq-foot-hints';
  // 定稿底栏：WASD 选择配方 / Q E 切换分类 / Enter 制作 / Esc 关闭（三态键帽）。
  for (const [actions, labelAction] of [
    [['navGrid'], 'navGrid'], [['categoryPrev', 'categoryNext'], 'categorySwitch'],
    [['make'], 'make'], [['cancel'], 'cancel'],
  ] as const) {
    const chip = document.createElement('span');
    chip.className = 'dq-hint';
    for (const action of actions) chip.append(keycap(action));
    const labelSpan = document.createElement('span');
    labelSpan.textContent = hintLabel(labelAction);
    chip.append(labelSpan);
    hintsBar.append(chip);
  }
  foot.append(status, hintsBar);

  panel.append(header, tabs, body, foot);
  panel.addEventListener('pointerdown', (event) => event.stopPropagation());
  // 三态键帽随输入模式重绘（keyboard 键名 ↔ gamepad 徽 ↔ touch 空）。
  const syncHints = () => syncCraftInputHints(panel);
  syncHints();
  onHintModeChange(syncHints);
  return { panel, list, count, tabs, detail, foot, search, stationless };
}

/** The craft panel is mounted outside the HUD. Mirror its live mode locally,
 * including an initial touch session before body[data-input-mode] is set. */
export function syncCraftInputHints(panel: HTMLElement): void {
  const mode = inputMode();
  panel.dataset.inputMode = mode;
  const footer = panel.querySelector<HTMLElement>('.dq-foot-hints');
  if (footer) footer.hidden = mode === 'touch';
  refreshKeycaps(panel);
}

/** 单行分类页签（定稿：Q/E 键帽分列两侧，计数小字；touch 自动隐键帽/计数）。 */
export function renderCraftTabs(
  tabs: HTMLElement,
  entries: readonly CraftEntry[],
  current: string,
  onPick: (category: string) => void,
  onCycleCategory?: (delta: -1 | 1) => void,
): void {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
  tabs.replaceChildren();
  tabs.append(keycap('categoryPrev'));
  const all = document.createElement('button');
  all.type = 'button';
  all.className = `dq-tab${current === '' ? ' is-current' : ''}`;
  all.append('全部', tabCount(entries.length));
  all.addEventListener('click', () => onPick(''));
  tabs.append(all);
  for (const [category, count] of counts) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = `dq-tab${current === category ? ' is-current' : ''}`;
    tab.append(TAB_LABELS[category] ?? category, tabCount(count));
    tab.addEventListener('click', () => onPick(category));
    tabs.append(tab);
  }
  tabs.append(keycap('categoryNext'));
  tabs.onkeydown = (event) => {
    if (event.key === 'q' || keyOf(event.key) === 'q') {
      event.preventDefault();
      event.stopPropagation();
      (onCycleCategory ?? ((delta) => onPick(prevCategory(counts, current, delta))))(-1);
    } else if (keyOf(event.key) === 'e') {
      event.preventDefault();
      event.stopPropagation();
      (onCycleCategory ?? ((delta) => onPick(prevCategory(counts, current, delta))))(1);
    }
  };
}

function keyOf(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

function tabCount(count: number): HTMLElement {
  const span = document.createElement('span');
  span.className = 'cnt';
  span.textContent = String(count);
  return span;
}

function prevCategory(counts: Map<string, number>, current: string, delta: -1 | 1): string {
  const order = ['', ...counts.keys()];
  const index = order.indexOf(current);
  return order[(index + delta + order.length) % order.length] ?? '';
}

/** 页签循环（Q/E · LB/RB）：PlainHud 与 LayoutHud 共享。 */
export function cycleCraftCategory(
  entries: readonly CraftEntry[],
  state: ConsoleCraftState,
  delta: -1 | 1,
): void {
  const order = ['', ...new Set(entries.map((entry) => entry.category))];
  const index = order.indexOf(state.category);
  state.category = order[(index + delta + order.length) % order.length] ?? '';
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
    paintActionHint(this.dialogueNextButton, 'advance');
    this.dialogueActionButton = document.createElement('button');
    this.dialogueActionButton.className = 'dialogue-btn action';
    this.dialogueActionButton.hidden = true;
    const dialogueClose = document.createElement('button');
    dialogueClose.className = 'dialogue-btn';
    paintActionHint(dialogueClose, 'cancel');
    this.dialogueClose = dialogueClose;
    const dialogueButtons = document.createElement('div');
    dialogueButtons.className = 'dialogue-buttons';
    dialogueButtons.append(this.dialogueNextButton, this.dialogueActionButton, dialogueClose);
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'dialogue-box';
    this.dialogueEl.hidden = true;
    this.dialogueEl.append(
      shellCorners(),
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
      onCraft: (recipeId, count) => this.events.onCraft(recipeId, count),
      onCycleCategory: (delta) => { cycleCraftCategory(this.entries, this.craftState, delta); this.renderCraftList(); },
    });
    this.craftPanel = craft.panel;
    this.craftList = craft.list;
    this.craftCount = craft.count;
    this.craftTabs = craft.tabs;
    this.craftDetail = craft.detail;
    this.craftSearch = craft.search;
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
    setModalFocus(this.dialogueEl, true);
  }

  tickDialogue(dt:number):void { this.page.tick(dt); }
  finishDialogue():boolean { return this.page.finish(); }

  hideDialogue(): void {
    this.page.clear();
    this.dialogueOpen = false;
    this.dialogueEl.hidden = true;
    setModalFocus(this.dialogueEl, false);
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
    setModalFocus(this.questPanel, open);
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
    setModalFocus(this.craftPanel, open);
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
      onCraft: (recipeId, count) => this.events.onCraft(recipeId, count),
      onSelect: (recipeId) => {
        this.craftState.selectedRecipe = recipeId;
        this.renderCraftList();
      },
      onCycleCategory: (delta) => {
        cycleCraftCategory(this.entries, this.craftState, delta);
        this.renderCraftList();
      },
    }, this.craftDetail);
  }

  private buildQuestPanel(): HTMLElement {
    // v2.1：委托面板消费同套 --dq-shell-* 令牌（双金线壳 + 四角浮雕 + 矢量钮）。
    const panel = document.createElement('div');
    panel.className = 'quest-panel dq-console-craft dq-shell';
    panel.hidden = true;
    panel.append(shellCorners());
    const header = document.createElement('div');
    header.className = 'craft-header dq-shell-header';
    const group = document.createElement('div');
    group.className = 'dq-title-group';
    const crest = document.createElement('div');
    crest.className = 'dq-crest';
    crest.append(crestScroll());
    const title = document.createElement('h2');
    title.textContent = '冒险委托';
    crest.append(title);
    group.append(crest);
    const close = document.createElement('button');
    close.className = 'craft-close dq-btn';
    close.type = 'button';
    const closeLabel = document.createElement('span');
    closeLabel.textContent = '关闭';
    close.append(keycap('cancel'), closeLabel);
    close.addEventListener('click', () => this.toggleQuests(false));
    const actions = document.createElement('div');
    actions.className = 'dq-header-actions';
    actions.append(close);
    header.append(group, actions);
    const foot = document.createElement('div');
    foot.className = 'craft-foot dq-foot';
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
    paintActionHint(this.dialogueNextButton, 'advance');
    this.menuHub.refresh();
    paintActionHint(this.dialogueClose, 'cancel');
    this.questFoot.textContent = '在这里接受或交付委托。' + hint('journey') + '查看所在地可调查的物品与其他地区。';
    // v2.1：craftFoot 为结构化键帽底栏，重绘由 buildConsoleCraftPanel 的
    // onHintModeChange → refreshKeycaps 承担，此处不再整体覆写。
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
