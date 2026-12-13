/** Read-only. Run with Node 22.18+ after the table sync. This is a
 * table/transition audit, not an assertion that an avatar walked all maps. */
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseQuestBook} from '../src/game/quests.ts';
import {withChinese} from '../src/game/chinese.ts';
import {previewBlueprint,findBlueprint} from '../src/game/quest-blueprint.ts';
import {applyFieldTask,fieldTasks,curedCount,taskKey} from '../src/game/quest-field.ts';
import {parseItemTable} from '../src/game/items.ts';
import {Inventory} from '../src/game/inventory.ts';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const pipeline=join(root,'../pipeline/out');
const publicDir=join(root,'public/assets/real');
const table=n=>read(join(publicDir,'tables',n+'.json'));
const gop=n=>new Map(read(join(pipeline,'data/gop',n+'Asset.json')).assetList.map(o=>[o._key,o]));
const data=table('quests_all'),book=parseQuestBook(withChinese(data,true));
const items=parseItemTable(table('items'));
const recipes=table('recipes').recipes;
const parts=new Map(read(join(publicDir,'bgp/index.json')).parts.map(p=>[p.key,p]));
const blocks=new Map(table('blocks').blocks.map(b=>[b.id,b]));
const plans=read(join(pipeline,'data/runtime/quest-blueprints.json'));
const dioramas=gop('Diorama'),refs=gop('DioramaResource');
const source=gop('Quest');
const summary={quests:0,entries:0,lines:0,questions:0,trades:0,waits:0,grants:0,designs:0,
  anchors:0,rotations:0,rescues:0,cures:0,doses:0,empty:0};
