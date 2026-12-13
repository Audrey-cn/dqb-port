import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
// EventScenePlayer.UpdateScene (0x446A50) advances by local row ID until
// a gap or command 0. Only project dialogue. Never execute an effect here.
const speech = new Set([2,6,19]);
const nonBranching = new Set([1,3,4,5,7,8,9,10,11,12,13,14,15,16,17,18,20,21,22,23,24,25,26,27,28,29,30,31,37]);
const phases = { begin:'_BeginScene', progress:'_ProgressScene', complete:'_CompleteScene' };
const buttons = {
  AnyLookUp:['向上看','look up'], AnyLookDown:['向下看','look down'], Item:['放置','place'],
  OpenMenu:['菜单','menu'], Attack:['攻击','attack'], OpenBlueprint:['查看设计图','blueprint'],
  OpenMap:['地图','map'],
};

// Japanese item tokens also occur in the localized original. Resolve only
// exact and unambiguous names, keeping unmatched proper nouns intact.
function itemNames(ja,localized,english) {
  const names=new Map();
  for(const [id,row] of ja) {
    const key=row._Name;
    const label=english ? row._Sgl : localized.get(id)?._Name;
    if(!key||!label)continue;
    names.set(key,names.has(key)&&names.get(key)!==label ? null : label);
  }
  return names;
}

function render(raw,locale,owner,items) {
  const zh=locale==='zh', en=locale==='en';
  const body=(raw??'')
    .replace(/<br\s*\/?>/gi,'\n')
    .replace(/<pname>/gi,zh?'创造师':en?'you':'ビルダー')
    .replace(/<button\(([^)]+)\)>/gi,(_,name)=>'【'+(buttons[name]?.[en?1:0]??name)+'】')
    .replace(/<morf\(([^,]*),([^)]*)\)>/gi,'$1')
    .replace(/<[^>]*>/g,'')
    .replace(/【([^】]+)】/g,(token,name)=>items?.get(name)?'【'+items.get(name)+'】':token)
    .replace(/[ \t]+/g,' ').replace(/\n{2,}/g,'\n').trim();
  return owner && body.startsWith(owner+'「') ? body.slice(owner.length+1) : body;
}

export function dialogueBlock(entry,tables,owner={},items={}) {
  const pages=[];
  for(let id=entry;id>0;id++){
    const row=tables.ja.get(id);
    if(!row?._Command)break;
    if(nonBranching.has(row._Command))continue;
    if(!speech.has(row._Command))break; // Unresolved control flow.
    const page={id};
    for(const locale of ['ja','en','zh']){
      const other=tables[locale].get(id);
      if(!other)continue;
      if(other._Command!==row._Command)throw Error('Dialogue command mismatch at '+locale+' '+id);
      const text=render(other._Text,locale,owner?.[locale],items[locale]);
      if(text)page[locale]=text;
    }
    if(page.ja||page.en||page.zh)pages.push(page);
    // TALK_YESNO invokes UIAgentYesNo. Never concatenate its conditional
    // continuation with the question. A later visit starts at its own entry.
    if(row._Command===19)break;
  }
  return pages;
}

