// Private temporary profile. Set only prerequisite flags, supplies and test
// positions. All answer, delivery and construction input uses the real HUD.
import {strict as assert} from 'node:assert';
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE??'http://127.0.0.1:5192/';
const out=process.env.DQB_QA_OUT??'/tmp/dqb-w25-dialogue';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=metal','--no-first-run'],
  executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'});
const page=await browser.newPage({viewport:{width:1366,height:768}});
page.setDefaultTimeout(11000);
const report={base,version:browser.version(),screens:[],errors:[]};
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))report.errors.push(r.url());});
const shot=async n=>{
  await page.screenshot({path:join(out,n+'.png')});
  report.screens.push(n);
  console.log(n);
};
const row=id=>page.locator('.quest-row[data-quest="'+id+'"]');
const status=(id,item)=>page.evaluate(([id,item])=>{
  const p=dqbPlay;
  return [p.qaChapterQuests().find(q=>q.id===id)?.phase,p.inventory.count(item)];
},[id,item]);
const box=page.locator('.dialogue-box:visible');
const next=box.locator('button.dialogue-btn').first();
const confirm=box.locator('button.action');
const key=k=>page.keyboard.press(k);
async function load(chapter,level){
  const url=new URL('?chapter='+chapter+'&level='+level+'&lang=zh&qa=1&video=off&standalone=1',base);
  await page.goto(url.href);
  await page.waitForFunction(()=>window.dqbPlay,null,{timeout:55000});
  await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
  for(let i=0;i<10&&await page.evaluate(()=>dqbPlay.menuOpen);i++){
    await key('Escape');
    await page.waitForTimeout(300);
  }
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
  console.log('loaded',level);
}
async function line(i,total){
  await box.locator('.dialogue-meta').getByText(i+'/'+total,{exact:true}).waitFor();
  if(await box.locator('.dialogue-text').getAttribute('aria-busy')==='true')
    await box.locator('.dialogue-text').click();
  await box.locator('.dialogue-text[aria-busy=false]').waitFor();
  const value=await box.locator('.dialogue-text').innerText();
  assert.ok(value.length>0);
  return value;
}

