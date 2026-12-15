import { closeFocusDialog, setModalFocus, showFocusDialog } from './focus-nav';
/**
 * quest-blueprint.ts — 蓝图预览主机化（Stage 3B 屏幕 7）
 *
 * 参照 pipeline/out/ui/layouts/craft.json 的边框/标签页规格（BS_Craft_Window、
 * BS_TypeColumn_Now/Around、Craft_Frame_material）：层切换走 `dq-tab` 标签页，
 * 材料清单走 `dq-gauge` 材料进度条（现有/需要），确认走 `dq-btn-console` 金边按钮。
 * 全部控件手指直点；触控态零虚拟方向键；手柄 D-Pad 经 focus-nav.ts（`.journey`）。
 *
 * 证据分层：
 *   A 原数据证实 — 标签页/窗框/材料框精灵名与 9-slice（console-sprites.json、
 *     craft.json：ListWindow/CreateWindow/Materials 层级）。
 *   B 网页适配 — 进度条百分比、层栅格配色、印章排版。
 *
 * 契约不变：showBlueprint(plan, heading, stock, name, apply)（play.ts 只读调用方）。
 */
import type { PlanPreview } from '../game/quest-blueprint';
import { hint, onHintModeChange } from './hints';

const STYLE_ID = 'dq-menu4-blueprint';
const CSS = `
dialog.journey.quest-blueprint { padding: 18px 22px; }
dialog.journey.quest-blueprint header h2 {
  margin: 0; font-size: 17px; color: var(--dq-color-gold-bright, #e2c76a);
  text-shadow: 0 1px 2px rgba(0,0,0,.7);
}
.dq-bp-layers { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0 6px; touch-action: manipulation; }
.dq-bp-layers button { min-height: 38px; padding: 4px 14px; }
.dq-bp-cost { display: grid; gap: 6px; margin: 10px 0; }
.dq-bp-cost-row { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; align-items: center; }
.dq-bp-cost-row .dq-gauge { grid-column: 1 / -1; }
.dq-bp-cost-have { font-variant-numeric: tabular-nums; font-weight: 700; }
.dq-bp-cost-have.short { color: var(--dq-color-danger, #c20404); }
.dq-bp-cost-have.enough { color: #1d7a44; }
.dq-bp-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 12px; touch-action: manipulation; }
.dq-bp-hint { opacity: .85; font-size: 13px; }
@media (max-height: 460px) {
  dialog.journey.quest-blueprint { padding: 10px 14px; }
  .dq-bp-layers { margin: 6px 0 4px; }
  .dq-bp-cost { margin: 6px 0; }
}
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

export function showBlueprint(plan: PlanPreview, heading: string, stock: (id: number) => number,
  name: (id: number) => string, apply: (active: () => boolean) => Promise<string | null>): void {
  ensureStyle();
  const modal = document.createElement('dialog');
  modal.className = 'journey quest-blueprint dq-panel dq-panel--navy';
  modal.addEventListener('keydown', (e) => e.stopPropagation());
  modal.ariaLabel = heading;

  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.textContent = heading + '　' + plan.size.x + ' × ' + plan.size.z + ' 格';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'dq-btn-console';
  const paintClose = (): void => { close.textContent = hint('cancel'); };
  paintClose();
  close.onclick = () => closeFocusDialog(modal);
  header.append(title, close);
  modal.append(header);

  const text = (body: string): HTMLParagraphElement => {
    const p = document.createElement('p');
    p.textContent = body;
    modal.append(p);
    return p;
  };
  text('站在据点平地，面朝空地。图纸底边在正前方第二格。已有的相同部件不再扣料。');

  // 层标签页（dq-tab；BS_TypeColumn_Now/Around 切片，A 精灵）
  const layers = document.createElement('section');
  layers.className = 'dq-bp-layers';
  const drawing = document.createElement('div');
  modal.append(layers, drawing);
  const hover = text('将指针移到格子上可查看部件名称。');
  hover.className = 'dq-bp-hint';

  const showLayer = (y: number): void => {
    drawing.replaceChildren();
    drawing.style.cssText = 'display:grid;margin:10px auto;gap:2px;max-width:' + 36 * plan.size.x +
      'px;grid-template-columns:repeat(' + plan.size.x + ',1fr);touch-action:manipulation';
    const cells: HTMLDivElement[] = [];
    for (let i = 0; i < plan.size.x * plan.size.z; i++) {
      const node = document.createElement('div');
      node.style.cssText = 'aspect-ratio:1;background:#183752;border:1px solid #517799;display:grid;place-items:center;font-size:13px;color:#f9fbff';
      cells.push(node);
      drawing.append(node);
    }
    for (const object of plan.objects) {
      const { x, z } = object.local;
      for (const c of object.cells) {
        if (c.y - plan.origin.y !== y) continue;
        const dx = c.x - object.x, dz = c.z - object.z;
        const u = x + [dx, -dz, -dx, dz][plan.dir], v = z + [dz, dx, -dz, -dx][plan.dir];
        const node = cells[u + v * plan.size.x];
        if (!node) continue;
        node.title = name(object.item);
        node.onmouseenter = () => { hover.textContent = node.title; };
        node.style.background = object.existing ? '#2a826d' : ('id' in object.target ? '#466686' : '#834f30');
        node.textContent = Array.from(node.title)[0] ?? '';
      }
    }
    for (const [n, button] of [...layers.querySelectorAll('button')].entries()) {
      button.disabled = n === y;
      button.classList.toggle('is-current', n === y);
      button.classList.toggle('dq-tab', true);
    }
  };
  for (let i = 0; i < plan.size.y; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dq-tab';
    b.textContent = '第 ' + (i + 1) + ' 层';
    b.onclick = () => showLayer(i);
    layers.append(b);
  }
  showLayer(0);

  // 材料进度条（Craft_Frame_material / dq-gauge：现有/需要）
  const list = text('现有 / 需要');
  list.className = 'dq-bp-hint';
  const cost = document.createElement('div');
  cost.className = 'dq-bp-cost';
  for (const { item, count } of plan.cost) {
    const row = document.createElement('div');
    row.className = 'dq-bp-cost-row';
    const label = document.createElement('span');
    label.textContent = name(item);
    const have = stock(item);
    const num = document.createElement('span');
    num.className = 'dq-bp-cost-have ' + (have < count ? 'short' : 'enough');
    num.textContent = have + ' / ' + count;
    const gauge = document.createElement('div');
    gauge.className = 'dq-gauge';
    gauge.setAttribute('role', 'progressbar');
    gauge.setAttribute('aria-valuemin', '0');
    gauge.setAttribute('aria-valuenow', String(Math.min(have, count)));
    gauge.setAttribute('aria-valuemax', String(count));
    gauge.title = name(item) + ' ' + have + '/' + count;
    const fill = document.createElement('div');
    fill.className = 'dq-gauge__fill';
    fill.style.width = Math.round(Math.min(1, count > 0 ? have / count : 1) * 100) + '%';
    if (have < count) fill.style.background = 'linear-gradient(180deg,#e8836a,#c2402c)';
    gauge.append(fill);
    row.append(label, num, gauge);
    cost.append(row);
  }
  modal.append(cost);

  const note = text(plan.reason ?? '材料齐全，确认后将扣除并施工。');
  note.setAttribute('role', 'status');

  const footer = document.createElement('section');
  footer.className = 'dq-bp-actions';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'dq-btn-console';
  const paintConfirm = (): void => {
    confirm.textContent = '按图施工　' + hint('confirm');
  };
  paintConfirm();
  confirm.disabled = !!plan.reason;
  confirm.onclick = async () => {
    confirm.disabled = true;
    note.textContent = '正在准备模型…';
    try {
      const message = await apply(() => modal.open);
      if (message) note.textContent = message;
      else closeFocusDialog(modal);
    } finally {
      if (modal.open) confirm.disabled = false;
    }
  };
  footer.append(confirm);
  modal.append(footer);

  const off = onHintModeChange(() => { paintClose(); paintConfirm(); });
  modal.onclose = () => { setModalFocus(modal, false); off(); modal.remove(); };
  document.body.append(modal);
  showFocusDialog(modal);
}
