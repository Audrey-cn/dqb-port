import type { QuestDefinition,QuestPhases } from './quests';
import type { Patient,RescueSite } from './quest-event';

export interface FieldTask {
  target:RescueSite;
  kind:'find'|'escort'|'admit'|'treat';
  item?:number;
  step?:number;
}
type Flags=ReadonlySet<string>;

// The requests use cumulative thresholds 1/2/6/8/9. #154, #61, #60 name
// their final landmarks. The Web adapter assigns the other patients by
// local spawns and story order, replacing the offscreen arrival timers.
const groups=new Map<number,readonly number[]>([
  [47,[10015]], [154,[10018]], [61,[10016,10017,10020,10023]],
  [60,[10022,10025]], [76,[10014]],
]);
export function curedCount(phases:QuestPhases,flags:Flags):number {
  let count=0;
  for(const [qid,group] of groups){
    // Preserve completed requests from old saves where no medical records
    // existed. Do not give credit to an accepted, unfinished request.
    for(const id of group)if(phases.get(qid)==='completed'||flags.has('cured:'+id))count++;
  }
  return count;
}
function patientTask(p:Patient,flags:Flags):FieldTask|undefined {
  if(flags.has('cured:'+p.npc))return;
  if(!flags.has('bed:'+p.npc)){
    if(p.site&&!flags.has('found:'+p.npc))return {target:p,kind:'find'};
    return {target:p,kind:'admit'};
  }
  const step=p.treatment.findIndex((_,i)=>!flags.has('medicine:'+p.npc+':'+i));
  return step<0?undefined:{target:p,kind:'treat',item:p.treatment[step],step};
}
export function fieldTasks(q:QuestDefinition,flags:Flags):FieldTask[] {
  if(q.rescue){
    const target=q.rescue;
    if(flags.has((q.type===14?'bed:':'rescued:')+target.npc))return [];
    return [{target,kind:!flags.has('found:'+target.npc)?'find':q.type===14?'admit':'escort'}];
  }
  const group=groups.get(q.id);
  return !group?[]:(q.patients??[]).filter(p=>group.includes(p.npc))
    .map(p=>patientTask(p,flags)).filter((t):t is FieldTask=>t!==undefined);
}
export function taskKey(t:FieldTask):string {
  return [t.kind,t.target.npc,t.step??0].join('-');
}
export function taskItem(task:FieldTask,count:(id:number)=>number):number|undefined {
  // Original bucket water 1079 is represented in the Web inventory by a
  // scoop of clean water (481). Do not conjure water from owning the bucket.
  if(task.item===1079&&!count(1079))return 481;
  return task.item;
}
export function applyFieldTask(q:QuestDefinition,key:string,flags:Set<string>,phases:QuestPhases,
  canUse:(task:FieldTask)=>boolean,bag:{count:(item:number)=>number;remove:(item:number,n:number)=>boolean}):boolean {
  if(phases.get(q.id)!=='active')return false;
  const task=fieldTasks(q,flags).find(t=>taskKey(t)===key);
  if(!task||!canUse(task))return false;
  const npc=task.target.npc;
  if(task.kind==='find')flags.add('found:'+npc);
  if(task.kind==='escort')flags.add('rescued:'+npc);
  if(task.kind==='admit')flags.add('bed:'+npc);
  if(task.kind==='treat'){
    const patient=q.patients?.find(p=>p.npc===npc);
    const item=taskItem(task,k=>bag.count(k));
    if(!patient||!item||task.step===undefined||!bag.remove(item,1))return false;
    flags.add('medicine:'+npc+':'+task.step);
    if(task.step===patient.treatment.length-1)flags.add('cured:'+npc);
  }
  return true;
}
