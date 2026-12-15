import { setModalFocus } from './focus-nav';
/**
 * Wave 9: two portable uGUI screens (inventory grid + map/time compass) vendored
 * from ui-lab (contract/ui/ENGINE-INTEGRATION.md §1). The modules render DOM +
 * scoped CSS and never fetch; this file supplies data, the layout trees, sprite
 * tables and the letterbox scale, and owns the modal overlay + pointer-lock
 * release.
 *
 * They are independent of the HUD presentation: `?ui=plain` keeps the plain DOM
 * HUD and these screens work the same way (they only need real/ui/ui.json.gz +
 * real/ui/sprites).
 */
import type { Hud } from '../ui/hud';
import { loadUiFile, type SpriteRecord, type UiFile, type UguiNode } from './layout';
import { createInventoryScreen } from './uilab/screens/inventory.js';
import { createMapTimeScreen } from './uilab/screens/map-time.js';
import type { ScreenHandle } from './uilab/screens/inventory';
import type { MapTimeScreenHandle } from './uilab/screens/map-time';
import type { InventoryScreenData, MapTimeView } from './uilab/data';
import { hint, onHintModeChange } from './hints';

export type ActiveScreen = 'inventory' | 'map-time';

export type InventoryAction = 'use' | 'place' | 'close' | 'equipment';

export interface UiScreensOptions {
  baseUrl?: string;
  /** Parsed real/ui/ui.json.gz; null = screens degrade (map/time cannot open). */
  ui?: UiFile | null;
  /** HUD used only for one-line warnings (toast). */
  hud?: Hud | null;
  /**
   * W10b: inventory action-row bridge back to the session. Without it the row
   * still renders (USE/PLACE per data) but only CLOSE is functional.
   */
  onInventoryAction?: (action: InventoryAction) => void;
  onSelectSlot?: (index: number) => void;
}

export class UiScreens {
  private readonly baseUrl: string;
  private readonly ui: UiFile | null;
  private readonly hud: Hud | null;
  private readonly onInventoryAction: ((action: InventoryAction) => void) | null;
  private readonly overlay: HTMLElement;
  private readonly host: HTMLElement;
  private active: ActiveScreen | null = null;
  private inventoryHandle: ScreenHandle | null = null;
  private mapHandle: MapTimeScreenHandle | null = null;
  private lastInventory: InventoryScreenData | null = null;
  private lastMapTime: MapTimeView | null = null;
  private hintOff: (() => void) | null = null;
  private readonly onResize = (): void => this.scale();

  constructor(options: UiScreensOptions = {}) {
    this.baseUrl = options.baseUrl ?? '/assets/';
    this.ui = options.ui ?? null;
    this.hud = options.hud ?? null;
    this.onInventoryAction = options.onInventoryAction ?? null;

    this.overlay = document.createElement('div');
    this.overlay.id = 'uilab-screens';
    this.overlay.className = 'dq-screens-veil';
    this.overlay.style.position = 'fixed';
    this.overlay.style.inset = '0';
    this.overlay.style.display = 'none';
    this.overlay.style.alignItems = 'center';
    this.overlay.style.justifyContent = 'center';
    this.overlay.style.background = 'rgba(4, 8, 12, 0.62)';
    this.overlay.style.zIndex = '45';
    this.host = document.createElement('div');
    this.host.style.transformOrigin = 'center center';
    const close = document.createElement('button');
    close.type = 'button';
    // 三态关闭提示：keyboard 键帽 / touch 零字母 / gamepad Ⓑ（hints.ts 唯一文案面）
    const paintClose = (): void => { close.textContent = hint('cancel'); };
    paintClose();
    this.hintOff = onHintModeChange(paintClose);
    close.className = 'screen-close';
    close.onclick = () => this.closeAll();
    this.overlay.append(this.host,close);
    const choose = (target: EventTarget | null) => {
      if (this.active !== 'inventory' || !(target instanceof Element)) return;
      const cell = target.closest('.lab-inv-cell');
      if (cell) options.onSelectSlot?.(Array.from(this.host.querySelectorAll('.lab-inv-cell')).indexOf(cell));
    };
    this.host.addEventListener('click', e => choose(e.target));
    this.host.addEventListener('keydown', e => {
      if (!(e.target instanceof Element) || !e.target.closest('.lab-inv-cell')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        choose(e.target);
        this.host.querySelector<HTMLElement>('.lab-inv-cell[aria-pressed=true]')?.focus();
      }
    });
    document.body.append(this.overlay);
    window.addEventListener('resize', this.onResize);
  }

  get isOpen(): boolean {
    return this.active !== null;
  }

  get which(): ActiveScreen | null {
    return this.active;
  }

  /** True when the authored layout trees + sprite table are available. */
  get hasLayouts(): boolean {
    return this.ui !== null;
  }

  get sprites(): Record<string, SpriteRecord> {
    return this.ui?.sprites ?? {};
  }

  private get spriteBase(): string {
    return `${this.baseUrl}real/ui/sprites/`;
  }

  private inventoryLayout(): UguiNode | null {
    return this.ui?.screens.inventory?.root ?? null;
  }

  private mapLayout(): UguiNode | null {
    return this.ui?.screens.map_time?.root ?? null;
  }