try{
  await load(3,'stage03_01_town');
  await page.evaluate(()=>{dqbPlay.questPhases.set(168,'completed');dqbPlay.townScore=50000;dqbPlay.refreshQuests();});
  const initial=await status(169,35);
  assert.deepEqual(initial,['available',0]);
  for(const action of ['n','yes']){
    await key('j');
    await row(169).getByRole('button',{name:'交谈'}).click();
    await line(1,12);await next.click();
    assert.match(await line(2,12),/愿意/);
    await key('e');
    await line(2,12);
    await shot('169-'+action);
    if(action==='n'){
      await key('n');
      await box.waitFor({state:'hidden'});
      assert.deepEqual(await status(169,35),initial);
    }else{
      await confirm.click();
      for(let i=3;i<=12;i++){
        if(i>3)await next.click();
        await line(i,12);
        assert.deepEqual(await status(169,35),initial);
      }
      await shot('169-end');
      await confirm.click();
      await box.waitFor({state:'hidden'});
      await page.waitForFunction(()=>!dqbPlay.dialogue);
      report.q169=await status(169,35);
      assert.deepEqual(report.q169,['active',1]);
    }
  }
  await load(1,'stage01_01_town');
  await page.evaluate(()=>{
    const p=dqbPlay;
    p.questPhases.set(5,'completed');
    p.questPhases.set(6,'active');
    p.inventory.add(124,6);
    p.afterInventoryChange();
  });
  assert.deepEqual(await status(6,124),['ready',6]);
  for(const mode of ['refuse','back','deliver']){
    await key('j');
    await row(6).getByRole('button',{name:'确认交付'}).click();
    const count=await page.evaluate(()=>dqbPlay.dialogue.lines.length);
    await line(1,count);
    assert.match(await confirm.innerText(),/交出.*5/);
    if(mode==='refuse'){
      await shot('6-trade');
      await next.click();
    }else{
      await key('y');
      await line(2,count);
      if(mode==='back')await key('Escape');
      else{
        for(let i=3;i<=count;i++){
          await next.click();
          await line(i,count);
          assert.deepEqual(await status(6,124),['ready',6]);
        }
        await confirm.click();
      }
    }
    await box.waitFor({state:'hidden'});
    if(mode==='deliver'){
      assert.deepEqual(await status(6,124),['ready',6]);
      const start=Date.now();
      await page.waitForFunction(()=>!dqbPlay.dialogue);
      report.handoverWait=Date.now()-start;
      assert.ok(report.handoverWait>2600);
    }
    report[mode]=await status(6,124);
    assert.deepEqual(report[mode],mode==='deliver'?['completed',4]:['ready',6]);
  }
  const spot=await page.evaluate(async()=>{
    const p=dqbPlay,player=p.options.player;
    p.questPhases.set(9,'completed');
    p.questPhases.set(10,'active');
    for(const [id,n]of [[1001,48],[1280,1],[1408,1],[1347,1],[1404,1]])p.inventory.add(id,n);
    p.afterInventoryChange();
    const pos={x:26.5,y:2,z:12.5}; // unmodified flat space in the original map
    player.teleport(pos.x,pos.y,pos.z);player.yaw=0;
    return pos;
  });
  report.spot=spot;
  if(spot){
    await key('j');
    await row(10).getByRole('button',{name:'查看设计图'}).click();
    await page.locator('dialog.quest-blueprint').waitFor();
    await shot('10-plan');
    await page.locator('dialog.quest-blueprint').getByRole('button',{name:'按图施工'}).click();
    await page.locator('dialog.quest-blueprint').waitFor({state:'hidden'});
    report.workshop=await status(10,1001);
    assert.deepEqual(report.workshop,['ready',0]);
    await key('Escape');
    await page.waitForTimeout(400);
    await shot('10-built');
    await page.reload();
    await page.waitForFunction(()=>window.dqbPlay,null,{timeout:55000});
    await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
    assert.deepEqual(await status(10,1001),report.workshop);
    report.reloaded=await page.evaluate(()=>dqbPlay.placedPartTuples.length);
    assert.ok(report.reloaded>=4);
  }else throw Error('No unoccupied level site found');
  await load(1,'stage01_01_refugees02');
  await page.evaluate(()=>{
    const p=dqbPlay,player=p.options.player;
    p.questPhases.set(11,'active');p.refreshQuests();
    player.teleport(3.5,4,4.5);
  });
  await key('j');
  await row(11).getByRole('button',{name:'营救罗隆多'}).click();
  assert.equal((await status(11,1))[0],'active');
  await key('Escape');
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
  await key('t');
  await page.locator('dialog.journey [data-key="stage01_01_town"]').click();
  await page.waitForURL(/level=stage01_01_town/);
  await page.waitForFunction(()=>window.dqbPlay,null,{timeout:55000});
  await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
  await key('j');
  await row(11).getByRole('button',{name:'带罗隆多回镇'}).click();
  report.escort=(await status(11,1))[0];
  assert.equal(report.escort,'ready');
  await shot('11-rescued');
  await key('Escape');
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
  await page.evaluate(()=>{
    const p=dqbPlay,audio=p.options.audio;
    p.questPhases.set(26,'active');
    p.claimed.add('diorama:45');
    p.refreshQuests();
    // Observe the live audio context's decoder and start result in playMe().
    const original=audio.playMe.bind(audio);
    window.questMe=[];
    audio.playMe=async(id,...rest)=>{
      const started=await original(id,...rest);
      window.questMe.push({id,started});
      return started;
    };
  });
  await key('j');
  await row(26).locator('a').click();
  const n26=await page.evaluate(()=>dqbPlay.dialogue.lines.length);
  for(let i=1;i<=n26;i++){
    if(i>1)await next.click();
    await line(i,n26);
  }
  await page.waitForFunction(()=>window.questMe.length>0);
  report.me=await page.evaluate(()=>window.questMe);
  assert.deepEqual(report.me,[{id:2,started:true}]);
  await shot('26-me');
  await key('Escape');
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
  assert.equal((await status(26,1))[0],'ready');
  await load(2,'stage02_01_town');
  await page.evaluate(()=>{
    const p=dqbPlay;
    p.questPhases.set(45,'completed');
    p.questPhases.set(50,'completed');
    p.questPhases.set(47,'active');
    p.claimed.add('bed:10015');
    p.inventory.add(2,1);p.afterInventoryChange();
  });
  await key('j');
  assert.deepEqual(await status(47,2),['active',1]);
  await row(47).getByRole('button',{name:/给诺琳.*药草/}).click();
  report.medical=await status(47,2);
  assert.deepEqual(report.medical,['ready',0]);
  await shot('47-treated');
  await load(4,'stage04_01_startpoint');
  await page.evaluate(()=>{
    const p=dqbPlay;
    p.questPhases.set(111,'completed');
    p.survival.fullness=300;
    p.refreshQuests();
  });
  await key('j');
  await row(112).getByRole('button',{name:'交谈'}).click();
  for(let i=1;i<=7;i++){
    if(i>1)await next.click();
    await line(i,9);
    if(i===5)assert.equal(await page.evaluate(()=>dqbPlay.survival.fullness),300);
    if(i===6)assert.equal(await page.evaluate(()=>dqbPlay.survival.fullness),10000);
  }
  await shot('112-healed');
  await key('n');
  await page.waitForFunction(()=>!dqbPlay.menuOpen);
  report.declinedAfterHeal=[(await status(112,1))[0],await page.evaluate(()=>dqbPlay.survival.fullness)];
  assert.deepEqual(report.declinedAfterHeal,['available',10000]);
  assert.deepEqual(report.errors,[]);
  console.log(JSON.stringify(report));
}catch(error){
  console.error(error);
  report.failure=String(error);
  await shot('failure');
  process.exitCode=1;
}finally{
  await browser.close();
  writeFileSync(join(out,'qa.json'),JSON.stringify(report,null,2));
}
