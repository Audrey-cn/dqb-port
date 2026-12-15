import { closeFocusDialog, showFocusDialog } from './focus-nav';
import type {ChapterMap,ChapterSite} from '../world/sources';
import type {MapTimeView} from './uilab/data';
import {hint,onHintModeChange} from './hints';
import './field-map.css';

interface AtlasView {
  map:ChapterMap;
  info:MapTimeView;
  player:{x:number;z:number};
  label:(s:ChapterSite)=>string;
  visited:ReadonlySet<number>;
  goals:ReadonlyMap<number,ChapterSite[]>;
  target?:ChapterSite;
  town?:ChapterSite;
  current?:ChapterSite;
  canTravel:(s:ChapterSite)=>boolean;
  select:(s:ChapterSite|undefined,travel:boolean)=>void;
}
function paint(label:string){
  if(/砂|沙/.test(label))return '#debb71';
  if(/毒|沼/.test(label))return '#9691a1';
  if(/雪|氷/.test(label))return '#dcebec';
  if(/森|林/.test(label))return '#47815d';
  if(/火|溶岩/.test(label))return '#aa6040';
  if(/岩|山/.test(label))return '#9b8862';
  if(/高原/.test(label))return '#90b671';
  return '#acc97c';
}

/** The playable field is stored in XZ coordinates. North is -Z, and a
 * positive player yaw turns toward -X. Keep picking in CSS pixels. */
