import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseQuestBook, type QuestDefinition, type QuestSceneSet } from '../src/game/quests';
import { withChinese } from '../src/game/chinese';
import { PlaySession } from '../src/game/play';

const script = '../scripts/quest-dialogue.mjs';
const fixture = join(process.cwd(),'public/assets/real/tables/quests_all.json');
const gop = join(process.cwd(),'../pipeline/out/data/gop');
type Row = { _key:number; _Command:number; _Text:string };
type QuestRow = { id:number;stage:number;sceneIds:Record<keyof QuestSceneSet,number>;
  scenePages:Record<keyof QuestSceneSet,{id:number;ja:string;zh:string;en:string}[]> };
const read = (path:string) => JSON.parse(readFileSync(path,'utf8'));
const runtime = PlaySession.prototype as unknown as {
  sceneLines(quest:QuestDefinition,phase:keyof QuestSceneSet):string[]|null;
};

it('stops at a choice, a gap, an unknown instruction, or command 0 and never executes grant rows',async()=>{
  const {dialogueBlock} = await import(script);
  const page = (id:number,cmd:number) => [id,{_Command:cmd,_Text:'text'+id}] as const;
  for(const cmd of [19,0,99,-1]){
    const data=new Map([page(1,2),page(2,14),page(3,7),page(4,6),page(5,cmd),page(6,2)]);
    if(cmd===-1)data.delete(5);
    const result=dialogueBlock(1,{ja:data,en:data,zh:data});
    expect(result.map((p:{id:number})=>p.id)).toEqual(cmd===19?[1,4,5]:[1,4]);
    expect(result[0]).toEqual({id:1,en:'text1',ja:'text1',zh:'text1'});
  }
});

describe.skipIf(!existsSync(fixture)||!existsSync(join(gop,'QuestAsset.json')))('shipped quest dialogue',()=>{
  const data=()=>read(fixture);
  it('projects only verified talk rows in stage-local order, with no commands after the first question',()=>{
    const qs:QuestRow[]=data().quests;
    let entries=0,questions=0,pages=0;
    for(const stage of [1,2,3,4]){
      const rows:Row[]=read(join(gop,'EventScene'+stage+'Asset.json')).assetList;
      const byId=new Map(rows.map(r=>[r._key,r]));
      for(const q of qs.filter(r=>r.stage===stage)) {
        for(const phase of ['begin','progress','complete'] as const){
          const id=q.sceneIds[phase];
          if(!id)continue;
          const ids=[];
          for(let i=id;byId.get(i)?._Command;i++){
            const r=byId.get(i)!;
            if(r._Command===34) break; // ST_HEAL has no confirmed effect in the dialogue layer.
            if([2,6,19].includes(r._Command)&&r._Text)ids.push(i);
            if(r._Command===19){questions++;break;}
          }
          const lines=q.scenePages[phase];
          expect(lines.map(r=>r.id),q.id+' '+phase).toEqual(ids);
          expect(lines.every(p=>p.zh&&p.en&&p.ja&&!/[<>]/.test(p.zh))).toBe(true);
          pages+=lines.length;
          entries++;
        }
      }
    }
    expect([entries,pages,questions]).toEqual([402,2982,75]);
  });

  it('renders all Pippa pages in order through the actual session text path, with old-table fallback',()=>{
    const raw=data();
    const book=parseQuestBook(withChinese(raw,true));
    const q=book.get(1)!;
    const begin=runtime.sceneLines(q,'begin')!;
    expect(begin).toHaveLength(12);
    expect(begin[0]).toContain('旗子');
    expect(begin[1]).toContain('你是什么人');
    expect(begin.at(-1)).toContain('修理');
    expect(runtime.sceneLines(q,'progress')).toHaveLength(6);
    expect(runtime.sceneLines(q,'complete')).toHaveLength(6);
    expect(runtime.sceneLines(book.get(3)!,'begin')?.join('')).toContain('火把');
    expect(runtime.sceneLines({...q,scenePages:undefined},'begin')).toEqual([begin[0]]);
    expect(runtime.sceneLines(parseQuestBook(raw).get(1)!,'begin')?.[0]).toContain('flag');
  });

  it('keeps all rewards and trade triggers out of page changes',()=>{
    const raw=data();
    const book=parseQuestBook(withChinese(raw,true));
    const q=book.get(1)!;
    const before=book.grants(1,'begin');
    const session=Object.create(PlaySession.prototype);
    let calls=0;
    let view:{onNext:()=>void;actionLabel:string|null}|undefined;
    let revealing=true;
    session.options={hud:{
      showDialogue:(v:typeof view)=>{view=v;},
      finishDialogue:()=>{const consumed=revealing;revealing=false;return consumed;},
    }};
    session.dialogue={npc:{name:'匹玲'},lines:runtime.sceneLines(q,'begin'),index:0,
      action:{label:'accept',run:()=>{calls++;}}};
    session.refreshDialogueView();
    view?.onNext();
    expect(session.dialogue.index).toBe(0);
    expect(calls).toBe(0);
    for(let i=0;i<11;i++){
      expect(view?.actionLabel).toBeNull();
      view?.onNext();
    }
    expect(view?.actionLabel).toBe('accept');
    view?.onNext();
    expect(calls).toBe(0);
    expect(book.grants(1,'begin')).toEqual(before);
  });
});
