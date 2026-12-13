import type { DialogueView } from './hud';
import { DialogueReveal } from '../game/dialogue-reveal';
import { actionLabel } from './touch-mode';

/** One writer for NPC, tutorial and cinematic text, shared by both HUDs.
 * Simulation time owns the text so hiding a tab cannot finish the page. */
export class DialoguePage {
  private reveal?: DialogueReveal;
  private view?: DialogueView;
  private delay=0;
  private started=false;
  constructor(box:HTMLElement,private text:HTMLElement,private next:HTMLButtonElement,
    private action:HTMLButtonElement) {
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
    if (!r.done) return;
    this.text.setAttribute('aria-busy','false');
    this.next.textContent=v.decline?.label??actionLabel(v.index>=v.total ? '关闭' : '继续', 'E');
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
    this.text.removeAttribute('aria-busy');
  }
}