// Keep scenePages as the W24 text-only preview. Encode a stage-local program
// alongside it, sharing the preview text and adding only the missing pages.
// Row id is start + offset even when an empty TALK is skipped (#5 / 11278).
function program(entry,tables,owner,items,pages,quest,phase) {
  const event={start:entry,ops:[]};
  const existing=new Set(pages.map(p=>p.id));
  const deliveries=[];
  for(let id=entry;tables.ja.get(id)?._Command;id++){
    const {_Command:op,_Args:[a,b],_Text:raw}=tables.ja.get(id);
    if(!speech.has(op)&&!nonBranching.has(op)&&op!==34)throw Error('Unsupported quest instruction '+id+'/'+op);
    event.ops.push(b?[op,a,b]:a?[op,a]:[op]);
    if(op===7)deliveries.push([a,b]);
    if(!speech.has(op))continue;
    if(!raw){
      if(op===19)throw Error('Question without text '+id);
      (event.empty??=[]).push(id);
      continue;
    }
    if(/<(?:off|nose|woman|man)>/i.test(raw))(event.off??=[]).push(id);
    if(existing.has(id))continue;
    const page={id};
    for(const locale of ['ja','en','zh']){
      const row=tables[locale].get(id);
      if(row?._Command!==op)throw Error('Quest command mismatch '+locale+' '+id);
      page[locale]=render(row._Text,locale,owner?.[locale],items[locale]);
      if(!page[locale])throw Error('Missing quest text '+locale+' '+id);
    }
    (event.extra??=[]).push(page);
  }
  if(phase==='complete'&&quest.type===4){
    if(deliveries.length!==1 || deliveries[0][0]!==quest.completeArgs[0] ||
       deliveries[0][1]!==quest.completeArgs[1])throw Error('TRADE mismatch in quest '+quest.id);
  }else if(deliveries.length)throw Error('Unexpected TRADE in quest '+quest.id);
  return event;
}

export async function addQuestPages(load,quests,sources,pipelineOut) {
  const [jaNames,zhNames]=await Promise.all(['ItemNameAsset','ItemNameAssetCH'].map(load));
  const items={zh:itemNames(jaNames,zhNames,false),en:itemNames(jaNames,null,true)};
  const {plans,sites}=JSON.parse(await readFile(join(pipelineOut,'data/runtime/quest-blueprints.json'),'utf8')
    .catch(err=>{throw Error('Run .venv/bin/python -I engine/scripts/export-quest-blueprints.py first. '+err.message);}));
  const [actors,towns,illness,phasesById,names]=await Promise.all(
    ['DioramaActorAsset','TownNpcAsset','TownNpcSickAsset','TownNpcSickPhaseAsset','ActorNameAssetCH'].map(load));
  const name=id=>names.get(towns.get(id)?._ActorName)?._Sgl||towns.get(id)?._jlabel;
  const patients=[];
  for(const t of towns.values()){
    if(t._Stage!==2||!t._Sick)continue;
    const s=illness.get(t._Sick);
    const matches=[...actors.values()].filter(a=>a._jlabel===t._jlabel);
    if(matches.length!==1)throw Error('Ambiguous patient actor '+t._key);
    const actor=matches[0]._key;
    const treatment=[];
    for(let k=s._Phase;phasesById.has(k);k++){
      const p=phasesById.get(k);
      if(p._Item)treatment.push(p._Item);
    }
    patients.push({npc:t._key,name:name(t._key),actor,site:sites['2/'+actor]?.[0]??0,treatment});
  }
  for(const stage of [1,2,3,4]){
    const group=quests.filter(q=>q.stage===stage&&!q.placeholder);
    if(!group.length)continue;
    const key='EventScene'+stage+'Asset';
    const [ja,en,zh]=await Promise.all([key,key+'EN',key+'CH'].map(load));
    for(const q of group){
      const source=sources.get(q.id);
      q.scenePages={};
      q.events={};
      if(q.type===1){
        q.blueprint=plans[q.completeArgs[0]];
        if(!q.blueprint)throw Error('Missing blueprint '+q.id);
      }
      if(q.type===10||q.type===14){
        const i=q.markers.actors.findIndex(a=>a>1&&a!==33);
        const actor=q.markers.actors[i],site=q.markers.dioramas[i];
        if(!sites[stage+'/'+actor]?.includes(site))throw Error('Missing rescue actor '+q.id);
        q.rescue={actor,site,npc:q.completeArgs[0],name:name(q.completeArgs[0])};
      }
      if(q.type===12)q.patients=patients;
      for(const [phase,field] of Object.entries(phases)){
        const entry=source[field];
        if(!entry)continue;
        if(entry!==q.sceneIds[phase])throw Error('Invalid '+field+' for quest '+q.id);
        const pages=dialogueBlock(entry,{ja,en,zh},q.ownerName,items);
        if(pages.length)q.scenePages[phase]=pages;
        q.events[phase]=program(entry,{ja,en,zh},q.ownerName,items,pages,q,phase);
      }
    }
  }
}
