import { DialoguePage } from './dialogue-page';
import { renderQuestList } from './quest-list';
import { craftSummary, materialText } from './item-counts';
import { hint, onHintModeChange } from './hints';
/**
 * HUD contract + the wave-3 plain DOM presentation.
 *
 * `Hud` is the behaviour surface PlaySession drives; `PlainHud` is the original
 * plain DOM/CSS presentation and is also the graceful fallback when the real
 * uGUI layout payload (real/ui/ui.json) cannot be loaded. The layout-driven
 * presentation lives in `layout-hud.ts` and implements the same `Hud` contract.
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

/** Wave-3 plain DOM presentation (kept as-is; also the layout-load fallback). */
export class PlainHud implements Hud {
  private readonly events: HudEvents;
  private readonly root: HTMLElement;
  private readonly hotbarEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly roomEl: HTMLElement;
  private readonly saveEl: HTMLElement;
  private readonly craftPanel: HTMLElement;
  private readonly craftList: HTMLElement;
  private readonly craftSearch: HTMLInputElement;
  private readonly craftCategory: HTMLSelectElement;
  private readonly craftStationless: HTMLInputElement;
  private readonly craftCount: HTMLElement;
  private readonly craftToggle: HTMLButtonElement;
  private readonly hpEl: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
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
  private readonly questToggle: HTMLButtonElement;
  private readonly journeyButton: HTMLButtonElement;
  private readonly equipmentButton: HTMLButtonElement;
  private readonly saveButton: HTMLButtonElement;
  private readonly dialogueClose: HTMLButtonElement;
  private questFoot!: HTMLElement;
  private craftFoot!: HTMLElement;

  private entries: readonly CraftEntry[] = [];
  private toastTimer = 0;
  private craftOpen = false;
  private questOpen = false;
  private readonly page:DialoguePage;
  private dialogueOpen = false;
  private dialogueCloseOnClose: (() => void) | null = null;

