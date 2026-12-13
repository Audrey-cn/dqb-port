// Run from engine after the Edge suites. Primed and accelerated scenarios
// are explicitly separate from a fresh journey. Never add them to its count.
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const base=process.argv[2];
if(!base)throw Error('Usage: node qa/verify-campaign.mjs <receipt-directory>');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const page=readFileSync('dist/index.html','utf8');
const bundle=page.match(/assets\/(index-[\w-]+\.js)/)?.[1];
assert.ok(bundle);
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const catalog='dist/assets/real/manifest.json';
assert.equal(digest(catalog),digest('public/assets/real/manifest.json'));
const entries=read(catalog);
const receipt=(file,ok=true)=>{
  const r=read(join(base,file+'.json'));
  assert.deepEqual(r.errors,[],file);
  if(ok)assert.equal(r.ok,true,file);
  if(r.bundle)assert.equal(r.bundle,bundle,file);
  return r;
};
const desktop=receipt('desktop/desktop-acceptance');
const gpu=receipt('chapter-fields/fields'),gl=receipt('webgl/fields');
const cold=receipt('cold-desktop/cold-desktop',false);
assert.ok(cold.fcp<4000 && cold.bootPlus1200.bytes<=6*1048576 && cold.bootPlus1200.requests<=120);
assert.equal(desktop.spawn.mode,'walk');
assert.deepEqual(gpu.rows.map(r=>r.fingerprint),gl.rows.map(r=>r.fingerprint));
assert.equal(gpu.rows.length,5);
assert.ok([...gpu.rows,...gl.rows].every(r=>r.reload&&r.level===r.start&&r.seed===12345));
const route=receipt('route/cave-route'),fix=receipt('route/repair-town');
assert.ok(route.town.ok && fix.cavePlayed && fix.onFoot);
assert.equal(route.scenes.length,16);
assert.equal(route.edits.length,7);
assert.deepEqual(fix.actions.map(r=>r.repaired),[1,2,3,4,5]);
assert.equal(fix.resumed.q1.phase,'completed');
assert.equal(fix.resumed.q2.phase,'available');
assert.deepEqual(fix.savedVoxels,[2,2,2,2,2]);
const progress=execFileSync(process.execPath,['scripts/audit-progression.mjs'],{encoding:'utf8'});
const audit=JSON.parse(execFileSync(process.execPath,['scripts/audit-quest-events.mjs'],{encoding:'utf8'}));
const coverage=[...progress.matchAll(/^Ch\.(\d+) → q(\d+)\s+(\d+)\/(\d+) quests.*?, (\d+) crafts,.*?, (\d+) waves, (\d+) plan cells, (\d+) doses/gm)]
  .map(m=>{const [,chapter,last,passed,total,crafts,waves,planCells,doses]=m.map(Number);
    assert.equal(passed,total);return {chapter,last,passed,total,crafts,waves,planCells,doses};});
assert.equal(coverage.length,4);
const sum=key=>coverage.reduce((n,x)=>n+x[key],0);
assert.equal(sum('total'),audit.summary.quests);
assert.equal(sum('planCells'),audit.summary.anchors);
assert.equal(sum('doses'),audit.summary.doses);
const campaign=receipt('chapter-events/campaign');
assert.deepEqual(campaign.chapters.map(c=>c.chapter),[1,2,3,4,5]);
assert.ok(campaign.events.some(e=>e.credits));
assert.equal(campaign.worlds.length,4);
assert.ok(campaign.worlds.every(c=>c.terminal==='completed'));
const warp=receipt('rainbow/rainbow');
assert.deepEqual(warp.rows.map(r=>r.site),[599,599,606,606,600,606,606]);
assert.ok(warp.rows.every(r=>r.count===1));
const fights=(suite,count,fast)=>{
 const run=receipt(suite+'/encounters',false);
 assert.ok(run.primed&&run.field);
 assert.equal(run.fast,fast);
 assert.equal(new Set(run.receipts.map(r=>r.quest)).size,count);
 assert.ok(run.receipts.every(r=>r.last?.phase==='ready'));
 return run.receipts;
};
const bosses=fights('bosses',4,false),waves=fights('waves',sum('waves'),true);
const zombie=receipt('zombie/zombie');
assert.equal(zombie.final.kills,3);
const q=receipt('quest-events/qa',false);
assert.ok(!q.failure);
const actions=receipt('field-actions/actions'),water=receipt('field-water/water');
assert.ok(actions.tilled.reload);
const old=receipt('field-migration/migration'),goals=receipt('field-goals/goals');
assert.ok(old.checks.every(r=>r.sites.every(s=>s.oldIntact)));
assert.equal(goals.steps.at(-1).quest,'ready');
const report={
 scope:'Local desktop Web integration. A complete unassisted playthrough has not been observed.',
 build:{bundle,sha256:digest('dist/assets/'+bundle),manifestSha256:digest(catalog),entries:entries.length,
   bytes:entries.reduce((n,r)=>n+r.bytes,0),browser:gpu.browser,backend:desktop.backend},
 cold:{fcpMs:cold.fcp,bootPlus1200:cold.bootPlus1200,firstLine:cold.firstLine},
 normal:{newGame:desktop.spawn.mode,randomSeed:desktop.seed,checkpoint:desktop.checkpoint,separateSave:desktop.separateSave},
 chapterStarts:{seed:12345,webglRequestedAndMatched:true,rows:gpu.rows.map(({chapter,level,sites,markers,fingerprint,reload})=>
   ({chapter,level,sites,markers,fingerprint,reload}))},
 continuous:{qaAim:true,filmSkip:true,trainingSkipped:false,positionOrProgressInjected:false,
   scenes:route.scenes,excavated:route.edits.filter(e=>e.button==='left').length,
   distanceToFlag:route.town.distance,frameSample:route.town.walkPerf,arrivalPages:route.town.meetings.length,
   offerPages:fix.offer.length,soil:[fix.initial.soil,fix.accepted.soil,fix.resumed.soil],
   wallProgress:fix.actions.map(a=>a.repaired),savedCells:fix.savedVoxels,
   deliveredOnThisRoute:[fix.resumed.q1.id],next:fix.resumed.q2},
 simulation:{assumes:'Reachable sites, synthetic rooms, successful builds, rescues, surveys and combat.',coverage},
 eventAudit:audit.summary,
 controlled:{description:'Separate fixtures use prerequisite, gear, stock, or position presets. Terminal quests are primed.',
   scenes:campaign.events.map(e=>({id:e.id,label:e.label})),unlockedRecipes:campaign.chapters.map(c=>c.recipes),
   freeBuild:campaign.chapters.at(-1).level,warp:warp.rows.map(({label,site,count})=>({label,site,count})),arrivalLines:warp.pages,
   bosses:bosses.map(({quest,ids,seconds,gear})=>({quest,ids,seconds,gear})),acceleratedWaves:waves.map(r=>r.quest),
   hospital:zombie.final,questExamples:q.screens,trade:[q.refuse,q.back,q.deliver],
   activities:actions.steps.map(r=>r.tag),tillage:actions.tilled,fishing:water.catches,
   migration:old.checks.map(({seed,stock,warehouse,sites})=>({seed,stock,warehouse,originalsIntact:sites.every(s=>s.oldIntact)})),
   rescue:goals.steps.map(({label,marker,quest})=>({label,marker,quest}))},
};
console.log(JSON.stringify(report,null,2));

