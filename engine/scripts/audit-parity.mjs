/**
 * Offline, read-only inventory and runtime parser audit. Run with Node 22.18+.
 * `node scripts/audit-parity.mjs --json` emits only JSON to stdout.
 * Counts are by primary key or by reference as labelled. They are not a
 * completion score. No level is modified or launched by this script.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const engine=join(dirname(fileURLToPath(import.meta.url)),'..');
const out=join(engine,'../pipeline/out'), assets=join(engine,'public/assets');
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const local=name=>read(join(assets,'real',name+'.json'));
const table=name=>local('tables/'+name);
const gop=name=>read(join(out,'data/gop',name+'Asset.json')).assetList;
const index=(rows,key='id')=>new Map(rows.map(row=>[row[key],row]));
const unique=items=>[...new Set(items)];
const diff=(all,subset)=>{const has=new Set(subset);return unique(all).filter(v=>!has.has(v));};
const groups=(rows,key)=>rows.reduce((acc,row)=>{const k=key(row);acc[k]=(acc[k]??0)+1;return acc;},{});
const use=(list,keys)=>list.filter(x=>keys.has(x)).length;
const forKeys=(keys,f)=>Object.fromEntries(keys.map(k=>[k,f(k)]));
const byId=rows=>rows.map(r=>r.id);
const byKey=rows=>rows.map(r=>r._key);
const totals=(values)=>({instances:values.length,ids:unique(values).length});

// Mirror Vite's local extension resolution, without launching the dev server.
registerHooks({resolve(name,context,next){
  if(name.startsWith('.')&&context.parentURL&&!name.endsWith('.ts')&&existsSync(new URL(name+'.ts',context.parentURL)))name+='.ts';
  return next(name,context);
}});
const game=name=>import('../src/game/'+name+'.ts');
const {parseWorldFile}=await import('../src/assets/world-format.ts');
const {createRealLevelSource}=await import('../src/world/real-level.ts');
const {parseBlockTable}=await import('../src/world/blocks.ts');
const {parseCutScenes}=await game('cutscene');
const {SceneTable}=await game('scene');
const {parseActorTable}=await game('actors');
const {parseDialogueTable}=await game('dialogue');
const {parseNpcBodyTable,resolveNpcModelChoice}=await game('npc-bodies');
const {parseMonsterTable}=await game('monsters');
const {defenceGroups}=await game('defence');
const {battleStats}=await game('boss');
const {parseQuestBook,questBoss}=await game('quests');
const {withChinese}=await game('chinese');

const manifest=local('manifest'),entries=index(manifest);
const report={};
const missing=[],wrongSize=[];
for(const e of manifest){
  const file=join(assets,e.path);
  if(!existsSync(file))missing.push(e.id);
  else if(e.bytes!==statSync(file).size)wrongSize.push(e.id);
}
const art=read(join(out,'art/manifest.json'));
const sourceTypes=readdirSync(join(out,'data/gop')).filter(n=>n.endsWith('Asset.json'));
report.inventory={gopBaseTables:sourceTypes.length,sourceArt:art.summary.by_kind,
  sourceCharacterGeometry:art.entries.filter(r=>r.kind==='character'&&r.meta.vertices>0).length,
  packaged:groups(manifest,r=>r.kind),duplicateIds:manifest.length-entries.size,missing,wrongSize};
const uiPath=entries.get('ui_layout').path;
const uiBytes=readFileSync(join(assets,uiPath));
const layout=JSON.parse((uiPath.endsWith('.gz')?gunzipSync(uiBytes):uiBytes).toString('utf8'));
const lab=read(join(engine,'../ui-lab/assets/ui.json'));
const sourceLayouts=read(join(out,'ui/manifest.json')).layouts.map(s=>s.slug);
report.ui={sourceLayouts,lab:Object.keys(lab.screens),uiPath,packaged:Object.keys(layout.screens),
  noTree:sourceLayouts.filter(k=>!layout.screens[k]?.root),
  missingSpriteFiles:Object.keys(layout.sprites).filter(k=>!existsSync(join(assets,'real/ui/sprites',k))),
  localOpeningInPublic:existsSync(join(engine,'public/opening.mp4'))};

const worldIndex=read(join(out,'world/_index.json')).levels;
const sourceNames=Object.keys(worldIndex);
const worlds=manifest.filter(e=>e.kind==='world');
const levels=new Set(worlds.map(e=>e.id.slice(6)));
const stages=table('stages_all').stages.filter(s=>s.id>=1&&s.id<=5);
const chapters=table('chapters').chapters;
const parts=local('bgp/index').parts;
const partIndex=index(parts,'key'),blocks=parseBlockTable(table('blocks')),chunkSize=table('config').chunkSize;
const needsGrounding=[];
const ids={npcs:[],monsters:[],bgParts:[]}, changed=[];
for(const entry of worlds){
  const name=entry.id.slice(6),buf=readFileSync(join(assets,entry.path));
  if(!worldIndex[name]||!buf.equals(readFileSync(join(out,'world',worldIndex[name].blocks))))changed.push(name);
  const world=parseWorldFile(Uint8Array.from(buf).buffer);
  if(world.format!=='real')throw Error('Unexpected world format '+name);
  const source=createRealLevelSource(world.diorama,name,chunkSize,partIndex,blocks);
  if(source.spawn.mode!=='walk')needsGrounding.push(name);
  for(const kind of Object.keys(ids))ids[kind].push(...byId(world.diorama[kind]));
}
const resident=unique(stages.flatMap(s=>s.levels));
const placements=table('dioramas').placements;
report.worlds={source:sourceNames.length,packaged:levels.size,differentFromSource:changed,
  excluded:diff(sourceNames,levels).length,stage1to5DistinctReferences:resident.length,
  rawWithoutWalkSpawn:needsGrounding.length,rawWithoutWalkLevels:needsGrounding,
  missingStageReferences:diff(resident,levels),additionalPackaged:diff(levels,resident),
  stages:stages.map(s=>({id:s.id,dioramas:s.dioramas.length,levels:s.levels.length,
    shipped:use(s.levels,levels),contents:s.dioramas.filter(r=>r.contents).length,
    hasStart:levels.has(chapters.find(c=>c.id===s.id)?.startLevel)})),
  islandPlacementRows:placements.length,islandPlacementFiles:unique(placements.map(p=>p.level)).length,
  dioramaContentsRows:forKeys(['Stage1','Stage2','Stage3','Stage4','FreeCraft'],k=>gop('DioramaContents'+k).length),
  markers:forKeys(Object.keys(ids),k=>totals(ids[k]))};

const models=manifest.filter(e=>e.kind==='model');
const clips=new Map(),noMesh=[],invalidGlbs=[];
for(const m of models){
  const path=join(assets,m.path);
  if(!existsSync(path))continue;
  const b=path.endsWith(".gz")?gunzipSync(readFileSync(path)):readFileSync(path);
  if(b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(8)!==b.length){invalidGlbs.push(m.id);continue;}
  const gltf=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
  if(!gltf.meshes?.length)noMesh.push(m.id);
  clips.set(m.id,(gltf.animations??[]).map(a=>a.name));
}
const bodies=parseNpcBodyTable(table('town_npc_bodies'));
const actors=parseActorTable(table('actors'));
const dialogue=parseDialogueTable(table('actor_dialogue'));
const choice=actorId=>{
  if((actorId>=1&&actorId<=20)||(actorId>=33&&actorId<=49))return 'marker-only';
  const model=resolveNpcModelChoice({actorId,bodies,actorsTableModelId:actors.get(actorId)?.glb,
    ownerKey:dialogue.get(actorId)?.ownerKey,isShipped:id=>clips.has(id)});
  return model?.source??'no-model';
};
report.models={byNamespace:groups(models,e=>e.id.split(':')[0]),noMesh,invalidGlbs,
  animationsInGlbs:[...clips.values()].reduce((n,c)=>n+c.length,0),
  missingPartIds:diff(ids.bgParts,parts.filter(p=>p.glb&&clips.has('bgp:'+p.key)).map(p=>p.key)),
  npcBodyByPlacement:groups(ids.npcs,choice),npcBodyById:groups(unique(ids.npcs),choice),
  npcDialogueById:groups(unique(ids.npcs),id=>dialogue.get(id)?.kind??'absent'),
  npcActors:actors.all().length,ownerBodies:bodies.owners().length,
  bodyPathsOverridden:table('actors').actors.filter(a=>a.bodyPathDeclared!==a.bodyPathUsed).length};

const qdata=table('quests_all'),qbook=parseQuestBook(withChinese(qdata,true));
const qs=qdata.quests.filter(q=>q.stage>=1&&q.stage<=4&&!q.placeholder);
const chapterData=table('chapter_scenes'),chapVM=new SceneTable(chapterData);
const cuts=table('cutscene_scenes'),cutVM=parseCutScenes(cuts);
const rawCuts=gop('CutScene').filter(c=>c._Command);
const scripts=cuts.scenes.map(s=>cutVM.script(s.entry)).filter(Boolean);
const steps=scripts.flatMap(s=>s.steps);
const commands=cuts.scenes.flatMap(s=>s.commands);
const sceneIds=new Set(byId(commands));
const eventNames=[1,2,3,4,'Free'];
const events=eventNames.map(n=>index(gop('EventScene'+n),'_key'));
const names=cuts.commandNames;
const eventsByChapter=[...chapterData.scenes,chapterData.freeCraft].filter(Boolean).map(s=>{
  const blocks=[...s.startScene.entries,...s.tutorial??[],s.endScene?.completeScene,s.endScene?.farewellScene].filter(Boolean);
  const rows=blocks.flatMap(b=>b.commands??b.lines??[]);
  const vm=[chapVM.start(s.chapter),chapVM.farewell(s.chapter),chapVM.complete(s.chapter),
    ...(s.tutorial??[]).map(b=>chapVM.tutorial(b.entry))].filter(Boolean);
  const source=[...events[s.stage-1].values()].filter(r=>r._Command);
  return {stage:s.stage,source:source.length,chapterSceneIds:unique(byId(rows)).length,blocks:blocks.length,
    vmScripts:vm.length,steps:groups(vm.flatMap(v=>v.steps),step=>step.kind)};
});
report.scenes={eventByChapter:eventsByChapter,cutSourceRows:rawCuts.length,
  cutPackaged:commands.length,cutUniqueIds:sceneIds.size,cutUnpacked:rawCuts.filter(c=>!sceneIds.has(c._key)).length,
  cutUnpackedIds:byKey(rawCuts.filter(c=>!sceneIds.has(c._key))),cutScripts:scripts.length,steps:groups(steps,s=>s.kind),
  noops:groups(steps.filter(s=>s.kind==='noop'),s=>names[s.command]??s.command),
  cameraSource:gop('CutSceneCamera').filter(c=>c._Command).length,
  cameraUniqueIds:unique(cuts.cameraBlocks.flatMap(b=>b.rows.map(r=>r.row))).length,
  referencedTimelines:cuts.timelines.length,timelineList:cuts.timelineList.length,
  cameraWorldsMissing:diff(cuts.cameraDioramas.map(r=>r.level),levels)};
const phases=[];
for(const q of qs)for(const [phase,entry] of Object.entries(q.sceneIds)){
  if(!entry)continue;
  const ev=events[q.stage-1],run=[];
  for(let i=entry;ev.get(i)?._Command;i++)run.push(ev.get(i));
  const speech=run.filter(r=>[2,6,19,64].includes(r._Command)&&r._Text);
  const parsed=qbook.get(q.id);
  const retained=q.scenePages?.[phase]??[];
  const last=retained.at(-1)?.id;
  phases.push({quest:q.id,stage:q.stage,phase,entry,commands:run.length,speech:speech.length,
    hasChoice:run.some(r=>r._Command===19),
    endsWithQuestion:last!==undefined&&ev.get(last)?._Command===19,
    beforeHeal:run.some(r=>r._Command===34),localized:retained.filter(r=>r.zh&&r.en&&r.ja).length,
    pages:parsed.scenePages?.[phase]?.length??(parsed.scenes[phase]?1:0)});
}
const sum=(rows,field)=>rows.reduce((n,r)=>n+r[field],0);
report.quests={source:gop('Quest').length,packaged:qdata.quests.length,story:qs.length,
  byStage:groups(qs,q=>q.stage),byType:groups(qs,q=>q.type),guide:Object.keys(table('guide').quests).length,
  manual:qs.filter(q=>q.manualStart).length,rewardNpc:qs.filter(q=>q.rewardTownNpc).length,
  phases:phases.length,commandsPerReference:sum(phases,'commands'),
  speechPerReference:sum(phases,'speech'),multiSpeech:phases.filter(x=>x.speech>1).length,
  choices:phases.filter(x=>x.hasChoice).length,questionsAtEnd:phases.filter(x=>x.endsWithQuestion).length,
  heals:phases.filter(x=>x.beforeHeal).length,parsedPages:sum(phases,'pages'),
  localizedPages:sum(phases,'localized'),q1:phases.filter(x=>x.quest===1)};
const data=table('monsters'),monsters=parseMonsterTable(data);
const waveIds=unique(qs.map(q=>q.startWave).filter(Boolean));
const waves=data.waves.map(w=>monsters.wave(w.id));
const allPhases=waves.flatMap(w=>w.phases);
const creatures=unique(allPhases.flatMap(p=>p.monsters.map(m=>m.id)));
const base=index(gop('Monster'),'_key');
const bossIds=unique(gop('BossContents').map(r=>r._BossMonster).filter(Boolean));
report.combat={monsterSource:base.size,parsed:monsters.count,
  missingMarkerIds:diff(ids.monsters,byId(data.monsters)),missingMonsterModelIds:byId(data.monsters.filter(m=>!clips.has(m.glb))),
  waveSource:gop('Wave').length,phaseSource:gop('WavePhase').length,storyReferences:waveIds.length,
  missingWaves:diff(waveIds,byId(waves)),waves:waves.length,phases:unique(byId(allPhases)).length,
  objectives:waves.reduce((n,w)=>n+defenceGroups(w).length,0),waveMonsters:creatures.length,
  waveHpDifferent:creatures.filter(id=>monsters.waveStats(id)?.hp!==base.get(id)?._HP).length,
  questBossIds:unique(qs.map(q=>questBoss(q.id)?.monster).filter(Boolean)),
  bosses:bossIds.map(id=>({id,sourceHp:base.get(id)?._HP,webHp:battleStats(id)?.hp??null,
    battleModelBound:clips.has(battleStats(id)?.glb),attackClip:battleStats(id)?.clips.attack??null})),
  sourceBossSchedulerRows:forKeys(sourceTypes.filter(s=>s.startsWith('Boss')&&s.includes('Scheduler')).map(n=>n.slice(0,-10)),n=>gop(n).length)};
const keys=(source,target)=>({source:source.length,packaged:target.length,missing:diff(source,target).length,extra:diff(target,source).length});
report.tables={items:keys(byKey(gop('Item')).filter(Boolean),byId(table('items').items)),
  recipesWithOutput:keys(byKey(gop('CraftRecipe').filter(r=>r._Item)),byId(table('recipes').recipes)),
  stations:keys(byKey(gop('CraftStation')).filter(Boolean),byId(table('stations').stations)),
  rooms:keys(byKey(gop('Room')).filter(Boolean),byId(table('rooms').rooms)),
  parts:keys(byKey(gop('BGParts')).filter(Boolean),parts.map(p=>p.key)),
  unavailableParts:diff(byKey(gop('BGParts')).filter(Boolean),parts.map(p=>p.key)),
  roomBonusRows:gop('Room').filter(r=>r._BonusTypes.some(Boolean)).length,
  sourceOnlyCounts:forKeys(['Blueprint','FishingArea','TownNpcTimeSchedule','TownNpcJob','StagePopTable','MonsterActTable',
    'MonsterGenerator','MonsterPopTable','Action','WeatherTable','PlayerCombo','StatusAliment','Treasure'],k=>gop(k).length)};
if(process.argv.includes('--json'))console.log(JSON.stringify(report,null,2));
else for(const [key,value] of Object.entries(report))console.log(key,JSON.stringify(value));
