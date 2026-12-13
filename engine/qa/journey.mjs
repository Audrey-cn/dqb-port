import {enterTitle} from './title-entry.mjs';
import {blockDevReload,plantBanner} from './plant-banner.mjs';
import { createRequire } from 'node:module';
import { strict as assert } from 'node:assert';
import { mkdirSync,writeFileSync } from 'node:fs';
const {chromium} = createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
const url = process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out = process.env.DQB_QA_OUT ?? '/tmp/dqb-web';
mkdirSync(out,{recursive:true});
const browser = await chromium.launch({
 executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
 headless:true,args:['--use-angle=metal','--no-first-run']
});
const mobile = !!process.env.DQB_MOBILE;
const page = await browser.newPage(mobile ? {viewport:{width:852,height:393},isMobile:true,hasTouch:true} : {viewport:{width:1366,height:768}});
const errors=[];
page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
page.on('response',r=>{if(r.status()>=400 && !r.url().endsWith('/favicon.ico')) errors.push(r.url());});
page.setDefaultTimeout(12000);
const snap = async name => {
 await page.waitForTimeout(420);
 await page.screenshot({path:out+'/'+(mobile?'touch-':'desktop-')+name+'.png'});
};
const ready = async () => {
 await page.locator('#loading').waitFor({state:'hidden',timeout:55000});
 await page.locator('.hud-btn').first().waitFor({state:'attached',timeout:15000});
 await page.waitForTimeout(520);
 assert.equal(await page.evaluate(()=>!!window.dqbPlay),false);
};
const act = async loc => mobile ? loc.tap() : loc.click();
const button = text => act(page.getByRole('button',{name:text}).first());
const log = {mobile,standalone:true,errors,opening:[]};
const skip = async text => {
 const line = page.locator('.dialogue-text:visible').filter({hasText:text}).first();
 await line.waitFor({timeout:30000});
 log.opening.push(await line.innerText());
 await page.keyboard.press('Escape');
};
try {
 await blockDevReload(page,url);
 // Regression for independent dioramas, including returning to the same
 // title mode. The continuous-map journey is exercised by repair-town.mjs.
 await page.goto(new URL('?standalone=1',url).href);
 await enterTitle(page);
 await snap('title');
 await button('开始冒险');
 await ready();
 await page.locator('.dialogue-text:visible').filter({hasText:'龙王'}).first().waitFor({timeout:30000});
 await snap('intro');
 await skip('龙王');
 await skip('你醒来了吗');
 await page.locator('.interact-prompt').filter({hasText:'WASD'}).waitFor();
 await snap('cave');
 await page.keyboard.press('KeyK');
 await skip('这里是过去被称作麦尔基德的地方');
 await page.locator('.hud-btn').first().waitFor({state:'visible'});
 await snap('world');
 await button('委托 J');
 await snap('quests');
 assert.match(await page.locator('.quest-row[data-quest="1"]').getAttribute('class'),/locked/);
 await act(page.locator('.quest-panel .craft-close'));
 await button('旅行 T');
 await snap('travel');
 await act(page.locator('[data-key="gather"]'));
 await snap('gather');
 await act(page.locator('[data-key="stage01_01_town"]'));
 await page.waitForURL(/level=stage01_01_town/);
 await ready();
 await snap('town');
 log.banner=await plantBanner(page,{position:false,mobile});
 await button('委托 J');
 const quest = page.locator('.quest-row.available[data-quest="1"]');
 log.quest = await quest.getAttribute('data-quest');
 await act(quest.locator('button').first());
 const q = page.locator('[data-quest="'+log.quest+'"]');
 log.phase = await q.getAttribute('class');
 assert.match(log.phase,/active|ready/);
 await act(page.locator('.quest-panel .craft-close'));
 await button('旅行 T');
 await button('保存并返回标题');
 await enterTitle(page);
 await button('继续冒险');
 await page.waitForURL(/level=stage01_01_town/);
 await ready();
 await button('委托 J');
 assert.match(await q.getAttribute('class'),/active|ready/);
 await act(page.locator('.quest-panel .craft-close'));
 await button('旅行 T');
 await act(page.locator('[data-key="stage01_01_tutorial01"]'));
 await page.waitForURL(/level=stage01_01_tutorial01/);
 await ready();
 await button('制作 C');
 await snap('craft');
 log.recipes = await page.locator('.craft-row').count();
 assert.ok(log.recipes>0);
 await page.keyboard.press('Escape');
 await page.locator('.craft-panel').waitFor({state:'hidden'});
 await button('旅行 T');
 await snap('return');
 if (mobile) {
   await page.setViewportSize({width:393,height:852});
   await page.locator('.rotate-notice').waitFor();
   await page.setViewportSize({width:852,height:393});
   await page.locator('.rotate-notice').waitFor({state:'hidden'});
   assert.ok(await page.locator('.journey').isVisible());
   log.resumedAfterRotation = true;
 }
 assert.deepEqual(errors,[]);
 console.log(log);
} catch(e) {
 await snap('failure');
 console.log(page.url(),(await page.locator('body').innerText()).slice(0,650),errors);
 throw e;
} finally {
 writeFileSync(out+'/'+(mobile?'touch':'desktop')+'.json',JSON.stringify(log,null,2));
 await browser.close();
}
// Edge's macOS updater can inherit the Playwright stderr pipe after Edge
// exits. Only bound that wait after successful assertions, receipts and close.
setTimeout(() => process.exit(), 1000).unref();
