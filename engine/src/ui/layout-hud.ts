import { setModalFocus } from './focus-nav';
import { crestScroll, keycap, paintActionHint, shellCorners } from './console-vector';
import { DialoguePage } from './dialogue-page';
import { renderQuestList } from './quest-list';
import { hint, onHintModeChange } from './hints';
import {
  buildConsoleCraftPanel, buildMapFrame, buildMenuHub, buildStatusCluster,
  cycleCraftCategory, cycleGraphicsQuality, installHudConsoleSkin, renderConsoleCraftList,
  renderConsoleHotbar, renderCraftTabs, sanitizeRoomText, toggleDocumentFullscreen,
  type ConsoleCraftState, type MapFrame, type MenuHub, type StatusCluster,
} from './hud';
/**
 * Layout-driven HUD presentation: the real uGUI chrome (sprites + node trees
 * from real/ui/ui.json) around the wave-3 behaviour contract (`Hud` in ./hud),
 * with the Stage 3B console skin for the four core screens.
 *
 * Presentation mapping (see README-WAVE6.md + logs/agents/20261214-console-core4.md):
 *   crosshair        -> hud.json node HUD/HUD_IdleCanvas/Aim (BS_Aim sprite)
 *   pointer banner   -> BS_Build_NameWin pill + the authored ja notice text
 *   status cluster   -> console kit: BS_HUD_HP heart + BS_Gauge_HP / BS_Gauge_Bread
 *                       gauges + BS_HUD_CAMP / BS_HUD_LV badges (top-left)
 *   map mini frame   -> BS_HUD_Window 9-slice card (top-right, clear of the
 *                       touch fan and the 全屏/键位 pair)
 *   menu hub         -> JRPG 单键折叠菜单：左上「菜单」徽章 + 羊皮纸/蓝金抽屉
 *                       （2026-12-14 终版定稿 #1；5 根银条已删除）
 *   hotbar           -> BS_HUD_Window strip + SP_Button70 cells + BS_Item_Selected
 *                       cursor; icons + names + counts from PlaySession
 *   craft/quest panel-> console kit: BS_Craft_TitleWindow header + TypeColumn
 *                       tabs + parchment detail card (Craft_Frame_item tiling)
 *   dialogue         -> cutscene.css console chrome (name plate + next cursor)
 *
 * Layout-derived graphics live on a reference sheet scaled like Unity's
 * CanvasScaler; text-bearing furniture is viewport-anchored with clamped sizes
 * so it stays legible at 1280x720 and on 852x393.
 */
import type {
  CraftEntry, DialogueView, Hud, HudEvents, HotbarView, QuestEntryView,
} from './hud';
import {
  absoluteBox, findNode, scalerScale, tmpPlain, UguiRenderer,
  type UiFile,
} from './layout';

// Chrome sprite names (must exist in the real/ui sprite table).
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
  private readonly craftPanel: HTMLElement;
  private readonly craftList: HTMLElement;
  private readonly craftSearch: HTMLInputElement;
  private readonly craftCount: HTMLElement;
  private readonly craftTabs: HTMLElement;
  private readonly craftDetail: HTMLElement;
  private readonly cluster: StatusCluster;
  private readonly mapFrame: MapFrame;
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
  private readonly menuHub: MenuHub;
  private questFoot!: HTMLElement;

  private entries: readonly CraftEntry[] = [];
  private craftState: ConsoleCraftState = { query: '', category: '', selectedRecipe: null };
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
    installHudConsoleSkin();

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

    // ---- behaviour widgets (wave-3 content, Stage 3B console chrome) --------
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

  /** 2026-12-14 终版定稿 #1：折叠抽屉展开也算菜单态（隐藏战斗触控层）。 */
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
    this.hotbarView = view;
    renderConsoleHotbar(this.hotbarEl, view, (index) => this.events.onSelectSlot(index), this.hotbarNameEl);
  }

  setTarget(text: string): void {
    if (this.targetEl.textContent !== text) this.targetEl.textContent = text;
  }

  setRoom(text: string): void {
    // 诊断层保留原文；玩家可见层（徽章 / 小地图副行）走 sanitizeRoomText 中文短标签。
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

  // ---- internals ----------------------------------------------------------

  /** Unity-faithful sheet scaling (CanvasScaler emulation) around the centre. */
  private fitSheet(): void {
    const screen = this.ui.screens.hud;
    const [refW, refH] = screen.referenceResolution;
    const scale = scalerScale(screen.scaler, [refW, refH], window.innerWidth, window.innerHeight);
    this.sheet.style.transform = `translate(-50%, -50%) scale(${scale})`;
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

  /** v1.5: re-render labels when keyboard/touch/gamepad mode flips. */
  private syncHintLabels(): void {
    paintActionHint(this.dialogueNextButton, 'advance');
    this.menuHub.refresh();
    paintActionHint(this.dialogueClose, 'cancel');
    this.questFoot.textContent = '在这里接受或交付委托。' + hint('journey') + '查看所在地可调查的物品与其他地区。';
    // v2.1：craftFoot 为结构化键帽底栏（refreshKeycaps 自维护），不再整体覆写。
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
