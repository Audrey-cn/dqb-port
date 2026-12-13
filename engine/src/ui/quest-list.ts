import type { QuestEntryView } from './hud';

const phases = {ready:'可交付', active:'进行中', available:'可接受', locked:'尚未开启', completed:'已完成'};
export function renderQuestList(root: HTMLElement, entries: readonly QuestEntryView[]): void {
  const order = Object.keys(phases);
  root.replaceChildren();
  if (!entries.length) root.textContent = '本地区没有委托。';
  for (const q of [...entries].sort((a,b) => order.indexOf(a.phase)-order.indexOf(b.phase))) {
    const row = document.createElement('article');
    row.className = 'quest-row ' + q.phase;
    row.dataset.quest = String(q.id);
    if (q.action) {
      const button = document.createElement('button');
      button.textContent = q.actionLabel??(q.phase === 'available' ? '接受' : '交付');
      button.addEventListener('click', q.action);
      row.append(button);
    }
    const line = (cl: string, value: string) => {
      const field = document.createElement('div');
      field.className = cl;
      field.textContent = value;
      row.append(field);
    };
    line('quest-title', phases[q.phase] + '　' + q.title + '　#' + q.id);
    line('quest-meta', [q.owner, q.condition, q.reward !== 'none' ? '报酬 ' + q.reward : ''].filter(Boolean).join(' · '));
    if (q.hint) line('quest-hint', q.hint);
    if(q.talk){
      const link=document.createElement('a');
      link.href='#quest-talk-'+q.id;
      link.style.color='inherit';
      link.textContent='与'+q.owner+'交谈';
      link.addEventListener('click',e=>{e.preventDefault();q.talk?.();});
      row.append(link);
    }
    for(const task of q.tasks??[]){
      const group=document.createElement('div');
      group.className='quest-hint';
      group.style.display='flow-root';
      group.style.whiteSpace='pre-line';
      if(task.run){
        const button=document.createElement('button');
        button.textContent=task.label;
        button.addEventListener('click',task.run);
        group.append(button);
      }else group.append(task.label+'　');
      if(task.note)group.append(task.note);
      row.append(group);
    }
    if (q.guide?.length && q.phase !== 'completed') {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = '查看指引';
      details.append(summary);
      for (const text of q.guide) {
        const p = document.createElement('p');
        p.textContent = text;
        details.append(p);
      }
      row.append(details);
    }
    root.append(row);
  }
}
