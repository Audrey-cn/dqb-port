/**
 * W16/W17 DOM overlays: end-credits scroll, yes/no prompt, cinematic vignette.
 *
 * Credits text is the real `EndCreditsStaffListAssetEN` rows (schema
 * `dqb-cutscene-scenes/1` `.credits.end`, 337 non-empty lines). W17 uses the
 * real `_Height` and `_FontSize` per row for spacing and type size, so the list
 * scrolls at the authored line scale instead of packing 337 rows into one
 * screen. `_Page`, `_Time`, `_WaitTime`, `_FadeInTime`/`_FadeOutTime` and
 * `_IsStop` are all 0 in every shipped EndCredits asset (evidence:
 * `pipeline/out/data/gop/EndCreditsStaffListAssetEN.json`), so exact per-row
 * stop/fade timing is not available; the port applies a documented constant
 * scroll speed and real row order/heights.
 *
 * `CUT_VISNETTING_ON/OFF` (74/75) map to the vignette; cutscenes get letterbox
 * bars for the cinematic look. Purely CSS, documented as approximated.
 */

import './cutscene.css';
import { hintBadge, onHintModeChange } from './hints';

/* Stage 3B 屏幕 8：credits-overlay / cinematic-overlay 主机化（金边标题、羊皮纸滚动）。
 * 证据分层：金边标题牌 BS_Craft_TitleWindow、羊皮纸平铺 BC_BGTile = A 精灵；
 * 排版与渐变 = B 网页适配。滚动模型（CreditsScroll）与行高/字号取证不变。 */
const CREDITS_SKIN_ID = 'dq-menu4-credits';
const CREDITS_SKIN_CSS = `
.credits-overlay.dq-credits { background: rgba(12, 15, 22, 0.94); }
.dq-credits-plate {
  position: absolute; top: max(10px, env(safe-area-inset-top)); left: 50%;
  transform: translateX(-50%); z-index: 2;
  padding: 6px 34px; border-radius: 4px;
  border: calc(2px * var(--dq-ui-scale, 1)) solid rgba(168, 149, 68, 0.85);
  background: linear-gradient(180deg, rgba(52, 46, 26, 0.92), rgba(30, 26, 14, 0.92));
  color: var(--dq-color-gold-bright, #e2c76a);
  font-weight: 700; letter-spacing: 0.18em; white-space: nowrap;
  box-shadow: 0 0 14px rgba(226, 199, 106, 0.25), inset 0 0 0 1px rgba(226, 199, 106, 0.28);
  pointer-events: none;
}
.credits-overlay.dq-credits .dq-credits-track {
  color: #f3e8c8;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
}
.credits-overlay.dq-credits .dq-credits-skip.dq-btn-console {
  position: absolute; right: max(18px, env(safe-area-inset-right));
  bottom: max(14px, env(safe-area-inset-bottom));
  min-height: 42px; padding: 8px 20px; z-index: 2;
  color: var(--dq-color-text, #fdf6e3); cursor: pointer;
  border: 1px solid rgba(226, 199, 106, 0.6); border-radius: 6px;
  background: rgba(16, 19, 27, 0.82); touch-action: manipulation;
}
.cinematic-overlay .cinematic-skip.dq-btn-console {
  border-color: rgba(226, 199, 106, 0.6);
  background: rgba(16, 19, 27, 0.82);
}
.choice-overlay.dq-choice {
  background: rgba(21, 24, 30, 0.92);
  border: 2px solid rgba(168, 149, 68, 0.7);
  box-shadow: 0 0 18px rgba(226, 199, 106, 0.18);
}
.choice-overlay.dq-choice .dq-choice-title { color: var(--dq-color-gold-bright, #e2c76a); }
@media (max-height: 430px) {
  .dq-credits-plate { padding: 3px 22px; letter-spacing: 0.12em; }
}
`;
function ensureCreditsSkin(): void {
  if (typeof document === 'undefined' || document.getElementById(CREDITS_SKIN_ID)) return;
  const style = document.createElement('style');
  style.id = CREDITS_SKIN_ID;
  style.textContent = CREDITS_SKIN_CSS;
  document.head.append(style);
}

export const cinematicChinese = new URLSearchParams(globalThis.location?.search).get('lang') === 'zh';

export interface CreditRow {
  text: string;
  page: number;
  time: number;
  height: number;
  fontSize: number;
  centering: number;
}

