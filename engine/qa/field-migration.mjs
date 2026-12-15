// Two independent old worlds in an isolated Edge context. Seed local
// edits/inventory using live PlaySession, then persist with the B hotkey.
// The continuous world must be produced by normal boot, never by this test.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:5196/';
const rotated=process.argv.includes('--rotated');
const out=process.env.DQB_QA_OUT??('/tmp/dqb-w25-migration'+(rotated?'-rotated':''));
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=metal','--no-first-run'],
  executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'});
const page=await browser.newPage({viewport:{width:1366,height:768}});
await blockDevReload(page,base);
const report={base,version:browser.version(),errors:[],old:[],checks:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('/favicon.ico'))report.errors.push(r.url());});
const shot=name=>page.screenshot({path:join(out,name+'.png')});
const wait=(predicate,arg)=>page.waitForFunction(predicate,arg,{timeout:60000});
const key=k=>page.keyboard.press(k);
const field='real:field:v1:1';
const levels=['stage01_01_refugees02',rotated?'stage01_03_refugees02':'stage01_01_town'];
const seed=12345;
async function open(params){
  await page.goto(new URL('?chapter=1&qa=1&lang=zh&video=off&'+params,base).href);
  await wait(()=>window.dqbPlay?.options);
  await page.locator('#loading').waitFor({state:'hidden',timeout:60000});
  await wait(()=>!dqbPlay.menuOpen&&!dqbPlay.inFilm);
  await page.waitForTimeout(400);
}
async function save(){
  const last=await page.evaluate(()=>dqbPlay.options.save.load(dqbPlay.options.worldId)?.savedAt??0);
  await key('b');
  await wait(t=>dqbPlay.options.save.load(dqbPlay.options.worldId)?.savedAt>t,last);
}
async function oldWorld(level,i){
  await open('standalone=1&level='+level);
  const fixture=await page.evaluate(i=>{
    const p=dqbPlay,{player,store,worldId,journal,manager}=p.options;
    if(p.options.levelName==='stage01_01_town')player.teleport(26.5,2,12.5);
    else if(!i)player.teleport(3.5,4,4.5);
    player.yaw=i?0.43:-0.65;player.pitch=-0.25;
    const bag=p.inventory;
    const stockBefore=bag.count(124);
    bag.add(124,i?5:3);
    if(i)bag.add(405,17);
    else p.questPhases.set(1,'completed');
    p.claimed.add('migration:'+i);
    const {x,y,z}=player.position;
    // Pick three grounded empty cells separate from this standing spot.
    const cells=[];
    for(let dx=-3;dx<=3;dx++)for(let dz=-3;dz<=3;dz++){
      if(Math.hypot(dx,dz)<1.8)continue;
      const u=Math.floor(x)+dx,w=Math.floor(z)+dz;
      if(u<0||w<0)continue;
      for(let v=Math.floor(y)+2;v>=1;v--){
        const ground=store.getBlock(u,v-1,w);
        if(!ground||ground===255||store.getBlock(u,v,w)||p.partAtCell.at(u,v,w))continue;
        if(!p.voxels.isLoaded(u,v,w))continue;
        cells.push([u,v,w]);
        break;
      }
    }
    if(cells.length<3)throw Error('Need three fixture cells at '+worldId);
    const [a,b,c]=cells;
    const edits=[[...a,2],[b[0],b[1]-1,b[2],0],[...c,255]];
    for(const [x,y,z,id] of edits){
      if(!store.setBlock(x,y,z,id))throw Error('Cannot write old fixture');
      journal.record(x,y,z,id);
      manager.invalidateBlock(x,y,z);
    }
    const part=[210,...c,i?2:1];
    p.placedPartTuples.push(part);
    p.registerPart(...part);
    void p.bgRenderer?.place(...part,true);
    const box=new bag.constructor();
    box.add(438,i?5:2);
    p.storage.set(c.join(','),box);
    if(i){
      const warehouse=new bag.constructor();
      warehouse.add(701,9);
      p.storage.set('town',warehouse);
    }
    p.afterInventoryChange();
    return {worldId,stockBefore,edits,part};
  },i);
  assert.equal(fixture.worldId,'real:1:'+level);
  assert.equal(fixture.stockBefore,i?3:0);
  await save();
  const snapshot=await page.evaluate(()=>{
    const p=dqbPlay,s=p.options.save.load(p.options.worldId);
    return {level:p.options.levelName,world:s.world,player:s.player,edits:s.edits,parts:s.parts,
      stock:p.inventory.count(124),quest:s.quests[1],storage:s.journey.storage,savedAt:s.savedAt};
  });
  assert.equal(snapshot.level,level);
  assert.equal(snapshot.stock,i?8:3);
  assert.equal(snapshot.quest,'completed');
  assert.deepEqual(snapshot.parts,[fixture.part]);
  for(const e of fixture.edits)assert.ok(snapshot.edits.some(r=>r.every((v,k)=>v===e[k])));
  assert.equal(snapshot.storage[fixture.part.slice(1,4).join(',')][0].count,i?5:2);
  report.old.push(snapshot);
  await shot('old-'+i);
  console.log('legacy',level,snapshot.stock,snapshot.player);
}
const snapshot=()=>page.evaluate(old=>{
  const p=dqbPlay,{chapterMap:map,player,worldId,journal,store,save,saved}=p.options;
  if(!map)throw Error('Expected a continuous map');
  const sites=old.map(o=>{
    const site=map.site(o.level);
    if(!site)throw Error('Missing site '+o.level);
    const cell=(x,y,z)=>{
      const pt=site.toWorld(x+.5,y,z+.5);
      return [Math.floor(pt.x),Math.floor(pt.y),Math.floor(pt.z)];
    };
    const loc=o.player;
    const edits=o.edits.map(([x,y,z,id])=>{
      const at=cell(x,y,z);
      return {at,id,journal:journal.get(...at),live:p.voxels.isLoaded(...at)?store.getBlock(...at):null};
    });
    const [part,x,y,z,dir]=o.parts[0],at=cell(x,y,z),key=at.join(',');
    const oldShape=save.load(o.world);
    return {level:site.level,turn:site.turn,spawn:site.spawn,edits,
      expectedPlayer:{...site.toWorld(loc.x,loc.y,loc.z),yaw:loc.yaw-site.turn*Math.PI/2,pitch:loc.pitch},
      expectedPart:[part,...at,(dir-site.turn)&3],box:p.storage.get(key)?.count(438)??0,
      oldIntact:JSON.stringify(oldShape.edits)===JSON.stringify(o.edits)&&JSON.stringify(oldShape.parts)===JSON.stringify(o.parts)
        &&JSON.stringify(oldShape.journey.storage)===JSON.stringify(o.storage)&&oldShape.quests[1]==='completed'};
  });
  return {worldId,seed:map.seed,sites,level:p.options.levelName,quest:p.questPhases.get(1),
    stock:[p.inventory.count(124),p.inventory.count(405)],warehouse:p.storage.get('town')?.count(701)??0,
    flags:[...p.claimed].filter(x=>x.startsWith('migration:')).sort(),visited:saved.journey.field.visited,
    parts:p.placedPartTuples,loaded:saved.player,live:{...player.position,yaw:player.yaw,pitch:player.pitch}};
},report.old);
function check(s){
  report.checks.push(s);
  console.log('field',s.worldId,s.seed,s.level,s.stock,s.live,s.sites.map(t=>[t.level,t.turn,t.box]),s.warehouse);
  assert.equal(s.worldId,field);
  assert.equal(s.seed,seed);
  assert.equal(s.level,levels[1]);
  if(rotated)assert.equal(s.sites[1].turn,3);
  assert.deepEqual(s.stock,[8,17]);
  assert.deepEqual(s.flags,['migration:0','migration:1']);
  assert.equal(s.quest,'completed');
  assert.equal(s.parts.length,2);
  const expected=s.sites[1].expectedPlayer;
  for(const k of Object.keys(expected))for(const a of [s.loaded,s.live]){
    const d=a[k]-expected[k];
    assert.ok(Math.abs(k==='yaw'?Math.atan2(Math.sin(d),Math.cos(d)):d)<.002,'player '+k+' '+a[k]+' vs '+expected[k]);
  }
  for(const site of s.sites){
    assert.ok(s.visited.includes(site.level));
    assert.ok(site.oldIntact,'legacy world overwritten '+site.level);
    assert.ok(s.parts.some(p=>p.every((v,i)=>v===site.expectedPart[i])),'rotated furniture '+site.level);
    for(const e of site.edits){
      assert.equal(e.journal,e.id,'journal '+site.level);
      if(site.level===s.level)assert.equal(e.live,e.id,'loaded chunk '+site.level);
    }
  }
}
try{
  for(const [i,level] of levels.entries())await oldWorld(level,i);
  await open('field=1&seed='+seed);
  check(await snapshot());
  await shot('migrated');
  await save();
  // Reload with a conflicting request. Existing field wins. No duplicated
  // journal entries, inventory, or parts from a second legacy import.
  await open('field=1&seed=884');
  check(await snapshot());
  await shot('reloaded');
  const site=report.checks[1].sites[0];
  // This move is only for the remote chunk streaming check, after verifying
  // both the migrated and reloaded avatar position at the last old level.
  await page.evaluate(s=>dqbPlay.options.player.teleport(s.x,s.y,s.z),site.spawn);
  await wait(edits=>edits.every(({at})=>dqbPlay.voxels.isLoaded(...at)),site.edits);
  const remote=await snapshot();
  report.remote=remote.sites[0].edits;
  for(const e of report.remote)assert.equal(e.live,e.id,'streamed edit');
  await shot('first-area');
  for(const s of report.checks){
    assert.deepEqual(s.sites.map(t=>t.box),[2,5],'coordinate-keyed chest contents');
    assert.equal(s.warehouse,9,'warehouse');
  }
  assert.deepEqual(report.errors,[]);
  report.ok=true;
}catch(e){
  console.error(e);
  report.failure=String(e);
  await shot('failure').catch(()=>{});
}finally{
  writeFileSync(join(out,'migration.json'),JSON.stringify(report,null,2));
  await closeEdge(browser,report.ok);
}
process.exit(report.ok?0:1);