const chapters=[];
const operators={};
for(const stage of [1,2,3,4]){
  const rows=gop('EventScene'+stage);
  const quests=book.forChapter(stage).filter(q=>!q.placeholder);
  const chapter={stage,quests:quests.length,entries:0,lines:0,questions:0,trades:0,blueprints:0,
    sites:[],renewable:new Set()};
  const sources=new Set([1001]); // Ordinary soil can be mined.
  const field=Object.entries(data.grants).filter(([k])=>k.startsWith('f:'+stage+':')).flatMap(([,g])=>g)
    .filter(g=>g.repeatable);
  const craft=recipes.filter(q=>q.stages[stage-1]===0);
  for(let last=-1;last!==sources.size;){
    last=sources.size;
    for(const grant of field)if(!grant.requiresItem||sources.has(grant.requiresItem))sources.add(grant.item);
    for(const recipe of craft)if(recipe.materials.every(m=>sources.has(m[0])))sources.add(recipe.item);
  }
  const requireItem=id=>{
    chapter.renewable.add(id);
    assert(sources.has(id),'Missing renewable material '+stage+'/'+id+' '+items.name(id));
  };
  const verifySite=target=>{
    if(!target.site)return;
    const d=dioramas.get(target.site),level=refs.get(d._Resource)._FileName;
    const header=read(join(pipeline,'world',level+'.header.json'));
    assert.equal(d._Stage,stage);
    assert(header.npcs.some(o=>o.npcId===target.actor));
    assert(existsSync(join(pipeline,'world',level+'.blocks.bin')));
    chapter.sites.push(target.site);
  };
  for(const q of quests){
    summary.quests++;
    const s=source.get(q.id);
    assert.deepEqual(q.completeArgs,s._CompleteArgs);
    if(q.rescue){summary.rescues++;verifySite(q.rescue);}
    if(q.blueprint){
      const plan=q.blueprint;
      assert.deepEqual(plan,plans.plans[plan.id]);
      assert.equal(plan.id,q.completeArgs[0]);
      assert(q.events.begin.after.some(o=>o.cmd===17&&o.a===plan.item));
      summary.designs++;chapter.blueprints++;
      summary.anchors+=plan.cells.length;
      for(let i=0;i<4;i++){
        const anchors=new Map();
        const world={items,blocks,parts,blocked:()=>undefined,count:id=>id===1004?0:999,
          read:(x,y,z)=>y<0?{x,y,z,target:blocks.get(2),dir:0}:anchors.get([x,y,z].join(','))};
        const view=previewBlueprint(plan,{x:8,y:0,z:8},i*Math.PI/2,world);
        assert(!view.reason,'Invalid blueprint '+q.id+'/'+i+' '+view.reason);
        view.cost.forEach(c=>requireItem(c.item));
        for(const o of view.objects)anchors.set([o.x,o.y,o.z].join(','),o);
        assert(findBlueprint(plan,view.objects,world));
        summary.rotations++;
      }
    }
    for(const [phase,key] of [['begin','_BeginScene'],['progress','_ProgressScene'],['complete','_CompleteScene']]){
      const id=s[key];
      const event=q.events[phase];
      if(!id){assert.equal(event,undefined);continue;}
      summary.entries++;chapter.entries++;
      const expected=[],actual=[];
      for(let i=id;rows.get(i)?._Command;i++){
        const r=rows.get(i);
        const cmd=r._Command;
        operators[cmd]=(operators[cmd]??0)+1;
        if([2,6,19].includes(cmd)){
          if(!r._Text){summary.empty++;continue;}
          expected.push([i,cmd,...r._Args]);
          summary.lines++;chapter.lines++;
          if(cmd===19){summary.questions++;chapter.questions++;}
        }else if(cmd===7){
          assert.equal(phase,'complete');
          assert.equal(q.type,4);
          assert.deepEqual(r._Args,q.completeArgs.slice(0,2));
          expected.push([i,cmd,...r._Args]);
          summary.trades++;chapter.trades++;
        }else{
          expected.push([i,cmd,...r._Args]);
          if(cmd===1)summary.waits++;
          if(cmd===14){
            const grants=book.grants(q.id,phase==='begin'?'begin':'turnIn');
            const grant=grants.filter(o=>o.source==='EventScene'+stage+'/'+i);
            assert.equal(grant.length,1);
            assert.deepEqual([grant[0].item,grant[0].count],r._Args);
            summary.grants++;
          }
        }
      }
      const action=o=>actual.push([o.id,o.cmd,o.a,o.b]);
      for(const page of event.pages){
        page.before.forEach(action);
        assert(page.text&&!/[<>]/.test(page.text));
        actual.push([page.id,page.gesture!==undefined?6:page.choice?.kind==='yesNo'?19:2,...page.args]);
        if(page.choice?.kind==='trade')actual.push([page.id+1,7,page.choice.item,page.choice.count]);
      }
      event.after.forEach(action);
      assert.deepEqual(actual,expected,'Order '+stage+'/'+q.id+'/'+phase);
    }
  }
  if(stage===2){
    const flags=new Set(),phases=new Map(),bag=new Inventory();
    requireItem(29);
    for(const id of [50,47,154,61,60,76]){
      const q=book.get(id);
      phases.set(id,'active');
      for(let i=0;i<48;i++){
        const task=fieldTasks(q,flags)[0];
        if(!task)break;
        const key=taskKey(task);
        if(task.kind==='find')verifySite(task.target);
        if(task.kind==='treat'){
          const item=task.item===1079?481:task.item;
          assert(!applyFieldTask(q,key,flags,phases,()=>true,bag));
          requireItem(item);
          bag.add(item,1);
          summary.doses++;
        }
        assert(applyFieldTask(q,key,flags,phases,()=>true,bag));
        assert(!applyFieldTask(q,key,flags,phases,()=>true,bag));
      }
      if(id!==50)assert.equal(curedCount(phases,flags),q.completeArgs[0]);
      phases.set(id,'completed');
    }
    summary.cures=curedCount(phases,flags);
  }
  chapter.renewable=chapter.renewable.size;
  chapter.sites=[...new Set(chapter.sites)];
  chapters.push(chapter);
}
assert.equal(summary.quests,146);assert.equal(summary.entries,402);
assert.equal(summary.lines,3228);assert.equal(summary.questions,77);assert.equal(summary.trades,15);
assert.equal(summary.rotations,56);assert.equal(summary.rescues,12);assert.equal(summary.cures,9);
console.log(JSON.stringify({summary,chapters,operators},null,2));
