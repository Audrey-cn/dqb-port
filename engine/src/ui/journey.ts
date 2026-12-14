import { closeFocusDialog, showFocusDialog } from './focus-nav';
/**
 * journey.ts — 旅行 / 系统设置主机化面板（Stage 3B 屏幕 8）
 *
 * 收拢为清爽主机风设置面板（console-skin `dq-panel--navy` + `dq-btn-console`）：
 *   - 快捷操作网格（play.ts 传入的 controls / local，含背包/装备/地图/键位等）
 *   - 系统设置区（本文件新增，B 网页适配）：
 *       画质档位 低/中/高 — window.dqbGraphics?.setGraphicsQuality（未接线时
 *         只写 localStorage dqb.graphics.quality 并留 TODO 接线，不自写渲染）
 *       手柄震动 开/关 — window.dqbGamepad?.setRumbleMuted（未接线时回退写
 *         gamepad.ts 同款 localStorage dqb.input.rumble）
 *       自定义触控键位 — window.dqbTouchEditor?.open?.() / dq:customize-touch 事件
 *       存档 — window.dqbPlay?.saveNow?.('manual')
 *       切章（返回标题选择章节）— 存档成功后回标题
 *   - 目的地列表（可搜索、手指直点；触控态零虚拟方向键，手柄走 focus-nav）
 *
 * 证据分层：
 *   A 原数据证实 — 窗框/按钮精灵（BS_HUD_Window、SP_Button70）、
 *     震动开关持久化键 dqb.input.rumble（gamepad.ts RUMBLE_SETTING_KEY）。
 *   B 网页适配 — 设置分区排版、画质档位三档（原版画质选项未在 GOP 表核对）、
 *     dqbGraphics/dqbGamepad/dqbPlay 钩子名（主会话接线用）。
 *
 * 契约不变：JourneyAction / JourneyView / JourneyMenu.show(view)（play.ts 只读调用方）。
 */
import { hintBadge, onHintModeChange } from './hints';
import { crestTitle, paintActionHint, shellCorners } from './console-vector';

export interface JourneyAction {
  label: string;
  note?: string;
  run?: () => void;
  key?: string;
}
export interface JourneyView {
  title: string;
  detail: string;
  localTitle?: string;
  searchHint?: string;
  controls: JourneyAction[];
  local: JourneyAction[];
  destinations: JourneyAction[];
}

type GraphicsQuality = 'low' | 'medium' | 'high';
const QUALITY_KEY = 'dqb.graphics.quality';
const RUMBLE_KEY = 'dqb.input.rumble';
const QUALITY_LABEL: Record<GraphicsQuality, string> = { low: '低', medium: '中', high: '高' };

interface MenuWindow {
  dqbGraphics?: { setGraphicsQuality?: (q: GraphicsQuality) => void };
  dqbGamepad?: { setRumbleMuted?: (muted: boolean) => void };
  dqbTouchEditor?: { open?: () => void; isOpen?: boolean };
  dqbPlay?: { saveNow?: (kind: string) => boolean };
  dispatchEvent(event: Event): boolean;
}

function win(): MenuWindow {
  return globalThis as unknown as MenuWindow;
}

