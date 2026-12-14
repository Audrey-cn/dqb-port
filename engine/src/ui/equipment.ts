import { closeFocusDialog, showFocusDialog } from './focus-nav';
import {accepts, EQUIP_NAMES, type Equipment, type Gear} from '../game/equipment';
import type {Inventory} from '../game/inventory';
import type {ItemTable} from '../game/items';
import type {IconTable} from '../game/icons';
import {hint, hintBadge, pressHint} from './hints';
import {crestTitle, shellCorners} from './console-vector';
import './equipment.css';

interface View {
  bag: Inventory;
  gear: Equipment;
  items: ItemTable;
  icons: IconTable;
  changed(message:string):void;
  close():void;
}

export function statLine(gear:Gear):string {
  const stats=[];
  if (gear.attack) stats.push('攻击 +'+gear.attack);
  if (gear.defence) stats.push('防御 +'+gear.defence);
  if (gear.hp) stats.push('体力 +'+gear.hp);
  if (gear.cursed) stats.push('诅咒');
  return stats.join('　');
}

/**
 * Stage 3B：攻防数值对比增量箭头（▲ 绿升 / ▼ 红降，仅显示非零项）。
 * 增量 = 候选装备 − 该槽位当前装备（空手按 0）；数值来自 Gear{attack,defence,hp}
 * （GOP ItemAsset 派生，见旧 §2.9 检查表），箭头呈现为 B 网页适配。
 */
export function statDeltaLine(candidate:Gear,current:Gear|undefined):string {
  const base={attack:current?.attack??0,defence:current?.defence??0,hp:current?.hp??0};
  const parts:{label:string;delta:number}[]=[
    {label:'攻击',delta:candidate.attack-base.attack},
    {label:'防御',delta:candidate.defence-base.defence},
    {label:'体力',delta:candidate.hp-base.hp},
  ];
  return parts.filter(p=>p.delta!==0)
    .map(p=>`${p.label} ${p.delta>0?'▲':'▼'}${p.delta>0?'+':''}${p.delta}`)
    .join('　');
}

function node<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,cls?:string) {
  const n=document.createElement(tag);
  if (text) n.textContent=text;
  if (cls) n.className=cls;
  return n;
}
function button(label:string,run:()=>void,cls?:string) {
  const b=node('button',label,cls);
  b.type='button';
  b.onclick=run;
  return b;
}

