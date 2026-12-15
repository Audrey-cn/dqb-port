import type { LocalizedText } from './actors';
import type { QuestSceneSet } from './quests';

export type QuestChapterPhase = keyof QuestSceneSet;
export type QuestChoice = { kind: 'yesNo' } | { kind: 'trade'; item:number; count:number };
export interface QuestOp {id:number; cmd:number; a:number; b:number}
export interface QuestEventPage {
  id:number;
  args:readonly [number,number];
  text:string;
  off:boolean;
  choice?:QuestChoice;
  gesture?:number;
  before:QuestOp[];
}
export interface QuestEvent {
  pages:QuestEventPage[];
  after:QuestOp[];
}
export interface RescueSite {npc:number; actor:number; name:string; site:number}
export interface Patient extends RescueSite {treatment:number[]}
export type PlanCell = readonly [number,number,number,number,number];
export interface QuestBlueprint {id:number; item:number; cells:PlanCell[]}

const valid = new Set([1,2,3,5,6,7,14,15,16,17,19,20,22,23,25,29,30,34,37]);
function record(raw:unknown):Record<string,unknown>{
  if(!raw || typeof raw!=='object' || Array.isArray(raw))throw Error('Invalid quest event object');
  return raw as Record<string,unknown>;
}
function int(value:unknown):number{
  if(!Number.isSafeInteger(value))throw Error('Invalid quest event argument');
  return value as number;
}
function ids(list:unknown):number[]{
  if(!Array.isArray(list))throw Error('Invalid quest event array');
  return list.map(int);
}
export function parseQuestBlueprint(raw:unknown):QuestBlueprint|undefined {
  if(!raw)return;
  const plan=record(raw);
  if(!Array.isArray(plan.cells)||!plan.cells.length)throw Error('Empty blueprint');
  const cells=plan.cells.map((c):PlanCell=>{
    const row=ids(c);
    if(row.length!==5||!row[3]||row[4]<0||row[4]>3)throw Error('Invalid blueprint object');
    return [row[0],row[1],row[2],row[3],row[4]];
  });
  return {id:int(plan.id),item:int(plan.item),cells};
}
export function parseRescueSite(raw:unknown):RescueSite {
  const row=record(raw);
  if(!row.name||typeof row.name!=='string')throw Error('Unnamed rescue target');
  return {npc:int(row.npc),actor:int(row.actor),site:int(row.site),name:row.name};
}
export function parsePatients(raw:unknown):Patient[]|undefined {
  if(!raw)return;
  if(!Array.isArray(raw))throw Error('Invalid patient table');
  return raw.map(p=>({...parseRescueSite(p),treatment:ids(record(p).treatment)}));
}

// EventScenePlayer.UpdateScene uses contiguous local row ids. Commands 19
// and 7 suspend execution. Cancelling terminates this visit, never falls
// through to OnEndScene (QuestEvent.Update 0x455BE0). No inventory writes
// belong here. A successful result is applied once by the live QuestBook.
export function parseQuestEvents(raw:unknown,preview:unknown,type:number,args:readonly number[]) {
  if(raw==null)return undefined;
  const result:Partial<Record<QuestChapterPhase,QuestEvent>>={};
  for(const phase of ['begin','progress','complete'] as const){
    const event=record(raw)[phase];
    if(!event)continue;
    const {start,ops,extra=[],off=[],empty=[]}=record(event);
    const base=int(start);
    const prefix=record(preview)[phase]??[];
    if(!Array.isArray(prefix)||!Array.isArray(extra)||!Array.isArray(ops))
      throw Error('Invalid quest event stream');
    const text=new Map<number,string>();
    for(const p of [...prefix,...extra]){
      const row=record(p);
      const page=row as unknown as LocalizedText;
      const id=int(row.id);
      if(text.has(id))throw Error('Duplicate quest page '+id);
      text.set(id,page.en||page.ja||page.zh||'');
    }
    const offScreen=new Set(ids(off)),omit=new Set(ids(empty));
    let pending:QuestOp[]=[];
    const pages:QuestEventPage[]=[];
    let trades=0;
    ops.forEach((rawOp,i)=>{
      const [cmd,a=0,b=0]=ids(rawOp);
      const id=base+i;
      if(!valid.has(cmd))throw Error('Unknown quest command '+cmd);
      if(cmd===7){
        const last=pages.at(-1);
        if(!last||last.choice||type!==4||phase!=='complete'||a!==args[0]||b!==args[1])
          throw Error('Invalid quest trade '+id);
        last.choice={kind:'trade',item:a,count:b};
        trades++;
      }else if(cmd===2||cmd===6||cmd===19){
        if(omit.has(id)&&cmd!==19)return;
        const line=text.get(id);
        if(!line)throw Error('Missing quest dialogue '+id);
        text.delete(id);
        const page:QuestEventPage={id,args:[a,b],text:line,before:pending,off:offScreen.has(id)};
        if(cmd===19)page.choice={kind:'yesNo'};
        if(cmd===6)page.gesture=b;
        pages.push(page);
        pending=[];
      }else pending.push({id,cmd,a,b});
    });
    if(text.size||!pages.length||(type===4&&phase==='complete'&&trades!==1))
      throw Error('Invalid quest text or trade count at '+base);
    result[phase]={pages,after:pending};
  }
  return result;
}

export function questDelay(rows:readonly QuestOp[]):number {
  return rows.reduce((seconds,op)=>op.cmd===1 ? seconds+op.a/100 : seconds,0);
}

/** Preserve the order of e.g. TIMELINE, WAIT, ME, SYSTEMLOG, WAIT.
 * Finishing a page drains that page only. A command can fire at most once. */
export class QuestSchedule {
  private cursor=0;
  private delay=0;
  private readonly rows:readonly QuestOp[];
  private readonly play:(row:QuestOp)=>void;
  constructor(rows:readonly QuestOp[],play:(row:QuestOp)=>void){
    this.rows=rows;
    this.play=play;
  }
  advance(dt:number):boolean {
    let remaining=Math.max(0,dt);
    for(;;){
      if(this.delay>remaining+1e-9){
        this.delay-=remaining;
        return false;
      }
      remaining=Math.max(0,remaining-this.delay);
      this.delay=0;
      if(this.cursor>=this.rows.length)return true;
      const op=this.rows[this.cursor++];
      if(op.cmd===1)this.delay=op.a/100;
      else this.play(op);
    }
  }
  finish():void {this.advance(Infinity);}
}
