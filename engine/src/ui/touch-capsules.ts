/**
 * Triggered interaction capsules (v1.5 Stage 3F, 追加需求 2026-12-14 07:50).
 *
 * When the player stands near an NPC / workbench / door / chest / blueprint /
 * travel gate, one or two soft context pills float in the upper-right of the
 * touch layer (e.g. `💬 与毕芭交谈`, `🔨 使用石切台`, `🚪 开门`). Tapping a pill
 * runs the same action the interact key would; walking away clears them
 * because the feeder stops pushing items (`update([])`).
 *
 * Pure DOM, no play.ts dependency: the session feeds `{id, text, icon, run}`
 * items and owns the semantics. Self-styled inline (styles.css is owned by the
 * main session) so the layer can ship independently of the HUD stylesheet.
 */

export interface TouchCapsuleItem {
  /** Stable identity; used to avoid DOM churn when the set is unchanged. */
  id: string;
  /** Display text, without the icon (e.g. `与毕芭交谈`). */
  text: string;
  /** Optional leading glyph; inferred from `text` keywords when omitted. */
  icon?: string;
  /** Runs the interaction (same path as the interact key). */
  run: () => void;
}

/** At most two capsules at once (1–2 情境胶囊, never a button wall). */
export const MAX_CAPSULES = 2;

const ICON_KEYWORDS: readonly (readonly [string, string])[] = [
  ['开门', '🚪'], ['开锁', '🗝'], ['宝箱', '📦'], ['制作', '🔨'], ['使用', '🔨'],
  ['交谈', '💬'], ['调查', '🔍'], ['旅行', '🌀'], ['休息', '🛏'], ['存取', '🎒'],
  ['点火', '🔥'], ['开炮', '🔥'], ['矿车', '🚋'], ['乘坐', '🚋'], ['鱼', '🎣'],
  ['取水', '💧'], ['旗帜', '🚩'], ['插下', '🚩'], ['开关', '🔘'], ['前往', '🧭'],
];

/** Icon fallback for a capsule without an explicit glyph (keyword sniff). */
export function capsuleIcon(text: string): string {
  for (const [keyword, icon] of ICON_KEYWORDS) {
    if (text.includes(keyword)) return icon;
  }
  return '💬';
}

export class TouchCapsules {
  private root: HTMLElement | null = null;
  private host: HTMLElement | null = null;
  private items: readonly TouchCapsuleItem[] = [];
  private mounted = false;

  mount(root: HTMLElement): void {
    this.destroy();
    this.host = root;
    const layer = root.ownerDocument.createElement('div');
    layer.className = 'touch-capsules';
    layer.setAttribute('aria-label', '交互');
    layer.style.cssText = [
      'position:absolute',
      'right:max(12px, env(safe-area-inset-right))',
      'top:24%',
      'display:flex',
      'flex-direction:column',
      'align-items:flex-end',
      'gap:10px',
      'pointer-events:none',
      'z-index:6',
    ].join(';');
    root.append(layer);
    this.root = layer;
    this.mounted = true;
    this.render();
  }

  /** Replaces the visible set; renders at most MAX_CAPSULES items. */
  update(items: readonly TouchCapsuleItem[]): void {
    const next = items.slice(0, MAX_CAPSULES);
    const same =
      next.length === this.items.length &&
      next.every((item, index) => item.id === this.items[index].id && item.text === this.items[index].text);
    this.items = next;
    if (!same) this.render();
    else if (this.root !== null) this.root.style.display = next.length === 0 ? 'none' : 'flex';
  }

  destroy(): void {
    if (this.root !== null && this.mounted) this.root.remove();
    this.root = null;
    this.host = null;
    this.items = [];
    this.mounted = false;
  }

  private render(): void {
    const layer = this.root;
    if (layer === null) return;
    layer.replaceChildren();
    if (this.items.length === 0) {
      layer.style.display = 'none';
      return;
    }
    layer.style.display = 'flex';
    const doc = this.host?.ownerDocument ?? document;
    for (const item of this.items) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'touch-capsule';
      button.dataset.capsule = item.id;
      button.setAttribute('aria-label', item.text);
      button.style.cssText = [
        'pointer-events:auto',
        'touch-action:manipulation',
        'display:flex',
        'align-items:center',
        'gap:7px',
        'max-width:min(62vw, 380px)',
        'padding:9px 15px',
        'border:1px solid #e8d9a866',
        'border-radius:999px',
        'background:rgba(11,21,32,0.72)',
        'box-shadow:inset 0 0 0 1px rgba(255,255,255,0.06), 0 3px 10px rgba(0,0,0,0.35)',
        'backdrop-filter:blur(6px)',
        'color:#fff7d8',
        'font:600 13px/1.2 system-ui, -apple-system, sans-serif',
        'text-shadow:0 1px 2px rgba(0,0,0,0.8)',
        'white-space:nowrap',
        'overflow:hidden',
        'text-overflow:ellipsis',
      ].join(';');
      const icon = doc.createElement('span');
      icon.textContent = item.icon && item.icon.length > 0 ? item.icon : capsuleIcon(item.text);
      icon.style.cssText = 'font-size:15px;line-height:1';
      const label = doc.createElement('span');
      label.textContent = item.text;
      button.append(icon, label);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        item.run();
      });
      layer.append(button);
    }
  }
}