function readQuality(): GraphicsQuality {
  try {
    const raw = localStorage.getItem(QUALITY_KEY);
    if (raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  } catch { /* storage may be denied */ }
  return 'high';
}

function writeQuality(q: GraphicsQuality): void {
  try { localStorage.setItem(QUALITY_KEY, q); } catch { /* storage may be denied */ }
  // TODO 接线：main.ts 暴露 window.dqbGraphics.setGraphicsQuality（低/中/高）。
  win().dqbGraphics?.setGraphicsQuality?.(q);
}

function readRumbleOn(): boolean {
  try {
    const raw = localStorage.getItem(RUMBLE_KEY);
    // gamepad.ts readMuted(): 值为 '0' 视为静音；缺省 = 震动开。
    return raw !== '0';
  } catch { return true; }
}

function writeRumble(on: boolean): void {
  try { localStorage.setItem(RUMBLE_KEY, on ? '1' : '0'); } catch { /* storage may be denied */ }
  // TODO 接线：main.ts 暴露 window.dqbGamepad（InputManager.gamepad 实例）。
  win().dqbGamepad?.setRumbleMuted?.(!on);
}

const STYLE_ID = 'dq-menu4-journey';
const CSS = `
dialog.journey.dq-journey {
  display: flex; flex-direction: column; gap: 8px; padding: 16px 20px;
  /* 2026-12-14 三硬伤修复 3 尾项：弹窗 max-width 上限，防超宽大屏拉伸变形。 */
  max-width: min(90vw, 660px); box-sizing: border-box;
  /* v2.3：滚动移到内层 .dq-journey-scroll，外层收口防末排按钮半裁露头。 */
  overflow: hidden;
  /* v2.1：皇家深蓝双金线壳令牌（console-vector.css）统一 */
  border: 2px solid var(--dq-shell-border, #d9b85c);
  border-radius: 14px;
  background: var(--dq-shell-bg,
    radial-gradient(ellipse at 20% 0%, rgba(44, 86, 152, 0.34), transparent 58%),
    radial-gradient(ellipse at 85% 100%, rgba(28, 56, 108, 0.28), transparent 60%),
    linear-gradient(180deg, rgba(16, 29, 52, 0.96) 0%, rgba(10, 19, 36, 0.98) 100%));
  box-shadow:
    inset 0 0 0 3px #14223c,
    inset 0 0 0 4.5px rgba(233, 205, 118, 0.52),
    0 22px 54px rgba(0, 0, 0, 0.72);
}
dialog.journey.dq-journey header h2 {
  margin: 0; font-size: 18px; color: var(--dq-gold-text, #fff6d6);
  text-shadow: 0 1px 2px rgba(0,0,0,.7);
}
/* v2.3：内层滚动容器 + 底距（≥渐隐带）+ 底缘渐隐遮罩——折叠线上的半排
 * 按钮渐隐为「可滚动」暗示，不再硬切露头；滚到底时末排完整可点。 */
.dq-journey-scroll {
  display: flex; flex-direction: column; gap: 8px;
  flex: 1; min-height: 0;
  overflow-y: auto; overscroll-behavior: contain;
  padding-bottom: 34px;
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent 100%);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 30px), transparent 100%);
}
/* v2.1：金/蓝主机按钮令牌（矢量，取代 dq-btn-console 边图） */
dialog.journey.dq-journey button {
  background: var(--dq-navy-btn, linear-gradient(180deg, #273e66 0%, #172744 100%));
  border: 1.5px solid rgba(230, 200, 114, 0.72);
  border-radius: 8px;
  color: #fff6dc;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 2px 6px rgba(0, 0, 0, 0.4);
  border-image: none;
}
dialog.journey.dq-journey button:is(:hover, :focus-visible):enabled { filter: brightness(1.12); }
.dq-journey-grid { display: flex; flex-wrap: wrap; gap: 8px; touch-action: manipulation; }
.dq-journey-grid button { flex: 1 1 190px; min-height: 46px; justify-content: flex-start; text-align: left; }
.dq-journey-grid button small { display: block; width: 100%; margin-left: 0; }
.dq-journey-settings {
  margin-top: 4px; padding: 10px 12px; border-radius: 4px;
  border: 1px solid rgba(168,149,68,.45);
  background: rgba(21,24,30,.5);
}
.dq-journey-settings h3 {
  margin: 0 0 8px; font-size: 14px; letter-spacing: .12em;
  color: var(--dq-color-gold-bright, #e2c76a);
}
.dq-set-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 6px 0; touch-action: manipulation; }
.dq-set-row > span:first-child { min-width: 5.5em; color: var(--dq-color-text-dim, #cfc3a4); font-size: 13px; }
.dq-seg { display: inline-flex; gap: 4px; }
.dq-seg button { min-height: 38px; min-width: 52px; padding: 4px 12px; opacity: .72; }
.dq-seg button[aria-pressed="true"] {
  opacity: 1; outline: 2px solid var(--dq-color-gold-bright, #e2c76a);
  background: rgba(226,199,106,.18);
}
.dq-set-status { font-size: 12px; color: var(--dq-color-text-dim, #cfc3a4); min-height: 1.2em; }
.dq-journey-dest { display: flex; flex-direction: column; gap: 6px; touch-action: pan-y; }
.dq-journey-dest button { min-height: 46px; overflow-wrap: anywhere; }
@media (max-height: 460px) {
  dialog.journey.dq-journey { padding: 10px 14px; gap: 6px; }
  .dq-journey-grid button { min-height: 40px; flex-basis: 150px; }
  .dq-journey-settings { padding: 8px 10px; }
  .dq-set-row { margin: 4px 0; }
}
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/** Native modal owns keyboard and touch while open. Rebuild only after a
 * successful local action so repeatable gather operations keep focus. */
export class JourneyMenu {
  private root: HTMLDialogElement | null = null;
  private hintOff: (() => void) | null = null;
  get open(): boolean { return this.root?.open === true; }
  close(): void {
    this.hintOff?.();
    this.hintOff = null;
    closeFocusDialog(this.root);
    this.root?.remove();
    this.root = null;
  }

  show(view: JourneyView): void {
    ensureStyle();
    const modal = this.root ?? document.createElement('dialog');
    // v2.3：滚动收进内层容器（外层 dialog overflow:hidden），底缘加渐隐遮罩
    // + 底距，末排按钮不再「顶部半裁切露头」（手机实拍 phone-852x393-journey）。
    const savedScroll = modal.querySelector('.dq-journey-scroll')?.scrollTop ?? 0;
    const query = modal.querySelector('input')?.value ?? '';
    modal.className = 'journey dq-journey dq-panel dq-panel--navy';
    modal.ariaLabel = '旅行与行囊';
    const scrollBox = document.createElement('div');
    scrollBox.className = 'dq-journey-scroll';
    modal.replaceChildren(shellCorners(), scrollBox);
    const button = (parent: HTMLElement, action: JourneyAction): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dq-btn-console';
      b.textContent = action.label;
      b.disabled = !action.run;
      if (action.key) b.dataset.key = action.key;
      if (action.note) {
        const note = document.createElement('small');
        note.textContent = action.note;
        b.append(note);
      }
      if (action.run) b.addEventListener('click', action.run);
      parent.append(b);
      return b;
    };
    const header = document.createElement('header');
    const title = crestTitle(view.title);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'dq-btn-console dq-btn';
    const paintClose = (): void => { paintActionHint(close, 'cancel'); };
    paintClose();
    close.addEventListener('click', () => this.close());
    header.append(title, close);
    const details = document.createElement('p');
    details.textContent = view.detail;

    const controls = document.createElement('section');
    controls.className = 'dq-journey-grid';
    view.controls.forEach((a) => button(controls, a));
    scrollBox.append(header, details, controls);

    // 系统设置区（画质 / 震动 / 自定义触控键位 / 存档 / 切章）
    scrollBox.append(this.buildSettings());

    if (view.local.length) {
      const here = document.createElement('p');
      here.textContent = view.localTitle ?? '在此地';
      const actions = document.createElement('section');
      actions.className = 'dq-journey-grid';
      view.local.forEach((a) => button(actions, a));
      scrollBox.append(here, actions);
    }
    if (view.destinations.length) {
      const search = document.createElement('input');
      search.type = 'search';
      search.placeholder = view.searchHint ?? '搜索地区、编号或可调查物品';
      search.value = query;
      const list = document.createElement('nav');
      list.className = 'dq-journey-dest';
      const filter = (): void => {
        const term = search.value.trim().toLowerCase();
        list.replaceChildren();
        for (const dest of view.destinations) {
          if ([dest.label, dest.note, dest.key].join(' ').toLowerCase().includes(term)) button(list, dest);
        }
        if (!list.childElementCount) list.textContent = '没有符合条件的结果';
      };
      search.oninput = filter;
      filter();
      scrollBox.append(search, list);
    }
    if (!this.root) {
      this.root = modal;
      if (document.pointerLockElement) document.exitPointerLock();
      modal.onkeydown = (e) => {
        e.stopPropagation();
        if (e.code === 'Escape' || (e.code === 'KeyT' && !(e.target instanceof HTMLInputElement))) {
          e.preventDefault();
          this.close();
        }
      };
      modal.oncancel = () => this.close();
      document.body.append(modal);
      showFocusDialog(modal);
      this.hintOff = onHintModeChange(paintClose);
    }
    scrollBox.scrollTop = savedScroll;
  }

  /** 画质 / 震动 / 自定义键位 / 存档 / 切章（B 网页适配分区）。 */
  private buildSettings(): HTMLElement {
    const box = document.createElement('section');
    box.className = 'dq-journey-settings';
    const head = document.createElement('h3');
    head.textContent = '系统设置';
    box.append(head);

    const row = (label: string): HTMLElement => {
      const r = document.createElement('div');
      r.className = 'dq-set-row';
      const l = document.createElement('span');
      l.textContent = label;
      r.append(l);
      box.append(r);
      return r;
    };
    const status = document.createElement('div');
    status.className = 'dq-set-status';
    status.setAttribute('role', 'status');
    const say = (msg: string): void => { status.textContent = msg; };

    // 画质档位：低 / 中 / 高
    const quality = row('画质');
    const seg = document.createElement('div');
    seg.className = 'dq-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '画质档位');
    let current = readQuality();
    const qualityButtons = {} as Record<GraphicsQuality, HTMLButtonElement>;
    for (const q of ['low', 'medium', 'high'] as GraphicsQuality[]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = QUALITY_LABEL[q];
      b.setAttribute('aria-pressed', String(q === current));
      b.addEventListener('click', () => {
        current = q;
        writeQuality(q);
        for (const [k, other] of Object.entries(qualityButtons)) other.setAttribute('aria-pressed', String(k === q));
        say(win().dqbGraphics?.setGraphicsQuality
          ? '画质已切换为' + QUALITY_LABEL[q]
          : '画质档位已记录（' + QUALITY_LABEL[q] + '），渲染接线待完成');
      });
      qualityButtons[q] = b;
      seg.append(b);
    }
    quality.append(seg);

    // 手柄震动开关
    const rumble = row('手柄震动');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'dq-btn-console';
    let rumbleOn = readRumbleOn();
    const paintRumble = (): void => {
      toggle.textContent = rumbleOn ? '开' : '关';
      toggle.setAttribute('aria-pressed', String(rumbleOn));
    };
    paintRumble();
    toggle.addEventListener('click', () => {
      rumbleOn = !rumbleOn;
      writeRumble(rumbleOn);
      paintRumble();
      say(rumbleOn ? '手柄震动已开启' : '手柄震动已关闭');
    });
    rumble.append(toggle);

    // 自定义触控键位入口（dqbTouchEditor / dq:customize-touch）
    const customize = row('触控键位');
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'dq-btn-console';
    edit.textContent = '自定义键位';
    edit.addEventListener('click', () => {
      const editor = win().dqbTouchEditor;
      if (editor?.open) {
        this.close();
        editor.open();
        return;
      }
      // TODO 接线：main.ts 监听 dq:customize-touch → options.onCustomizeTouch。
      win().dispatchEvent(new CustomEvent('dq:customize-touch'));
      say('键位编辑器入口已发出（dq:customize-touch）');
    });
    customize.append(edit);

    // 存档 / 切章
    const saveRow = row('存档');
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'dq-btn-console';
    save.textContent = '保存进度' + (hintBadge('save') ? '　' + hintBadge('save') : '');
    save.addEventListener('click', () => {
      const play = win().dqbPlay;
      if (!play?.saveNow) {
        say('保存入口未接线（TODO dqbPlay.saveNow）');
        return;
      }
      say(play.saveNow('manual') ? '进度已保存' : '保存失败');
    });
    const chapter = document.createElement('button');
    chapter.type = 'button';
    chapter.className = 'dq-btn-console';
    chapter.textContent = '返回标题选择章节';
    chapter.addEventListener('click', () => {
      const play = win().dqbPlay;
      if (!play?.saveNow) {
        say('保存入口未接线（TODO dqbPlay.saveNow），未返回标题');
        return;
      }
      if (!play.saveNow('manual')) {
        say('保存失败，未返回标题');
        return;
      }
      const next = new URL(location.href);
      for (const key of [...next.searchParams.keys()]) {
        if (!['qa', 'field', 'standalone', 'seed', 'webgl', 'ui'].includes(key)) next.searchParams.delete(key);
      }
      location.href = next.pathname + next.search;
    });
    saveRow.append(save, chapter);

    box.append(status);
    return box;
  }
}
