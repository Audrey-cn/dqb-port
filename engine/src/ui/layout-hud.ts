import { DialoguePage } from './dialogue-page';
import { renderQuestList } from './quest-list';
import { hint, onHintModeChange } from './hints';
/**
 * Layout-driven HUD presentation: the real uGUI chrome (sprites + node trees
 * from real/ui/ui.json) around the wave-3 behaviour contract (`Hud` in ./hud).
 *
 * Presentation mapping (see README-WAVE6.md):
 *   crosshair        -> hud.json node HUD/HUD_IdleCanvas/Aim (BS_Aim sprite)
 *   pointer banner   -> BS_Build_NameWin pill + the authored ja notice text
 *   buttons          -> SP_Button70 9-slice (quests / craft / save)
 *   hotbar           -> BS_Craft_Make_Window slot frames + BS__Craft_Cursor
 *                       selection cursor; icons + names + counts from PlaySession
 *   craft/quest panel-> Craft_Frame_material parchment + BS_Craft_TitleWindow
 *                       header + BS_PB_itemBtn rows (rows/controls are engine data)
 *   dialogue         -> Action_WinBase1 balloon + BS_Action_WinArrow + SP_Button70
 *
 * Layout-derived graphics live on a reference sheet scaled like Unity's
 * CanvasScaler; text-bearing furniture is viewport-anchored with clamped sizes
 * so it stays legible at 1280x720 and on 852x393.
 */
import type {
  CraftEntry, DialogueView, Hud, HudEvents, HotbarView, QuestEntryView,
} from './hud';
import { craftSummary, materialText } from './item-counts';
import {
  absoluteBox, findNode, hotbarLayout, scalerScale, tmpPlain, UguiRenderer,
  type UiFile,
} from './layout';

// Chrome sprite names (must exist in the real/ui sprite table).
const SPR_BUTTON = 'SP_Button70';
const SPR_SLOT = 'BS_Craft_Make_Window';
const SPR_CURSOR = 'BS__Craft_Cursor';
const SPR_PANEL = 'Craft_Frame_material';
const SPR_TITLE = 'BS_Craft_TitleWindow';
const SPR_ROW = 'BS_PB_itemBtn';
const SPR_DIALOG = 'Action_WinBase1';
const SPR_DIALOG_ARROW = 'BS_Action_WinArrow';
const SPR_BANNER = 'BS_Build_NameWin';

// Layout node paths inside the hud screen.
const PATH_AIM = 'HUD/HUD_IdleCanvas/Aim';
const PATH_NOTICE_TEXT = 'HUD/HUD_IdleCanvas/Ups/HUD_Notice/NoticeBody/NoticeText';

export class LayoutHud implements Hud {
  private readonly events: HudEvents;
  private readonly renderer: UguiRenderer;
  private readonly ui: UiFile;

  private readonly root: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly hotbarEl: HTMLElement;
  private readonly hotbarNameEl: HTMLElement;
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
  private hotbarView: HotbarView | null = null;
  private toastTimer = 0;
  private craftOpen = false;
  private questOpen = false;
  private readonly page:DialoguePage;
  private dialogueOpen = false;
  private dialogueCloseOnClose: (() => void) | null = null;

