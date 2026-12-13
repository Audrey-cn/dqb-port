import { MAP_FADE_MS } from '../game/scene-fade';

// Navigation replaces the entire document. Only the matching destination
// consumes this one-shot handoff. Reloading a save must not replay a warp.
const handoff='dqb.travel.fade';
let curtain:HTMLDivElement | undefined;
let leaving=false;

function cover() {
  if (!curtain) {
    curtain=document.createElement('div');
    curtain.className='map-fade';
    curtain.setAttribute('aria-hidden','true');
    document.body.append(curtain);
  }
  return curtain;
}

function animate(el:HTMLElement,from:number,to:number) {
  el.style.opacity=String(to);
  if(!el.animate)return Promise.resolve();
  return el.animate([{opacity:from},{opacity:to}],{duration:MAP_FADE_MS,easing:'linear'}).finished.catch(()=>{});
}

export function prepareArrival():void {
  try {
    const target=sessionStorage.getItem(handoff);
    sessionStorage.removeItem(handoff);
    if(target===location.href) cover();
  } catch { /* storage disabled */ }
}

export function revealMap():void {
  if (!curtain || leaving) return;
  const incoming=curtain;
  requestAnimationFrame(()=>{
    if(leaving)return;
    void animate(incoming,1,0).then(()=>{
      if(incoming===curtain && !leaving){incoming.remove();curtain=undefined;}
    });
  });
}

export function leaveMap(url:string,fadeSound?:()=>void):void {
  if (leaving) return;
  leaving=true;
  const next=new URL(url,location.href);
  const el=cover();
  for (const a of el.getAnimations()) a.cancel();
  if (document.pointerLockElement) document.exitPointerLock();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  fadeSound?.();
  void animate(el,0,1).then(()=>{
    try {sessionStorage.setItem(handoff,next.href);}catch { /* optional visual state */ }
    location.assign(next.href);
  });
}

export function changingMap():boolean { return leaving; }