  constructor(events: HudEvents) {
    this.events = events;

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

    this.hotbarEl = document.createElement('div');
    this.hotbarEl.className = 'hotbar';

    this.saveEl = document.createElement('div');
    this.saveEl.className = 'save-status';
    this.saveEl.textContent = 'save: —';

    this.hpEl = document.createElement('div');
    this.hpEl.className = 'player-hp';
    const hpBar = document.createElement('div');
    hpBar.className = 'player-hp-bar';
    this.hpFill = document.createElement('div');
    this.hpFill.className = 'player-hp-fill';
    hpBar.appendChild(this.hpFill);
    this.hpText = document.createElement('span');
    this.hpText.className = 'player-hp-text';
    this.hpEl.append(hpBar, this.hpText);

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
    dialogueClose.textContent = '关闭';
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

    this.craftToggle = document.createElement('button');
    this.craftToggle.className = 'hud-btn';
    this.craftToggle.textContent = hint('craft');
    this.craftToggle.addEventListener('click', () => this.toggleCraft());

    const journey = document.createElement('button');
    journey.className = 'hud-btn';
    journey.textContent = hint('journey');
    journey.addEventListener('click', () => this.events.onJourney?.());
    this.journeyButton = journey;
    const equipment = document.createElement('button');
    equipment.className = 'hud-btn';
    equipment.textContent = hint('equip');
    equipment.addEventListener('click', () => this.events.onOpenEquipment?.());
    this.equipmentButton = equipment;
    this.questToggle = document.createElement('button');
    this.questToggle.className = 'hud-btn';
    this.questToggle.textContent = hint('quests');
    this.questToggle.addEventListener('click', () => this.events.onToggleQuests());

    const saveButton = document.createElement('button');
    saveButton.className = 'hud-btn';
    saveButton.textContent = hint('save');
    saveButton.addEventListener('click', () => this.events.onSave());
    this.saveButton = saveButton;

    const buttons = document.createElement('div');
    buttons.className = 'hud-buttons';
    buttons.append(journey, this.questToggle, this.craftToggle, equipment, saveButton);

    this.craftPanel = this.buildCraftPanel();
    this.questPanel = this.buildQuestPanel();

    this.root.append(
      crosshair,
      this.targetEl,
      this.roomEl,
      this.toastEl,
      this.saveEl,
      this.hpEl,
      this.promptEl,
      this.questLineEl,
      this.chapterLabelEl,
      buttons,
      this.hotbarEl,
    );
    document.body.append(this.root, this.craftPanel, this.questPanel, this.dialogueEl, this.chapterCurtainEl);

    this.craftSearch = requireElement<HTMLInputElement>(this.craftPanel, '#craft-search');
    this.craftCategory = requireElement<HTMLSelectElement>(this.craftPanel, '#craft-category');
    this.craftStationless = requireElement<HTMLInputElement>(this.craftPanel, '#craft-stationless');
    this.craftList = requireElement<HTMLElement>(this.craftPanel, '#craft-list');
    this.craftCount = requireElement<HTMLElement>(this.craftPanel, '#craft-count');
    this.questListEl = requireElement<HTMLElement>(this.questPanel, '#quest-list');

    this.craftSearch.addEventListener('input', () => this.renderCraftList());
    this.craftCategory.addEventListener('change', () => this.renderCraftList());
    this.craftStationless.addEventListener('change', () => {
      this.events.onToggleStationless(this.craftStationless.checked);
      this.renderCraftList();
    });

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

  /** Any modal layer that should pause movement and swallow canvas clicks. */
  get isMenuOpen(): boolean {
    return this.craftOpen || this.questOpen || this.dialogueOpen;
  }

  setFullness(percent:number,effects:string):void {
    this.hpEl.dataset.fullness='饱食 '+percent+'%'+effects;
    this.hpEl.classList.toggle('hungry',percent<20);
  }

  setPlayerHp(hp: number, max: number): void {
    const ratio = max > 0 ? Math.max(0, Math.min(1, hp / max)) : 0;
    this.hpFill.style.width = `${(ratio * 100).toFixed(0)}%`;
    this.hpFill.classList.toggle('low', ratio <= 0.3);
    this.hpText.textContent = `HP ${Math.max(0, hp)} / ${max}`;
  }

  setPrompt(text: string): void {
    if (this.promptEl.textContent===text && this.promptEl.hidden===!text) return;
    this.promptEl.textContent = text;
    this.promptEl.hidden = text.length === 0;
  }

  setQuestLine(text: string): void {
    if (this.questLineEl.textContent === text && this.questLineEl.hidden === !text) return;
    this.questLineEl.textContent = text;
    this.questLineEl.hidden = text.length === 0;
  }

  setChapterLabel(text: string): void {
    this.chapterLabelEl.textContent = text;
    this.chapterLabelEl.hidden = text.length === 0;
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
    this.questToggle.classList.toggle('active', open);
    if (open) {
      if (this.isPointerLocked()) document.exitPointerLock();
    }
  }

  setHotbar(view: HotbarView): void {
    this.hotbarEl.replaceChildren();
    view.slots.forEach((slot, index) => {
      const cell = document.createElement('div');
      cell.className = `hotbar-slot${index === view.selected ? ' selected' : ''}`;
      const key = document.createElement('span');
      key.className = 'slot-key';
      key.textContent = String(index + 1);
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
      if (icon !== null) cell.append(icon);
      cell.append(key, name, count);
      cell.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
        event.preventDefault();
        this.events.onSelectSlot(index);
      });
      this.hotbarEl.append(cell);
    });
    if (view.overflow > 0) {
      const overflow = document.createElement('div');
      overflow.className = 'hotbar-overflow';
      overflow.textContent = `行囊 ${view.overflow} 种`;
      this.hotbarEl.append(overflow);
    }
  }

  setTarget(text: string): void {
    if (this.targetEl.textContent !== text) this.targetEl.textContent = text;
  }

  setRoom(text: string): void {
    this.roomEl.textContent = text;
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
    this.saveEl.textContent = text;
  }

  toggleCraft(open: boolean = !this.craftOpen, stationId?:number): void {
    if (open && this.questOpen) this.toggleQuests(false);
    if (open) {
      if (stationId) {
        this.craftSearch.value = '';
        this.craftCategory.value = '';
      }
      this.events.onOpenCraft?.(stationId);
    }
    this.craftOpen = open;
    this.craftPanel.hidden = !open;
    this.craftToggle.classList.toggle('active', open);
    this.root.classList.toggle('craft-open', open);
    if (open) {
      if (!window.matchMedia('(pointer:coarse)').matches) this.craftSearch.focus();
      if (this.isPointerLocked()) document.exitPointerLock();
    }
  }

  setCraftEntries(entries: readonly CraftEntry[]): void {
    this.entries = entries;
    const categories = new Map<string, number>();
    for (const entry of entries) categories.set(entry.category, (categories.get(entry.category) ?? 0) + 1);
    const current = this.craftCategory.value;
    this.craftCategory.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = `全部分类 (${entries.length})`;
    this.craftCategory.append(all);
    for (const [category, count] of categories) {
      const option = document.createElement('option');
      option.value = category;
      option.textContent = `${category} (${count})`;
      this.craftCategory.append(option);
    }
    if (categories.has(current)) this.craftCategory.value = current;
    this.renderCraftList();
  }

  private renderCraftList(): void {
    const query = this.craftSearch.value.trim().toLowerCase();
    const category = this.craftCategory.value;
    const filtered = this.entries.filter((entry) => {
      if (category !== '' && entry.category !== category) return false;
      if (query === '') return true;
      return (
        entry.productName.toLowerCase().includes(query) ||
        entry.statusText.toLowerCase().includes(query)
      );
    });
    this.craftCount.textContent = `${filtered.length} / ${this.entries.length} 份配方`;
    const oldTop = this.craftList.scrollTop;
    this.craftList.replaceChildren();
    for (const entry of filtered) {
      const row = document.createElement('div');
      row.className = `craft-row ${entry.status}`;
      row.dataset.recipe = String(entry.recipeId);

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
      meta.textContent = entry.category + stationText;
      main.append(title, craftSummary(entry), meta);

      const mats = document.createElement('div');
      mats.className = 'craft-materials';
      entry.materials.forEach((material, index) => {
        const url = entry.materialIcons?.[index] ?? null;
        const chip = document.createElement('span');
        chip.className = 'craft-material';
        const chipIcon = iconElement(url, 'craft-material-icon');
        if (chipIcon !== null) chip.append(chipIcon);
        const text = document.createElement('span');
        text.textContent = materialText(material);
        chip.append(text);
        mats.append(chip);
      });

      const button = document.createElement('button');
      button.className = 'craft-btn';
      button.textContent = '制作';
      button.disabled = !entry.canCraft;
      button.addEventListener('click', () => this.events.onCraft(entry.recipeId));

      row.append(main, mats, button);
      this.craftList.append(row);
    }
    this.craftList.scrollTop = oldTop;
  }

  private buildQuestPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'quest-panel';
    panel.hidden = true;
    const header = document.createElement('div');
    header.className = 'craft-header';
    const title = document.createElement('h2');
    title.textContent = '冒险委托';
    const close = document.createElement('button');
    close.className = 'craft-close';
    close.textContent = '×';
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

  private buildCraftPanel(): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'craft-panel';
    panel.hidden = true;

    const header = document.createElement('div');
    header.className = 'craft-header';
    const title = document.createElement('h2');
    title.textContent = '制作';
    const close = document.createElement('button');
    close.className = 'craft-close';
    close.textContent = '×';
    close.addEventListener('click', () => this.toggleCraft(false));
    header.append(title, close);

    const controls = document.createElement('div');
    controls.className = 'craft-controls';
    const search = document.createElement('input');
    search.id = 'craft-search';
    search.type = 'search';
    search.placeholder = '搜索成品名称';
    const category = document.createElement('select');
    category.id = 'craft-category';

    const stationlessWrap = document.createElement('label');
    stationlessWrap.className = 'craft-stationless';
    const stationless = document.createElement('input');
    stationless.id = 'craft-stationless';
    stationless.type = 'checkbox';
    stationlessWrap.append(stationless, ' 便携制作（省略工作台）');
    controls.append(search, category, stationlessWrap);

    const count = document.createElement('div');
    count.id = 'craft-count';
    count.className = 'craft-count';

    const list = document.createElement('div');
    list.id = 'craft-list';
    list.className = 'craft-list';

    const foot = document.createElement('div');
    foot.className = 'craft-foot';
    this.craftFoot = foot;

    panel.append(header, controls, count, list, foot);
    panel.addEventListener('pointerdown', (event) => event.stopPropagation());
    return panel;
  }

  /** v1.5: re-render keycap/touch/pad labels when the live input mode flips. */
  private syncHintLabels(): void {
    this.dialogueNextButton.textContent = hint('confirm');
    this.craftToggle.textContent = hint('craft');
    this.journeyButton.textContent = hint('journey');
    this.equipmentButton.textContent = hint('equip');
    this.questToggle.textContent = hint('quests');
    this.saveButton.textContent = hint('save');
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