  constructor(events: HudEvents, ui: UiFile, baseUrl = '/assets/') {
    this.events = events;
    this.ui = ui;
    this.renderer = new UguiRenderer(ui, baseUrl);
    document.body.classList.add('layout-ui');

    this.root = document.createElement('div');
    this.root.id = 'game-hud';
    this.root.className = 'game-hud layout-hud';

    // ---- reference sheet: layout-derived graphics at hud reference coords ---
    const screen = ui.screens.hud;
    const [refW, refH] = screen.referenceResolution;
    this.sheet = document.createElement('div');
    this.sheet.className = 'hud-sheet';
    this.sheet.style.width = `${refW}px`;
    this.sheet.style.height = `${refH}px`;
    this.root.appendChild(this.sheet);

    const aim = absoluteBox(screen.root, PATH_AIM, refW, refH);
    if (aim !== null) {
      const parentBox = { left: 0, top: 0, width: aim.parentSize[0], height: aim.parentSize[1] };
      this.renderer.render(aim.node, this.sheet, parentBox, aim.parentPivot, 1, aim.box);
    }

    // ---- pointer-mode banner (authored ja notice text) ----------------------
    const noticeText = findText(screen.root, PATH_NOTICE_TEXT);
    const banner = document.createElement('div');
    banner.className = 'pointer-banner';
    if (!this.renderer.applyNineSlice(banner, SPR_BANNER, { capX: 40 })) {
      banner.classList.add('pointer-banner-fallback');
    }
    const bannerLabel = document.createElement('span');
    bannerLabel.textContent = tmpPlain(noticeText ?? 'ポインタモード：ＯＮ');
    banner.appendChild(bannerLabel);
    this.root.appendChild(banner);

    // ---- behaviour widgets (wave-3 content, same DOM hooks) -----------------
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
    for (const button of [this.dialogueNextButton, this.dialogueActionButton, dialogueClose]) {
      this.renderer.applyNineSlice(button, SPR_BUTTON, { capX: 14, capY: 12 });
    }
    const dialogueButtons = document.createElement('div');
    dialogueButtons.className = 'dialogue-buttons';
    dialogueButtons.append(this.dialogueNextButton, this.dialogueActionButton, dialogueClose);
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'dialogue-box';
    this.dialogueEl.hidden = true;
    if (!this.renderer.applyNineSlice(this.dialogueEl, SPR_DIALOG, { capX: 40, capY: 30 })) {
      this.dialogueEl.classList.add('uig-frame-fallback');
    }
    this.dialogueEl.append(
      this.dialogueSpeakerEl,
      this.dialogueTextEl,
      this.dialogueMetaEl,
      dialogueButtons,
    );
    // Little down-arrow hanging under the balloon (BS_Action_WinArrow decor).
    const dialogueArrow = document.createElement('div');
    dialogueArrow.className = 'dialogue-arrow';
    if (this.renderer.applySpriteImage(dialogueArrow, SPR_DIALOG_ARROW)) {
      this.dialogueEl.appendChild(dialogueArrow);
    }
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

    for (const button of [journey, this.questToggle, this.craftToggle, equipment, saveButton]) {
      this.renderer.applyNineSlice(button, SPR_BUTTON, { capX: 22, capY: 16 });
    }

    const buttons = document.createElement('div');
    buttons.className = 'hud-buttons';
    buttons.append(journey, this.questToggle, this.craftToggle, equipment, saveButton);

    this.craftPanel = this.buildCraftPanel();
    this.questPanel = this.buildQuestPanel();

    this.root.append(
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

    this.fitSheet();
    window.addEventListener('resize', () => {
      this.fitSheet();
      if (this.hotbarView !== null) this.setHotbar(this.hotbarView);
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
    this.hotbarView = view;
    this.hotbarEl.replaceChildren();
    this.hotbarEl.append(this.hotbarNameEl);
    const narrow = window.innerHeight <= 620 || window.innerWidth <= 1000;
    const layout = hotbarLayout(view.slots.length, narrow ? Math.min(window.innerHeight<320 ? 430 : 548,window.innerWidth - 234) : window.innerWidth - 200);
    this.hotbarEl.classList.toggle('compact', !layout.showNames);
    this.hotbarEl.style.gap = `${layout.gap}px`;

    const selected = view.slots[view.selected] ?? null;
    const selectedName = selected === null ? '' : view.itemName(selected.item);
    this.hotbarNameEl.hidden = layout.showNames || selectedName.length === 0;
    this.hotbarNameEl.textContent = selectedName;

    view.slots.forEach((slot, index) => {
      const cell = document.createElement('div');
      cell.className = `hotbar-slot${index === view.selected ? ' selected' : ''}`;
      cell.style.width = `${layout.slot}px`;
      const frame = document.createElement('div');
      frame.className = 'slot-frame';
      frame.style.width = `${layout.slot}px`;
      frame.style.height = `${layout.slot}px`;
      const frameCap = Math.max(8, Math.floor(layout.slot * 0.28));
      this.renderer.applyNineSlice(frame, SPR_SLOT, { capX: frameCap, capY: frameCap });
      if (index === view.selected) {
        const cursor = document.createElement('div');
        cursor.className = 'slot-cursor';
        this.renderer.applyNineSlice(cursor, SPR_CURSOR, { capX: 24, capY: 24 });
        frame.appendChild(cursor);
      }

      const key = document.createElement('span');
      key.className = 'slot-key';
      key.textContent = String(index + 1);
      const name = document.createElement('span');
      name.className = 'slot-name';
      name.style.fontSize = `${layout.nameSize}px`;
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

  // ---- internals ----------------------------------------------------------

  /** Unity-faithful sheet scaling (CanvasScaler emulation) around the centre. */
  private fitSheet(): void {
    const screen = this.ui.screens.hud;
    const [refW, refH] = screen.referenceResolution;
    const scale = scalerScale(screen.scaler, [refW, refH], window.innerWidth, window.innerHeight);
    this.sheet.style.transform = `translate(-50%, -50%) scale(${scale})`;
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
      this.renderer.applyNineSlice(row, SPR_ROW, { capX: 28, capY: 10 });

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
      this.renderer.applyNineSlice(button, SPR_BUTTON, { capX: 14, capY: 12 });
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
    this.renderer.applySpriteImage(panel, SPR_PANEL);

    const header = document.createElement('div');
    header.className = 'craft-header';
    this.renderer.applyNineSlice(header, SPR_TITLE, { capX: 48, capY: 20 });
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
    this.renderer.applySpriteImage(panel, SPR_PANEL);

    const header = document.createElement('div');
    header.className = 'craft-header';
    this.renderer.applyNineSlice(header, SPR_TITLE, { capX: 48, capY: 20 });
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

  /** v1.5: re-render labels when keyboard/touch/gamepad mode flips. */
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

// ---- helpers -------------------------------------------------------------

/** Authored text literal at a layout path, or null when the node is absent. */
function findText(root: Parameters<typeof findNode>[0], path: string): string | null {
  const text = findNode(root, path)?.text?.str;
  return typeof text === 'string' ? text : null;
}

function requireElement<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const element = root.querySelector(selector);
  if (element === null) throw new Error(`Missing HUD element ${selector}`);
  return element as T;
}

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
