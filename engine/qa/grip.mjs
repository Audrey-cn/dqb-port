// Desktop motion check with an isolated QA save. Pair with tests/grip.test.ts
// for every model and clip. DQB_OLD_GRIP can point at the previous hero GLBs.
import {createRequire} from 'node:module';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:5192/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-grip';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  headless:true,executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  args:['--use-angle=metal','--no-first-run'],
});
const report={base,version:browser.version(),errors:[],checks:[]};
async function run(hero,old=false) {
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(9000);
  const key=k=>page.keyboard.press(k);
  const shot=name=>page.screenshot({path:join(out,(old?'old-':'')+hero+'-'+name+'.png')});
  const wait=(fn,arg)=>page.waitForFunction(fn,arg);
  page.on('pageerror',e=>report.errors.push(String(e)));
  page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico')) report.errors.push(r.url());});
  page.on('console',m=>{if(m.text().startsWith('[equipment]'))report.errors.push(m.text());});
  try {
    await page.addInitScript(hero=>localStorage.setItem('dqb.adventures.v1.qa.body',hero),hero);
    if(old) {
      const name='human_'+hero+'_e001_e001.glb';
      await page.route('**/'+name,r=>r.fulfill({path:join(process.env.DQB_OLD_GRIP,name)}));
    }
    await page.goto(new URL('?chapter=1&level=stage01_01_town&qa=1&lang=zh',base).href);
    await page.locator('#loading').waitFor({state:'hidden',timeout:50000});
    await wait(()=>window.dqbChase?.actor?.visible && !dqbPlay.menuOpen);
    await page.evaluate(()=>{
      const p=dqbPlay;
      // Remove only the QA telemetry overlay for unobstructed screenshots.
      document.body.classList.remove('diagnostics');
      for(const id of [1001,310,317,339]) p.inventory.add(id,1);
      window.gripFrames=[];
      const observe=()=>{
        const chase=dqbChase,actor=chase.actor;
        const held=chase.wardrobe.right?.mesh;
        if(held) {
          const point=n=>n.getWorldPosition(n.position.clone());
          const palm=actor.getObjectByName('e_te_r');
          const socket=held.parent;
          const guard=actor.getObjectByName('n_buki_tate_l').children.find(c=>c.userData.shieldModel);
          window.gripFrames.push({time:performance.now(),clip:chase.clip,speed:dqbPlayer.groundSpeed,
            item:held.userData.weaponModel,socket:socket.name,palm:point(held).distanceTo(point(palm)),
            scale:held.scale.x,shield:guard?.userData.shieldModel,
            placement:chase.weights.get(chase.actions.get('cbbm_put'))??0});
        }
        requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    });
    await key('g');
    for(const [slot,item] of [[0,310],[5,317],[1,339]]){
      await page.locator('.gear-slots [data-slot="'+slot+'"]').click();
      await page.locator('.gear-bag [data-item="'+item+'"]').click();
    }
    await key('Escape');
    await wait(()=>dqbChase.actor.userData.equipment.endsWith('/13/24') && !dqbPlay.menuOpen);
    const motion=async (label,modifier,speed)=>{
      await page.evaluate(()=>{
        const p=dqbPlayer;p.teleport(19.5,2,9.5);p.yaw=0;p.pitch=-.16;
      });
      await wait(idle=>dqbPlayer.grounded && dqbChase.clip===idle,
        !old && hero==='c002'?'cbbm_lid0':'cbbm_id0');
      if(modifier) await page.keyboard.down(modifier);
      await page.keyboard.down('d');
      await wait(speed=>Math.abs(dqbPlayer.groundSpeed-speed)<.03 && dqbChase.actor.visible,speed);
      await page.waitForTimeout(320);
      await shot(label);
      await page.keyboard.up('d');
      if(modifier) await page.keyboard.up(modifier);
    };
    await motion('run',null,4.4);
    if(!old){
      await motion('sprint','Shift',5.94);
      await key('x');
      await wait(()=>dqbChase.actor.userData.equipment.endsWith('/1/24'));
      await motion('walk','z',1.29465);
      await key('Space');
      await wait(()=>gripFrames.some(r=>r.clip==='cbbm_jump_1'));
      await wait(()=>dqbPlayer.grounded);
      // Aim at a known empty cell above the town floor. Input and all
      // changes to the terrain go through the player's ordinary RMB path.
      const index=await page.evaluate(()=>dqbPlay.inventory.slots.findIndex(s=>s?.item===1001));
      await key('Digit'+(index+1));
      await page.mouse.move(683,384);
      await page.evaluate(()=>{
        const p=dqbPlayer;p.teleport(6.5,2,7.5);p.yaw=0;
        p.pitch=Math.atan2(2-p.cameraPosition(p.position.clone(),1).y,2);
      });
      await wait(()=>dqbPlay.hover?.x===6 && dqbPlay.hover?.z===5);
      for(let i=0;i<2;i++){
        await page.mouse.click(683,384,{button:'right'});
        if(await waitShort(page,()=>dqbChase.clip==='cbbm_put'))break;
      }
      await shot('place');
      await wait(()=>gripFrames.some(r=>r.clip==='cbbm_put') && dqbStore.getBlock(6,2,5)===2);
      await wait(()=>gripFrames.at(-1)?.socket==='n_buki_r' && !gripFrames.at(-1)?.placement);
      await page.mouse.click(683,384);
      await wait(()=>gripFrames.some(r=>r.clip==='cbbm_atk1'));
      await shot('attack');
    }
    const frames=await page.evaluate(()=>window.gripFrames);
    const rows=frames.filter(r=>r.shield && r.socket==='n_buki_r');
    const peak=Math.max(...rows.map(r=>r.palm));
    const summary={hero,old,frames:frames.length,peak,clips:[...new Set(rows.map(r=>r.clip))],
      back:frames.filter(r=>r.socket==='n_buki_sebo').length,
      speeds:[1.29465,4.4,5.94].map(s=>rows.filter(r=>Math.abs(r.speed-s)<.03).length)};
    console.log(summary);report.checks.push(summary);
    writeFileSync(join(out,(old?'old-':'')+hero+'-frames.json'),JSON.stringify(frames));
    if(old)assert(peak>.35);
    else {
      assert(peak<.06 && summary.speeds.every(n=>n>=3));
      assert(summary.back>0 && frames.every(r=>r.socket===(r.placement?'n_buki_sebo':'n_buki_r')));
      assert(frames.every(r=>Math.abs(r.scale-(r.placement && r.item===13 ? .8 : 1))<.0001));
      if (process.argv.includes('--strikes')) {
        summary.strikes=[];
        for (const [id,model,ground,air] of [[317,13,'pick1','jpick'],[326,17,'pick1','jpick'],
          [395,35,'shovel','jatk'],[308,10,'atk1','jatk'],[0,0,'atk1','jatk']]){
          await page.evaluate(id=>{
            const p=dqbPlay,bag=p.inventory;
            if(id) {
              if(!bag.count(id))bag.add(id,1);
              if(!bag.equipment.equip(id))throw Error('Not equipped '+id);
            }else{
              bag.equipment.remove(0);
              bag.equipment.remove(5);
            }
            p.changedGear();
            dqbPlayer.teleport(19.5,2,9.5);dqbPlayer.pitch=0;
          },id);
          const idle=hero==='c001'?'cbbm_id0':'cbbm_lid0';
          await wait(([model,idle])=>dqbChase.actor.userData.equipment.endsWith('/'+model+'/24') &&
            dqbPlayer.grounded && dqbChase.clip===idle,[model,idle]);
          for(const [jump,clip] of [[false,ground],[true,air]]){
            if(jump){
              await key('Space');
              await wait(()=>!dqbPlayer.grounded);
            }
            await page.mouse.click(683,384);
            const name=(id?'cbbm_':'cbnm_')+clip;
            await wait(name=>dqbChase.clip===name,name);
            await page.waitForTimeout(130);
            await shot(id+'-'+clip);
            summary.strikes.push({id,name});
            if(id===395 && !jump) {
              // Swap from the middle of the sliding two-hand grip into a
              // short grip before the gesture can finish naturally.
              await key('x');
              await wait(()=>dqbChase.actor.userData.equipment.endsWith('/17/24') &&
                !dqbChase.weights.has(dqbChase.actions.get('cbbm_shovel')));
              await wait(()=>gripFrames.at(-1)?.item===17 && gripFrames.at(-1).palm<.06);
              await key('x');
              await wait(()=>dqbChase.actor.userData.equipment.endsWith('/35/24'));
              summary.swappedShovel=true;
            }
            await wait(idle=>dqbPlayer.grounded && dqbChase.clip===idle,idle);
          }
        }
        const swapped=await page.evaluate(()=>gripFrames.filter(r=>r.item!==35 && r.socket==='n_buki_r'));
        assert(swapped.every(r=>r.palm<.06),'misaligned item while switching away from shovel');
      }
      if (process.argv.includes('--gallery')) await gallery(page,hero);
    }
  } catch(error) {
    await shot('failure');
    console.log(await page.evaluate(()=>({info:document.body.innerText.slice(-360),last:window.gripFrames?.at(-1),
      position:window.dqbPlayer?.position,hover:window.dqbPlay?.hover})));
    throw error;
  } finally {await page.close();}
}
// A separate, deterministic pose sheet after the normal key/physics tests.
// Use the existing scene and render path. No live input or save mutations.
async function gallery(page,hero) {
  const png=await page.evaluate(async hero=>{
    dqbLoop.stop();
    const chase=dqbChase,actor=chase.actor,wardrobe=chase.wardrobe;
    const scene=actor.parent,camera=dqbCamera,renderer=dqbRenderer;
    const canvas=document.createElement('canvas');
    canvas.width=6*268;canvas.height=5*280;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#0a1930';ctx.fillRect(0,0,canvas.width,canvas.height);
    const models=wardrobe.registry.entries.filter(e=>e.id.startsWith('equipment:hand_'))
      .map(e=>Number(e.id.split('_').pop())).sort((a,b)=>a-b);
    const weapons=models.filter(n=>n<22 || n>28);
    const shields=models.filter(n=>n>=22 && n<=28);
    if(weapons.length!==23 || shields.length!==7)throw Error('Wrong model counts');
    actor.position.set(21,2,9.5);actor.visible=true;chase.shadow.visible=false;
    camera.position.set(21,3.18,13.15);camera.lookAt(21,2.8,9.5);
    const source=renderer.domElement;
    const size=Math.min(source.width,source.height)*.70;
    for(const [i,n] of [...weapons,...shields].entries()) {
      const shield=n>=22 && n<=28;
      const clip=shield?'cbbm_walk':'cbbm_run';
      await wardrobe.wear({male:75,female:96,weapon:shield?0:n,shield:shield?n:0});
      if(!actor.userData.equipment)throw Error('Failed model '+n);
      wardrobe.pose(false);
      actor.rotation.y=shield?2.1:-1.95;
      chase.mixer.stopAllAction();
      const action=chase.actions.get(clip).reset().setEffectiveWeight(1).play();
      action.time=action.getClip().duration*(shield ? .4 : .21);
      chase.mixer.update(0);
      scene.updateMatrixWorld(true);
      // Prime changed GPU pipelines and joint buffers before reading pixels.
      if(i===0) await renderer.compileAsync(scene,camera);
      renderer.render(scene,camera);
      await new Promise(resolve=>requestAnimationFrame(resolve));
      renderer.render(scene,camera);
      const x=i%6*268,y=Math.floor(i/6)*280;
      const width=size*264/250;
      ctx.drawImage(source,(source.width-width)/2,(source.height-size)/2,width,size,x+2,y+2,264,250);
      ctx.fillStyle='#ffe7ac';ctx.font='600 16px system-ui';ctx.textAlign='center';
      ctx.fillText(hero+'   '+(shield?'盾牌':'手持')+'   '+n,x+134,y+271);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  },hero);
  writeFileSync(join(out,hero+'-gallery.png'),Buffer.from(png,'base64'));
}
const waitShort=(page,fn)=>page.waitForFunction(fn,null,{timeout:500}).then(()=>true,()=>false);
try {
  for(const hero of ['c001','c002']){
    if(process.env.DQB_OLD_GRIP) await run(hero,true);
    await run(hero);
  }
  assert.deepEqual(report.errors,[]);
  report.passed=true;
} finally {
  writeFileSync(join(out,'desktop.json'),JSON.stringify(report,null,2));
  await browser.close();
}