export class EquipmentMenu {
  private root?:HTMLDialogElement;
  get open() {return this.root?.open===true;}
  close() {
    closeFocusDialog(this.root);
    this.root?.remove();
    this.root=undefined;
  }
  show(view:View, initial:number) {
    this.close();
    const {bag,gear,items,icons}=view;
    const root=this.root=node('dialog',undefined,'equipment-menu');
    root.ariaLabel='装备';
    const left=node('section',undefined,'gear-window gear-slots');
    const right=node('section',undefined,'gear-window gear-bag');
    const footer=node('footer',undefined,'gear-status');
    const status=node('div');
    status.setAttribute('role','status');
    const held=node('strong');
    const close=button(hint('cancel'),view.close);
    const name=(id:number)=>items.name(id,'zh');
    const all = [...new Set([...bag.slots,...bag.overflow].flatMap(s=>s && gear.gear(s.item)?[s.item]:[]))];
    const image=(id:number)=>{
      const src=icons.url(id);
      if (!src) return node('span','◇','gear-icon');
      const icon=node('img',undefined,'gear-icon');
      icon.src=src;
      icon.alt='';
      return icon;
    };
    let slot=initial;
    const changed=(message:string)=>{
      view.changed(message);
      draw();
      status.textContent=message;
    };
    const swap=()=>{
      if (gear.switchHand()) {
        slot=gear.active;
        changed('已切换到'+name(gear.tool));
      } else status.textContent='先在武器和工具栏各装备一件';
    };
    const remove=()=>{
      const id=gear.id(slot);
      if (gear.remove(slot)) changed('已卸下'+name(id)+'，保留在背包中');
    };
    const choose=(index:number)=>{
      slot=index;
      draw();
      status.textContent='选择右侧物品穿戴，已装备的物品仍计入背包';
    };
    const draw=()=>{
      const bonus=gear.bonus;
      const current=gear.id(slot);
      const switched=gear.id(0) && gear.id(5);
      held.textContent='手持　'+(gear.tool ? name(gear.tool) : '空手');
      left.replaceChildren(shellCorners(), crestTitle('装备'));
      const slots=node('nav');
      for (const index of [0,5,1,2,3,4]) {
        const id=gear.id(index);
        const b=button('',()=>choose(index));
        b.dataset.slot=String(index);
        b.setAttribute('aria-pressed',String(slot===index));
        const text=node('span');
        text.append(node('small',EQUIP_NAMES[index]),node('strong',id?name(id):'未装备'));
        b.append(image(id),text);
        if (gear.active===index && id) b.append(node('em','手持'));
        slots.append(b);
      }
      const attack=bonus.attack+(gear.gear(gear.tool)?.attack??0);
      const stats=node('p','装备加成','gear-total');
      stats.append(node('b','攻击 +'+attack),node('b','防御 +'+bonus.defence),node('b','体力 +'+bonus.hp));
      const swapBadge=hintBadge('weapon');
      const toggle=button('切换武器与工具'+(swapBadge.length>0?'　'+swapBadge:''),swap,'gear-swap');
      toggle.disabled=!switched;
      left.append(slots,stats,toggle);

      const head=node('header');
      head.append(crestTitle(EQUIP_NAMES[slot]),close);
      const list=node('nav');
      const options=all.filter(id=>accepts(gear.gear(id)!,slot));
      for (const id of options) {
        const g=gear.gear(id)!;
        const active=id===current;
        const ready=active && (slot===0 || slot===5) && gear.active!==slot;
        const b=button('',()=>{
          if (gear.equip(id,slot)) changed((ready?'已切换到':'已装备')+name(id));
        });
        b.dataset.item=String(id);
        b.disabled=active && !ready;
        const info=node('span');
        const delta=statDeltaLine(g,current!==0?gear.gear(current):undefined);
        info.append(node('strong',name(id)), node('small',['持有 '+bag.count(id)+' 件', statLine(g)].filter(Boolean).join('　')));
        if (delta.length>0 && !active) info.append(node('small',delta,'gear-delta'+(delta.includes('▲')?' up':' down')));
        b.append(image(id),info,node('em',ready?'手持':active?'已装备':'装备'));
        list.append(b);
      }
      if (!options.length) list.append(node('p','背包中暂无可用的'+EQUIP_NAMES[slot]+'。','gear-empty'));
      const unequip=button(current?'卸下　'+name(current):'未装备',remove,'gear-remove');
      unequip.disabled=!current;
      right.replaceChildren(shellCorners(),head,list,unequip);
      const selected=slots.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      selected?.focus({preventScroll:true});
      selected?.scrollIntoView({block:'nearest'});
      list.querySelector('button:disabled')?.scrollIntoView({block:'nearest'});
    };
    root.onkeydown=e=>{
      e.stopPropagation();
      if (e.repeat && !e.key.startsWith('Arrow')) return;
      if (e.code==='Escape'||e.code==='KeyG') { e.preventDefault(); view.close(); }
      else if (e.code==='KeyX') {e.preventDefault();swap();}
      else if (e.code==='Delete'||e.code==='Backspace') {e.preventDefault();remove();}
      else if (e.key==='ArrowUp'||e.key==='ArrowDown') {
        const buttons=Array.from((e.target as HTMLElement).closest('nav')?.querySelectorAll<HTMLButtonElement>('button:enabled')??[]);
        if (!buttons.length) return;
        e.preventDefault();
        const i=buttons.indexOf(e.target as HTMLButtonElement);
        const next=buttons[(i+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length];
        if (next.dataset.slot) choose(Number(next.dataset.slot));
        else next.focus();
      } else if (e.key==='ArrowRight'||e.key==='ArrowLeft') {
        e.preventDefault();
        (e.key==='ArrowRight' ? right.querySelector<HTMLButtonElement>('nav button:enabled, .gear-remove:enabled')
          : left.querySelector<HTMLButtonElement>('[aria-pressed=true]'))?.focus();
      }
    };
    root.oncancel=e=>{e.preventDefault();view.close();};
    root.append(left,right,footer);
    footer.append(held,status);
    // v2.1：hint('cancel') 自带「关闭」标签，避免触屏「点关闭关闭」重复。
    status.textContent=pressHint('confirm')+'装备　'+hint('cancel');
    if (document.pointerLockElement) document.exitPointerLock();
    document.body.append(root);
    showFocusDialog(root);
    draw();
  }
}
