import { leaveMap } from './map-transition';
import { MAP_FADE_MS } from '../game/scene-fade';
import { parseChapterTable } from '../game/chapters';
import { resumeLevel } from '../game/journey';
import type { Adventures } from '../game/adventures';
import { maybeShowOpeningVideo } from './opening-video';
import type { SoundSystem } from '../audio';

export async function showTitle(adventures: Adventures, sound:Promise<SoundSystem|null>): Promise<void> {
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
  };
  const focusFirst = () => nav.querySelector('button')?.focus({ preventScroll: true });
  const choose = () => {
    nav.replaceChildren();
    for (const slot of entries) {
      option(slot.id === 5 ? slot.name : ['','第一章　','第二章　','第三章　','第四章　'][slot.id] + slot.name,
        () => open(slot), slot.saved ? '继续' : undefined);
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
      option((def.name.zh ?? '冒险') + (id === adventures.active ? '　当前' : ''),
        () => go({chapter: String(save.chapter),level: resumeLevel(def,save),slot:id || 'base'}),
        new Date(save.savedAt).toLocaleString('zh-CN'));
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
  void sound.then(audio=>{
    audio?.playTitle();
    if(!audio || audio.status.unlocked)reveal();
  });
}
