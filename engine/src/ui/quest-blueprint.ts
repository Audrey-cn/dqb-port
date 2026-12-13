import type { PlanPreview } from '../game/quest-blueprint';

export function showBlueprint(plan:PlanPreview,heading:string,stock:(id:number)=>number,
  name:(id:number)=>string,apply:(active:()=>boolean)=>Promise<string|null>):void {
  const modal=document.createElement('dialog');
  modal.className='journey quest-blueprint';
  modal.addEventListener('keydown',e=>e.stopPropagation());
  modal.ariaLabel=heading;
  const header=document.createElement('header');
  const title=document.createElement('h2');
  title.textContent=heading+'　'+plan.size.x+' × '+plan.size.z+' 格';
  const close=document.createElement('button');
  close.textContent='返回';
  close.onclick=()=>modal.close();
  header.append(title,close);
  modal.append(header);
  const text=(body:string)=>{
    const p=document.createElement('p');
    p.textContent=body;
    modal.append(p);
    return p;
  };
  text('站在据点平地，面朝空地。图纸底边在正前方第二格。已有的相同部件不再扣料。');
  const layers=document.createElement('section');
  const drawing=document.createElement('div');
  modal.append(layers,drawing);
  const hover=text('将鼠标移到格子上可查看部件名称。');
  const showLayer=(y:number)=>{
    drawing.replaceChildren();
    drawing.style.cssText='display:grid;margin:12px auto;gap:2px;max-width:'+36*plan.size.x+
      'px;grid-template-columns:repeat('+plan.size.x+',1fr)';
    const cells:HTMLDivElement[]=[];
    for(let i=0;i<plan.size.x*plan.size.z;i++){
      const node=document.createElement('div');
      node.style.cssText='aspect-ratio:1;background:#183752;border:1px solid #517799;display:grid;place-items:center;font-size:13px;color:#f9fbff';
      cells.push(node);
      drawing.append(node);
    }
    for(const object of plan.objects){
      const {x,z}=object.local;
      for(const c of object.cells){
        if(c.y-plan.origin.y!==y)continue;
        const dx=c.x-object.x,dz=c.z-object.z;
        const u=x+[dx,-dz,-dx,dz][plan.dir],v=z+[dz,dx,-dz,-dx][plan.dir];
        const node=cells[u+v*plan.size.x];
        if(!node)continue;
        node.title=name(object.item);
        node.onmouseenter=()=>{hover.textContent=node.title;};
        node.style.background=object.existing?'#2a826d':('id' in object.target?'#466686':'#834f30');
        node.textContent=Array.from(node.title)[0]??'';
      }
    }
    for(const [n,button]of [...layers.querySelectorAll('button')].entries())button.disabled=n===y;
  };
  for(let i=0;i<plan.size.y;i++){
    const b=document.createElement('button');
    b.textContent='第 '+(i+1)+' 层';
    b.onclick=()=>showLayer(i);
    layers.append(b);
  }
  showLayer(0);
  const list=text('现有 / 需要　');
  for(const {item,count}of plan.cost){
    const span=document.createElement('span');
    const have=stock(item);
    span.style.color=have<count?'#ffb398':'#b0f1d3';
    span.textContent=name(item)+' '+have+'/'+count+'　';
    list.append(span);
  }
  const note=text(plan.reason??'材料齐全，确认后将扣除并施工。');
  note.setAttribute('role','status');
  const footer=document.createElement('section');
  const confirm=document.createElement('button');
  confirm.textContent='按图施工';
  confirm.disabled=!!plan.reason;
  confirm.onclick=async()=>{
    confirm.disabled=true;
    note.textContent='正在准备模型…';
    try{
      const message=await apply(()=>modal.open);
      if(message)note.textContent=message;
      else modal.close();
    }finally{
      if(modal.open)confirm.disabled=false;
    }
  };
  footer.append(confirm);
  modal.append(footer);
  modal.onclose=()=>modal.remove();
  document.body.append(modal);
  modal.showModal();
}
