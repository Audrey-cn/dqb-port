import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {describe,it,expect} from 'vitest';
import {parseQuestBook,type QuestPhases,type QuestDefinition,type QuestContext} from '../src/game/quests';
import {withChinese} from '../src/game/chinese';
import {Inventory} from '../src/game/inventory';
import {parseItemTable} from '../src/game/items';
import {PlaySession} from '../src/game/play';
import {parseQuestEvents,questDelay,QuestSchedule,type QuestChapterPhase} from '../src/game/quest-event';
import {applyFieldTask,taskKey,fieldTasks,curedCount} from '../src/game/quest-field';
import {commitBlueprint,findBlueprint,previewBlueprint,type BlueprintWorld} from '../src/game/quest-blueprint';
import type {SupportCell} from '../src/game/harvest';
import type {DialogueView} from '../src/ui/hud';

const base=join(process.cwd(),'public/assets/real');
const data=(file:string)=>JSON.parse(readFileSync(join(base,file+'.json'),'utf8'));
const available=existsSync(join(base,'tables/quests_all.json'));
const book=available?parseQuestBook(withChinese(data('tables/quests_all'),true)):undefined;
const quest=(id:number):QuestDefinition=>book!.get(id)!;
const context=(opts:Partial<QuestContext>={}):QuestContext=>({
  inventoryCount:()=>0,craftedCount:()=>0,roomEnclosed:false,roomMatchId:null,lenientRoom:false,...opts,
});

it('rejects stale trade arguments, missing instructions, and unnamed branches',()=>{
  const preview={complete:[{id:1,en:'confirm'}]};
  const trade=(ops:number[][])=>parseQuestEvents({complete:{start:1,ops}},preview,4,[12,3]);
  expect(()=>trade([[2],[7,12,4]])).toThrow(/trade/);
  expect(()=>trade([[2],[7,12,3],[7,12,3]])).toThrow(/trade/);
  expect(()=>trade([[2],[99]])).toThrow(/command/);
  expect(()=>trade([[2],[7,12,3],[19]])).toThrow(/Missing/);
});

