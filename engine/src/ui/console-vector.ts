/**
 * v2.1 — A+B 融合矢量主机设计系统的 DOM 助手（配合 console-vector.css）。
 *
 * - shellCorners()：定稿 1:1 矢量四角浮雕（路径 + 菱形，22px viewBox）。
 * - keycap()：三态键帽 span——keyboard 显键名、gamepad 显手柄徽、touch 输出空
 *   文本由 CSS `:empty` 隐藏（触屏零键盘字母，hints 表为唯一文案面）。
 * - refreshKeycaps()：输入模式切换时重绘根节点内全部 [data-keycap]。
 */
import { hintBadge, hintLabel, type ActionId } from './hints';

const CORNER_SVG =
  '<svg class="dq-corner-orn {POS}" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M2 20V6C2 3.8 3.8 2 6 2H20" stroke="#f0d37b" stroke-width="2"/>' +
  '<polygon points="7,7 10,4 13,7 10,10" fill="#f7e29c"/></svg>';

const CORNER_POSITIONS = ['tl', 'tr', 'bl', 'br'] as const;

/** 定稿 1:1 矢量四角浮雕（tl/tr/bl/br 各一枚，CSS 负责镜像）。 */
export function shellCorners(): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const pos of CORNER_POSITIONS) {
    const host = document.createElement('div');
    host.innerHTML = CORNER_SVG.replace('{POS}', pos);
    const svg = host.firstElementChild;
    if (svg !== null) frag.append(svg);
  }
  return frag;
}

/**
 * 三态键帽：内容 = 当前模式键徽（touch 为空 → CSS :empty 隐藏）。
 * `data-keycap` 记录动作 id，供 refreshKeycaps 重绘。
 */
export function keycap(action: ActionId): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'dq-keycap';
  span.dataset.keycap = action;
  span.textContent = hintBadge(action);
  return span;
}

/** 模式切换后重绘 root 内所有 [data-keycap]（gamepad↔keyboard 键徽互换）。 */
export function refreshKeycaps(root: ParentNode): void {
  const nodes = root.querySelectorAll<HTMLElement>('[data-keycap]');
  for (const node of nodes) {
    node.textContent = hintBadge(node.dataset.keycap as ActionId);
  }
}

/** 矢量放大镜（筛选框前缀，1:1 定稿 13px）。 */
export function searchGlyph(): SVGSVGElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">' +
    '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
  return host.firstElementChild as unknown as SVGSVGElement;
}

/** 纹章锤图标（制作工坊 crest，1:1 定稿 20px）。 */
export function crestHammer(): SVGSVGElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<svg class="dq-crest-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" ' +
    'stroke="#f5dc86" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return host.firstElementChild as unknown as SVGSVGElement;
}

/** 纹章卷轴图标（冒险委托 crest，同套金线语言）。 */
export function crestScroll(): SVGSVGElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<svg class="dq-crest-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" ' +
    'stroke="#f5dc86" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M8 8h8M8 12h8M8 16h5" stroke="#f5dc86" stroke-width="2" stroke-linecap="round"/></svg>';
  return host.firstElementChild as unknown as SVGSVGElement;
}

/** 轻呼吸向下箭头（对白「继续」光标，取代 HUD_NextArrow 大白三角）。 */
export function breathingArrow(): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M6 9l6 6 6-6" stroke="rgba(255,229,153,0.9)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const svg = host.firstElementChild;
  if (svg !== null) svg.setAttribute('style', 'width:18px;height:18px;display:block');
  return host;
}

/** 通用矢量纹章标题条（装备/服装等副屏标题；金渐变片 + 金字，取代标题牌边图）。 */
export function crestTitle(text: string): HTMLElement {
  const crest = document.createElement('div');
  crest.className = 'dq-crest';
  const h2 = document.createElement('h2');
  h2.textContent = text;
  crest.append(h2);
  return crest;
}

/** 按钮内三态动作提示：[键帽/手柄徽] + 标签（touch 键帽空自动隐藏）。 */
export function paintActionHint(button: HTMLElement, action: ActionId): void {
  const label = document.createElement('span');
  label.textContent = hintLabel(action);
  button.replaceChildren(keycap(action), label);
}