// Optional per-quest ledger. Receipts prove exactly the actions in the
// evidence column, not a successful quest played from its prerequisites.
if(process.argv[3]){
  const {writeFileSync}=await import('node:fs');
  const titles=read('public/assets/real/tables/guide.json').quests;
  const quests=read('public/assets/real/tables/quests_all.json').quests
    .filter(r=>r.stage>=1&&r.stage<=4&&!r.placeholder).sort((a,b)=>a.stage-b.stage||a.id-b.id);
  assert.equal(quests.length,sum('total'));
  const kinds=['事件','设计图','最终首领','组合委托','交付','收集','防卫','房间','首领','地标','救援','城镇等级','治疗','制作','入住病房'];
  const rows=[['章节','委托编号','委托名称','路线','委托类型','委托人','直接前置编号','原表地标编号','脚本入口数','依赖和材料推演','同档新游戏实走','独立场景或预置条件下的实测','攻略提示']];
  for(const r of quests){
    const id=r.id,extra=[];
    const guide=titles[id];
    assert.ok(guide?.length,'missing guide '+id);
    if(waves.some(w=>w.quest===id))extra.push('预置装备和进度，防守加速至可交付');
    if(bosses.some(w=>w.quest===id))extra.push('预置装备和进度，按键击败首领');
    if(campaign.chapters.some(c=>c.terminal===id))extra.push('预置终局条件，交付并进入下一章');
    if(id===77&&zombie.final.phase==='completed')extra.push('预置前置与装备，病房三战、阵亡重试、读档与结算');
    if(id===125)extra.push('预置道具，验证彩虹之露往返');
    if(id===11)extra.push('预置站位，定位、营救与回镇安置');
    if(id===6&&q.deliver[0]==='completed')extra.push('拒绝、返回、交付扣料与读档');
    if(id===10&&q.workshop[0]==='ready')extra.push('预置材料，设计图施工至可交付');
    if(id===47&&q.medical[0]==='ready')extra.push('预置病房及药品，治疗至可交付');
    if(id===26&&q.me.some(m=>m.started))extra.push('音乐提示实际启动');
    if(id===112&&q.declinedAfterHeal[1]===10000)extra.push('对白中恢复饱食度后拒绝');
    if(id===169&&q.q169[0]==='active')extra.push('拒绝、接取与发放钥匙');
    rows.push([r.stage,id,r.name.zh,guide[0].slice(0,2),id===77?'病房事件':kinds[r.type],r.ownerName?.zh??'',
      r.prerequisites.filter(Boolean).join('、'),r.markers?.dioramas?.filter(Boolean).join('、')??'',Object.keys(r.events??{}).length,
      '通过（含模拟条件）',id===1?'交付并重载确认':id===2?'仅见开放':'未验证',extra.join('。')||'未单独验收',guide.slice(1).join(' ')]);
  }
  const escape=v=>'"'+String(v).replaceAll('"','""')+'"';
  writeFileSync(process.argv[3],'\uFEFF'+rows.map(row=>row.map(escape).join(',')).join('\r\n')+'\r\n');
}