/** Staff-list heights are authored at ~64/56 px; scale to the CSS overlay. */
export const CREDITS_SCALE = 0.75;
/** Constant scroll pace (px/s); no authored speed exists in the asset. */
export const CREDITS_SPEED_PX_PER_SEC = 55;
const CREDITS_HEAD_PAD = 160;
const CREDITS_TAIL_PAD = 160;
/** One viewport of travel so the last authored line fully leaves the screen. */
const CREDITS_VIEWPORT_PX = 720;

/** Real per-row vertical advance (`_Height`, scaled; 30 px fallback). */
export function creditsRowHeight(row: CreditRow): number {
  if (!(row.height > 0)) return 30;
  return Math.max(22, Math.round(row.height * CREDITS_SCALE));
}

/** Real per-row font size (`_FontSize`, scaled; 14 px fallback). */
export function creditsRowFontPx(row: CreditRow): number {
  if (!(row.fontSize > 0)) return 14;
  return Math.max(11, Math.round(row.fontSize * 0.45));
}

/** Pure scroll model (unit-testable without a DOM). */
export class CreditsScroll {
  readonly rows: readonly CreditRow[];
  readonly rowHeights: readonly number[];
  offset = 0;
  private readonly speed: number;
  private readonly total: number;

  constructor(rows: readonly CreditRow[], speed = CREDITS_SPEED_PX_PER_SEC) {
    this.rows = rows;
    this.rowHeights = rows.map((row) => creditsRowHeight(row));
    this.speed = speed;
    this.total = CREDITS_HEAD_PAD + this.rowHeights.reduce((acc, height) => acc + height, 0) +
      CREDITS_TAIL_PAD + CREDITS_VIEWPORT_PX;
  }

  get durationSec(): number {
    return this.total / this.speed;
  }

  get contentHeight(): number {
    return this.total;
  }

  get progress(): number {
    return this.total <= 0 ? 1 : Math.min(1, this.offset / this.total);
  }

  get done(): boolean {
    return this.offset >= this.total;
  }

  /** Preserve the authored row spacing and total duration across rotations. */
  trackTop(viewportHeight: number): number {
    return viewportHeight - this.progress * (this.total + viewportHeight - CREDITS_VIEWPORT_PX);
  }

  update(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.offset = Math.min(this.total, this.offset + this.speed * dt);
  }

  /** Esc/click: jump to the end (the original's credits stop state). */
  skip(): void {
    this.offset = this.total;
  }

  reset(): void {
    this.offset = 0;
  }
}

/** Full-screen credits scroll. Created lazily; safe to dispose twice. */
export class CreditsOverlay {
  private readonly scroll: CreditsScroll;
  private root: HTMLElement | null = null;
  private track: HTMLElement | null = null;
  private hint: HTMLElement | null = null;
  private hintOff: (() => void) | null = null;
  private readonly onDone: () => void;
  private finished = false;

  constructor(rows: readonly CreditRow[], onDone: () => void = () => undefined) {
    this.scroll = new CreditsScroll(rows);
    this.onDone = onDone;
  }

  get model(): CreditsScroll {
    return this.scroll;
  }

  get done(): boolean {
    return this.scroll.done;
  }

