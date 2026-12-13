// Seven fixed camera views. QA-only teleport and hidden UI to compare rock shading.
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
import{mkdirSync,writeFileSync} from 'node:fs';
const variant=process.argv.includes('--webgl')?'gl':'gpu';
const out=(process.env.DQB_QA_OUT??'/tmp/dqb-rock-light')+'/'+variant;
mkdirSync(out,{recursive:true});
const b=await chromium.launch({headless:true,executablePath:process.env.DQB_EDGE??'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',args:['--use-angle=metal','--no-first-run']});
const page=await b.newPage({viewport:{width:960,height:640}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',c=>{if(c.type()==='error')errors.push(c.text().slice(0,450))});
const txt=page.locator('.dialogue-text:visible').first();
try{
await page.goto((process.env.DQB_BASE??'http://127.0.0.1:4188/')+'?qa=1&chapter=1&lang=zh'+(variant.includes('gl')?'&webgl=1':''));
await page.waitForFunction(()=>window.dqbPlay&&document.querySelector('.cinematic-skip:not([hidden])'),null,{timeout:50000});
for(let i=0;i<6;i++){
if(await page.evaluate(()=>!window.dqbPlay.inFilm))break;
await page.keyboard.press('Escape');await page.waitForTimeout(300)}
await page.waitForFunction(()=>!window.dqbPlay.inFilm)
await page.addStyleTag({content:'body > :not(canvas) {display:none !important}'})
const log={errors,renderer:await page.evaluate(()=>window.dqbRenderer.backend.constructor.name),shots:{}};
for(const [k,x,y,z,yaw,pitch] of [['near',14,10,6,0,0],['view',14,4,13,0,.40],['far',16,8,17,0,.16],['step',4.5,5,6.5,-.62,.44],['up',17,9,12,-1.45,.61],['side',16,10,12,1.57,.15],['exit',7,12,20,2.5,.22]]){
await page.evaluate(([x,y,z,yaw,pitch])=>{window.dqbPlay.qaTeleport(x,y,z);window.dqbPlayer.pitch=pitch;window.dqbPlayer.yaw=yaw},[x,y,z,yaw,pitch]);
await page.waitForTimeout(460);
log.shots[k]=await page.evaluate(()=>({pos:[...window.dqbCamera.position.toArray()],rot:[...window.dqbCamera.rotation.toArray()],hover:window.dqbPlay.hover}));
await page.screenshot({path:out+'/'+k+'.png'});
}
writeFileSync(out+'/meta.json',JSON.stringify(log,null,2));console.log(variant,log.renderer,errors);
assert.deepEqual(errors,[]);
}finally{await b.close()}
