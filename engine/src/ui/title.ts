/**
 * title.ts — 标题界面 & 冒险存档选单主机化（Stage 3B 屏幕 5）
 *
 * 主机级主视觉排版 + 经典 DQ 金边按钮组（console-skin `dq-btn-console` /
 * `dq-plate`）；冒险存档卡片（章节徽章 / 天数 / 据点进度）淘汰纯文本列表。
 * 参照 pipeline/out/ui/layouts/main_menu.json（BS_HUDMainMenu 1920×1080，
 * MainMenuTopController 枢纽）与 BS_ChapterTitle 章节标题牌。
 *
 * 证据分层：
 *   A 原数据证实 — 按钮/标题牌/徽章精灵（SP_Button70、BS_Craft_TitleWindow、
 *     BS_HUD_Star/NEW/check）与 9-slice 切片（console-sprites.json）；
 *     main_menu.json 的入口结构（item/equip/craft/save）。
 *   B 网页适配 — 存档卡片栅版、章节徽章排布、渐变光晕（原版卡片布局未逐节点核对）。
 *
 * 契约不变：showTitle(adventures, sound)（main.ts 只读调用方）。
 * 三态：文案全走中文标签 + hints.ts 键帽/徽章；触控态零键盘字母；
 * 手柄 D-Pad 由 focus-nav.ts 在 `.title-menu` 内导航；卡片手指直点。
 */
import { leaveMap } from './map-transition';
import { MAP_FADE_MS } from '../game/scene-fade';
import { parseChapterTable } from '../game/chapters';
import { resumeLevel } from '../game/journey';
import type { Adventures } from '../game/adventures';
import { maybeShowOpeningVideo } from './opening-video';
import type { SoundSystem } from '../audio';
import { pressHint, onHintModeChange } from './hints';
import { shellCorners } from './console-vector';
import { inputMode } from '../core/input/mode';
import './console-skin.css';

const STYLE_ID = 'dq-menu4-title';
const CSS = `
.title-page .title-menu {
  display: flex; flex-direction: column; gap: 10px;
  /* 2026-12-14 三硬伤修复 3 尾项：弹窗 max-width 上限，防超宽大屏拉伸变形。 */
  max-width: min(90vw, 560px);
  position: relative; /* v2.1：四角矢量浮雕锚点 */
}
.title-menu button.dq-title-btn {
  display: flex; align-items: center; gap: 10px; width: 100%;
  min-height: 52px; padding: 8px 18px; box-sizing: border-box;
  border: 1.5px solid rgba(230, 200, 114, 0.72); border-radius: 8px;
  background: var(--dq-navy-btn, linear-gradient(180deg, #273e66 0%, #172744 100%));
  color: var(--dq-color-text, #fdf6e3); font-size: 17px; font-weight: 700;
  letter-spacing: 0.06em; cursor: pointer; touch-action: manipulation;
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(226, 199, 106, 0.22);
}
.title-menu button.dq-title-btn::before {
  content: '◆'; visibility: visible; color: var(--dq-color-gold-bright, #e2c76a);
  font-size: 0.68em; margin-right: 0.2em;
}
.title-menu button.dq-title-btn:hover,
.title-menu button.dq-title-btn:focus-visible {
  border-color: var(--dq-color-gold-bright, #e2c76a);
  background: linear-gradient(180deg, rgba(84, 74, 34, 0.95), rgba(46, 40, 18, 0.95));
  outline: none;
  box-shadow: 0 0 14px rgba(226, 199, 106, 0.35), inset 0 0 0 1px rgba(226, 199, 106, 0.5);
}
.title-menu button.dq-title-btn small {
  margin-left: auto; font-size: 0.68em; color: var(--dq-color-text-dim, #cfc3a4);
  font-weight: 500; text-align: right;
}
/* 冒险存档卡片（章节徽章 / 天数 / 据点进度） */
.dq-save-card {
  display: grid; grid-template-columns: auto 1fr auto; grid-template-areas:
    "badge name chip" "badge meta chip";
  gap: 2px 12px; align-items: center; text-align: left;
}
.dq-save-card .dq-save-badge {
  grid-area: badge; display: inline-flex; align-items: center; justify-content: center;
  min-width: 44px; min-height: 44px; padding: 2px 8px; border-radius: 6px;
  background: rgba(226, 199, 106, 0.16); border: 1px solid rgba(226, 199, 106, 0.55);
  color: var(--dq-color-gold-bright, #e2c76a); font-weight: 800; font-size: 15px;
}
.dq-save-card .dq-save-name { grid-area: name; font-size: 16px; }
.dq-save-card .dq-save-meta {
  grid-area: meta; font-size: 12px; color: var(--dq-color-text-dim, #cfc3a4);
  letter-spacing: 0.02em;
}
.dq-save-card .dq-save-chip {
  grid-area: chip; padding: 2px 10px; border-radius: 999px; font-size: 12px;
  border: 1px solid rgba(226, 199, 106, 0.55); color: var(--dq-color-gold-bright, #e2c76a);
  white-space: nowrap;
}
.dq-save-card .dq-save-chip.is-empty { opacity: 0.55; border-style: dashed; }
.title-enter { letter-spacing: 0.12em; }
@media (max-height: 460px) {
  .title-menu button.dq-title-btn { min-height: 42px; padding: 4px 12px; font-size: 15px; }
  .title-page .title-menu { gap: 6px; }
  .dq-save-card .dq-save-badge { min-width: 36px; min-height: 36px; }
}
`;

