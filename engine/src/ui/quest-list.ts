/**
 * quest-list.ts — 委托日志羊皮纸卡片（Stage 3B 屏幕 7）
 *
 * 主机化：每条委托一张羊皮纸卡片（console-skin `dq-panel--parchment`），
 * 完成态走右上角「盖章」（BS_HUD_check 徽章 + 旋转印章文本），进行中/可交付
 * 用金色状态牌。操作按钮走 `dq-btn-console`，可手指直点（触控态零虚拟方向键，
 * 手柄 D-Pad 由 focus-nav.ts 在 `.quest-panel` 内导航）。
 *
 * 证据分层：
 *   A 原数据证实 — 徽章/窗框精灵名与 9-slice 切片（console-sprites.json）、
 *     craft.json 的标签页/边框规格（BS_TypeColumn_*、Craft_Frame_item）。
 *   B 网页适配 — 卡片排版、印章旋转、栅格间距（原版委托界面布局未逐节点核对）。
 *
 * 契约不变：renderQuestList(root, entries)（hud.ts 只读调用方）。
 */
import type { QuestEntryView } from './hud';
import { hintBadge } from './hints';

const phases: Record<QuestEntryView['phase'], string> = {
  ready: '可交付', active: '进行中', available: '可接受', locked: '尚未开启', completed: '已完成',
};

const STYLE_ID = 'dq-menu4-quest-list';
const CSS = `
.quest-list .quest-row.dq-quest {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas: "head act" "meta act" "body body";
  gap: 4px 12px;
  margin: 10px 0;
  padding: 12px 16px;
  border-radius: 4px;
  position: relative;
  overflow: hidden;
  touch-action: pan-y;
}
.quest-list .quest-row.dq-quest .quest-title { grid-area: head; font-weight: 700; color: var(--dq-color-ink, #2a2118); }
.quest-list .quest-row.dq-quest .quest-meta { grid-area: meta; }
.quest-list .quest-row.dq-quest .quest-hint,
.quest-list .quest-row.dq-quest details,
.quest-list .quest-row.dq-quest a { grid-area: body; }
.quest-list .quest-row.dq-quest .dq-quest-act { grid-area: act; align-self: center; float: none !important; margin: 0 !important; }
.quest-list .quest-row.dq-quest button { float: none !important; }
.quest-row.dq-quest.completed { opacity: 1; }
.quest-row.dq-quest.completed .quest-title { color: #6b5a1f; }
.quest-row.dq-quest.locked { filter: grayscale(0.55); }
.dq-quest-stamp {
  position: absolute; top: 8px; right: 10px;
  transform: rotate(-8deg); transform-origin: center;
  border: 2px solid rgba(154, 32, 20, 0.75); border-radius: 6px;
  padding: 1px 8px; font-weight: 800; letter-spacing: 0.12em;
  color: rgba(154, 32, 20, 0.85); background: rgba(255, 236, 214, 0.55);
  pointer-events: none;
}
.quest-row.dq-quest.completed .dq-quest-stamp { color: rgba(90, 74, 20, 0.9); border-color: rgba(90, 74, 20, 0.7); }
.dq-quest-phase {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 1px 10px; border-radius: 3px; margin-right: 8px;
  font-size: 12px; font-weight: 700;
  background: #2c2925; color: #ffe9b0;
}
.quest-row.dq-quest.ready .dq-quest-phase { background: #2f6a3c; color: #eaffea; }
.quest-row.dq-quest.active .dq-quest-phase { background: #7a5c1c; color: #fff2c4; }
.quest-row.dq-quest.completed .dq-quest-phase { background: #6b5a1f; color: #f4e8bf; }
.dq-quest-check {
  width: 18px; height: 18px; vertical-align: -3px;
  background-image: var(--dq-img-badge-check, none);
  background-size: contain; background-repeat: no-repeat;
}
@media (max-height: 460px) {
  .quest-list .quest-row.dq-quest { padding: 8px 12px; margin: 6px 0; }
}
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

export function renderQuestList(root: HTMLElement, entries: readonly QuestEntryView[]): void {
  ensureStyle();
  const order = Object.keys(phases);
  root.replaceChildren();
  if (!entries.length) {
    const empty = document.createElement('p');
    empty.className = 'quest-meta';
    empty.textContent = '本地区没有委托。';
    root.append(empty);
    return;
  }
  for (const q of [...entries].sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase))) {
    const row = document.createElement('article');
    row.className = 'quest-row dq-quest dq-panel dq-panel--parchment ' + q.phase;
    row.dataset.quest = String(q.id);

    // 完成态盖章（B 网页适配；对勾图标 BS_HUD_check 为 A 精灵）
    if (q.phase === 'completed' || q.phase === 'ready') {
      const stamp = document.createElement('span');
      stamp.className = 'dq-quest-stamp';
      stamp.textContent = q.phase === 'completed' ? '已完成' : '可交付';
      row.append(stamp);
    }

    const line = (cl: string, value: string): HTMLElement => {
      const field = document.createElement('div');
      field.className = cl;
      field.textContent = value;
      row.append(field);
      return field;
    };

    const title = line('quest-title', q.title + '　#' + q.id);
    const phase = document.createElement('span');
    phase.className = 'dq-quest-phase';
    if (q.phase === 'completed') {
      const check = document.createElement('i');
      check.className = 'dq-quest-check';
      phase.append(check);
    }
    phase.append(document.createTextNode(phases[q.phase]));
    title.prepend(phase);

    line('quest-meta', [q.owner, q.condition, q.reward !== 'none' ? '报酬 ' + q.reward : ''].filter(Boolean).join(' · '));
    if (q.hint) line('quest-hint', q.hint);

    if (q.action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dq-btn-console dq-quest-act';
      // 三态：键盘补键帽徽章 / 触控零字母 / 手柄 Ⓐ（hints.ts 唯一文案面）
      const badge = hintBadge('confirm');
      button.textContent = (q.actionLabel ?? (q.phase === 'available' ? '接受' : '交付')) +
        (badge ? '　' + badge : '');
      button.addEventListener('click', q.action);
      row.append(button);
    }
    if (q.talk) {
      const link = document.createElement('a');
      link.href = '#quest-talk-' + q.id;
      link.style.color = 'inherit';
      link.textContent = '与' + q.owner + '交谈';
      link.addEventListener('click', (e) => { e.preventDefault(); q.talk?.(); });
      row.append(link);
    }
    for (const task of q.tasks ?? []) {
      const group = document.createElement('div');
      group.className = 'quest-hint';
      group.style.display = 'flow-root';
      group.style.whiteSpace = 'pre-line';
      if (task.run) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dq-btn-console';
        button.textContent = task.label;
        button.addEventListener('click', task.run);
        group.append(button);
      } else group.append(task.label + '　');
      if (task.note) group.append(task.note);
      row.append(group);
    }
    if (q.guide?.length && q.phase !== 'completed') {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '查看指引';
      details.append(summary);
      for (const text of q.guide) {
        const p = document.createElement('p');
        p.textContent = text;
        details.append(p);
      }
      row.append(details);
    }
    root.append(row);
  }
}