export class FieldMap {
  private root?:HTMLDialogElement;
  private observer?:ResizeObserver;
  private hintOff?:()=>void;
  get open(){return this.root?.open===true;}
  close(){
    this.hintOff?.();
    this.hintOff=undefined;
    this.observer?.disconnect();
    closeFocusDialog(this.root);
    this.root?.remove();
    this.root=undefined;
  }
  show(v:AtlasView){
    if(this.open){this.close();return;}
    const {map:field,player,info}=v;
    const {width:w,height:h,flags,biome}=field.map;
    const tiles=document.createElement('canvas');
    tiles.width=w*4;tiles.height=h*4;
    const bg=tiles.getContext('2d')!;
    const sea=(i:number)=>!flags[i]||biome[i]===7;
    for(let z=0;z<h;z++)for(let x=0;x<w;x++){
      const i=x+z*w,neighbors=[i-1,i+1,i+w,i-w];
      const coast=neighbors.some(n=>sea(n)!==sea(i));
      const label=field.biomeLabel?.(biome[i])??'';
      bg.fillStyle=sea(i)?(coast?'#61adb6':'#26688c'):(coast?'#e6d091':paint(label));
      bg.fillRect(x*4,z*4,4,4);
      if(!sea(i)){
        bg.fillStyle='rgba(35,65,28,.17)';
        if(sea(i+w)||biome[i+w]!==biome[i])bg.fillRect(x*4,z*4+3,4,1);
      }
    }
    const modal=this.root=document.createElement('dialog');
    modal.className='journey field-map';
    modal.ariaLabel='章节地图';
    modal.innerHTML='<header><h2></h2><span></span><button data-action="close"></button></header>'+
      '<div class="atlas-body"><div class="atlas-sheet"><canvas aria-label="拖动地图，点选地点"></canvas>'+
      '<section><button aria-label="缩小">−</button><button aria-label="放大">＋</button><button>定位</button></section></div>'+
      '<aside><h3></h3><p></p><section></section><hr><b>正在进行的委托</b><nav></nav></aside></div>'+
      '<footer></footer>';
    const el=<T extends HTMLElement>(sel:string)=>modal.querySelector<T>(sel)!;
    el('h2').textContent=info.regionName??'章节地图';
    el('header span').textContent='第 '+info.day+' 天　'+info.time;
    // 三态关闭提示：键盘键帽 / 触控零字母 / 手柄 Ⓑ（hints.ts 唯一文案面）
    const closeButton=el<HTMLButtonElement>('header button');
    const paintClose=()=>{closeButton.textContent=hint('cancel');};
    paintClose();
    const hintOff=onHintModeChange(paintClose);
    // 地标图例（清晰图例；符号无字母，触控态安全）
    const legend:ReadonlyArray<[string,string,string]>=
      [['lg-here','▲','当前位置'],['lg-home','◆','据点'],['lg-visited','●','已到达'],
       ['lg-unvisited','○','未到达'],['lg-quest','!','委托']];
    const footer=el('footer');
    for(const [cls,sym,name] of legend){
      const chip=document.createElement('span');
      chip.className='atlas-legend';
      const mark=document.createElement('i');
      mark.className=cls;mark.textContent=sym;
      chip.append(mark,document.createTextNode(name));
      footer.append(chip);
    }
    footer.append(document.createTextNode(
      '　探索 '+field.sites.filter(s=>v.visited.has(s.id)).length+' / '+field.sites.length+
      '　　种子 '+field.seed));
    closeButton.onclick=()=>this.close();
    this.hintOff=hintOff;
    const nav=el('nav');
    const goals=new Set([...v.goals.values()].flat());
    if(!info.quests.length)nav.textContent='暂无委托';
    for(const q of info.quests){
      const row=document.createElement('p');row.textContent=q.name;nav.append(row);
      for(const site of v.goals.get(q.id)??[]){
        const link=document.createElement('button');
        link.dataset.site=String(site.id);
        link.textContent='!　#'+site.id+'　'+v.label(site);
        link.onclick=()=>{selected=site;cx=site.surface.x;cz=site.surface.z;zoom=3;details();};
        nav.append(link);
      }
    }
    const sheet=el('.atlas-sheet'),canvas=el<HTMLCanvasElement>('canvas');
    const ctx=canvas.getContext('2d')!;
    const scale=field.scale;
    let width=0,height=0,unit=1,zoom=1,cx=w*scale/2,cz=h*scale/2;
    let selected=v.target??v.current??v.town;
    const project=(p:{x:number;z:number})=>[width/2+(p.x-cx)*unit,height/2+(p.z-cz)*unit];
    function draw(){
      const ratio=Math.min(devicePixelRatio,2);
      width=sheet.clientWidth;height=sheet.clientHeight;
      if(!width||!height)return;
      canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
      ctx.scale(ratio,ratio);
      unit=Math.min(width/w,height/h)*zoom/scale;
      const [left,top]=project({x:0,z:0});
      ctx.imageSmoothingEnabled=false;
      ctx.fillStyle='#26688c';ctx.fillRect(0,0,width,height);
      ctx.drawImage(tiles,left,top,w*scale*unit,h*scale*unit);
      ctx.strokeStyle='#fff2bb20';ctx.lineWidth=1;
      for(let i=0;i<=Math.max(w,h);i+=8){
        const [x,y]=project({x:i*scale,z:i*scale});
        ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();
      }
      for(const s of field.sites){
        const [x,y]=project(s.surface);
        const home=s===v.town;
        ctx.fillStyle=home?'#ffd160':v.visited.has(s.id)?'#fff9e5':'#25556e';
        ctx.strokeStyle=home?'#542e10':'#fff0b9';ctx.lineWidth=1.4;
        ctx.beginPath();
        if(home){ctx.moveTo(x,y-9);ctx.lineTo(x+7,y);ctx.lineTo(x,y+9);ctx.lineTo(x-7,y);ctx.closePath();}
        else ctx.arc(x,y,zoom>=2?4.6:3.4,0,Math.PI*2);
        ctx.fill();ctx.stroke();
      }
      for(const s of goals){
        const [x,y]=project(s.surface);
        ctx.fillStyle='#a93427';ctx.strokeStyle='#ffe095';ctx.lineWidth=2;
        ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fill();ctx.stroke();
        ctx.font='bold 14px system-ui';ctx.textAlign='center';ctx.fillStyle='#fff9dc';ctx.fillText('!',x,y+5);
      }
      if(selected){
        const [x,y]=project(selected.surface);
        ctx.strokeStyle='#6a3817';ctx.lineWidth=5;ctx.beginPath();ctx.arc(x,y,11,0,Math.PI*2);ctx.stroke();
        ctx.strokeStyle='#ffce57';ctx.lineWidth=3;ctx.stroke();
        ctx.font='bold 14px system-ui';ctx.textAlign='center';ctx.lineWidth=4;
        const title=v.label(selected),tx=Math.max(56,Math.min(width-56,x)),ty=y>40?y-19:y+31;
        ctx.strokeStyle='#19384f';ctx.strokeText(title,tx,ty);ctx.fillStyle='#fff1b6';ctx.fillText(title,tx,ty);
      }
      const [x,y]=project(player);
      ctx.save();ctx.translate(x,y);ctx.rotate(-(info.yaw??0));
      ctx.fillStyle='#e95139';ctx.strokeStyle='#fff8dd';ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(0,-12);ctx.lineTo(8,9);ctx.lineTo(0,5);ctx.lineTo(-8,9);ctx.closePath();ctx.stroke();ctx.fill();
      ctx.restore();
      ctx.font='bold 15px system-ui';ctx.textAlign='center';ctx.fillStyle='#fff4cf';ctx.fillText('▲',23,23);ctx.fillText('北',23,40);
    }
    const details=()=>{
      el('aside h3').textContent=selected?v.label(selected):'旷野';
      const actions=el('aside section');
      actions.replaceChildren();
      const action=(name:string,s:ChapterSite|undefined,go=false)=>{
        const button=document.createElement('button');
        button.textContent=name;
        button.onclick=()=>{this.close();v.select(s,go);};
        actions.append(button);
      };
      const d=selected?Math.round(Math.hypot(player.x-selected.surface.x,player.z-selected.surface.z)):0;
      el('aside p').textContent=selected?(v.current===selected?'当前地点':(v.visited.has(selected.id)?'已到达':'未到达')+'　相距 '+d+' 格'):'点击地标查看详情';
      if(selected && v.current!==selected){
        if(v.canTravel(selected))action('快速旅行',selected,true);
        if(v.target!==selected)action('标记目的地',selected);
      }
      if(v.target)action('清除标记',undefined);
      draw();
    };
    const adjust=(factor:number,x=width/2,y=height/2)=>{
      const next=Math.max(1,Math.min(8,zoom*factor));
      cx+=(x-width/2)*(1-zoom/next)/unit;cz+=(y-height/2)*(1-zoom/next)/unit;
      zoom=next;
      cx=Math.max(0,Math.min(w*scale,cx));cz=Math.max(0,Math.min(h*scale,cz));
      if(zoom===1){cx=w*scale/2;cz=h*scale/2;}
      draw();
    };
    const [minus,plus,home]=sheet.querySelectorAll('button');
    minus.onclick=()=>adjust(.65);
    plus.onclick=()=>adjust(1.55);
    home.onclick=()=>{cx=player.x;cz=player.z;zoom=3;draw();};
    canvas.onwheel=e=>{e.preventDefault();adjust(e.deltaY>0?.8:1.25,e.offsetX,e.offsetY);};
    let drag:{x:number;y:number;cx:number;cz:number}|undefined;
    canvas.onpointerdown=e=>{
      canvas.setPointerCapture(e.pointerId);
      drag={x:e.offsetX,y:e.offsetY,cx,cz};
    };
    canvas.onpointermove=e=>{
      if(!drag)return;
      cx=Math.max(0,Math.min(w*scale,drag.cx-(e.offsetX-drag.x)/unit));
      cz=Math.max(0,Math.min(h*scale,drag.cz-(e.offsetY-drag.y)/unit));
      draw();
    };
    canvas.onpointercancel=()=>{drag=undefined;};
    canvas.onpointerup=e=>{
      if(drag&&Math.hypot(e.offsetX-drag.x,e.offsetY-drag.y)<6){
        let best=19;
        for(const s of field.sites){
          const [x,z]=project(s.surface),d=Math.hypot(e.offsetX-x,e.offsetY-z);
          if(d<best){best=d;selected=s;}
        }
        details();
      }
      drag=undefined;
    };
    modal.onkeydown=e=>{
      e.stopPropagation();
      if(e.code==='KeyM'||e.code==='Escape'){e.preventDefault();this.close();}
    };
    modal.oncancel=()=>this.close();
    if(document.pointerLockElement)document.exitPointerLock();
    document.body.append(modal);
    showFocusDialog(modal);
    this.observer=new ResizeObserver(draw);
    this.observer.observe(sheet);
    details();
  }
}
