import type { DialogueView } from './hud';
import { DialogueReveal } from '../game/dialogue-reveal';
import { breathingArrow, paintActionHint } from './console-vector';

/** One writer for NPC, tutorial and cinematic text, shared by both HUDs.
 * Simulation time owns the text so hiding a tab cannot finish the page.
 *
 * Stage 3B：写完一页时在框内亮出「跳动继续光标」（HUD_NextArrow 精灵，
 * `.dq-cursor-next` + `.dialogue-cursor` 弹跳动画，见 cutscene.css），
 * 并给容器加 `is-ready` 让高光选择框进入聚焦态。 */
export class DialoguePage {
  private reveal?: DialogueReveal;
  private view?: DialogueView;
  private delay=0;
  private started=false;
  private readonly cursor:HTMLElement;
  constructor(private readonly box:HTMLElement,private text:HTMLElement,private next:HTMLButtonElement,
    private action:HTMLButtonElement) {
    this.cursor=document.createElement('div');
    this.cursor.className='dialogue-cursor';
    this.cursor.hidden=true;
    this.cursor.setAttribute('aria-hidden','true');
    this.cursor.append(breathingArrow());
    const buttons = this.next.parentElement;
    const rail = document.createElement('div');
    rail.className = 'dialogue-action-rail';
    if (buttons) {
      buttons.before(rail);
      rail.append(this.cursor, buttons);
    } else {
      rail.append(this.cursor);
      box.append(rail);
    }
    box.addEventListener('click',event=>{
      if ((event.target as Element).closest('button') || window.getSelection()?.toString()) return;
      this.view?.onNext();
    });
  }

  show(view:DialogueView):void {
    this.clear();
    this.view=view;
    this.delay=view.delay??0;
    this.started=false;
    this.reveal=new DialogueReveal(view.text,{sound:view.sound});
    this.text.textContent='';
    this.text.scrollTop=0;
    this.next.onclick=view.onNext;
    this.next.hidden=false;
    this.action.hidden=true;
    this.action.disabled=true;
    this.next.textContent='显示全文';
    this.text.setAttribute('aria-busy','true');
    if(!this.delay)this.begin();
    this.paint();
  }

  private begin():void {
    if(this.started)return;
    this.started=true;
    this.delay=0;
    this.view?.onReveal?.();
  }

  tick(dt:number):void {
    const r=this.reveal;
    if (!r || r.done) return;
    if(this.delay>0){
      const skip=Math.min(dt,this.delay);
      this.delay-=skip;
      if(this.delay>0)return;
      dt-=skip;
      this.begin();
    }
    const cue=r.update(dt);
    if (cue) this.view?.onSound?.(cue);
    this.paint();
  }

  finish():boolean {
    const r=this.reveal;
    if (!r) return false;
    this.begin();
    if(!r.finish())return false;
    this.view?.onSound?.(r.skipCue);
    this.paint();
    return true;
  }

  private paint():void {
    const r=this.reveal,v=this.view;
    if (!r || !v) return;
    if (this.text.textContent!==r.visible) this.text.textContent=r.visible;
    if (this.cursor.hidden===r.done) this.cursor.hidden=!r.done;
    if (this.box.classList.contains('is-ready')!==r.done) this.box.classList.toggle('is-ready',r.done);
    if (!r.done) return;
    this.text.setAttribute('aria-busy','false');
    if (v.decline?.label !== undefined) this.next.textContent = v.decline.label;
    else paintActionHint(this.next, v.index >= v.total ? 'cancel' : 'advance');
    this.next.hidden=v.actionLabel!==null&&!v.decline;
    this.next.onclick=v.decline?.run??v.onNext;
    this.action.hidden=v.actionLabel===null;
    if (v.actionLabel!==null) {
      this.action.textContent=v.actionLabel;
      this.action.disabled=!v.actionEnabled;
      this.action.onclick=v.onAction;
    }
  }

  clear():void {
    this.view?.onSound?.(null);
    this.view=undefined;
    this.reveal=undefined;
    this.action.onclick=this.next.onclick=null;
    this.cursor.hidden=true;
    this.box.classList.remove('is-ready');
    this.text.removeAttribute('aria-busy');
  }
}
