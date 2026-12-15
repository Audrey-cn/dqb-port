// Real Edge, isolated QA storage. Position and seed equipment through the
// QA hooks. The ray, inputs, mining, placement, crafting and saves are live.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT??'/tmp/dqb-cold/package.json')('playwright');
const out=process.env.DQB_QA_OUT??'/tmp/dqb-objects';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1366,height:768}});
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
async function equip(...seed){
  await page.evaluate(ids=>{
    const b=dqbPlay.inventory;
    for(const i of ids) b.add(i,5);
    if (ids.includes(317)) b.equipment.equip(317);
    dqbPlay.changedGear();
  },seed);
  assert.equal(await page.evaluate(()=>dqbPlay.inventory.equippedToolId),317);
}
const count=i=>page.evaluate(id=>dqbPlay.inventory.count(id),i);
const read=at=>page.evaluate(([x,y,z])=>{
  const p=dqbPlay.partAtCell.at(x,y,z),b=dqbStore;
  return {owner:p?.target.key??0,dir:p?.dir,key:p?.key,raw:b.getBlock(x,y,z),
    height:b.collisionHeightAt(x,y,z,dqbPlay.options.blockTable),damage:p?dqbPlay.damage.get(p.key)??0:0};
},at);
const note=async(name,data,shot=false)=>{
  report.checks.push({name,...data});console.log(name,data);
  if(shot) await page.screenshot({path:join(out,name+'.png')});
};
async function aim(at,from,height=.5){
  if(!await page.evaluate(()=>!!document.pointerLockElement))await page.mouse.move(683,384);
  await page.evaluate(({at:[x,y,z],from:[px,py,pz],height})=>{
    const p=dqbPlayer;
    p.teleport(px,py,pz);
    const dx=x+.5-px,dz=z+.5-pz,dy=y+height-p.cameraPosition(p.position.clone(),1).y;
    p.yaw=Math.atan2(-dx,-dz);p.pitch=Math.atan2(dy,Math.hypot(dx,dz));
  },{at,from,height});
  await page.waitForFunction(([x,y,z])=>{
    const h=dqbPlay.hover;
    return h && h.x===x && h.y===y && h.z===z;
  },at);
}
async function click(button='left'){
  await page.mouse.down({button});await page.mouse.up({button});await page.waitForTimeout(170);
}
const reload=async()=>{
  assert(await page.evaluate(()=>dqbPlay.saveNow('manual')));
  await page.reload();await ready();
};
const choose=async item=>page.evaluate(id=>{
  const i=dqbPlay.inventory.slots.findIndex(s=>s?.item===id);
  if (i<0) throw Error('Missing slot '+id);
  dqbPlay.selectSlot(i);
},item);
async function strike(at,expected=0) {
  const start=(await read(at)).owner;
  for(let i=0;i<6 && (await read(at)).owner===start;i++) {
    assert(await page.evaluate(([x,y,z])=>{
      const h=dqbPlay.hover; return h && h.x===x && h.y===y && h.z===z;
    },at),'lost aim '+at);
    await click();
  }
  assert.equal((await read(at)).owner,expected);
}
try {
  await level(5,'freecraft_baby');
  await equip(317,1001);
  const end=[7,1,5],baseCell=[7,1,4];
  const before=await count(438);
  await aim(end,[5.5,1,5.5]);
  const branch=await read(end);
  assert.deepEqual([branch.owner,branch.raw,branch.height,branch.key],[221,0,0,'7,1,4']);
  assert.equal((await read(baseCell)).height,0);
  await note('01-branch',branch,true);
  await strike(end);
  assert.equal((await read(baseCell)).raw,0);
  assert.equal(await count(438),before+1);
  const tree=[9,2,2],trunk=[9,3,2],from=[9.5,2,4.5];
  const wood=await count(1043),sapling=await count(1227);
  await aim(trunk,from);
  await note('02-tree',await read(trunk),true);
  await strike(trunk);
  const stump=await read(tree);
  assert.deepEqual([stump.owner,stump.height,stump.dir,await count(1043)-wood],[30,.5,3,3]);
  await reload();
  assert.deepEqual(await read(tree),stump);
  assert.equal((await read(trunk)).owner,0);
  assert.equal((await read(end)).owner,0);
  assert.equal(await count(438),before+1);
  await aim(tree,from,.2);
  await note('03-stump-resumed',stump,true);
  await strike(tree);
  assert.equal(await count(1227),sapling+1);
  await reload();
  assert.equal((await read(tree)).raw,0);
  assert.equal((await read(tree)).owner,0);
  await note('04-harvested',{wood:await count(1043)-wood,sapling:await count(1227)-sapling});
  await level(1,'stage01_01_town');
  await equip(317,1001,1345,1278,1371,1372,1451,1263);
  const origin=[6,2,5], feet=[6.5,2,7.5], far=[6,2,4];
  async function place(item,at,from,owner=0,raw=255) {
    const before=await count(item);
    await choose(item);
    const [x,y,z]=at;
    await aim([x,y-1,z],from,1);
    await click('right');
    // A browser may consume the first click solely for pointer lock.
    if ((await count(item))===before && await page.evaluate(()=>!dqbPlay.pendingParts.size)) {
      console.log('retry',item,await page.evaluate(()=>({lock:!!document.pointerLockElement,
        toast:document.body.innerText.slice(-310),hover:dqbPlay.hover})));
      await click('right');
    }
    await page.waitForFunction(([x,y,z,id])=>dqbStore.getBlock(x,y,z)===id && !dqbPlay.pendingParts.size,[...at,raw]);
    assert.equal(await count(item),before-1);
    assert.equal((await read(at)).owner,owner);
  }
  // A two-cell walkable branch may not overlap a grass marker.
  const shadow=await count(1451);
  await choose(1451);
  await aim([6,1,5],feet,1);
  await click('right');await page.waitForFunction(()=>!dqbPlay.pendingParts.size);
  assert.equal(await count(1451),shadow);
  assert.equal((await read(far)).owner,1);
  // A solid workstation can overwrite this particular grass. Aiming at
  // another corner uses the same workstation and filters the recipes.
  await place(1345,origin,feet,145);
  assert.equal((await read(far)).owner,145);
  assert.equal((await read(far)).raw,0);
  const other=[7,2,5], feet2=[7.5,2,7.5];
  await aim(other,feet2,.4);
  await page.waitForFunction(()=>dqbPlay.promptText.includes('制作'));
  await page.keyboard.press('e');
  await page.locator('.craft-panel:visible').waitFor();
  const ids=await page.locator('.craft-row').evaluateAll(rs=>rs.map(r=>Number(r.dataset.recipe)));
  assert.deepEqual(ids.sort((a,b)=>a-b),[4,6,7,15,25,26]);
  assert(await page.evaluate(()=>dqbPlay.selectedStation===1));
  await note('05-workbench',{ids},true);
  await page.locator('.craft-panel .craft-close').click();
  await page.keyboard.press('c');
  await page.locator('.craft-row[data-recipe="44"]').waitFor();
  await page.locator('.craft-panel .craft-close').click();
  await aim(other,feet2,.4);
  await strike(other);
  assert.equal((await read(far)).owner,0);
  await place(1451,origin,feet,253);
  await aim(far,[8.5,2,4.5]);
  await note('06-shadow-branch',await read(far),true);
  await strike(far);
  assert.equal((await read(origin)).raw,0);
  // A hanging sign needs a real back wall, even with a floor below.
  const signs=await count(1263);
  await choose(1263);await aim([6,1,5],feet,1);
  await click('right');await page.waitForFunction(()=>!dqbPlay.pendingParts.size);
  assert.equal(await count(1263),signs);
  assert.equal((await read(origin)).raw,0);
  await place(1001,origin,feet,0,2);
  const torch=await count(1278);
  await place(1278,[6,3,5],feet,78);
  await place(1263,[6,2,6],[6.5,2,7.8],63);
  await aim(origin,[8.5,2,5.5]);
  await click();
  await page.waitForFunction(()=>!dqbStore.getBlock(6,2,5));
  assert.equal((await read([6,3,5])).owner,0);
  assert.equal((await read([6,2,6])).owner,0);
  assert.equal(await count(1278),torch);
  assert.equal(await count(1263),signs);
  await note('07-support',{torch,signs});
  await place(1278,origin,feet,78);
  await place(1372,other,feet2,172);
  await aim(other,feet2);
  await page.waitForFunction(()=>dqbPlay.promptText.includes('开关'));
  const dark=()=>page.evaluate(()=>dqbPlay.bgRenderer.offLights);
  assert.deepEqual(await dark(),[]);
  await page.keyboard.press('e');
  await page.waitForFunction(()=>dqbPlay.bgRenderer.offLights.includes('6,2,5'));
  await page.keyboard.press('e');await page.waitForTimeout(150);
  assert.deepEqual(await dark(),['6,2,5']);
  await reload();
  assert.deepEqual(await dark(),['6,2,5']);
  await note('08-switch-save',{dark:await dark()},true);
  await aim(other,feet2);
  await page.keyboard.press('e');await page.waitForTimeout(150);
  assert.deepEqual(await dark(),[]);
  await place(1371,[7,2,6],[7.5,2,8.5],171);
  await place(1001,[6,2,6],[6.5,2,7.9],0,2);
  await place(1278,[6,3,6],[6.5,2,7.9],78);
  await page.evaluate(()=>dqbPlayer.teleport(7.5,3.1,6.5));
  await page.waitForFunction(()=>dqbPlay.bgRenderer.offLights.includes('6,3,6'));
  assert.deepEqual(await dark(),['6,3,6']);
  await note('09-floor-switch',{dark:await dark()},true);
  assert.deepEqual(report.errors,[]);
  report.ok=true;
} catch(error) {
  report.error=String(error.stack);
  report.last=await page.evaluate(()=>({hover:dqbPlay.hover,aim:document.querySelector('.target-line')?.textContent,
    player:dqbPlayer.position,selected:dqbPlay.inventory.selectedSlot,prompt:dqbPlay.promptText,tool:dqbPlay.inventory.equippedToolId})).catch(()=>null);
  console.error(report.last);
  await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
  throw error;
} finally {
  writeFileSync(join(out,'objects.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
}
