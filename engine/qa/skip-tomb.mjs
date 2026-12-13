// Hold back an actual multi-cell prop and skip the opening before its first
// line. The tomb may only become playable after all models have arrived.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-tomb';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const report={base,browser:browser.version(),errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{
  if (r.status()>=400 && !r.url().endsWith('favicon.ico')) report.errors.push(r.url());
  if (/\/assets\/index-.*\.js$/.test(r.url())) report.bundle=r.url().split('/').at(-1);
});
let release;
const held=new Promise(resolve=>{release=resolve;});
await page.route('**/bgp/221.glb.gz',async route=>{await held;await route.continue();});
const state=()=>page.evaluate(()=>({film:dqbPlay.inFilm,tutorial:dqbPlay.tutorial,
  props:dqbPlay.bgpSummary,ready:dqbPlay.lightsReady,mode:dqbPlayer.mode,
  current:dqbPlay.scenePlayer?.script.id,depth:dqbPlay.sceneStack.length,
  pending:!!dqbPlay.warmingTomb,text:document.querySelector('.dialogue-text')?.textContent}));
page.setDefaultTimeout(15000);
try{
  await page.goto(base+'?chapter=1&lang=zh&qa=1&video=off',{waitUntil:'domcontentloaded'});
  await page.locator('#loading').waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.dqbPlay?.inFilm);
  report.initial=await state();
  assert.equal(report.initial.ready,false);
  const request=page.waitForRequest('**/bgp/221.glb.gz');
  await page.keyboard.press('Escape');
  await request;
  await page.waitForTimeout(360);
  report.waiting=await state();
  assert(report.waiting.film && !report.waiting.ready && report.waiting.tutorial===14011);
  release();
  await page.waitForFunction(()=>dqbPlay.lightsReady);
  await page.waitForTimeout(200);
  report.awake=await state();
  if (report.awake.film) await page.keyboard.press('Escape');
  await page.waitForFunction(()=>dqbPlay.tutorial===14051 && !dqbPlay.inFilm);
  report.ready=await state();
  const {records,instances,missing}=report.ready.props;
  assert(records>0 && records===instances && missing===0 && report.ready.mode==='walk');
  assert.deepEqual(report.errors,[]);
  await page.screenshot({path:out+'/after-skip.png'});
  report.ok=true;
} finally {
  release();
  console.log(report);
  writeFileSync(out+'/skip-tomb.json',JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