  openInventory(data: InventoryScreenData): boolean {
    this.closeAll();
    this.lastInventory = data;
    const close = (): void => {
      if (this.onInventoryAction !== null) this.onInventoryAction('close');
      else this.closeAll();
    };
    this.inventoryHandle = createInventoryScreen(this.host, {
      slots: data.slots,
      detail: data.detail,
      selected: data.selected,
      view: 'grid',
      layout: this.inventoryLayout(),
      sprites: this.sprites,
      spriteBase: this.spriteBase,
      actions: {
        use: {
          label:data.actions.use.enabled ? data.actions.use.label??'使用' : hint('equip'),
          enabled: true,
          hint:data.actions.use.enabled ? data.actions.use.hint : '查看随身武器、工具与服装',
          onClick:()=>this.onInventoryAction?.(data.actions.use.enabled?'use':'equipment'),
        },
        place: {
          label: '放置',
          enabled: data.actions.place.enabled,
          hint: data.actions.place.enabled?'在当前目标处放置':'请先对准目标并选中可放置的物品',
          onClick: () => this.onInventoryAction?.('place'),
        },
        close: { label: hint('cancel'), enabled: true, hint: '返回游戏', onClick: close },
      },
    });
    this.host.querySelectorAll<HTMLElement>('.lab-inv-cell').forEach((cell,index) => {
      cell.tabIndex = 0;
      cell.role = 'button';
      cell.setAttribute('aria-pressed',String(data.selected===index));
      cell.dataset.index=String(index+1);
      cell.classList.toggle('empty',!data.slots[index]?.itemId);
      cell.classList.toggle('equipped',!!data.slots[index]?.equipped);
    });
    // Render the text from the live inventory. The authored window's text
    // nodes are absent on builds containing split-out TMP components.
    const info=document.createElement('div');
    info.className='inventory-info';
    const title=document.createElement('strong');
    title.textContent=data.detail.name+(data.detail.count?'　×'+data.detail.count:'');
    if (data.slots[data.selected]?.equipped) title.textContent+='　已装备';
    info.append(title,document.createTextNode(data.detail.text));
    this.host.querySelector('.lab-inv-desc')?.append(info);
    this.active = 'inventory';
    this.show();
    return true;
  }

  updateInventory(data: InventoryScreenData): void {
    this.lastInventory = data;
    if (this.active !== 'inventory') return;
    // Rebuild action callbacks too. PLACE depends on the newly selected item.
    this.openInventory(data);
  }

  openMapTime(data: MapTimeView): boolean {
    this.closeAll();
    this.lastMapTime = data;
    // Stage 3B：布局缺失时 map-time.js 回退「羊皮纸读数栏 + 昼夜表盘」，不再拒开。
    const layout = this.mapLayout();
    if (layout === null) this.hud?.toast('原版罗盘布局未载入，已显示简化地图与时钟', 'warn');
    this.mapHandle = createMapTimeScreen(this.host, {
      mapTime: data,
      layout,
      sprites: this.sprites,
      spriteBase: this.spriteBase,
    });
    this.active = 'map-time';
    this.show();
    return true;
  }

  updateMapTime(data: MapTimeView): void {
    this.lastMapTime = data;
    if (this.active !== 'map-time') return;
    this.mapHandle?.update({ mapTime: data });
    this.scale();
  }

  /** Refresh whichever screen is open (clock/quest changes). */
  refresh(): void {
    if (this.active === 'inventory' && this.lastInventory !== null) this.updateInventory(this.lastInventory);
    if (this.active === 'map-time' && this.lastMapTime !== null) this.updateMapTime(this.lastMapTime);
  }

  closeAll(): void {
    this.inventoryHandle?.destroy();
    this.mapHandle?.destroy();
    this.inventoryHandle = null;
    this.mapHandle = null;
    this.host.replaceChildren();
    this.overlay.style.display = 'none';
    setModalFocus(this.overlay, false);
    delete this.overlay.dataset.screen;
    this.active = null;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.hintOff?.();
    this.hintOff = null;
    this.closeAll();
    this.overlay.remove();
  }

  private show(): void {
    this.overlay.dataset.screen=this.active ?? '';
    this.overlay.style.display = 'flex';
    setModalFocus(this.overlay, true);
    // Same pattern as the craft/quest panels: release the pointer lock while a
    // modal screen is open; closing restores nothing (no re-lock).
    if (document.pointerLockElement !== null) document.exitPointerLock();
    this.scale();
  }

  private scale(): void {
    if (this.active === null) return;
    const sheet = this.active === 'inventory' ? this.inventoryHandle?.sheet : this.mapHandle?.sheet;
    if (sheet === undefined || sheet.width <= 0 || sheet.height <= 0) return;
    const k = Math.min(
      (window.innerWidth * 0.94) / sheet.width,
      (window.innerHeight * 0.94) / sheet.height,
      1.25,
    );
    this.host.style.transform = `scale(${Math.max(0.25, k).toFixed(3)})`;
  }
}

/** Loads real/ui/ui.json.gz and builds the screens (never throws on failure). */
export async function createUiScreens(
  baseUrl = '/assets/',
  hud: Hud | null = null,
  onInventoryAction?: (action: InventoryAction) => void,
  onSelectSlot?: (index: number) => void,
): Promise<UiScreens> {
  let ui: UiFile | null = null;
  try {
    ui = await loadUiFile(baseUrl);
  } catch (error) {
    console.warn('[screens] real/ui/ui.json.gz unavailable — inventory grid degrades, map/time disabled:', error);
  }
  return new UiScreens({ baseUrl, ui, hud, onInventoryAction, onSelectSlot });
}