function ensureStyle(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

interface SaveCardData {
  badge: string;
  name: string;
  meta: string;
  chip: string;
  saved: boolean;
}

/** 存档卡片（B 网页适配排版；天数/据点进度取 SaveData.time.day / journey.townScore）。 */
function saveCardData(
  badge: string,
  name: string,
  saved: { time?: { day?: number }; journey?: { townScore?: number }; quests?: Record<string, string>; savedAt?: number } | null,
  extra?: string,
): SaveCardData {
  const day = saved?.time?.day ?? 0;
  const town = saved?.journey?.townScore ?? 0;
  const quests = saved?.quests ?? {};
  const done = Object.values(quests).filter((p) => p === 'completed').length;
  const metaParts = [
    day > 0 ? '第 ' + day + ' 天' : '尚未启程',
    '据点 ' + town,
    done > 0 ? '委托 ' + done : '',
    extra ?? '',
    saved?.savedAt ? new Date(saved.savedAt).toLocaleString('zh-CN') : '',
  ].filter(Boolean);
  return {
    badge,
    name,
    meta: metaParts.join('　'),
    chip: saved ? '继续' : '新',
    saved: !!saved,
  };
}

export async function showTitle(adventures: Adventures, sound:Promise<SoundSystem|null>): Promise<void> {
  ensureStyle();
  const { store } = adventures;
  const response = await fetch('/assets/real/tables/chapters.json');
  if (!response.ok) throw new Error('章节目录无法读取，请检查本地资源包');
  const chapters = parseChapterTable(await response.json());
  const root = document.createElement('main');
  root.className = 'title-page';
  root.innerHTML = `<div class="title-art" role="img" aria-label="勇者斗恶龙 创世小玩家 阿雷夫加尔德复兴记"></div>
    <nav class="title-menu" aria-label="主菜单"></nav>
    <div class="title-copyright" aria-label="© ARMOR PROJECT / BIRD STUDIO / SQUARE ENIX © SUGIYAMA KOBO"></div>`;
  const nav = root.querySelector('nav')!;
  nav.append(shellCorners()); // v2.1：皇家深蓝壳四角矢量浮雕
  const params = new URLSearchParams(location.search);
  const entries = [1,2,3,4,5].map(id => {
    const chapter = chapters.get(id)!;
    const saved = store.lastArea(id) ?? store.load('real:' + chapter.startLevel);
    return { id, saved, level: resumeLevel(chapter, saved), name: chapter.name.zh ?? chapter.name.en ?? '自由建造' };
  });
  const recent = entries.slice().sort((a,b) => (b.saved?.savedAt ?? 0) - (a.saved?.savedAt ?? 0))[0];
  const go = (values: Record<string, string>) => {
    const next = new URLSearchParams(values);
    for (const key of ['webgl', 'ui', 'qa', 'field', 'standalone', 'seed']) if (params.has(key)) next.set(key, params.get(key)!);
    next.set('lang', 'zh');
    if (!next.has('slot') && adventures.slots.length > 1) next.set('slot', adventures.active || 'base');
    nav.inert=true;
    leaveMap('?' + next,()=>{void sound.then(audio=>audio?.setVolume('master',0,MAP_FADE_MS));});
  };
  const open = (slot: typeof recent) => go({ chapter: String(slot.id), level: slot.level });
  const option = (text: string, action: () => void, hint?: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dq-title-btn';
    button.textContent = text;
    button.addEventListener('click', action);
    button.addEventListener('pointermove', () => {
      if (document.activeElement !== button) button.focus({preventScroll:true});
    });
    if (hint) {
      const small = document.createElement('small');
      small.textContent = hint;
      button.append(small);
    }
    nav.append(button);
    return button;
  };
  /** 冒险存档卡片（金边按钮组内的一张卡；手指直点 / 手柄 A 激活）。 */
  const optionCard = (data: SaveCardData, action: () => void) => {
    const button = option('', action);
    button.classList.add('dq-save-card');
    button.replaceChildren();
    const badge = document.createElement('span');
    badge.className = 'dq-save-badge';
    badge.textContent = data.badge;
    const name = document.createElement('span');
    name.className = 'dq-save-name';
    name.textContent = data.name;
    const meta = document.createElement('span');
    meta.className = 'dq-save-meta';
    meta.textContent = data.meta;
    const chip = document.createElement('span');
    chip.className = 'dq-save-chip' + (data.saved ? '' : ' is-empty');
    chip.textContent = data.chip;
    button.append(badge, name, meta, chip);
    return button;
  };
  const focusFirst = () => nav.querySelector('button')?.focus({ preventScroll: true });
  const choose = () => {
    nav.replaceChildren();
    for (const slot of entries) {
      const label = slot.id === 5 ? slot.name : ['','第一章　','第二章　','第三章　','第四章　'][slot.id] + slot.name;
      optionCard(saveCardData(String(slot.id), label, slot.saved), () => open(slot));
    }
    option('返回', home);
    focusFirst();
  };
  const islands = () => {
    nav.replaceChildren();
    for (const slot of entries) {
      option(slot.name, () => go({world:'island', stage:String(slot.id), scale:'16'}), '16 × 16');
    }
    option('返回', home);
    focusFirst();
  };
  const previous = () => {
    nav.replaceChildren();
    for (const id of adventures.slots) {
      const saves = adventures.storeFor(id);
      const save = entries.map(e => saves.lastArea(e.id) ?? saves.load('real:' + chapters.get(e.id)!.startLevel))
        .filter(s => s !== null).sort((a,b) => b.savedAt - a.savedAt)[0];
      if (!save) continue;
      const def = chapters.get(save.chapter);
      if (!def) continue;
      optionCard(
        saveCardData('存', (def.name.zh ?? '冒险') + (id === adventures.active ? '　当前' : ''), save),
        () => go({chapter: String(save.chapter),level: resumeLevel(def,save),slot:id || 'base'}),
      );
    }
    option('返回', home);
    focusFirst();
  };
  const home = () => {
    nav.replaceChildren();
    option(recent.saved ? '继续冒险' : '开始冒险', () => open(recent), recent.name);
    if (recent.saved) option('新的冒险', () => go({chapter:'1',slot:adventures.create()}), '从序章开始，保留旧存档');
    if (adventures.slots.length > 1) option('读取存档', previous);
    option('选择章节', choose);
    option('探索岛屿', islands);
    option('切换主角外观', () => {
      adventures.setBody(adventures.body === 'c001' ? 'c002' : 'c001');
      home();
      nav.querySelector<HTMLButtonElement>('[data-appearance]')?.focus();
    },adventures.body === 'c001' ? '男孩' : '女孩');
    nav.lastElementChild!.setAttribute('data-appearance','');
    const video = import.meta.env.VITE_OPENING_VIDEO_URL ?? '/opening.mp4';
    if (import.meta.env.VITE_OPENING_VIDEO_URL || import.meta.env.VITE_LOCAL_MOVIE === '1') {
      option('开场动画', () => { maybeShowOpeningVideo({ src: video, videoId: video, store, force: true }); });
    }
    focusFirst();
  };
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') home();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const options = Array.from(nav.querySelectorAll('button'));
    const i = options.indexOf(document.activeElement as HTMLButtonElement);
    options[(i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus();
  });
  // UIAgentTitle.OnUIEventOnTitleLogo opens the menu. On a fresh browser
  // profile this first gesture also starts WebAudio, without accidentally
  // selecting a chapter. An already unlocked session can go straight in.
  const enter=document.createElement('button');
  enter.type='button';
  enter.className='title-enter';
  enter.textContent='点击或按任意键开始';
  let opened=false;
  const reveal=()=>{
    if(opened)return;
    opened=true;
    window.removeEventListener('keydown',onKey,true);
    root.removeEventListener('click',reveal);
    enter.remove();
    nav.hidden=false;
    home();
    void sound.then(audio=>audio?.showResumePrompt());
  };
  const onKey=(e:KeyboardEvent)=>{
    if(e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
       ['Tab','Alt','Control','Meta','CapsLock'].includes(e.key))return;
    e.preventDefault();
    e.stopPropagation();
    reveal();
  };
  nav.hidden=true;
  nav.before(enter);
  document.body.append(root);
  document.getElementById('loading')?.classList.add('hidden');
  enter.focus({preventScroll:true});
  root.addEventListener('click',reveal);
  window.addEventListener('keydown',onKey,true);
  // 三态键帽条（v2.0 微瑕 #3）：触屏整体移除（菜单按钮自解释，旧版在标题页
  // 右缘折出无衬底「点确认 点关闭 点菜单」）；keyboard/gamepad 改为底部
  // 单行深色半透明提示条。
  const hintBar = document.createElement('div');
  hintBar.className = 'dq-title-hints';
  hintBar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
    'bottom:max(12px,env(safe-area-inset-bottom));white-space:nowrap;' +
    'padding:6px 18px;border-radius:8px;background:rgba(10,14,22,0.72);' +
    'font-size:12px;color:#f0e6c8;letter-spacing:.06em;z-index:6';
  const paintHints = (): void => {
    const touch = inputMode() === 'touch';
    hintBar.hidden = touch;
    if (touch) return;
    hintBar.textContent = [pressHint('confirm'), pressHint('cancel'), pressHint('menu')].join('　');
  };
  paintHints();
  nav.after(hintBar);
  onHintModeChange(paintHints);
  void sound.then(audio=>{
    audio?.playTitle();
    if(!audio || audio.status.unlocked)reveal();
  });
}