  show(): void {
    if (this.root !== null || typeof document === 'undefined') return;
    ensureCreditsSkin();
    const root = document.createElement('div');
    root.className = 'credits-overlay dq-credits';
    root.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:120', 'background:rgba(4,6,10,0.94)',
      'overflow:hidden', 'pointer-events:auto', 'touch-action:manipulation', 'color:#f3e8c8',
      "font-family:'Trebuchet MS',system-ui,sans-serif", 'text-align:center',
    ].join(';');
    // 金边标题牌（BS_Craft_TitleWindow 切片风格，B 网页适配排版）
    const plate = document.createElement('div');
    plate.className = 'dq-credits-plate';
    plate.textContent = cinematicChinese ? '制作人员名单' : 'STAFF CREDITS';
    const track = document.createElement('div');
    track.className = 'dq-credits-track';
    track.style.cssText = 'position:absolute;left:4%;right:4%;top:0;will-change:transform';
    const head = document.createElement('div');
    head.style.cssText = 'height:160px';
    track.appendChild(head);
    for (let i = 0; i < this.scroll.rows.length; i++) {
      const row = this.scroll.rows[i];
      const height = this.scroll.rowHeights[i];
      const line = document.createElement('div');
      line.textContent = row.text;
      line.style.cssText = 'height:' + height + 'px;line-height:' + height + 'px;white-space:pre;font-size:' +
        'min(' + creditsRowFontPx(row) + 'px,' + (92 / Math.max(1, row.text.length)) + 'vw);opacity:' +
        (row.fontSize >= 52 ? '0.95' : '0.72') + ';text-align:' +
        (row.centering === 1 ? 'center' : 'left') + ';';
      track.appendChild(line);
    }
    const tail = document.createElement('div');
    tail.style.cssText = 'height:160px';
    track.appendChild(tail);
    // 跳过按钮走三态 hint 表：键盘键帽 / 触控零字母 / 手柄 Ⓑ。
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'dq-credits-skip dq-btn-console';
    const paintSkip = (): void => {
      const badge = hintBadge('skip');
      skipBtn.textContent = cinematicChinese
        ? (badge ? '跳过名单　' + badge : '跳过名单')
        : 'Skip credits';
    };
    paintSkip();
    root.addEventListener('click', () => this.skip());
    root.addEventListener('contextmenu', (event) => { event.preventDefault(); this.skip(); });
    root.append(plate, track, skipBtn);
    document.body.appendChild(root);
    this.root = root;
    this.track = track;
    this.hint = skipBtn;
    this.hintOff = onHintModeChange(paintSkip);
    this.paint();
  }

  update(dt: number): void {
    if (this.finished) return;
    this.scroll.update(dt);
    this.paint();
    if (this.scroll.done) {
      this.finished = true;
      this.onDone();
    }
  }

  skip(): void {
    if (this.finished) return;
    this.scroll.skip();
    this.paint();
    this.finished = true;
    this.onDone();
  }

  dispose(): void {
    this.hintOff?.();
    this.hintOff = null;
    this.root?.remove();
    this.root = null;
    this.track = null;
    this.hint = null;
  }

  private paint(): void {
    if (this.track === null) return;
    const viewport = typeof window === 'undefined' ? 720 : window.innerHeight;
    this.track.style.transform = `translateY(${this.scroll.trackTop(viewport).toFixed(1)}px)`;
    if (this.hint !== null) this.hint.style.opacity = String(0.9 - 0.2 * this.scroll.progress);
  }
}

export interface ChoiceOptionView {
  id: string;
  label: string;
}

/**
 * Yes/no prompt used for the ch4 2900 branch point. The exported table has no
 * YESNO command or branch rows, so the host shows this authored prompt and
 * routes both answers to the single exported outcome (2930); the refusal path
 * is labelled as approximated in the readout.
 */
export class ChoicePrompt {
  private root: HTMLElement | null = null;
  private readonly onPick: (id: string) => void;
  private resolved = false;

  constructor(onPick: (id: string) => void = () => undefined) {
    this.onPick = onPick;
  }

  get active(): boolean {
    return this.root !== null && !this.resolved;
  }

  show(prompt: string, options: readonly ChoiceOptionView[]): void {
    if (this.root !== null || typeof document === 'undefined') return;
    ensureCreditsSkin();
    const root = document.createElement('div');
    root.className = 'choice-overlay dq-choice';
    root.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:12vh', 'transform:translateX(-50%)',
      'z-index:110', 'pointer-events:auto', 'box-sizing:border-box', 'width:min(520px,94vw)',
      'max-height:78vh', 'overflow-y:auto', 'touch-action:manipulation',
      'background:rgba(8,10,16,0.92)', 'border:1px solid rgba(241,220,154,0.5)',
      'border-radius:10px', 'padding:16px 18px', 'color:#f3e8c8',
      "font-family:'Trebuchet MS',system-ui,sans-serif", 'text-align:center',
    ].join(';');
    const title = document.createElement('div');
    title.className = 'dq-choice-title';
    title.textContent = prompt;
    title.style.cssText = 'font-size:17px;line-height:1.45;margin-bottom:12px;white-space:pre-line';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:12px;justify-content:center;flex-wrap:wrap';
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.label;
      button.style.cssText = [
        'pointer-events:auto', 'cursor:pointer', 'font:inherit', 'font-size:15px',
        'padding:10px 20px', 'min-height:44px', 'border-radius:6px', 'border:1px solid #f1dc9a',
        'background:rgba(241,220,154,0.12)', 'color:#f3e8c8',
      ].join(';');
      button.addEventListener('click', () => this.pick(option.id));
      row.appendChild(button);
    }
    root.append(title, row);
    document.body.appendChild(root);
    this.root = root;
  }

  /** Picks one option exactly once (UI click or QA/Esc). */
  pick(id: string): void {
    if (this.resolved) return;
    this.resolved = true;
    this.dispose();
    this.onPick(id);
  }

  dispose(): void {
    this.root?.remove();
    this.root = null;
  }
}

