// Observe a clean profile, real network cache enabled. Count only completed
// same-origin requests. Report the boot budget separately from the opening.
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {mkdirSync,writeFileSync} from 'node:fs';
const {chromium}=createRequire(process.env.DQB_PLAYWRIGHT ?? import.meta.url)('playwright');
const base=process.env.DQB_BASE ?? 'http://127.0.0.1:4188/';
const out=process.env.DQB_QA_OUT ?? '/tmp/dqb-desktop';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.DQB_EDGE ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',headless:true,args:['--use-angle=metal','--no-first-run']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const cdp=await page.context().newCDPSession(page);
const requests=new Map(),report={base,engine:browser.version(),errors:[]};
let bytes=0, start=Date.now();
const transfers=[];
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent',e=>{if(e.request.url.startsWith(base))requests.set(e.requestId,e.request.url);});
cdp.on('Network.loadingFinished',e=>{if(requests.has(e.requestId)){bytes+=e.encodedDataLength;transfers.push([requests.get(e.requestId).slice(base.length),e.encodedDataLength]);}});
const stats=()=>({ms:Date.now()-start,bytes,mib:+(bytes/1048576).toFixed(2),requests:requests.size});
page.on('pageerror',e=>report.errors.push(e.message));
page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))report.errors.push(r.url());});
try{
 start=Date.now();
 await page.goto(base+'?chapter=1&lang=zh',{waitUntil:'domcontentloaded'});
 await page.locator('#loading').waitFor({state:'hidden'});
 report.loadingHidden=stats();
 report.fcp=await page.evaluate(()=>performance.getEntriesByName('first-contentful-paint')[0]?.startTime);
 await page.waitForTimeout(1200);
 report.bootPlus1200=stats();
 report.heaviest=transfers.slice().sort((a,b)=>b[1]-a[1]).slice(0,12);
 await page.locator('.dialogue-text').filter({hasText:'龙王'}).waitFor();
 report.firstLine=stats();
 await page.screenshot({path:out+'/throne.png'});
 report.bundle=[...requests.values()].find(u=>/assets\/index-.*\.js$/.test(u))?.split('/').at(-1);
 assert.deepEqual(report.errors,[]);
 console.log(report);
 assert(report.fcp<4000 && report.bootPlus1200.bytes<=6*1048576 && report.bootPlus1200.requests<=120,'chapter cold budget exceeded');
} finally {
 writeFileSync(out+'/cold-desktop.json',JSON.stringify(report,null,2));
 await browser.close();
}
