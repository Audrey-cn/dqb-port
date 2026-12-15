// Independent desktop profile. Seed only quest #11 and a repaired town.
// Simulate the trip out by placing the observer at the actual rescue site
// after checking that it cannot be reached via either fast travel UI.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {closeEdge} from './close-edge.mjs';
import {blockDevReload} from './plant-banner.mjs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:5196/';
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25-goals';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=metal','--no-first-run'],
  executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'});
const page=await browser.newPage({viewport:{width:1440,height:810}});
await blockDevReload(page,base);
page.setDefaultTimeout(12000);
const report={base,version:browser.version(),errors:[],steps:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('/favicon.ico'))report.errors.push(r.url());});
const shot=name=>page.screenshot({path:join(out,name+'.png')});
const wait=(f,arg,timeout=16000)=>page.waitForFunction(f,arg,{timeout});
const key=k=>page.keyboard.press(k);
const map=page.locator('.field-map[open]');
const site=id=>map.locator('nav button[data-site="'+id+'"]');
const button=name=>map.getByRole('button',{name,exact:true});
const row=page.locator('.quest-row[data-quest="11"]');
const town='stage01_01_town',rescue='stage01_01_refugees02';
async function ready(){
  await wait(()=>window.dqbPlay&&!dqbPlay.menuOpen&&dqbPlayer.grounded,undefined,60000);
  await page.locator('#loading').waitFor({state:'hidden',timeout:60000});
}
async function state(label){
  const v=await page.evaluate(label=>{
    const p=dqbPlay,f=p.options.save.load(p.options.worldId)?.journey?.field;
    return {label,world:p.options.worldId,level:p.options.levelName,coords:dqbPlayer.position.toArray(),
      visited:[...p.discovered],marker:p.waypoint?.id??null,savedMarker:f?.target??null,
      quest:p.questPhases.get(11),rescued:p.claimed.has('rescued:10003'),found:p.claimed.has('found:10003'),
      prompt:p.promptText,travelling:p.travelling};
  },label);
  console.log(JSON.stringify(v));report.steps.push(v);
  return v;
}
async function focus(id){
  await key('m');
  await map.waitFor();
  await site(id).click();
  const details=await map.locator('aside>p').innerText();
  return {details,heading:await map.locator('aside h3').innerText(),goals:await map.locator('nav').innerText()};
}
try{
  await page.goto(new URL('?chapter=1&level='+town+'&qa=1&field=1&seed=12345&video=off&lang=zh',base).href);
  await ready();
  await page.evaluate(()=>{
    const p=dqbPlay;
    p.questPhases.set(1,'completed');
    p.questPhases.set(11,'active');
    p.refreshQuests();
  });
  const initial=await state('town');
  assert.equal(initial.world,'real:field:v1:1');
  assert.equal(initial.level,town);assert.equal(initial.quest,'active');
  assert.ok(initial.visited.includes(38)&&!initial.visited.includes(12));
  report.outbound=await focus(12);
  assert.match(report.outbound.details,/未到达/);
  assert.equal(await button('快速旅行').count(),0);
  await shot('01-undiscovered');
  await button('标记目的地').click();
  await wait(()=>!dqbPlay.menuOpen&&dqbPlay.waypoint?.id===12);
  const marked=await state('marked');
  assert.equal(marked.savedMarker,12);
  assert.deepEqual(marked.coords,initial.coords);
  await page.reload();await ready();
  const restored=await state('restored');
  assert.equal(restored.marker,12);
  assert.equal(restored.level,town);
  await shot('02-restored-marker');
  await key('m');await map.waitFor();
  assert.equal(await map.locator('aside h3').innerText(),report.outbound.heading);
  assert.equal(await button('快速旅行').count(),0);
  await button('清除标记').click();
  await wait(()=>!dqbPlay.menuOpen&&!dqbPlay.waypoint);
  assert.equal((await state('removed')).savedMarker,null);
  await key('t');
  const target=page.locator('dialog.journey [data-key="'+rescue+'"]');
  assert.match(await target.innerText(),/标记路线/);
  await target.click();
  await wait(()=>!dqbPlay.menuOpen&&dqbPlay.waypoint?.id===12);
  const limited=await state('T-mark-only');
  assert.equal(limited.travelling,false);
  assert.equal(limited.level,town);
  assert.deepEqual(limited.coords,initial.coords);
  const marker=await page.evaluate(()=>{
    const g=dqbPlay,map=g.options.chapterMap,site=map.sites.find(o=>o.id===12);
    const m=site.markers.find(m=>m.kind==='npc'&&m.id===26);
    const at=site.toWorld(3.5,4,4.5);
    dqbManager.warmup(at.x,at.z,96);
    dqbPlayer.teleport(at.x,at.y,at.z);
    return {level:site.level,marker:m,at};
  });
  report.destination=marker;
  assert.equal(marker.level,rescue);
  await wait(l=>dqbPlay.options.levelName===l&&!dqbPlay.waypoint&&dqbPlayer.grounded,rescue);
  const arrived=await state('arrived');
  assert.ok(arrived.visited.includes(12));
  await key('j');
  await row.getByRole('button',{name:'营救罗隆多'}).click();
  await key('Escape');await wait(()=>!dqbPlay.menuOpen);
  const found=await state('found');
  assert.ok(found.found&&!found.rescued);
  report.home=await focus(38);
  assert.match(report.home.details,/已到达/);
  assert.equal(await site(12).count(),0);
  await shot('03-return-home');
  const url=page.url();
  await button('快速旅行').click();
  await wait(l=>!dqbPlay.travelling&&dqbPlay.options.levelName===l,town,30000);
  assert.equal(page.url(),url);
  await key('j');
  await row.getByRole('button',{name:'带罗隆多回镇'}).click();
  await shot('04-escort');
  const home=await state('escorted');
  assert.ok(home.rescued);
  assert.equal(home.quest,'ready');
  assert.deepEqual(report.errors,[]);
  report.ok=true;
}catch(e){
  console.error(e);report.failure=String(e);
  await shot('failure').catch(()=>{});
}finally{
  writeFileSync(join(out,'goals.json'),JSON.stringify(report,null,2));
  await closeEdge(browser,report.ok);
}
process.exit(report.ok?0:1);
