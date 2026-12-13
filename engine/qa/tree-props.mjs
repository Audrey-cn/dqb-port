// Run with a Vite dev server. Use an isolated page, no game startup or saves.
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:5192/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-w22-tree';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  headless:true,executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args:['--use-angle=metal','--no-first-run'],
});
try {
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('favicon.ico')) errors.push(r.url()+' '+r.status());});
  await page.route('**/__tree-lab__',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body>'}));
  await page.goto(new URL('__tree-lab__',base).href);
  const {images,...result}=await page.evaluate(async force=>(await import('/qa/tree-lab.js')).run(force),process.argv.includes('--webgl'));
  for (const [name,data] of Object.entries(images)) writeFileSync(join(out,name+'.png'),Buffer.from(data,'base64'));
  writeFileSync(join(out,'report.json'),JSON.stringify({base,browser:browser.version(),errors,...result},null,2));
  console.log(result.backend,result.parts.length,'models',result.passes.length,'removals',result.batched.length,'batched',out);
  assert.deepEqual(errors,[]);
  assert.equal(result.parts.length,25);
  assert.ok(result.batched.length>0);
  // Every deleted quadrant must be empty. Surviving props must keep
  // the same projected area (individual triangle shading can vary).
  assert.deepEqual(result.passes.filter(p=>p.residue||p.lost||p.initial<10),[]);
  assert.equal(result.pendingRemoved,true,'removed props must not reappear on async resolution');
  assert.equal(result.lights.length,15);
  assert.deepEqual(result.lights.filter(p=>p.leaked||(p.off>0)!==p.switchable||(p.animation>0)!==(p.flames===1)),[]);
  for (const {id,states} of result.switches) {
    assert.deepEqual(states.map(p=>p.off),[0,1,1,0]);
    const travel=id===171?54*.3/128:.7;
    assert.deepEqual(states.map(p=>p.travel),[0,travel,0,travel]);
  }
} finally { await browser.close(); }