/**
 * Vignette + letterbox overlay for cutscene playback. `CUT_VISNETTING_ON/OFF`
 * (74/75) map to the vignette; cutscenes get the bars for the cinematic look.
 * Purely CSS (no post-processing pass), documented as approximated.
 */
export class CinematicOverlay {
  private root: HTMLElement | null = null;
  private bars: HTMLElement | null = null;
  private vignette: HTMLElement | null = null;
  private skipButton: HTMLButtonElement | null = null;

  show(): void {
    if (this.root !== null || typeof document === 'undefined') return;
    ensureCreditsSkin();
    const root = document.createElement('div');
    root.className = 'cinematic-overlay';
    root.style.cssText =
      'position:fixed;inset:0;z-index:42;pointer-events:none;display:block';
    const vignette = document.createElement('div');
    vignette.style.cssText = [
      'position:absolute', 'inset:0', 'opacity:0', 'transition:opacity 220ms ease',
      'background:radial-gradient(ellipse at center, rgba(0,0,0,0) 48%, rgba(0,0,0,0.55) 100%)',
    ].join(';');
    const bars = document.createElement('div');
    bars.style.cssText =
      'position:absolute;inset:0;opacity:0;transition:opacity 260ms ease';
    for (const edge of ['top', 'bottom'] as const) {
      const bar = document.createElement('div');
      bar.style.cssText = `position:absolute;left:0;right:0;${edge}:0;height:0;background:#000`;
      bar.dataset.edge = edge;
      bars.appendChild(bar);
    }
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'cinematic-skip dq-btn-console';
    {
      const badge = hintBadge('skip');
      skip.textContent = cinematicChinese ? (badge ? '跳过　' + badge : '跳过') : 'Skip';
    }
    skip.hidden = true;
    /* 2026-12-14 三硬伤修复 1：跳过钮原 right:12px/top:8px 与右上「全屏」
     * (.touch-btn.expand, right:8px)、「键位」(.touch-btn.customize, right:68px)
     * 同行同位直接盖住。改停靠到同排左侧、距右缘 200px：
     *   - 距「键位」左缘 (W−120) 恒为 80px；距「全屏」左缘 (W−64) 136px；
     *   - 距右上地图小框左缘 (W−8−176·scale) 16px(1280×720)~65px(852×393)；
     * 三档视口全部 ≥8px 安全距（几何表见 logs/agents/20261214-hud-3fix.md）。 */
    skip.style.cssText = [
      'position:absolute', 'right:calc(max(8px,env(safe-area-inset-right)) + 192px)',
      'top:max(8px,env(safe-area-inset-top))', 'pointer-events:auto', 'touch-action:manipulation',
      'cursor:pointer', 'background:rgba(8,10,16,.78)', 'color:#f3e8c8', 'min-height:44px',
      'padding:8px 18px', 'border-radius:6px', 'border:1px solid rgba(241,220,154,.5)',
      'font:14px system-ui,sans-serif',
    ].join(';');
    root.append(vignette, bars, skip);
    document.body.appendChild(root);
    this.root = root;
    this.bars = bars;
    this.skipButton = skip;
    this.vignette = vignette;
  }

  setSkip(handler: (() => void) | null): void {
    if (!this.skipButton) return;
    this.skipButton.onclick = handler;
    this.skipButton.hidden = !handler;
  }

  setLetterbox(on: boolean): void {
    if (this.bars === null) return;
    this.bars.style.opacity = on ? '1' : '0';
    const height = on ? '7vh' : '0';
    for (const bar of Array.from(this.bars.children) as HTMLElement[]) {
      bar.style.height = height;
    }
  }

  setVignette(on: boolean): void {
    if (this.vignette === null) return;
    this.vignette.style.opacity = on ? '1' : '0';
  }

  dispose(): void {
    this.root?.remove();
    this.root = null;
    this.bars = null;
    this.skipButton = null;
    this.vignette = null;
  }
}