describe.skipIf(!book)('quest programs and playable decisions',()=>{
  it('runs ordered waits exactly once, including the trailing wait before quest completion',()=>{
    const log:number[]=[];
    const tail=quest(6).events!.complete!.after;
    expect(questDelay(tail)).toBe(3.5);
    const schedule=new QuestSchedule(tail,op=>log.push(op.cmd===23?op.a:op.cmd));
    expect(schedule.advance(.99)).toBe(false);
    expect(log).toEqual([3]);
    expect(schedule.advance(.01)).toBe(false);
    expect(log).toEqual([3,3444]);
    expect(schedule.advance(2.49)).toBe(false);
    expect(schedule.advance(.01)).toBe(true);
    schedule.finish();
    expect(log).toEqual([3,3444]);
  });
  it('plays the #26 music effect at the third second, before the spin-attack log, even on fast-forward',()=>{
    const session=Object.create(PlaySession.prototype),log:(string|number)[]=[];
    session.dialogue={};
    session.options={audio:{},hud:{toast:(s:string)=>log.push(s)}};
    session.playCutsceneMe=(id:number)=>log.push(id);
    const rows=quest(26).events!.complete!.pages.find(p=>p.before.some(op=>op.cmd===5))!.before;
    const schedule=new QuestSchedule(rows,op=>session.questCue(session.dialogue,op));
    expect(schedule.advance(2.99)).toBe(false);
    expect(log).toEqual([]);
    expect(schedule.advance(.01)).toBe(false);
    expect(log).toEqual([2,'创造师学会了回旋斩！']);
    schedule.finish();
    schedule.finish();
    expect(log).toHaveLength(2);
  });
  it('covers all 402 local entries including the post-heal question and the empty #5 instruction',()=>{
    let lines=0,entries=0,trades=0,questions=0;
    for(const q of book!.quests){
      for(const e of Object.values(q.events??{})){
        entries++;
        for(const p of e.pages){
          lines++;
          if(p.choice?.kind==='trade')trades++;
          if(p.choice?.kind==='yesNo')questions++;
          expect(p.text.length).toBeGreaterThan(0);
        }
      }
    }
    expect({entries,lines,trades,questions}).toEqual({entries:402,lines:3228,trades:15,questions:77});
    const begin=quest(112).events!.begin!.pages;
    expect(begin.at(-3)?.choice?.kind).toBe('yesNo');
    expect(begin.find(p=>p.before.some(op=>op.cmd===34))?.text).toContain('饱足度');
    expect(questDelay(quest(1).events!.begin!.pages[2].before)).toBeCloseTo(1.5);
    expect(quest(5).events!.progress!.pages.some(p=>p.id===11278)).toBe(false);
  });
  it('all actual questions and trades require a new decision per visit and only the last action commits',()=>{
    let n=0;
    for(const q of book!.quests){
      for(const [phase,event] of Object.entries(q.events??{})){
        const choice=event.pages.findIndex(p=>p.choice);
        if(choice<0)continue;
        n++;
        const session=Object.create(PlaySession.prototype);
        let v:DialogueView;
        let commits=0;
        session.inventory={count:()=>999};
        session.survival={fullness:0};
        session.options={chapter:q.stage,items:{name:()=>''},hud:{
          showDialogue:(view:DialogueView)=>{v=view;view.onReveal?.();},finishDialogue:()=>false,
          hideDialogue:()=>{},setPrompt:()=>{},toast:()=>{},
        }};
        const open=(name:QuestChapterPhase)=>{
          const e=q.events![name]!;
          session.dialogue={npc:{name:'test'},event:e,quest:q,lines:e.pages.map(p=>p.text),index:0,
            action:name==='progress'?null:{label:'commit',run:()=>{commits++;session.closeDialogue();}}};
          session.refreshDialogueView();
          for(let i=0;i<choice;i++)v.onNext();
          return v!;
        };
        const stale=open(phase as QuestChapterPhase);
        stale.onNext();
        expect(session.dialogue.index).toBe(choice);
        stale.decline!.run();
        expect(session.dialogue).toBeNull();
        if(q.id===112)expect(session.survival.fullness).toBe(10000);
        const fresh=open(phase as QuestChapterPhase);
        stale.onAction();
        expect(session.dialogue.index).toBe(choice);
        expect(commits).toBe(0);
        fresh.onAction();
        for(let i=choice+1;i<event.pages.length;i++){
          expect(session.dialogue.index).toBe(i);
          expect(commits).toBe(0);
          if(v!.actionLabel)v!.onAction();else v!.onNext();
        }
        fresh.onAction();
        if(session.dialogue?.completing){
          expect(commits).toBe(0);
          session.dialogue.queue.finish();
          session.finishQuestDialogue(session.dialogue);
        }
        expect(commits).toBe(phase==='progress'?0:1);
        expect(session.dialogue).toBeNull();
      }
    }
    expect(n).toBe(92);
  });
  it('blocks hand-in on loss of supplies for all fifteen original offers and rechecks after acceptance',()=>{
    let n=0;
    for(const q of book!.quests.filter(o=>o.stage&&o.type===4)){
      n++;
      const [id,count]=q.completeArgs;
      const phases:QuestPhases=new Map([[q.id,'ready']]);
      const inventory=new Inventory();
      const ctx=context({inventoryCount:id=>inventory.count(id),deliver:(id,n)=>inventory.remove(id,n)});
      expect(book!.turnIn(q,phases,ctx)).toBeNull();
      inventory.add(id,count);
      expect(book!.turnIn(q,phases,ctx)).not.toBeNull();
      expect(inventory.count(id)).toBe(0);
      expect(book!.turnIn(q,phases,ctx)).toBeNull();
    }
    expect(n).toBe(15);
  });

  it('never accepts a rescued-NPC flag on the wrong site, before escort, or twice',()=>{
    const flags=new Set<string>(),bag=new Inventory();
    for(const q of book!.quests.filter(q=>q.rescue)){
      const phases:QuestPhases=new Map([[q.id,'active']]);
      const ctx=context({rescued:id=>flags.has('rescued:'+id),inTreatment:id=>flags.has('bed:'+id),
        everHadItem:()=>true});
      const find=taskKey(fieldTasks(q,flags)[0]);
      expect(applyFieldTask(q,find,flags,phases,()=>false,bag)).toBe(false);
      expect(applyFieldTask(q,find,flags,phases,()=>true,bag)).toBe(true);
      expect(book!.turnIn(q,phases,ctx)).toBeNull();
      expect(applyFieldTask(q,find,flags,phases,()=>true,bag)).toBe(false);
      const escort=taskKey(fieldTasks(q,flags)[0]);
      expect(applyFieldTask(q,escort,flags,phases,()=>true,bag)).toBe(true);
      expect(book!.turnIn(q,phases,ctx)).not.toBeNull();
      expect(applyFieldTask(q,escort,flags,phases,()=>true,bag)).toBe(false);
    }
  });
  it('reconstructs treatment from persistent claims and cannot substitute an unspent dose',()=>{
    const q=quest(154),bag=new Inventory();
    const phases:QuestPhases=new Map([[47,'completed'],[154,'active']]);
    let flags=new Set<string>();
    const step=()=>applyFieldTask(q,taskKey(fieldTasks(q,flags)[0]),flags,phases,()=>true,bag);
    expect(step()).toBe(true);
    expect(step()).toBe(true);
    bag.add(6,1);
    expect(step()).toBe(false);
    bag.add(123,1);
    expect(step()).toBe(true);
    flags=new Set(JSON.parse(JSON.stringify([...flags])));
    expect(step()).toBe(true);
    expect(bag.count(123)+bag.count(6)).toBe(0);
    expect(curedCount(phases,flags)).toBe(2);
    expect(fieldTasks(q,flags)).toEqual([]);
  });
  it('requires all blueprint anchors in the correct orientation and rolls back failed writes',()=>{
    const items=parseItemTable(data('tables/items'));
    const map=(rows:{id:number;key:number}[])=>new Map(rows.map(o=>[o.key??o.id,o]));
    const parts=map(data('bgp/index').parts),blocks=map(data('tables/blocks').blocks);
    const cells=new Map<string,SupportCell>();
    const world:BlueprintWorld={
      items,parts:parts as unknown as BlueprintWorld['parts'],blocks:blocks as unknown as BlueprintWorld['blocks'],
      count:id=>id===1004?0:999,blocked:()=>undefined,
      read:(x,y,z)=>y<0?{x,y,z,dir:0,target:world.blocks.get(2)!}:cells.get([x,y,z].join(','))??null,
    };
    let n=0;
    for(const q of book!.quests.filter(q=>q.blueprint)){
      expect(book!.condition(q,context()).satisfied).toBe(false);
      for(let dir=0;dir<4;dir++){
        n++;
        cells.clear();
        const preview=previewBlueprint(q.blueprint!,{x:-12,y:0,z:8},dir*Math.PI/2,world);
        expect(preview.reason).toBeUndefined();
        const writes=new Set<string>();
        expect(commitBlueprint(preview,(p,id)=>{
          const k=[p.x,p.y,p.z].join(',');
          if(!id)writes.delete(k);
          else if(writes.size>4)return false;
          else writes.add(k);
          return true;
        },()=>{throw Error('must not spend');})).toBe(false);
        expect(writes.size).toBe(0);
        for(const o of preview.objects)cells.set([o.x,o.y,o.z].join(','),o);
        expect(findBlueprint(q.blueprint!,cells.values(),world)).toBe(true);
        cells.delete(cells.keys().next().value!);
        expect(findBlueprint(q.blueprint!,cells.values(),world)).toBe(false);
      }
    }
    expect(n).toBe(56);
  });
});
