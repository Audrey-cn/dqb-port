// Real Edge, isolated QA storage. Position and seed equipment through the
// QA hooks. The ray, inputs, mining, placement, crafting and saves are live.
import {listenForInteractions} from './interaction-sounds.mjs';
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-access';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1366,height:768}});
await listenForInteractions(page);
page.setDefaultTimeout(6000);
const base=process.env.DQB_BASE??'http://127.0.0.1:4188/';
const report={base,browser:browser.version(),checks:[],errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{
  if (r.status()>=400 && !r.url().endsWith('favicon.ico')) report.errors.push(r.url());
  if (/\/assets\/index-.*\.js$/.test(r.url())) report.bundle=r.url().split('/').at(-1);
});
const ready=async()=>{
  await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
  await page.waitForFunction(()=>window.dqbPlay && !dqbPlay.menuOpen && !dqbPlay.inFilm && dqbManager.meshedChunks);
  report.backend=await page.evaluate(()=>dqbRenderer.backend.isWebGPUBackend?'WebGPU':'WebGL2');
};
const level=async(chapter,name)=>{
  const url=new URL('?chapter='+chapter+'&level='+name+'&qa=1&lang=zh'+(process.env.DQB_WEBGL?'&webgl=1':''),base);
  await page.goto(url.href); await ready();
};
const shot=name=>page.screenshot({path:join(out,name+'.png')});
const door=()=>page.evaluate(()=>{
  const g=dqbPlay,s=dqbStore, key='8,2,9', d=g.doors.get(key), leaves=[];
  g.bgRenderer.at.get(key).traverse(n=>{if(n.isMesh)leaves.push(n.rotation.y)});
  return {open:d.open,angle:d.angle,leaves,position:dqbPlayer.position.toArray(),
    cells:[8,9].map(z=>s.isSolidAt(8,2,z,g.options.blockTable)),raw:s.getBlock(8,2,9)};
});
const test=async(name)=>{
  const row=await door();
  console.log(name,row);
  report.checks.push({name,...row});
  await shot(name);
  assert.equal(row.raw,255);
  assert.deepEqual(row.cells,[!row.open,!row.open]);
  return row;
};
try{
  await level(1,'stage01_01_town');
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(6.5,2,9.25);p.yaw=-Math.PI/2;p.pitch=0;
  });
  await page.waitForFunction(()=>dqbPlay.promptText.includes('开门'));
  assert.equal((await test('01-closed')).open,false);
  await page.keyboard.press('e');
  await page.waitForFunction(()=>dqbPlay.doors.get('8,2,9').angle>1.39);
  const first=await test('02-open');
  assert.equal(first.open,true);
  assert(Math.abs(first.leaves[0])>1.38);
  await page.evaluate(()=>dqbPlayer.teleport(5.5,2,9.25));
  await page.waitForFunction(()=>dqbPlay.doors.get('8,2,9').angle===0);
  assert.equal((await test('03-return')).open,false);
  await page.keyboard.down('w');
  await page.waitForFunction(()=>dqbPlayer.position.x>9.3);
  await page.keyboard.up('w');
  assert.equal((await test('04-through')).open,true);
  await level(2,'stage02_02_ladder01');
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(4.5,1,7.5);p.yaw=0;p.pitch=0;
  });
  await page.keyboard.down('w');
  await page.waitForFunction(()=>dqbPlayer.ladderActive && dqbPlayer.position.y>2.2);
  await page.waitForTimeout(60);
  const climb=()=>page.evaluate(()=>({active:dqbPlayer.ladderActive,pos:dqbPlayer.position.toArray(),
    vertical:dqbPlayer.velocity.y,clip:dqbChase.clip}));
  const up=await climb();await page.keyboard.up('w');
  await page.waitForTimeout(160);
  const hold=await climb();
  await shot('05-ladder');
  await page.keyboard.down('s');
  await page.waitForFunction(()=>dqbPlayer.ladderActive && dqbPlayer.velocity.y<0);
  await page.waitForTimeout(60);
  const down=await climb();await page.keyboard.up('s');
  await page.keyboard.down('w');await page.waitForFunction(()=>!dqbPlayer.ladderActive && dqbPlayer.grounded && dqbPlayer.position.y>=4);
  await page.keyboard.up('w');const top=await climb();
  await shot('06-wall');
  console.log({up,hold,down,top});
  report.checks.push({name:'ladder',up,hold,down,top});
  assert.deepEqual([up.vertical,hold.vertical,down.vertical],[2.4,0,-2.4]);
  assert.deepEqual([up.clip,hold.clip,down.clip],['cbnm_ladder_up','cbnm_ladder_id','cbnm_ladder_down']);
  await level(1,'stage01_03_refugees02');
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(22.5,1,18.5);p.yaw=-Math.PI/2;p.pitch=-.36;
  });
  const state=async name=>{
    await page.waitForTimeout(120);
    const entry=await page.evaluate(()=>{
      const g=dqbPlay;
      return {locked:g.locks.has('24,1,18'),open:g.doors.get('25,1,18').open,
        key:g.inventory.count(35),other:g.inventory.count(36),pos:dqbPlayer.position.toArray(),prompt:g.promptText};
    });
    report.checks.push({name,...entry});
    console.log(name,entry);
    return entry;
  };
  await page.waitForFunction(()=>dqbPlay.promptText.includes('开锁'));
  await page.evaluate(()=>window.interactionSounds.length=0);
  await page.keyboard.press('e');
  const closed=await state('no key');
  assert(closed.locked && !closed.open && !closed.key);
  await page.evaluate(()=>dqbPlay.qaGiveItem(36));
  await page.keyboard.press('e');
  const wrong=await state('wrong key');
  assert(wrong.locked && wrong.other===1);
  await shot('07-locked');
  await page.keyboard.down('w');
  await page.waitForTimeout(720);
  await page.keyboard.up('w');
  const blocked=await state('blocked');
  assert.deepEqual(await page.evaluate(()=>interactionSounds),[]);
  assert(blocked.locked && !blocked.open && blocked.pos[0]<25);
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(22.5,1,18.5);p.yaw=-Math.PI/2;p.pitch=-.36;
    dqbPlay.qaGiveItem(35,2);
  });
  await page.waitForFunction(()=>dqbPlay.promptText.includes('开锁'));
  await page.keyboard.press('e');
  await page.waitForFunction(()=>!dqbPlay.locks.has('24,1,18'));
  const good=await state('key used once');
  await page.waitForFunction(()=>interactionSounds.some(e=>e.cue==='se_lock'));
  report.unlockSounds=await page.evaluate(()=>interactionSounds);
  assert.deepEqual(report.unlockSounds.map(e=>e.cue),['se_kettei','se_lock']);
  assert(!good.locked && good.key===1 && good.other===1);
  assert(await page.evaluate(()=>dqbPlay.saveNow('manual')));
  await page.reload();await ready();
  const reload=await state('unlock persists');
  assert(!reload.locked && reload.key===1 && reload.other===1);
  await page.evaluate(()=>{
    const p=dqbPlayer;
    p.teleport(22.5,1,18.5);p.yaw=-Math.PI/2;p.pitch=0;
  });
  await page.keyboard.down('w');
  await page.waitForFunction(()=>dqbPlayer.position.x>25.7);
  await page.keyboard.up('w');
  assert((await state('through')).open);
  await shot('08-unlocked');
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} catch(error) {
  report.error=String(error.stack);
  report.last=await page.evaluate(()=>({hover:dqbPlay.hover,aim:document.querySelector('.target-line')?.textContent,
    player:dqbPlayer.position,prompt:dqbPlay.promptText,tool:dqbPlay.inventory.equippedToolId})).catch(()=>null);
  console.error(report.last);
  await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  writeFileSync(join(out,'access.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
